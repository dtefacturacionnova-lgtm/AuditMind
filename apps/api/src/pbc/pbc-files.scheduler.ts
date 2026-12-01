import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { PbcFilesService } from './pbc-files.service';

/**
 * Limpieza de los archivos del portal PBC que el auditado subió y nunca envió (ni con un mensaje ni con la entrega), en la base y en Storage:
 * los de la conversación general a las 24 h y los de un requerimiento a los 7 días (`PBC_STALE_PENDING_FILE_TTL_MS`; F2 §5.5, decisión D11).
 * Con guardia contra ejecuciones superpuestas (lección #35).
 */
@Injectable()
export class PbcFilesScheduler {
  private readonly logger = new Logger(PbcFilesScheduler.name);
  private running = false;

  constructor(private readonly files: PbcFilesService) {}

  @Cron('40 * * * *', { name: 'pbc-files-purge' })
  async purge(): Promise<number> {
    if (this.running) return 0;
    this.running = true;
    try {
      const n = await this.files.purgeStalePending();
      if (n > 0) this.logger.log(`Archivos del portal PBC sin enviar descartados: ${n}`);
      return n;
    } catch (err) {
      this.logger.error(`Limpieza de archivos del portal PBC falló: ${(err as Error).message}`);
      return 0;
    } finally {
      this.running = false;
    }
  }
}
