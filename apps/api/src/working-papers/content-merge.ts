import { BadRequestException } from '@nestjs/common';

type Contenido = Record<string, unknown>;

/**
 * Aplica sobre el contenido guardado solo las claves que envía la pantalla. Los adjuntos se manejan con sus propias rutas:
 * se conservan los guardados aunque la pantalla traiga una copia vieja.
 */
export function mezclarContenido(guardado: Contenido, entrante: Contenido): Contenido {
  const resultado: Contenido = { ...guardado, ...entrante };

  for (const clave of ['procedures', 'documentEvidence']) {
    const antes = guardado[clave];
    const ahora = entrante[clave];
    if (!Array.isArray(antes) || ahora === undefined) continue;
    if (!Array.isArray(ahora)) {
      if (antes.length) {
        throw new BadRequestException('Este papel tiene procedimientos registrados uno por uno: no se reemplazan con un texto.');
      }
      continue;
    }
    resultado[clave] = ahora.map((fila: Contenido) => {
      const previa = (antes as Contenido[]).find(p => p?.id && p.id === fila?.id);
      return previa ? { ...fila, attachments: previa.attachments ?? [] } : fila;
    });
  }

  if (guardado.accountScheduleEvidence !== undefined) resultado.accountScheduleEvidence = guardado.accountScheduleEvidence;
  return resultado;
}
