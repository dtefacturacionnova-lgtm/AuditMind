# Plantillas de correo de Supabase Auth — nombre Nova-AudiTech (identidad visual de fase 3)

> **Actualizado 2026-12-01 (hay que volver a pegar las cuatro plantillas en Supabase):** el nombre se escribe **Nova-AudiTech** (con guion; la versión anterior que pegaste decía «Nova AudiTech») y el pie de cada correo dice solo «Nova-AudiTech», sin «· Plataforma de Auditoría Inteligente». Solo cambió el TEXTO; los colores, la tipografía y la estructura son los de antes y se rehacen cuando llegue la identidad de imagen nueva.

Supabase envía los correos de **invitación, recuperar contraseña, confirmar correo y enlace de acceso** con sus propias plantillas, que **no viven en el código**: se pegan en el panel de Supabase.
Estas plantillas usan la misma identidad que los correos de la API (`apps/api/src/common/brand/brand.ts`): papel hueso, tarjeta blanca, cabecera con doble raya, botón ocre de 2 px y fuentes del sistema como alternativa.

**Cómo aplicarlas** (lo hace el usuario; yo no tengo acceso al panel): Supabase → Authentication → Emails (Email Templates) → elegir la plantilla → pegar el asunto y el HTML → Save.
La variable `{{ .ConfirmationURL }}` es de Supabase: no cambiarla. **No cambia ninguna lógica**: solo el aspecto del mensaje.

| Plantilla de Supabase | Asunto sugerido |
|---|---|
| Invite user | Te invitaron a Nova-AudiTech |
| Reset password | Restablece tu contraseña de Nova-AudiTech |
| Confirm signup | Confirma tu correo en Nova-AudiTech |
| Magic link | Tu enlace de acceso a Nova-AudiTech |

El **remitente** de estos cuatro correos (el nombre que se ve en «De») NO está en estas plantillas: se configura en Supabase → Authentication → SMTP Settings → «Sender name»; ahí conviene poner **Nova-AudiTech**. El de los correos de la API (códigos del portal, firma, recordatorios) sale de `EMAIL_FROM` en el `.env` del servidor y hoy sigue siendo `"Nova AudiTech <notificaciones@auditoria.ianovatechsystems.com>"` (sin guion; se dejó así a pedido del usuario el 2026-11-30).

## Invite user (invitación)

```html
<!DOCTYPE html>
<html>
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1.0"><title>Te invitaron a Nova-AudiTech</title></head>
<body style="margin: 0; padding: 0; background-color: #F6F3EC; font-family: Inter, 'Segoe UI', Helvetica, Arial, sans-serif;">
  <table cellpadding="0" cellspacing="0" border="0" width="100%" style="background-color: #F6F3EC; padding: 32px 16px;">
    <tr><td align="center">
      <table cellpadding="0" cellspacing="0" border="0" width="560" style="background-color: #FFFFFF; border: 1px solid #D8D2C2; border-radius: 2px;">
        <tr><td style="padding: 22px 32px 16px 32px; border-bottom: 3px double #0B0E14;">
          <table cellpadding="0" cellspacing="0" border="0" width="100%"><tr>
            <td style="color: #0B0E14; font-family: 'Space Grotesk', 'Segoe UI', Helvetica, Arial, sans-serif; font-size: 18px; font-weight: 600;">Nova-AudiTech</td>
            <td align="right" style="color: #8A6A1F; font-size: 11px; font-weight: 600; text-transform: uppercase; letter-spacing: 1px;">Notificación</td>
          </tr></table>
        </td></tr>
        <tr><td style="padding: 32px;">
          <h1 style="margin: 0 0 16px 0; color: #0B0E14; font-family: 'Space Grotesk', 'Segoe UI', Helvetica, Arial, sans-serif; font-size: 20px; font-weight: 600; line-height: 1.3;">Te invitaron a Nova-AudiTech</h1>
          <p style="margin: 0 0 14px 0; color: #0B0E14; font-size: 14px; line-height: 1.6;">Te invitaron a unirte a una organización en Nova-AudiTech. Crea tu contraseña para entrar.</p>
        </td></tr>
        <tr><td align="center" style="padding: 0 0 24px 0;">
          <a href="{{ .ConfirmationURL }}" target="_blank" style="display: inline-block; background: #8A6A1F; color: #FFFFFF; padding: 12px 28px; border-radius: 2px; text-decoration: none; font-weight: 600; font-size: 14px;">Crear mi contraseña</a>
        </td></tr>
        <tr><td style="background-color: #F6F3EC; padding: 20px 32px; border-top: 1px solid #D8D2C2;">
          <p style="margin: 0; color: #5A5F66; font-size: 11px; line-height: 1.5;">Nova-AudiTech</p>
          <p style="margin: 6px 0 0 0; color: #5A5F66; font-size: 10px;">Este mensaje fue enviado automáticamente. Si recibiste este correo por error, simplemente ignóralo.</p>
        </td></tr>
      </table>
    </td></tr>
  </table>
</body>
</html>
```

