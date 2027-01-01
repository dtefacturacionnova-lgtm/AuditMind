/**
 * EmailService — envío transaccional vía Resend
 *
 * Comportamiento:
 * - Si RESEND_API_KEY no está configurada → modo "no-op" (loguea pero no envía).
 *   Permite que dev funcione sin credenciales y prod sin downtime si Resend cae.
 * - Cualquier error de envío se captura y se loguea — NO interrumpe el flujo del caller.
 * - Templates HTML con estilo consistente Nova-AudiTech.
 */
import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Resend } from 'resend';
import { BRAND, BRAND_FONT, BRAND_RADIUS_PX } from '../common/brand/brand';

export interface SendEmailInput {
  to:       string | string[];
  subject:  string;
  /** HTML completo o body que se envuelve con renderEmailLayout */
  html?:    string;
  /** Plain text fallback (opcional) */
  text?:    string;
  /** Para envoltorio automático: si se pasa, se usa renderEmailLayout */
  body?: {
    heading?:    string;
    paragraphs?: string[];
    ctaLabel?:   string;
    ctaUrl?:     string;
    footer?:     string;
  };
  /** Si se omite, usa EMAIL_FROM default */
  from?:    string;
  /** Reply-To header */
  replyTo?: string;
}

export interface SendEmailResult {
  sent:    boolean;
  emailId: string | null;
  error?:  string;
}

