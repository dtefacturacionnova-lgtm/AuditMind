import { readFileSync } from 'fs';
import { join } from 'path';
import {
  HEAT_CUTS, RISK_LEVELS, SEMAFORO, SEMAFORO_INK, SEM_ORDER, contrastRatio, copyrightText, riskBarsSvg, riskLevelFromKey, riskLevelFromScore,
  riskTagHtml, semChipHtml,
} from './brand';
import { LOCKUP_CLARO_SVG, LOCKUP_UNA_TINTA_NEGRO_SVG, NT_ISOTYPE_CLARO_SVG } from './brand-assets';
import { PdfService } from '../../pdf/pdf.service';
import { EmailService } from '../../email/email.service';

const WEB = join(__dirname, '..', '..', '..', '..', 'web');
const web = (...p: string[]) => readFileSync(join(WEB, ...p), 'utf-8');

describe('semáforo del servidor igual al de la web (manual de marca, p. 11)', () => {
  const webSem = web('src', 'lib', 'brand', 'semaforo.ts');

  it('colores, tinta, orden y cortes idénticos a los de la web', () => {
    for (const c of SEM_ORDER) expect(webSem).toContain(`${c}: '${SEMAFORO[c]}'`);
    expect(webSem).toContain(`SEMAFORO_INK = '${SEMAFORO_INK}'`);
    expect(webSem).toContain("SEM_ORDER = ['rojo', 'naranja', 'amarillo', 'verde', 'gris']");
    expect([...SEM_ORDER]).toEqual(['rojo', 'naranja', 'amarillo', 'verde', 'gris']);
    expect(webSem).toContain(`HEAT_CUTS = { medio: ${HEAT_CUTS.medio}, alto: ${HEAT_CUTS.alto}, critico: ${HEAT_CUTS.critico} }`);
  });

  it('los niveles: nombre, color y número de barras como en la web', () => {
    for (const [k, v] of Object.entries(RISK_LEVELS)) {
      const key = k.includes('-') ? `'${k}'` : k;
      expect(webSem).toContain(`${key}: { label: '${v.label}', color: '${v.color}', bars: ${v.bars} }`);
    }
    expect(webSem).toContain("'M2.5 14v-3', 'M6.5 14v-6', 'M10.5 14v-9', 'M14.5 14v-12'");
  });

  it('tinta oscura legible sobre cada relleno (4.5:1)', () => {
    for (const c of SEM_ORDER) expect(contrastRatio(SEMAFORO_INK, SEMAFORO[c])).toBeGreaterThanOrEqual(4.5);
  });

  it('cortes: Bajo 1–4, Medio 5–9, Alto 10–19, Crítico 20 o más; sin puntaje es sin evaluar', () => {
    const cases: Array<[number, string]> = [[1, 'bajo'], [4, 'bajo'], [5, 'medio'], [9, 'medio'], [10, 'alto'], [16, 'alto'], [19, 'alto'], [20, 'critico'], [25, 'critico']];
    for (const [score, level] of cases) expect(riskLevelFromScore(score)).toBe(level);
    for (const v of [0, -2, NaN, null, undefined]) expect(riskLevelFromScore(v as number)).toBe('sin-evaluar');
  });

  it('las claves del producto se llevan a los cuatro niveles', () => {
    expect(riskLevelFromKey('CRITICAL')).toBe('critico');
    expect(riskLevelFromKey('Muy alto')).toBe('critico');
    expect(riskLevelFromKey('HIGH')).toBe('alto');
    expect(riskLevelFromKey('moderado')).toBe('medio');
    expect(riskLevelFromKey('INFORMATIONAL')).toBe('bajo');
    expect(riskLevelFromKey('???')).toBe('sin-evaluar');
  });

  it('la etiqueta de riesgo del informe lleva relleno, barras y texto, sin píldora', () => {
    const tag = riskTagHtml('critico');
    expect(tag).toContain(`background:${SEMAFORO.rojo}`);
    expect(tag).toContain(`color:${SEMAFORO_INK}`);
    expect(tag).toContain('Crítico');
    expect(tag).toContain('border-radius:3px');
    expect((riskBarsSvg(4).match(/stroke-opacity="1"/g) ?? []).length).toBe(4);
    expect((riskBarsSvg(2).match(/stroke-opacity="1"/g) ?? []).length).toBe(2);
    expect((riskBarsSvg(1).match(/stroke-opacity="0.25"/g) ?? []).length).toBe(3);
    expect(semChipHtml('amarillo', 'En revisión')).toContain(`color:${SEMAFORO_INK}`);
  });
});

