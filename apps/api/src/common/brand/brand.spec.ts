import { readFileSync, readdirSync, statSync } from 'fs';
import { join } from 'path';
import { BRAND, BRAND_FONT, BRAND_RADIUS_PX, SEMAFORO, SEMAFORO_INK, SEVERITY_TONE, blend, brandTag, contrastRatio, type BrandTone } from './brand';
import { EmailService } from '../../email/email.service';
import { PdfService } from '../../pdf/pdf.service';

const SRC = join(__dirname, '..', '..');
const WEB_TOKENS = join(SRC, '..', '..', 'web', 'src', 'lib', 'brand', 'tokens.ts');

describe('valores de marca del servidor', () => {
  it('son idénticos a la paleta CLARA de la web (la fuente de verdad)', () => {
    const web = readFileSync(WEB_TOKENS, 'utf-8');
    const light = web.slice(web.indexOf('export const NC_LIGHT'), web.indexOf('export const NC_PALETTES'));
    for (const key of ['bg', 'panel', 'line', 'lineStrong', 'text', 'muted', 'accent', 'accentHover', 'success', 'warning', 'danger', 'onAccent'] as const) {
      const m = new RegExp(`\\b${key}: '(#[0-9A-Fa-f]{6})'`).exec(light);
      expect(m?.[1].toUpperCase()).toBe(BRAND[key].toUpperCase());
    }
  });

  it('el texto y el texto secundario pasan 4.5:1 sobre el fondo y sobre el panel', () => {
    for (const bg of [BRAND.bg, BRAND.panel]) {
      expect(contrastRatio(BRAND.text, bg)).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(BRAND.muted, bg)).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(BRAND.accent, bg)).toBeGreaterThanOrEqual(4.5);
    }
    expect(contrastRatio(BRAND.onAccent, BRAND.accent)).toBeGreaterThanOrEqual(4.5);
  });

  it('cada etiqueta (fondo suave + texto) es legible: 4.5:1', () => {
    for (const tone of ['danger', 'warning', 'accent', 'success', 'neutral'] as BrandTone[]) {
      const c = brandTag(tone);
      expect(contrastRatio(c.fg, c.bg)).toBeGreaterThanOrEqual(4.5);
    }
  });

  it('cada gravedad de hallazgo tiene tono', () => {
    expect(Object.keys(SEVERITY_TONE).sort()).toEqual(['CRITICAL', 'HIGH', 'INFORMATIONAL', 'LOW', 'MEDIUM']);
  });

  it('blend mezcla bien y rechaza colores inválidos', () => {
    expect(blend('#000000', '#FFFFFF', 0.5)).toBe('#808080');
    expect(blend('#123456', '#FFFFFF', 1)).toBe('#123456');
    expect(() => blend('rojo', '#FFFFFF', 0.5)).toThrow();
  });
});

describe('correo con la identidad nueva', () => {
  const html = new EmailService({ get: (_k: string, d?: string) => d } as never).renderEmailLayout({
    heading: 'Hola', paragraphs: ['Texto'], ctaLabel: 'Abrir', ctaUrl: 'https://x.test/a',
  });

  it('usa la paleta de marca: hueso, tarjeta blanca, doble raya y botón ocre de 2 px', () => {
    expect(html).toContain(`background-color: ${BRAND.bg}`);
    expect(html).toContain(`background-color: ${BRAND.panel}; border: 1px solid ${BRAND.line}; border-radius: ${BRAND_RADIUS_PX}px`);
    expect(html).toContain(`border-bottom: 3px double ${BRAND.text}`);
    expect(html).toContain(`background: ${BRAND.accent}; color: ${BRAND.onAccent}`);
    expect(html).toContain(BRAND_FONT.display);
  });

  it('conserva el contenido: título, texto, botón y el pie de aviso automático', () => {
    expect(html).toContain('Nova-AudiTech');
    expect(html).toContain('<h1');
    expect(html).toContain('Texto');
    expect(html).toContain('href="https://x.test/a"');
    expect(html).toContain('Este mensaje fue enviado automáticamente');
  });

  it('ya no queda el azul marino ni el degradado anteriores', () => {
    expect(html).not.toMatch(/0F2D4A|1a4a7a|linear-gradient/i);
  });
});

