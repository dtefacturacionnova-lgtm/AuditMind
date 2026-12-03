/* eslint-disable @typescript-eslint/no-explicit-any */
import { readFileSync } from 'fs';
import path from 'path';
import { PdfService } from './pdf.service';

/**
 * Chromium corre con --no-sandbox (revisión de seguridad 2026-12-03, solo informada): para que un script dentro de una página no sea la puerta de
 * entrada, las páginas de PDF se abren SIN JavaScript. Se comprobó con el PdfService real y Chrome que los 23 tipos de PDF que genera la API (informes,
 * hallazgos, papeles con flujograma, 10 análisis CAATs, control interno con su flujograma, COSO con su radar, NIA 530, evidencia de campo, hoja de evidencia
 * de firma, cartas, confirmaciones y actas) salen byte por byte idénticos con y sin JavaScript. Aquí se fija la regla en el código.
 */
function fakeBrowser() {
  const calls: string[] = [];
  const page = {
    setJavaScriptEnabled: jest.fn(async (v: boolean) => { calls.push(`js=${v}`); }),
    setRequestInterception: jest.fn(async () => { calls.push('interception'); }),
    on: jest.fn(),
    setContent: jest.fn(async () => { calls.push('setContent'); }),
    pdf: jest.fn(async () => { calls.push('pdf'); return Buffer.from('%PDF-1.7'); }),
    close: jest.fn(async () => undefined),
  };
  return { calls, page, browser: { connected: true, newPage: async () => page } };
}

describe('PdfService: las páginas de PDF se abren sin JavaScript', () => {
  it('desactiva JavaScript ANTES de cargar el HTML y antes de generar el PDF', async () => {
    const svc: any = new PdfService();
    const { browser, calls, page } = fakeBrowser();
    svc.browser = browser;
    const pdf = await svc.generateFromHtml('<html><body><p>hola</p></body></html>', { format: 'Letter' });
    expect(pdf.subarray(0, 5).toString()).toBe('%PDF-');
    expect(page.setJavaScriptEnabled).toHaveBeenCalledWith(false);
    expect(page.setJavaScriptEnabled).not.toHaveBeenCalledWith(true);
    expect(calls.indexOf('js=false')).toBeGreaterThanOrEqual(0);
    expect(calls.indexOf('js=false')).toBeLessThan(calls.indexOf('setContent'));
    expect(calls.indexOf('js=false')).toBeLessThan(calls.indexOf('pdf'));
  });

  it('todos los PDF pasan por generateFromHtml (única creación de página): nadie abre otra página de Chromium sin esa regla', () => {
    const src = readFileSync(path.join(__dirname, 'pdf.service.ts'), 'utf-8');
    expect(src.match(/\.newPage\(\)/g)).toHaveLength(1);
    expect(src.match(/setJavaScriptEnabled\(false\)/g)).toHaveLength(1);
    // ningún otro lugar de la API lanza Chromium por su cuenta
    const out: string[] = [];
    const walk = (dir: string) => {
      for (const n of require('fs').readdirSync(dir)) {
        const p = path.join(dir, n);
        if (require('fs').statSync(p).isDirectory()) walk(p);
        else if (/\.ts$/.test(n) && !/\.spec\.ts$/.test(n) && /puppeteer/.test(readFileSync(p, 'utf-8'))) out.push(path.relative(path.join(__dirname, '..'), p));
      }
    };
    walk(path.join(__dirname, '..'));
    expect(out).toEqual([path.join('pdf', 'pdf.service.ts')]);
  });

  it('las plantillas de PDF no traen scripts, canvas ni manejadores de eventos (los gráficos son SVG o CSS)', () => {
    const dir = __dirname;
    const files = ['pdf-templates.ts', 'caats-pdf.ts', 'control-interno-pdf.ts', 'coso-pdf.ts', 'nia530-pdf.ts', 'field-evidence-pdf.ts'];
    for (const f of files) {
      const txt = readFileSync(path.join(dir, f), 'utf-8');
      expect(txt).not.toMatch(/<script|<canvas|\son[a-z]+\s*=\s*["'`]|javascript:/i);
    }
  });
});