describe('etiquetas del semáforo en el PDF', () => {
  const html = new PdfService().renderBrandedLayout({ title: 'Informe', body: '<p>x</p>' });

  it('cada nivel de riesgo: color, tinta oscura y las barras de su nivel; los estados, sin barras', () => {
    expect(html).toContain(`.badge-critical { background: ${SEMAFORO.rojo}; color: ${SEMAFORO_INK}; border: 0; }`);
    expect(html).toContain(`.badge-high { background: ${SEMAFORO.naranja}; color: ${SEMAFORO_INK}; border: 0; }`);
    expect(html).toContain(`.badge-medium { background: ${SEMAFORO.amarillo}; color: ${SEMAFORO_INK}; border: 0; }`);
    expect(html).toContain(`.badge-low { background: ${SEMAFORO.verde}; color: ${SEMAFORO_INK}; border: 0; }`);
    for (const cls of ['badge-critical', 'badge-high', 'badge-medium', 'badge-low']) expect(html).toContain(`.${cls}::before`);
    for (const c of SEM_ORDER) expect(html).toContain(`.sem-${c} { background: ${SEMAFORO[c]}; color: ${SEMAFORO_INK}; border: 0; }`);
    expect(html).not.toMatch(/border-radius: 5mm|border-radius: 9+px/);
  });

  it('no queda ningún color de riesgo anterior (Tailwind) en los generadores de informes', () => {
    const OLD = /#(ef4444|f97316|f59e0b|10b981|dc2626|ea580c|d97706|2563eb|22c55e|eab308|059669|B91C1C|047857|B45309|C2410C|1D4ED8|7c3aed)\b/i;
    const dir = join(__dirname, '..', '..', 'pdf');
    for (const f of ['pdf-templates.ts', 'coso-pdf.ts', 'nia530-pdf.ts', 'caats-pdf.ts', 'control-interno-pdf.ts', 'field-evidence-pdf.ts', 'pdf.service.ts']) {
      expect(readFileSync(join(dir, f), 'utf-8')).not.toMatch(OLD);
    }
  });
});

describe('logo oficial en el correo', () => {
  const html = new EmailService({ get: (k: string, d?: string) => (k === 'APP_URL' ? 'https://auditoria.ianovatechsystems.com' : d) } as never).renderEmailLayout({
    heading: 'Hola', paragraphs: ['Texto'],
  });

  it('usa el PNG del logo horizontal servido por la web (los correos no admiten SVG), con texto alternativo', () => {
    expect(html).toContain('src="https://auditoria.ianovatechsystems.com/brand/email/horizontal-claro-email.png"');
    expect(html).toContain('alt="Nova AudiTech"'); // la imagen sigue siendo la del logo anterior hasta que llegue la identidad nueva
    expect(html).not.toMatch(/Sistema de auditor[ií]a|por NovaTech/i);
  });
});

describe('aviso de derechos y logo en el PDF', () => {
  it('los textos son idénticos a los de la web y no llevan ®', () => {
    const webCopy = web('src', 'lib', 'brand', 'copyright.ts');
    expect(webCopy).toContain("export const COPYRIGHT_OWNER = 'NovaTech Intelligent Systems, S.A. de C.V.'");
    expect(webCopy).toContain('· Nova Criterio es una marca de NovaTech · Todos los derechos reservados');
    expect(copyrightText('full', 2026)).toBe('© 2026 NovaTech Intelligent Systems, S.A. de C.V. · Nova Criterio es una marca de NovaTech · Todos los derechos reservados');
    expect(copyrightText('short', 2026)).toBe('© 2026 NovaTech Intelligent Systems, S.A. de C.V. · Todos los derechos reservados');
    expect(copyrightText('full')).toContain(`© ${new Date().getFullYear()} `);
    expect(copyrightText('full')).not.toContain('®');
  });

  it('los archivos incrustados son copia exacta de los oficiales de la web', () => {
    expect(LOCKUP_CLARO_SVG).toBe(web('public', 'brand', 'lockup-claro.svg').trim());
    expect(LOCKUP_UNA_TINTA_NEGRO_SVG).toBe(web('public', 'brand', 'lockup-una-tinta-negro.svg').trim());
    expect(NT_ISOTYPE_CLARO_SVG).toBe(web('public', 'brand', 'isotipo-novatech', 'isotipo-NT-onda-claro.svg').trim());
  });

  const pdf = new PdfService();
  const withCover = pdf.renderBrandedLayout({ title: 'Informe de Auditoría', subtitle: 'AF-2025-014', body: '<p>Cuerpo</p>', cover: true });
  const without = pdf.renderBrandedLayout({ title: 'Plantilla', body: '<p>Cuerpo</p>' });

  it('con portada: logo oficial, título, fecha y aviso completo; sin ella no hay portada', () => {
    expect(withCover).toContain('class="pdf-cover"');
    expect(withCover).toContain(LOCKUP_CLARO_SVG);
    expect(withCover).toContain('Informe de Auditoría');
    expect(withCover).toContain(copyrightText('full'));
    expect(withCover).toMatch(/\d{1,2} de (ene|feb|mar|abr|may|jun|jul|ago|sep|oct|nov|dic)\. de \d{4}/);
    expect(without).not.toContain('class="pdf-cover"');
  });

  it('el logo de la portada no es la versión con degradado ni dice «Sistema de auditoría» o «por NovaTech»', () => {
    expect(withCover).not.toMatch(/Gradient/);
    expect(withCover).not.toMatch(/Sistema de auditor[ií]a|por NovaTech/i);
  });

  it('última página: aviso completo al final del cuerpo de todo informe', () => {
    for (const html of [withCover, without]) {
      const end = html.indexOf('<p class="copyright pdf-end"');
      expect(end).toBeGreaterThan(html.indexOf('<p>Cuerpo</p>'));
      expect(html.slice(end)).toContain(copyrightText('full'));
    }
  });
});