## Reset password (recuperar contraseña)

```html
<!DOCTYPE html>
<html>
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1.0"><title>Restablece tu contraseña</title></head>
<body style="margin: 0; padding: 0; background-color: #F6F3EC; font-family: Inter, 'Segoe UI', Helvetica, Arial, sans-serif;">
  <table cellpadding="0" cellspacing="0" border="0" width="100%" style="background-color: #F6F3EC; padding: 32px 16px;">
    <tr><td align="center">
      <table cellpadding="0" cellspacing="0" border="0" width="560" style="background-color: #FFFFFF; border: 1px solid #D8D2C2; border-radius: 2px;">
        <tr><td style="padding: 22px 32px 16px 32px; border-bottom: 3px double #0B0E14;">
          <table cellpadding="0" cellspacing="0" border="0" width="100%"><tr>
            <td style="color: #0B0E14; font-family: 'Space Grotesk', 'Segoe UI', Helvetica, Arial, sans-serif; font-size: 18px; font-weight: 600;">Nova-AudiTech</td>
            <td align="right" style="color: #8A6A1F; font-size: 11px; font-weight: 600; text-transform: uppercase; letter-spacing: 1px;">Notificación</td>
          </tr></table>
        </td></tr>
        <tr><td style="padding: 32px;">
          <h1 style="margin: 0 0 16px 0; color: #0B0E14; font-family: 'Space Grotesk', 'Segoe UI', Helvetica, Arial, sans-serif; font-size: 20px; font-weight: 600; line-height: 1.3;">Restablece tu contraseña</h1>
          <p style="margin: 0 0 14px 0; color: #0B0E14; font-size: 14px; line-height: 1.6;">Recibimos una solicitud para restablecer la contraseña de tu cuenta. Si no fuiste tú, ignora este mensaje.</p>
        </td></tr>
        <tr><td align="center" style="padding: 0 0 24px 0;">
          <a href="{{ .ConfirmationURL }}" target="_blank" style="display: inline-block; background: #8A6A1F; color: #FFFFFF; padding: 12px 28px; border-radius: 2px; text-decoration: none; font-weight: 600; font-size: 14px;">Restablecer contraseña</a>
        </td></tr>
        <tr><td style="background-color: #F6F3EC; padding: 20px 32px; border-top: 1px solid #D8D2C2;">
          <p style="margin: 0; color: #5A5F66; font-size: 11px; line-height: 1.5;">Nova-AudiTech</p>
          <p style="margin: 6px 0 0 0; color: #5A5F66; font-size: 10px;">Este mensaje fue enviado automáticamente. Si recibiste este correo por error, simplemente ignóralo.</p>
        </td></tr>
      </table>
    </td></tr>
  </table>
</body>
</html>
```

## Confirm signup (confirmar correo)

