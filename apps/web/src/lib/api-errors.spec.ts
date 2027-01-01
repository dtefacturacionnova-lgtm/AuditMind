import { describeApiError } from './api-errors';

describe('describeApiError', () => {
  it('respeta el mensaje del servidor cuando está escrito para el usuario', () => {
    expect(describeApiError(400, 'La fecha de cierre es obligatoria')).toBe('La fecha de cierre es obligatoria');
    expect(describeApiError(400, ['El título es obligatorio', 'Las horas deben ser un número'])).toBe('El título es obligatorio. Las horas deben ser un número');
    expect(describeApiError(403, 'Solo el revisor asignado puede aprobar este papel')).toBe('Solo el revisor asignado puede aprobar este papel');
  });

  it.each([
    [401, 'Unauthorized', 'Tu sesión venció'],
    [403, 'Forbidden resource', 'No tienes permiso'],
    [404, 'Cannot PATCH /api/v1/findings/1', 'No se encontró'],
    [429, 'ThrottlerException: Too Many Requests', 'muchas solicitudes'],
    [500, 'Internal server error', 'El servidor no pudo'],
    [502, '<html><head><title>502 Bad Gateway</title>', 'El servidor no pudo'],
    [504, 'Gateway Time-out', 'El servidor no pudo'],
    [418, undefined, 'No se pudo completar'],
    [413, 'request entity too large', 'demasiado grande'],
  ])('%i «%s» se dice en español', (status, raw, expected) => {
    expect(describeApiError(status, raw)).toContain(expected);
  });

  it('saca el detalle de las respuestas del servicio de IA y nunca muestra el JSON', () => {
    expect(describeApiError(502, 'CAATs analysis failed: {"detail":"Falta la columna de monto"}')).toBe('Falta la columna de monto');
    expect(describeApiError(502, 'CAATs analysis failed: {"detail":[{"loc":["body"],"msg":"field required"}]}')).toContain('El servidor no pudo');
  });
});
