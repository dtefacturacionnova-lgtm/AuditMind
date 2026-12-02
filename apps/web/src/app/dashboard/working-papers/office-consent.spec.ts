import { readFileSync } from 'fs';
import path from 'path';

/**
 * Visor de Office Online del papel de trabajo (revisión de privacidad, 2026-12-02): `view.officeapps.live.com` recibe un enlace firmado al archivo del
 * cliente y Microsoft descarga el documento completo. Por eso el iframe NO se carga al pulsar el botón: primero se muestra, dentro de la página,
 * qué se entrega a Microsoft, y solo se carga tras aceptar. Como el repo prueba la pantalla leyendo su código (Jest corre en Node), esto fija la regla.
 */
const SRC = readFileSync(path.join(__dirname, '[id]', 'page.tsx'), 'utf-8');

describe('papel de trabajo: el visor de Office pide confirmación antes de entregar el archivo a Microsoft', () => {
  it('el iframe de Office solo existe dentro del bloque que exige showOfficeViewer', () => {
    const at = SRC.indexOf('src={officeViewerUrl}');
    expect(at).toBeGreaterThan(0);
    const before = SRC.slice(Math.max(0, at - 700), at);
    expect(before).toMatch(/showOfficeViewer\s*&&/);
  });

  it('el botón «Ver en Office Online» NO activa el visor directamente: pide la confirmación', () => {
    const btn = SRC.slice(SRC.indexOf('{/* Office Online — toggle inline viewer */}'), SRC.indexOf('{showOfficeViewer ? \'Ocultar Office Online\''));
    expect(btn).toContain('setAskOfficeConsent');
    expect(btn).not.toContain('setShowOfficeViewer(true)');
  });

  it('el visor solo se activa desde el botón de confirmación, una sola vez en todo el archivo', () => {
    expect(SRC.match(/setShowOfficeViewer\(true\)/g)).toHaveLength(1);
    const confirmBlock = SRC.slice(SRC.indexOf('id="office-consent-title"'), SRC.indexOf('{/* Office — hint when viewer is hidden */}'));
    expect(confirmBlock).toContain('setShowOfficeViewer(true)');
    expect(confirmBlock).toContain('Entiendo, mostrar vista previa');
    expect(confirmBlock).toContain('Cancelar');
  });

  it('el aviso dice qué se entrega y a quién, y ofrece la alternativa que no envía nada a terceros', () => {
    const confirmBlock = SRC.slice(SRC.indexOf('id="office-consent-title"'), SRC.indexOf('{/* Office — hint when viewer is hidden */}'));
    expect(confirmBlock).toMatch(/Microsoft/);
    expect(confirmBlock).toMatch(/enlace temporal/);
    expect(confirmBlock).toMatch(/documento completo/);
    expect(confirmBlock).toMatch(/Abrir documento/);
  });

  it('la confirmación es un diálogo de la propia página, no window.confirm', () => {
    const block = SRC.slice(SRC.indexOf('{/* Office — confirmación antes de entregar'), SRC.indexOf('{/* Office — hint when viewer is hidden */}'));
    expect(block).not.toMatch(/window\.confirm|\bconfirm\(/);
    expect(block).toContain('role="alertdialog"');
  });

  it('ocultar el visor es inmediato (no vuelve a pedir confirmación para cerrar)', () => {
    expect(SRC).toMatch(/if \(showOfficeViewer\) \{ setShowOfficeViewer\(false\); return; \}/);
  });
});
