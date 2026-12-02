/**
 * Textos legales de la firma electrónica simple (docs/firma-externa-por-enlace.md §15).
 *
 * Son constantes VERSIONADAS. Cambiar un texto = crear una versión nueva y apuntar la constante vigente a ella.
 *  - CONSENTIMIENTO: cada firma guarda la versión Y el texto literal que el firmante vio (`consentVersion`, `consentText`).
 *  - AVISO DE PRIVACIDAD: NO se guarda en la firma. Hasta v2 no quedó ningún registro de qué versión vio cada firmante
 *    (solo se podría inferir por fecha). Desde v3 la versión se anota en el detalle del evento SIGNED de la bitácora
 *    encadenada (`privacyVersion`); las firmas anteriores no la tienen y no se les agrega nada.
 * Revisión legal pendiente: docs/privacidad-firma-pendientes-abogado.md.
 */

export const CONSENT_VERSION = 'v1';
// v3 (2026-12-02): quita la promesa de un «plazo de conservación» que no existe, nombra a los terceros que intervienen
//   (correo, sello de tiempo) y a quién escribir. v2 (2026-11-30): el producto pasa a llamarse Nova-AudiTech.
//   v1 y v2 se conservan abajo, tal como las vieron quienes firmaron antes.
export const PRIVACY_VERSION = 'v3';

const CONSENT_TEXT_V1 =
  'Declaro que los datos de identificación que ingresé son verdaderos, que leí el documento «{título}» ' +
  'y que lo firmo electrónicamente por mi propia voluntad. Acepto que esta firma electrónica simple, junto ' +
  'con el registro de la fecha y hora, la dirección IP, el navegador utilizado, la verificación de mi correo ' +
  'electrónico y la huella digital (SHA-256) del documento, sirva como constancia de mi firma.';

/**
 * Aviso vigente. Reglas del texto (decisión del responsable, 2026-12-02): no promete un plazo de conservación ni de
 * eliminación (no existen), no promete confidencialidad absoluta ni que no se comparta con terceros, y describe lo que sí
 * sucede. «El correo de invitación» lleva Reply-To hacia quien envió el documento (signature-requests.service.ts, scheduler);
 * el correo con el código de verificación NO lo lleva, por eso se nombra el de invitación.
 */
const PRIVACY_NOTICE_V3 =
  '{Organización} te envió este documento para que lo firmes electrónicamente y usa Nova-AudiTech para gestionar la firma. ' +
  'Se registran tu nombre y cargo tal como los escribes, tu correo electrónico, las respuestas del formulario (si lo hay) ' +
  'y los archivos que adjuntes, la fecha y hora, la dirección IP y el navegador desde los que firmas, la verificación de ' +
  'tu correo y la huella digital (SHA-256) del documento. El código de verificación que recibes por correo se guarda ' +
  'solo como huella y se borra al usarlo o vencer. Si decides no firmar, se guarda tu decisión y el motivo que escribas. ' +
  'Todo esto sirve para dejar constancia de tu firma como evidencia del trabajo de auditoría.\n\n' +
  'Es una firma electrónica simple respaldada por esa evidencia; no es una firma electrónica certificada. ' +
  'Para que funcione intervienen terceros: el servicio de correo Resend recibe tu correo y el contenido de los mensajes ' +
  'que te enviamos, y un servicio de sello de tiempo (DigiCert o Sectigo) recibe únicamente una huella digital del ' +
  'PDF firmado —un valor calculado a partir del documento—, no el documento ni su nombre. Los datos se alojan en servicios de base de datos y servidores de la plataforma, y el equipo de ' +
  '{Organización} que gestiona este documento puede consultarlos.\n\n' +
  'Para consultar o corregir tus datos, o plantear una solicitud sobre ellos, escribe a {Organización} respondiendo ' +
  'al correo de invitación que recibiste: la respuesta llega a quien te envió el documento.';

/** Versión anterior (2026-11-30): prometía un «plazo de conservación» que el sistema no tiene. Ya no se muestra; queda como registro. */
const PRIVACY_NOTICE_V2 =
  '{Organización} utiliza Nova-AudiTech para gestionar esta firma. Para dejar constancia se registran tu nombre, ' +
  'cargo, correo electrónico, dirección IP, navegador, fecha y hora, y los archivos que adjuntes. Estos datos ' +
  'se conservan junto con el documento como evidencia del trabajo de auditoría, durante el plazo de conservación ' +
  'de {Organización}, y solo los consulta su equipo, conforme a la legislación aplicable de protección de datos personales.';

/** Versión anterior del aviso (nombre «Nova Criterio»): ya no se muestra, queda como registro de lo que vieron las firmas hechas antes del 2026-11-30. */
const PRIVACY_NOTICE_V1 =
  '{Organización} utiliza Nova Criterio para gestionar esta firma. Para dejar constancia se registran tu nombre, ' +
  'cargo, correo electrónico, dirección IP, navegador, fecha y hora, y los archivos que adjuntes. Estos datos ' +
  'se conservan junto con el documento como evidencia del trabajo de auditoría, durante el plazo de conservación ' +
  'de {Organización}, y solo los consulta su equipo, conforme a la legislación aplicable de protección de datos personales.';

const DECLINE_NOTICE_V1 =
  'Al no firmar, se informará a {Organización} tu decisión y el motivo que escribas.';

/** Sustituye {título} y {Organización}. Los valores se insertan como texto plano (el HTML lo escapa quien lo muestre). */
function fill(template: string, vars: { title?: string; organization?: string }): string {
  // Funciones de reemplazo: un valor con "$&" o "$1" se inserta literal, no como patrón de replace().
  return template
    .replace(/\{título\}/g, () => vars.title ?? '')
    .replace(/\{Organización\}/g, () => vars.organization ?? '');
}

export const renderConsentText = (title: string) => fill(CONSENT_TEXT_V1, { title });
export const renderPrivacyNotice = (organization: string) => fill(PRIVACY_NOTICE_V3, { organization });
/** El aviso v2, para reconstruir lo que vio una firma hecha entre 2026-11-30 y la puesta en marcha de v3. */
export const renderPrivacyNoticeV2 = (organization: string) => fill(PRIVACY_NOTICE_V2, { organization });
/** El aviso v1, para reconstruir lo que vio una firma anterior. */
export const renderPrivacyNoticeV1 = (organization: string) => fill(PRIVACY_NOTICE_V1, { organization });
export const renderDeclineNotice = (organization: string) => fill(DECLINE_NOTICE_V1, { organization });