/** Escapa texto que viene de usuarios antes de meterlo en HTML de correo. */
export function escHtml(v: unknown): string {
  return String(v ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/** Conteos de un paquete PBC para los avisos al equipo (solo números: nunca títulos de ítems, mensajes ni nombres de archivos). */
export interface PbcNoticeCounts {
  /** Requerimientos entregados (en revisión o ya aceptados). */
  received: number;
  /** Requerimientos que cuentan para el avance (todo menos «no aplica»). */
  total: number;
  /** Requerimientos que aún esperan al auditado. */
  pending: number;
}

/** «Entregados 3 de 12.» (números enteros del servidor: se normalizan por si llegara otra cosa). */
function deliveredLine(c: PbcNoticeCounts): string {
  const n = (v: number) => (Number.isFinite(v) && v >= 0 ? Math.floor(v) : 0);
  return `Entregados <strong>${n(c.received)} de ${n(c.total)}</strong>.`;
}

@Injectable()
export class EmailService {
  private readonly logger = new Logger(EmailService.name);
  private readonly client: Resend | null;
  private readonly defaultFrom: string;
  private readonly enabled: boolean;
  private readonly appUrl:  string;

  constructor(private readonly config: ConfigService) {
    const apiKey = this.config.get<string>('RESEND_API_KEY');
    this.defaultFrom = this.config.get<string>('EMAIL_FROM', 'Nova-AudiTech <onboarding@resend.dev>');
    // WEB_URL no existe en el env de producción (solo APP_URL, que sí define ecosystem.config.cjs):
    // sin este fallback los links de los correos (CTA) saldrían como http://localhost:3000/...
    this.appUrl      = (this.config.get<string>('WEB_URL')
      ?? this.config.get<string>('APP_URL')
      ?? 'http://localhost:3000').replace(/\/+$/, '');
    this.enabled     = !!apiKey;

    if (this.enabled) {
      this.client = new Resend(apiKey);
      this.logger.log(`[Email] Resend client initialized (from: ${this.defaultFrom})`);
    } else {
      this.client = null;
      this.logger.warn('[Email] RESEND_API_KEY not set — emails will be logged but NOT sent');
    }
  }

  // ─── Public API ──────────────────────────────────────────────────────────

  async send(input: SendEmailInput): Promise<SendEmailResult> {
    const html = input.html ?? this.renderEmailLayout(input.body ?? {});
    const to = Array.isArray(input.to) ? input.to : [input.to];

    // No-op mode (no API key configured)
    if (!this.enabled || !this.client) {
      this.logger.log(`[Email::DRY-RUN] To: ${to.join(', ')} | Subject: "${input.subject}"`);
      return { sent: false, emailId: null, error: 'RESEND_API_KEY not configured' };
    }

    try {
      const res = await this.client.emails.send({
        from:     input.from    ?? this.defaultFrom,
        to,
        subject:  input.subject.replace(/[\r\n]+/g, ' '),
        html,
        text:     input.text,
        replyTo:  input.replyTo,
      });

      if (res.error) {
        this.logger.error(`[Email] Resend error: ${res.error.message}`);
        return { sent: false, emailId: null, error: res.error.message };
      }

      this.logger.log(`[Email] Sent to ${to.join(', ')}: "${input.subject}" (id=${res.data?.id})`);
      return { sent: true, emailId: res.data?.id ?? null };
    } catch (err) {
      const msg = (err as Error).message ?? 'Unknown error';
      this.logger.error(`[Email] Send failed: ${msg}`);
      return { sent: false, emailId: null, error: msg };
    }
  }

  // ─── Layout HTML ─────────────────────────────────────────────────────────

  /** Default email layout — Nova-AudiTech branded */
  renderEmailLayout(opts: {
    heading?:    string;
    paragraphs?: string[];
    ctaLabel?:   string;
    ctaUrl?:     string;
    footer?:     string;
  }): string {
    const heading = escHtml(opts.heading ?? '');
    const paragraphs = opts.paragraphs ?? [];
    const footer = escHtml(opts.footer ?? 'Nova-AudiTech');

    const ctaOk = !!opts.ctaLabel && !!opts.ctaUrl && /^https?:\/\//i.test(opts.ctaUrl);
    const ctaBlock = ctaOk ? `
      <tr>
        <td align="center" style="padding: 24px 0 8px 0;">
          <a href="${escHtml(opts.ctaUrl)}" target="_blank"
             style="display: inline-block; background: ${BRAND.accent}; color: ${BRAND.onAccent};
                    padding: 12px 28px; border-radius: ${BRAND_RADIUS_PX}px; text-decoration: none;
                    font-weight: 600; font-size: 14px;">
            ${escHtml(opts.ctaLabel)}
          </a>
        </td>
      </tr>` : '';

    const paragraphsHtml = paragraphs.map(p =>
      `<p style="margin: 0 0 14px 0; color: ${BRAND.text}; font-size: 14px; line-height: 1.6;">${p}</p>`
    ).join('\n');

    // Identidad «Cuaderno contable»: papel hueso, tarjeta blanca con regla fina, cabecera con doble raya y esquinas de 2 px. Los correos no cargan
    // fuentes web, así que la familia de la marca va con alternativas del sistema.
    return `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${heading}</title>
</head>
<body style="margin: 0; padding: 0; background-color: ${BRAND.bg}; font-family: ${BRAND_FONT.body};">
  <table cellpadding="0" cellspacing="0" border="0" width="100%" style="background-color: ${BRAND.bg}; padding: 32px 16px;">
    <tr>
      <td align="center">
        <table cellpadding="0" cellspacing="0" border="0" width="560"
               style="background-color: ${BRAND.panel}; border: 1px solid ${BRAND.line}; border-radius: ${BRAND_RADIUS_PX}px; overflow: hidden;">
          <!-- Header -->
          <tr>
            <td style="background-color: #0A2630; padding: 22px 32px 16px 32px; border-bottom: 3px double ${BRAND.text};">
              <table cellpadding="0" cellspacing="0" border="0" width="100%">
                <tr>
                  <td>
                    <!-- Logo oficial a todo color. Su texto es hueso, así que va sobre la banda petróleo #0A2630 del manual (igual que en la web en tema claro). Los correos no admiten SVG: es un PNG derivado del oficial, servido por la web. -->
                    <img src="${this.appUrl}/brand/email/horizontal-color-email.png" width="210" height="22" alt="Nova-AudiTech" style="display: block; border: 0; height: 22px; width: 210px;">
                  </td>
                  <td align="right" style="color: #D9B860; font-size: 11px; font-weight: 600; text-transform: uppercase; letter-spacing: 1px;">
                    Notificación
                  </td>
                </tr>
              </table>
            </td>
          </tr>
          <!-- Body -->
          <tr>
            <td style="padding: 32px;">
              ${heading ? `<h1 style="margin: 0 0 16px 0; color: ${BRAND.text}; font-family: ${BRAND_FONT.display}; font-size: 20px; font-weight: 600; line-height: 1.3;">${heading}</h1>` : ''}
              ${paragraphsHtml}
            </td>
          </tr>
          ${ctaBlock}
          <!-- Footer -->
          <tr>
            <td style="background-color: ${BRAND.bg}; padding: 20px 32px; border-top: 1px solid ${BRAND.line};">
              <p style="margin: 0; color: ${BRAND.muted}; font-size: 11px; line-height: 1.5;">
                ${footer}
              </p>
              <p style="margin: 6px 0 0 0; color: ${BRAND.muted}; font-size: 10px;">
                Este mensaje fue enviado automáticamente. Si recibiste este correo por error, simplemente ignóralo.
              </p>
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;
  }

  // ─── High-level helpers para casos comunes ───────────────────────────────

  /** Notificación de hallazgo asignado a un responsable */
  async sendFindingAssigned(to: string, params: {
    findingTitle: string;
    severity:     string;
    auditTitle:   string;
    dueDate?:     string;
    findingId:    string;
  }) {
    return this.send({
      to,
      subject: `🎯 Hallazgo asignado: ${escHtml(params.findingTitle)}`,
      body: {
        heading: 'Se te asignó un hallazgo nuevo',
        paragraphs: [
          `Has sido designado/a como responsable de remediar un hallazgo en la auditoría <strong>${escHtml(params.auditTitle)}</strong>.`,
          `<strong>Hallazgo:</strong> ${escHtml(params.findingTitle)}<br/><strong>Severidad:</strong> ${escHtml(params.severity)}${params.dueDate ? `<br/><strong>Fecha límite:</strong> ${escHtml(params.dueDate)}` : ''}`,
        ],
        ctaLabel: 'Ver hallazgo',
        ctaUrl:   `${this.appUrl}/dashboard/findings/${params.findingId}`,
      },
    });
  }

  /** Invitación al portal PBC para un auditado externo */
  async sendPbcInvite(to: string, params: {
    auditeeName:   string;
    auditTitle:    string;
    requestCount:  number;
    portalUrl:     string;
  }) {
    // F2: `requestCount` = requerimientos (ítems) que esperan al auditado. 0 = paquete aún sin ítems: no se promete una cantidad.
    const n = params.requestCount;
    return this.send({
      to,
      subject: n > 0
        ? `📋 ${params.auditTitle}: ${n} ${n === 1 ? 'requerimiento' : 'requerimientos'} de información`
        : `📋 ${params.auditTitle}: solicitud de información`,
      body: {
        heading: `Hola ${params.auditeeName}`,
        paragraphs: [
          n > 0
            ? `Tienes <strong>${n} ${n === 1 ? 'requerimiento de información pendiente' : 'requerimientos de información pendientes'}</strong> en la auditoría <strong>${escHtml(params.auditTitle)}</strong>.`
            : `El equipo auditor te compartió un portal de solicitudes de información en la auditoría <strong>${escHtml(params.auditTitle)}</strong>.`,
          `Por favor accede al portal PBC para revisar las solicitudes y cargar los soportes correspondientes. El portal es seguro y no requiere registro adicional: antes de entrar te pediremos un código de verificación que enviaremos a este mismo correo.`,
        ],
        ctaLabel: 'Abrir portal',
        ctaUrl:   params.portalUrl,
      },
    });
  }

  /** Notificación de papel listo para sign-off (revisor) */
  async sendPaperReadyForReview(to: string, params: {
    paperCode:  string;
    paperTitle: string;
    auditTitle: string;
    preparedBy: string;
    paperId:    string;
  }) {
    return this.send({
      to,
      subject: `✍ Papel listo para revisión: ${escHtml(params.paperCode)}`,
      body: {
        heading: 'Papel de trabajo enviado a revisión',
        paragraphs: [
          `<strong>${escHtml(params.preparedBy)}</strong> envió a revisión el papel <strong>${escHtml(params.paperCode)} — ${escHtml(params.paperTitle)}</strong> de la auditoría <strong>${escHtml(params.auditTitle)}</strong>.`,
          'Revisa el contenido, deja comentarios donde corresponda, y firma para aprobar.',
        ],
        ctaLabel: 'Revisar papel',
        ctaUrl:   `${this.appUrl}/dashboard/working-papers/${params.paperId}`,
      },
    });
  }

  /** Aviso de vencimiento de la prueba o la licencia (texto plano: aquí se escapa; nunca llega HTML ajeno al correo). */
  async sendSubscriptionNotice(to: string, params: { subject: string; heading: string; paragraphs: string[] }) {
    return this.send({
      to,
      subject: params.subject,
      body: {
        heading: params.heading,
        paragraphs: params.paragraphs.map((p) => escHtml(p)),
        ctaLabel: 'Ver mi plan',
        ctaUrl: `${this.appUrl}/dashboard/billing`,
      },
    });
  }

  /** Alerta de Finding generado automáticamente (Benford / COSO / Pruebas IA) */
  async sendAutoFindingAlert(to: string, params: {
    findingTitle: string;
    severity:     string;
    source:       string; // "Análisis Benford" | "Evaluación COSO" | etc.
    auditTitle:   string;
    findingId:    string;
  }) {
    return this.send({
      to,
      subject: `⚠ Hallazgo automático detectado: ${params.findingTitle}`,
      body: {
        heading: 'Pruebas IA detectaron un hallazgo potencial',
        paragraphs: [
          `<strong>Fuente:</strong> ${escHtml(params.source)}<br/><strong>Auditoría:</strong> ${escHtml(params.auditTitle)}<br/><strong>Severidad:</strong> ${escHtml(params.severity)}`,
          `Se ha creado un borrador de hallazgo automáticamente. Por favor revisa, ajusta la narrativa y aprueba para incluirlo en el informe.`,
        ],
        ctaLabel: 'Revisar hallazgo',
        ctaUrl:   `${this.appUrl}/dashboard/findings/${params.findingId}`,
      },
    });
  }

  /** Confirmación externa (NIA 505) enviada al confirmante */
  async sendConfirmationRequest(to: string, params: {
    auditTitle:    string;
    auditedEntity: string;
    confirmType:   string;
    deadline:      string;
    confirmUrl:    string;
  }) {
    return this.send({
      to,
      subject: `🔐 Solicitud de confirmación: ${escHtml(params.auditedEntity)}`,
      body: {
        heading: 'Solicitud de Confirmación Externa (NIA 505)',
        paragraphs: [
          `En el marco de la auditoría de <strong>${escHtml(params.auditedEntity)}</strong>, solicitamos su confirmación sobre <strong>${escHtml(params.confirmType)}</strong>.`,
          `Por favor acceda al enlace seguro y registre su respuesta antes del <strong>${escHtml(params.deadline)}</strong>.`,
          'Esta solicitud cumple con la Norma Internacional de Auditoría 505 sobre Confirmaciones Externas.',
        ],
        ctaLabel: 'Responder confirmación',
        ctaUrl:   params.confirmUrl,
      },
    });
  }

  // ─── Firma electrónica simple por enlace (docs/firma-externa-por-enlace.md §13) ─
  // Todo valor que viene de un usuario o de un tercero se escapa con escHtml. El token va en el
  // FRAGMENTO de la URL (#), nunca en la ruta ni en la query: no llega a logs ni a cabeceras Referer.

  /** Enlace de firma. El token en claro solo existe en el correo y en esta URL. */
  signUrl(token: string): string { return `${this.appUrl}/firmar#${token}`; }
  /** Enlace del portal PBC del auditado. Igual que la firma: el token va en el FRAGMENTO (#), nunca en la ruta. */
  portalUrl(token: string): string { return `${this.appUrl}/portal#${token}`; }
  /** Página pública de verificación de un documento firmado. */
  verifyUrl(): string { return `${this.appUrl}/verificar`; }
  panelUrl(path: string): string { return `${this.appUrl}${path.startsWith('/') ? path : `/${path}`}`; }

  private signatureInvitation(
    to: string,
    p: { orgName: string; documentLabel: string; title: string; senderName: string; deadline: string; token: string; replyTo?: string },
    reminder: boolean,
  ) {
    return this.send({
      to,
      replyTo: p.replyTo,
      subject: `${reminder ? 'Recordatorio: firma pendiente' : 'Firma pendiente'}: ${p.title}`,
      body: {
        heading: reminder ? 'Te recordamos que tienes un documento por firmar' : 'Tienes un documento para firmar',
        paragraphs: [
          `<strong>${escHtml(p.orgName)}</strong> te envió el documento «${escHtml(p.title)}» (${escHtml(p.documentLabel)}) para tu firma electrónica.`,
          `Enviado por: ${escHtml(p.senderName)}<br/>Fecha límite: <strong>${escHtml(p.deadline)}</strong>`,
          'Por seguridad, antes de ver el documento te pediremos un código de verificación que enviaremos a este mismo correo. El enlace es personal: no lo compartas.',
        ],
        ctaLabel: 'Revisar y firmar',
        ctaUrl: this.signUrl(p.token),
      },
    });
  }

  /** Invitación a firmar. */
  sendSignatureRequest(
    to: string,
    p: { orgName: string; documentLabel: string; title: string; senderName: string; deadline: string; token: string; replyTo?: string },
  ) {
    return this.signatureInvitation(to, p, false);
  }

  /** Recordatorio (3 días antes del vencimiento): mismo enlace, no se rota el token. */
  sendSignatureReminder(
    to: string,
    p: { orgName: string; documentLabel: string; title: string; senderName: string; deadline: string; token: string; replyTo?: string },
  ) {
    return this.signatureInvitation(to, p, true);
  }

  /** Código de verificación. El código va en el cuerpo, NUNCA en el asunto. */
  sendSignatureOtp(to: string, p: { orgName: string; code: string }) {
    return this.send({
      to,
      subject: 'Tu código de verificación de Nova-AudiTech',
      body: {
        heading: 'Tu código de verificación',
        paragraphs: [
          `Usa este código para continuar con la firma del documento de <strong>${escHtml(p.orgName)}</strong>:`,
          `<span style="display:inline-block;font-size:30px;font-weight:700;letter-spacing:8px;color:${BRAND.text};font-family:${BRAND_FONT.mono};">${escHtml(p.code)}</span>`,
          'El código vence en 10 minutos. Si no lo pediste, ignora este correo: sin el código nadie puede ver ni firmar el documento.',
        ],
      },
    });
  }

  /** Constancia para el firmante cuando su firma quedó registrada. */
  sendSignatureCompleted(to: string, p: { orgName: string; title: string; verificationCode: string; signedAt: string }) {
    return this.send({
      to,
      subject: `Tu firma quedó registrada: ${p.title}`,
      body: {
        heading: 'Tu firma quedó registrada',
        paragraphs: [
          `Firmaste «${escHtml(p.title)}» de <strong>${escHtml(p.orgName)}</strong> el ${escHtml(p.signedAt)}.`,
          `Código de verificación del documento:<br/><span style="font-size:20px;font-weight:700;letter-spacing:2px;color:${BRAND.text};font-family:${BRAND_FONT.mono};">${escHtml(p.verificationCode)}</span>`,
          'Puedes descargar una copia firmada desde el mismo enlace que recibiste, durante los próximos 30 días (se te pedirá un código de verificación). Cualquier persona puede comprobar la autenticidad del documento con el código de arriba.',
        ],
        ctaLabel: 'Verificar documento',
        ctaUrl: this.verifyUrl(),
      },
    });
  }

  /** Aviso al equipo cuando el firmante firma o rechaza. */
  sendSignatureOutcome(
    to: string,
    p: { title: string; signerName: string; signerEmail: string; outcome: 'SIGNED' | 'DECLINED'; reason?: string; panelPath: string },
  ) {
    const signed = p.outcome === 'SIGNED';
    return this.send({
      to,
      subject: `${signed ? 'Firma recibida' : 'Firma rechazada'}: ${p.title}`,
      body: {
        heading: signed ? 'Se recibió una firma' : 'El firmante rechazó firmar',
        paragraphs: [
          `<strong>${escHtml(p.signerName)}</strong> (${escHtml(p.signerEmail)}) ${signed ? 'firmó' : 'no firmó'} «${escHtml(p.title)}».`,
          ...(!signed && p.reason ? [`<strong>Motivo:</strong> ${escHtml(p.reason)}`] : []),
          ...(signed ? ['El documento se está sellando; en unos minutos tendrás la copia firmada disponible.'] : []),
        ],
        ctaLabel: 'Ver en Nova-AudiTech',
        ctaUrl: this.panelUrl(p.panelPath),
      },
    });
  }

  /** El sellado falló tras todos los reintentos. */
  sendSignatureSealFailed(to: string, p: { title: string; panelPath: string }) {
    return this.send({
      to,
      subject: `Acción requerida: sellado pendiente de «${p.title}»`,
      body: {
        heading: 'No se pudo sellar el documento firmado',
        paragraphs: [
          `La firma de «${escHtml(p.title)}» quedó registrada, pero no se pudo generar el PDF sellado después de varios intentos.`,
          'Abre el documento en Nova-AudiTech y usa «Reintentar sellado». Si el problema persiste, avisa al administrador.',
        ],
        ctaLabel: 'Abrir en Nova-AudiTech',
        ctaUrl: this.panelUrl(p.panelPath),
      },
    });
  }

  /** El PDF original cambió después de enviarse: la firma se detuvo. */
  sendSignatureIntegrityAlert(to: string, p: { title: string; panelPath: string }) {
    return this.send({
      to,
      subject: `Alerta de integridad: «${p.title}»`,
      body: {
        heading: 'El documento no pudo verificarse',
        paragraphs: [
          `Alguien intentó firmar «${escHtml(p.title)}», pero la huella del PDF guardado no coincide con la que se calculó al enviarlo, así que la firma no se aceptó.`,
          'Revisa el documento y la bitácora en Nova-AudiTech; revoca la solicitud y envía una nueva.',
        ],
        ctaLabel: 'Abrir en Nova-AudiTech',
        ctaUrl: this.panelUrl(p.panelPath),
      },
    });
  }

  /** El enlace quedó bloqueado por demasiados códigos incorrectos (posible intento de adivinarlo). */
  sendSignatureLockedAlert(to: string, p: { title: string; signerEmail: string; panelPath: string }) {
    return this.send({
      to,
      subject: `Enlace de firma bloqueado: «${p.title}»`,
      body: {
        heading: 'El enlace de firma se bloqueó',
        paragraphs: [
          `El enlace que enviaste a ${escHtml(p.signerEmail)} para firmar «${escHtml(p.title)}» recibió demasiados códigos de verificación incorrectos y quedó bloqueado.`,
          'Puede ser un error de la persona o un intento de adivinar el código. Confirma con ella antes de usar «Reenviar», que genera un enlace nuevo.',
        ],
        ctaLabel: 'Abrir en Nova-AudiTech',
        ctaUrl: this.panelUrl(p.panelPath),
      },
    });
  }

  /**
   * Código de 6 dígitos para entrar al portal PBC del auditado (docs/portal-pbc-codigo-por-correo.md). El asunto NO
   * lleva el código: se ve en la bandeja y en las notificaciones del teléfono sin abrir el correo.
   */
  sendPbcPortalOtp(to: string, p: { orgName: string; code: string }) {
    return this.send({
      to,
      subject: 'Tu código para entrar al portal de solicitudes de Nova-AudiTech',
      body: {
        heading: 'Tu código de verificación',
        paragraphs: [
          `Usa este código para abrir las solicitudes de documentos de <strong>${escHtml(p.orgName)}</strong>:`,
          `<span style="display:inline-block;font-size:30px;font-weight:700;letter-spacing:8px;color:${BRAND.text};font-family:${BRAND_FONT.mono};">${escHtml(p.code)}</span>`,
          'El código vence en 10 minutos. Si no lo pediste, ignora este correo: sin el código nadie puede ver ni responder la solicitud.',
        ],
      },
    });
  }

  /** Aviso al equipo cuando el portal PBC de una solicitud queda inservible por demasiados códigos incorrectos. */
  sendPbcPortalLockedAlert(to: string, p: { title: string; requestedToEmail: string; panelPath: string }) {
    return this.send({
      to,
      subject: `Portal de solicitud bloqueado: «${p.title}»`,
      body: {
        heading: 'El portal de la solicitud se bloqueó',
        paragraphs: [
          `El enlace que enviaste a ${escHtml(p.requestedToEmail)} para responder «${escHtml(p.title)}» recibió demasiados códigos de verificación incorrectos y quedó inservible.`,
          'Puede ser un error de la persona o un intento de adivinar el código. Confirma con ella antes de usar «Regenerar enlace», que crea un enlace nuevo.',
        ],
        ctaLabel: 'Abrir en Nova-AudiTech',
        ctaUrl: this.panelUrl(p.panelPath),
      },
    });
  }

  /**
   * Aviso al equipo: el auditado escribió o entregó en el portal PBC. Sin el contenido del mensaje ni nombres de archivos ni títulos de ítems.
   * F2: con `counts` agrega «Entregados 3 de 12» (solo números del paquete: lo entregado y lo que cuenta para el avance).
   */
  sendPbcTeamNotice(to: string, p: { title: string; who: string; action: string; panelPath: string; counts?: PbcNoticeCounts }) {
    return this.send({
      to,
      subject: `Novedad en el portal PBC: «${p.title}»`,
      body: {
        heading: 'Hay novedad en una solicitud PBC',
        paragraphs: [
          `${escHtml(p.who)} ${escHtml(p.action)} la solicitud «${escHtml(p.title)}».`,
          ...(p.counts ? [deliveredLine(p.counts)] : []),
          'Por seguridad, el detalle no viaja en el correo: ábrelo en Nova-AudiTech.',
        ],
        ctaLabel: 'Abrir la solicitud',
        ctaUrl: this.panelUrl(p.panelPath),
      },
    });
  }

  /**
   * Aviso al equipo (F2): el auditado pulsó «Terminé este paquete». La nota que escribió NO viaja en el correo (es contenido), solo cuántos requerimientos
   * siguen pendientes según el sistema.
   */
  sendPbcTeamDone(to: string, p: { title: string; who: string; panelPath: string; counts?: PbcNoticeCounts }) {
    return this.send({
      to,
      subject: `El cliente indicó que terminó: «${p.title}»`,
      body: {
        heading: 'El auditado terminó su entrega',
        paragraphs: [
          `${escHtml(p.who)} indicó que terminó de entregar lo de «${escHtml(p.title)}».`,
          ...(p.counts ? [deliveredLine(p.counts), ...(p.counts.pending > 0 ? [`Aún quedan <strong>${p.counts.pending}</strong> ${p.counts.pending === 1 ? 'requerimiento pendiente' : 'requerimientos pendientes'}: el auditado dejó una nota en el portal.`] : [])] : []),
          'Revisa lo entregado y acepta, pide ajustes o marca como «no aplica» cada requerimiento. Por seguridad, el detalle no viaja en el correo: ábrelo en Nova-AudiTech.',
        ],
        ctaLabel: 'Abrir la solicitud',
        ctaUrl: this.panelUrl(p.panelPath),
      },
    });
  }

  /** Aviso al auditado: el equipo auditor respondió o rechazó. Solo dice que hay novedad; el contenido se ve dentro del portal, tras el código. */
  sendPbcClientNotice(to: string, p: { orgName: string; title: string; kind: 'RESPONSE' | 'REJECTED'; portalUrl: string; replyTo?: string; rejectedCount?: number }) {
    const rejected = p.kind === 'REJECTED';
    // F2: un solo correo por acción aunque el rechazo sea de varios requerimientos. Con el conteo dice cuántos; sin él, «algunos».
    const n = p.rejectedCount;
    const heading = n === 1 ? 'Un requerimiento necesita ajustes' : n && n > 1 ? `${n} requerimientos necesitan ajustes` : 'Algunos requerimientos necesitan ajustes';
    return this.send({
      to,
      replyTo: p.replyTo,
      subject: `${rejected ? 'Algunos requerimientos necesitan ajustes' : 'Tienes una respuesta'}: ${p.title}`,
      body: {
        heading: rejected ? heading : 'Tienes una respuesta del equipo auditor',
        paragraphs: [
          `<strong>${escHtml(p.orgName)}</strong> ${rejected ? 'revisó tu entrega de «' + escHtml(p.title) + '» y no ha aceptado todavía lo que se indica en el portal. Ábrelo para ver el motivo de cada uno, corrige lo indicado, adjunta lo que falte y vuelve a entregarlo' : 'te respondió sobre «' + escHtml(p.title) + '»'}.`,
          'Por seguridad, el detalle no viaja en el correo: ábrelo en el portal. Antes de verlo te pediremos un código de verificación que enviaremos a este mismo correo. El enlace es personal: no lo compartas.',
        ],
        ctaLabel: 'Abrir el portal',
        ctaUrl: p.portalUrl,
      },
    });
  }

  /** Recordatorio de vencimiento (7, 3 y 0 días antes y 3 después). Mismo enlace de la solicitud; no se rota el token. */
  sendPbcReminder(to: string, p: { orgName: string; title: string; when: string; overdue: boolean; portalUrl: string; replyTo?: string; pendingCount?: number; overdueCount?: number }) {
    // F2: un recordatorio por PAQUETE. `when` se refiere a la fecha más próxima de lo que falta. Con 2 o más pendientes se dice cuántos; con uno (o sin dato)
    // el texto es el de siempre.
    const many = (p.pendingCount ?? 0) > 1;
    return this.send({
      to,
      replyTo: p.replyTo,
      subject: `${p.overdue ? 'Solicitud vencida' : 'Recordatorio'}: ${p.title}${many ? ` (${p.pendingCount} pendientes)` : ''}`,
      body: {
        heading: many
          ? (p.overdue ? 'Tienes requerimientos de información vencidos' : `Tienes ${p.pendingCount} requerimientos de información pendientes`)
          : (p.overdue ? 'Tienes una solicitud de información vencida' : 'Te recordamos una solicitud de información pendiente'),
        paragraphs: [
          many
            ? `<strong>${escHtml(p.orgName)}</strong> espera tu respuesta en «${escHtml(p.title)}»: tienes <strong>${p.pendingCount} requerimientos pendientes</strong>${p.overdueCount ? ` (${p.overdueCount === 1 ? '1 ya venció' : `${p.overdueCount} ya vencieron`}); el siguiente` : ' y el más próximo'} <strong>${escHtml(p.when)}</strong>.`
            : `<strong>${escHtml(p.orgName)}</strong> espera tu respuesta a «${escHtml(p.title)}», que <strong>${escHtml(p.when)}</strong>.`,
          'Por seguridad, antes de entrar te pediremos un código de verificación que enviaremos a este mismo correo. El enlace es personal: no lo compartas. Si ya la entregaste, ignora este mensaje.',
        ],
        ctaLabel: 'Abrir el portal',
        ctaUrl: p.portalUrl,
      },
    });
  }

  /** Email de prueba — útil para verificar configuración */
  async sendTestEmail(to: string) {
    return this.send({
      to,
      subject: '✅ Test de email Nova-AudiTech',
      body: {
        heading: 'Tu configuración Resend funciona',
        paragraphs: [
          'Este es un email de prueba enviado desde Nova-AudiTech.',
          `Si lo recibiste, tu integración con Resend está correctamente configurada.`,
        ],
      },
    });
  }
}
