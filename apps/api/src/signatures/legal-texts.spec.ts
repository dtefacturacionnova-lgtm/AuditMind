import { CONSENT_VERSION, PRIVACY_VERSION, renderConsentText, renderDeclineNotice, renderPrivacyNotice, renderPrivacyNoticeV1, renderPrivacyNoticeV2 } from './legal-texts';
import { getClientInfo } from './request-info.util';

describe('textos legales', () => {
  it('el consentimiento incluye el título del documento y no deja marcadores sin llenar', () => {
    const t = renderConsentText('Carta de compromiso 2026');
    expect(t).toContain('«Carta de compromiso 2026»');
    expect(t).not.toMatch(/\{[^}]+\}/);
    expect(t).toContain('SHA-256');
  });

  it('el aviso de privacidad y de rechazo nombran a la organización', () => {
    expect(renderPrivacyNotice('Pérez Cortez y Asociados')).toContain('Pérez Cortez y Asociados');
    expect(renderPrivacyNotice('X')).not.toMatch(/\{[^}]+\}/);
    expect(renderDeclineNotice('Org SA')).toContain('Org SA');
  });

  it('el aviso vigente (v3) nombra Nova-AudiTech; v1 y v2 se conservan tal como se vieron y NO se muestran', () => {
    expect(renderPrivacyNotice('Org SA')).toContain('usa Nova-AudiTech para gestionar la firma');
    expect(renderPrivacyNotice('Org SA')).not.toContain('Criterio');
    expect(renderPrivacyNoticeV2('Org SA')).toContain('Org SA utiliza Nova-AudiTech para gestionar esta firma');
    expect(renderPrivacyNoticeV1('Org SA')).toContain('utiliza Nova Criterio para gestionar');
    expect(renderPrivacyNotice('Org SA')).not.toEqual(renderPrivacyNoticeV2('Org SA'));
  });

  // Decisión del responsable (2026-12-02): el aviso no puede prometer lo que el sistema no hace.
  describe('aviso v3: solo afirma lo que el sistema hace', () => {
    const v3 = renderPrivacyNotice('Org SA');

    it('NO promete plazo de conservación, eliminación, confidencialidad absoluta ni que no se comparta con terceros', () => {
      expect(v3).not.toMatch(/plazo de conservaci/i);
      expect(v3).not.toMatch(/se conservan/i);
      expect(v3).not.toMatch(/eliminaci/i);
      expect(v3).not.toMatch(/solo los consulta/i);
      expect(v3).not.toMatch(/no se comparten|sin compartir|confidencial/i);
      expect(v3).not.toMatch(/legislación aplicable/i); // referencia genérica que no se puede respaldar
    });

    it('«borra» solo aparece para el código de verificación (que sí se borra al usarlo o vencer)', () => {
      const matches = v3.match(/[^.]*\bborra\b[^.]*\./g) ?? [];
      expect(matches).toHaveLength(1);
      expect(matches[0]).toMatch(/código de verificación/);
    });

    it('describe lo que sí sucede: correo (Resend), sello de tiempo de un tercero, IP y navegador, firma simple', () => {
      expect(v3).toContain('Resend');
      expect(v3).toMatch(/DigiCert o Sectigo/);
      expect(v3).toMatch(/recibe únicamente una huella digital del PDF firmado/);
      expect(v3).toMatch(/no el documento ni su nombre/); // lo que verificamos en el código de Stirling 2.14.3: solo viaja un SHA-256
      expect(v3).toMatch(/dirección IP y el navegador/);
      expect(v3).toMatch(/solo como huella/); // el código de verificación
      expect(v3).toMatch(/firma electrónica simple/);
      expect(v3).toMatch(/no es una firma electrónica certificada/);
      expect(v3).toMatch(/huella digital \(SHA-256\) del documento/);
    });

    it('dice a quién escribir, sin ofrecer un proceso de borrado', () => {
      expect(v3).toContain('consultar o corregir tus datos, o plantear una solicitud sobre ellos');
      expect(v3).toMatch(/respondiendo al correo de invitación/);
      expect(v3).toContain('escribe a Org SA');
    });

    it('no deja marcadores internos ni llaves sin llenar, y la organización se inserta literal', () => {
      expect(v3).not.toMatch(/\{[^}]+\}|\[REVISAR/);
      expect(renderPrivacyNotice('$& S.A.')).toContain('$& S.A.');
    });

    it('v1 y v2 siguen siendo el registro de lo que prometían (por eso no se editan)', () => {
      expect(renderPrivacyNoticeV2('Org SA')).toContain('durante el plazo de conservación de Org SA');
      expect(renderPrivacyNoticeV1('Org SA')).toContain('durante el plazo de conservación de Org SA');
    });
  });

  it('los valores se insertan tal cual, como texto (el escapado lo hace quien los muestre)', () => {
    expect(renderConsentText('<b>x</b>')).toContain('«<b>x</b>»');
    expect(renderConsentText('$&')).toContain('«$&»'); // sin interpretar patrones especiales de replace
  });

  it('las versiones están definidas', () => {
    expect(CONSENT_VERSION).toBe('v1');
    expect(PRIVACY_VERSION).toBe('v3');
  });
});

describe('getClientInfo', () => {
  it('toma la IP de req.ip y quita el prefijo IPv4-mapeado', () => {
    expect(getClientInfo({ ip: '::ffff:203.0.113.7', headers: {} }).ip).toBe('203.0.113.7');
    expect(getClientInfo({ ip: '203.0.113.7', headers: {} }).ip).toBe('203.0.113.7');
    expect(getClientInfo({ ip: '2001:db8::1', headers: {} }).ip).toBe('2001:db8::1');
  });

  it('IP ausente → null', () => {
    expect(getClientInfo({ headers: {} }).ip).toBeNull();
    expect(getClientInfo({ ip: '', headers: {} }).ip).toBeNull();
  });

  it('el navegador se trunca a 500 caracteres y se limpian saltos de línea', () => {
    const ua = getClientInfo({ ip: '1.1.1.1', headers: { 'user-agent': 'A'.repeat(900) } }).userAgent!;
    expect(ua).toHaveLength(500);
    expect(getClientInfo({ headers: { 'user-agent': 'a\r\nb\0c' } }).userAgent).toBe('a  b c');
  });

  it('cabecera ausente o no textual → null', () => {
    expect(getClientInfo({ headers: {} }).userAgent).toBeNull();
    expect(getClientInfo({ headers: { 'user-agent': ['x'] } }).userAgent).toBeNull();
  });
});
