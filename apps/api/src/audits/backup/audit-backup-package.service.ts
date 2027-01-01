import { Injectable, BadRequestException } from '@nestjs/common';
import JSZip from 'jszip';
import { AuditBackupManifest } from './audit-backup.types';

/** Topes al abrir un respaldo subido (hasta 50 MB comprimido): sin ellos, un ZIP preparado ocupaba varios GB y tumbaba el API. */
export const BACKUP_LIMITS = {
  entradas: 5_000,
  manifiesto: 2 * 1024 * 1024,
  datos: 150 * 1024 * 1024,
  archivo: 150 * 1024 * 1024,
  archivosEnTotal: 600 * 1024 * 1024,
};

const DEMASIADO_GRANDE = 'El respaldo, al descomprimirlo, supera el tamaño permitido: no se abrió.';

/** Descomprime contando los bytes y se detiene al pasar el tope (el tamaño que declara el ZIP puede mentir). */
function leerConTope(entry: JSZip.JSZipObject, tope: number): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const stream = entry.nodeStream('nodebuffer');
    const partes: Buffer[] = [];
    let total = 0;
    stream.on('data', (parte: Buffer) => {
      total += parte.length;
      if (total > tope) {
        stream.pause();
        reject(new BadRequestException(DEMASIADO_GRANDE));
        return;
      }
      partes.push(parte);
    });
    stream.on('error', () => reject(new BadRequestException('El archivo no es un backup .zip válido')));
    stream.on('end', () => resolve(Buffer.concat(partes)));
    stream.resume();
  });
}

/**
 * Empaquetado del backup en un único .zip portable (BKP-05):
 *   manifest.json   — firmado, igual patrón que el manifiesto del motor de Excel
 *   data.json       — todas las filas de AUDIT_SCOPED_MODELS, agrupadas por modelo
 *   files/<ruta>    — bytes reales de cada adjunto, con la misma ruta relativa
 *                     que tenían en Storage (facilita re-subir con la misma
 *                     estructura al restaurar)
 */
@Injectable()
export class AuditBackupPackageService {
  async empaquetar(
    manifest: AuditBackupManifest, dataJson: string, archivos: Map<string, Buffer>,
  ): Promise<Buffer> {
    const zip = new JSZip();
    zip.file('manifest.json', JSON.stringify(manifest));
    zip.file('data.json', dataJson);
    const carpeta = zip.folder('files')!;
    for (const [ruta, contenido] of archivos) {
      carpeta.file(ruta, contenido);
    }
    return zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE', compressionOptions: { level: 6 } });
  }

  async desempaquetar(buffer: Buffer): Promise<{
    manifestCrudo: unknown; dataJson: string;
    /** Los adjuntos se descomprimen aparte: primero se comprueba la firma del manifiesto. */
    leerArchivos: () => Promise<Map<string, Buffer>>;
  }> {
    let zip: JSZip;
    try {
      zip = await JSZip.loadAsync(buffer);
    } catch {
      throw new BadRequestException('El archivo no es un backup .zip válido');
    }

    if (Object.keys(zip.files).length > BACKUP_LIMITS.entradas) throw new BadRequestException(DEMASIADO_GRANDE);

    const manifestEntry = zip.file('manifest.json');
    const dataEntry = zip.file('data.json');
    if (!manifestEntry || !dataEntry) {
      throw new BadRequestException('El archivo no tiene la estructura esperada de un backup de Nova-AudiTech');
    }

    let manifestCrudo: unknown;
    const manifiesto = await leerConTope(manifestEntry, BACKUP_LIMITS.manifiesto);
    try {
      manifestCrudo = JSON.parse(manifiesto.toString('utf-8'));
    } catch {
      throw new BadRequestException('El manifiesto del backup no se pudo interpretar');
    }
    const dataJson = (await leerConTope(dataEntry, BACKUP_LIMITS.datos)).toString('utf-8');

    const leerArchivos = async () => {
      const entradas: [string, JSZip.JSZipObject][] = [];
      zip.folder('files')?.forEach((rutaRelativa, entry) => { if (!entry.dir) entradas.push([rutaRelativa, entry]); });
      const archivos = new Map<string, Buffer>();
      let total = 0;
      // Uno a uno: en paralelo, todos los adjuntos se inflaban a la vez.
      for (const [ruta, entry] of entradas) {
        const contenido = await leerConTope(entry, Math.min(BACKUP_LIMITS.archivo, BACKUP_LIMITS.archivosEnTotal - total));
        total += contenido.length;
        archivos.set(ruta, contenido);
      }
      return archivos;
    };

    return { manifestCrudo, dataJson, leerArchivos };
  }
}