describe('PDF con la identidad nueva', () => {
  const html = new PdfService().renderBrandedLayout({ title: 'Informe', subtitle: 'Sub', body: '<p>Cuerpo</p>' });

  it('cabecera de papel con doble raya, nombre de marca en ocre y esquinas de 2 px', () => {
    expect(html).toContain(`border-bottom: 3px double ${BRAND.text}`);
    expect(html).toMatch(new RegExp(`\\.pdf-header \\.brand \\{[^}]*color: ${BRAND.accent}`));
    expect(html).toContain(`border-radius: ${BRAND_RADIUS_PX}px`);
  });

  it('cifras tabulares, encabezado de tabla con regla y total con doble raya', () => {
    expect(html).toContain('font-variant-numeric: tabular-nums');
    expect(html).toMatch(/tfoot td \{[^}]*border-bottom: 3px double/);
  });

  it('las etiquetas de gravedad son del semáforo: relleno del color, texto en tinta oscura y 3 px (barras en brand-semaforo.spec.ts)', () => {
    expect(html).toMatch(new RegExp(`\\.badge-critical \\{ background: ${SEMAFORO.rojo}; color: ${SEMAFORO_INK}; border: 0;`));
    expect(html).toMatch(/\.badge \{[^}]*border-radius: 3px/);
  });

  it('conserva el contenido y sale en tamaño carta (decisión del usuario, 2026-11-30: en Latinoamérica se imprime en carta u oficio, nunca en A4)', () => {
    expect(html).toContain('<p>Cuerpo</p>');
    expect(html).toContain('Informe');
    expect(html).toContain('@page { size: Letter; }');
    expect(html).not.toMatch(/0F2D4A|1a4a7a|linear-gradient/i);
  });

  it('la portada cabe en una página carta: su alto cabe en el área útil (279.4 mm - márgenes de 22 y 20 mm) y no deja una segunda página casi vacía', () => {
    const cover = new PdfService().renderBrandedLayout({ title: 'Informe', body: '<p>x</p>', cover: true });
    const h = Number(/\.pdf-cover \{\s*height: (\d+)mm;/.exec(cover)?.[1]);
    expect(h).toBeGreaterThan(200);
    expect(h).toBeLessThanOrEqual(279.4 - 22 - 20 - 3);
  });
});

describe('papel: carta u oficio, nunca A4 (decisión del usuario, 2026-11-30)', () => {
  it('el oficio (8.5 × 13 in) también funciona: la página y la portada toman ese tamaño', () => {
    const oficio = new PdfService().renderBrandedLayout({ title: 'Informe', body: '<p>x</p>', cover: true, format: 'Oficio' });
    expect(oficio).toContain('@page { size: 8.5in 13in; }');
    const h = Number(/\.pdf-cover \{\s*height: (\d+)mm;/.exec(oficio)?.[1]);
    expect(h).toBeGreaterThan(260);
    expect(h).toBeLessThanOrEqual(13 * 25.4 - 22 - 20 - 3);
  });

  it('ningún código genera PDF ni hoja de impresión en A4 (las firmas selladas también salen en carta)', () => {
    const roots = [SRC, join(SRC, '..', '..', 'web', 'src')];
    const offenders: string[] = [];
    const walk = (dir: string) => {
      for (const n of readdirSync(dir)) {
        const p = join(dir, n);
        if (statSync(p).isDirectory()) { if (n !== 'node_modules') walk(p); continue; }
        if (!/\.(ts|tsx)$/.test(n) || n === 'brand.spec.ts') continue;
        if (/format: 'A4'|size: A4|'A4' \|/.test(readFileSync(p, 'utf-8'))) offenders.push(p.slice(p.indexOf('apps')));
      }
    };
    roots.forEach(walk);
    expect(offenders).toEqual([]);
  });
});

describe('no quedan restos de la paleta anterior en los generadores de correo y PDF', () => {
  const OLD = /#0F2D4A|#1a4a7a|#E2E8F0|#718096|#4A5568|#F7FAFC|#2D3748/i;
  const files = [
    ...readdirSync(join(SRC, 'pdf')).filter((f) => f.endsWith('.ts') && !f.endsWith('.spec.ts')).map((f) => join(SRC, 'pdf', f)),
    join(SRC, 'signatures', 'evidence-sheet.ts'),
    join(SRC, 'email', 'email.service.ts'),
  ];

  it.each(files)('%s', (file) => {
    expect(statSync(file).isFile()).toBe(true);
    expect(readFileSync(file, 'utf-8')).not.toMatch(OLD);
  });
});

describe('plantillas de correo de Supabase Auth (documento para pegar en el panel)', () => {
  const doc = readFileSync(join(SRC, '..', '..', '..', 'docs', 'plantillas-correo-supabase-nova-auditech.md'), 'utf-8');

  it('solo usan colores de la marca y conservan la variable del enlace de Supabase en cada plantilla', () => {
    const allowed = new Set(Object.values(BRAND).map((c) => c.toUpperCase()));
    const found = (doc.match(/#[0-9A-Fa-f]{6}\b/g) ?? []).map((c) => c.toUpperCase());
    expect(found.length).toBeGreaterThan(0);
    expect(found.filter((c) => !allowed.has(c))).toEqual([]);
    expect(doc.match(/href="\{\{ \.ConfirmationURL \}\}"/g)).toHaveLength(4);
  });

  it('cubren las cuatro plantillas de Supabase', () => {
    for (const name of ['Invite user', 'Reset password', 'Confirm signup', 'Magic link']) expect(doc).toContain(`## ${name}`);
  });
});

describe('sin descriptores junto al nombre (decisión del usuario, 2026-12-01)', () => {
  it('ni el encabezado y el pie del PDF, ni el pie del correo, ni la web dicen «Plataforma de Auditoría Inteligente» o «Intelligence Platform» junto a Nova-AudiTech', () => {
    const roots = [SRC, join(SRC, '..', '..', 'web', 'src')];
    const offenders: string[] = [];
    const walk = (dir: string) => {
      for (const n of readdirSync(dir)) {
        const p = join(dir, n);
        if (statSync(p).isDirectory()) { if (n !== 'node_modules') walk(p); continue; }
        if (!/\.(ts|tsx)$/.test(n) || n === 'brand.spec.ts') continue;
        if (/Plataforma de Auditoría Inteligente|Intelligence Platform/.test(readFileSync(p, 'utf-8'))) offenders.push(p.slice(p.indexOf('apps')));
      }
    };
    roots.forEach(walk);
    expect(offenders).toEqual([]);
  });

  it('el PDF lleva solo «Nova-AudiTech» en el encabezado y en el pie; el correo, solo el nombre en su pie', () => {
    const html = new PdfService().renderBrandedLayout({ title: 'Informe', body: '<p>x</p>' });
    expect(html).toContain('<div class="brand">Nova-AudiTech</div>');
    const email = new EmailService({ get: (k: string, d?: string) => d } as never).renderEmailLayout({ heading: 'Hola', paragraphs: ['Texto'] });
    expect(email).toContain('Nova-AudiTech');
    expect(email).not.toMatch(/Plataforma de Auditoría/);
  });
});