```html
<!DOCTYPE html>
<html>
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1.0"><title>Confirma tu correo</title></head>
<body style="margin: 0; padding: 0; background-color: #F6F3EC; font-family: Inter, 'Segoe UI', Helvetica, Arial, sans-serif;">
  <table cellpadding="0" cellspacing="0" border="0" width="100%" style="background-color: #F6F3EC; padding: 32px 16px;">
    <tr><td align="center">
      <table cellpadding="0" cellspacing="0" border="0" width="560" style="background-color: #FFFFFF; border: 1px solid #D8D2C2; border-radius: 2px;">
        <tr><td style="padding: 22px 32px 16px 32px; border-bottom: 3px double #0B0E14;">
          <table cellpadding="0" cellspacing="0" border="0" width="100%"><tr>
            <td style="color: #0B0E14; font-family: 'Space Grotesk', 'Segoe UI', Helvetica, Arial, sans-serif; font-size: 18px; font-weight: 600;">Nova-AudiTech</td>
            <td align="right" style="color: #8A6A1F; font-size: 11px; font-weight: 600; text-transform: uppercase; letter-spacing: 1px;">Notificación</td>
          </tr></table>
        </td></tr>
        <tr><td style="padding: 32px;">
          <h1 style="margin: 0 0 16px 0; color: #0B0E14; font-family: 'Space Grotesk', 'Segoe UI', Helvetica, Arial, sans-serif; font-size: 20px; font-weight: 600; line-height: 1.3;">Confirma tu correo</h1>
          <p style="margin: 0 0 14px 0; color: #0B0E14; font-size: 14px; line-height: 1.6;">Confirma tu correo electrónico para activar tu cuenta de Nova-AudiTech.</p>
        </td></tr>
        <tr><td align="center" style="padding: 0 0 24px 0;">
          <a href="{{ .ConfirmationURL }}" target="_blank" style="display: inline-block; background: #8A6A1F; color: #FFFFFF; padding: 12px 28px; border-radius: 2px; text-decoration: none; font-weight: 600; font-size: 14px;">Confirmar correo</a>
        </td></tr>
        <tr><td style="background-color: #F6F3EC; padding: 20px 32px; border-top: 1px solid #D8D2C2;">
          <p style="margin: 0; color: #5A5F66; font-size: 11px; line-height: 1.5;">Nova-AudiTech</p>
          <p style="margin: 6px 0 0 0; color: #5A5F66; font-size: 10px;">Este mensaje fue enviado automáticamente. Si recibiste este correo por error, simplemente ignóralo.</p>
        </td></tr>
      </table>
    </td></tr>
  </table>
</body>
</html>
```

## Magic link (enlace de acceso)

```html
<!DOCTYPE html>
<html>
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1.0"><title>Tu enlace de acceso</title></head>
<body style="margin: 0; padding: 0; background-color: #F6F3EC; font-family: Inter, 'Segoe UI', Helvetica, Arial, sans-serif;">
  <table cellpadding="0" cellspacing="0" border="0" width="100%" style="background-color: #F6F3EC; padding: 32px 16px;">
    <tr><td align="center">
      <table cellpadding="0" cellspacing="0" border="0" width="560" style="background-color: #FFFFFF; border: 1px solid #D8D2C2; border-radius: 2px;">
        <tr><td style="padding: 22px 32px 16px 32px; border-bottom: 3px double #0B0E14;">
          <table cellpadding="0" cellspacing="0" border="0" width="100%"><tr>
            <td style="color: #0B0E14; font-family: 'Space Grotesk', 'Segoe UI', Helvetica, Arial, sans-serif; font-size: 18px; font-weight: 600;">Nova-AudiTech</td>
            <td align="right" style="color: #8A6A1F; font-size: 11px; font-weight: 600; text-transform: uppercase; letter-spacing: 1px;">Notificación</td>
          </tr></table>
        </td></tr>
        <tr><td style="padding: 32px;">
          <h1 style="margin: 0 0 16px 0; color: #0B0E14; font-family: 'Space Grotesk', 'Segoe UI', Helvetica, Arial, sans-serif; font-size: 20px; font-weight: 600; line-height: 1.3;">Tu enlace de acceso</h1>
          <p style="margin: 0 0 14px 0; color: #0B0E14; font-size: 14px; line-height: 1.6;">Usa este enlace para entrar a Nova-AudiTech. Caduca en poco tiempo y solo sirve una vez.</p>
        </td></tr>
        <tr><td align="center" style="padding: 0 0 24px 0;">
          <a href="{{ .ConfirmationURL }}" target="_blank" style="display: inline-block; background: #8A6A1F; color: #FFFFFF; padding: 12px 28px; border-radius: 2px; text-decoration: none; font-weight: 600; font-size: 14px;">Entrar a Nova-AudiTech</a>
        </td></tr>
        <tr><td style="background-color: #F6F3EC; padding: 20px 32px; border-top: 1px solid #D8D2C2;">
          <p style="margin: 0; color: #5A5F66; font-size: 11px; line-height: 1.5;">Nova-AudiTech</p>
          <p style="margin: 6px 0 0 0; color: #5A5F66; font-size: 10px;">Este mensaje fue enviado automáticamente. Si recibiste este correo por error, simplemente ignóralo.</p>
        </td></tr>
      </table>
    </td></tr>
  </table>
</body>
</html>
```

