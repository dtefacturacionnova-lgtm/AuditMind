/**
 * PdfService — generación de PDF server-side con Puppeteer
 *
 * - Reutiliza una instancia de browser para evitar el overhead de cold start.
 * - Puppeteer es OPCIONAL: si no está instalado o falla el launch (ej. Railway
 *   sin Chromium), el servicio sigue vivo y el endpoint PDF responde 503 claro
 *   sin romper el resto del backend.
 * - Templates HTML se mantienen separados en pdf-templates.ts.
 */
import { Injectable, Logger, OnModuleDestroy, ServiceUnavailableException } from '@nestjs/common';
import { isPublicHost } from '../common/utils/ssrf.util';
import {
  BRAND, BRAND_FONT, BRAND_RADIUS_PX, RISK_LEVELS, RISK_BAR_PATHS, SEMAFORO, SEMAFORO_INK, SEM_ORDER, copyrightText,
} from '../common/brand/brand';
import { LOCKUP_CLARO_SVG, NT_ISOTYPE_CLARO_SVG } from '../common/brand/brand-assets';
import { PAPER_IN, PaperFormat, coverHeightMm, pageSizeCss } from './paper';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Browser = any;

/** Puppeteer footer templates are raw HTML — escape caller-supplied text before interpolating. */
function escFooter(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export interface PdfOptions {
  /** "Letter" (carta, 8.5 × 11 in) por defecto, para TODO PDF; "Oficio" mide 8.5 × 13 in. En Latinoamérica se imprime en carta u oficio, no en A4 (decisión del usuario, 2026-11-30). Ver pdf/paper.ts. */
  format?:        PaperFormat;
  /** Margenes en mm */
  margin?:        { top: string; right: string; bottom: string; left: string };
  /** Imprimir cabeceras y pies (footer con número de página) */
  printPageNumbers?: boolean;
  /** Modo paisaje */
  landscape?:     boolean;
  /** Línea de contexto en el pie (ej. "PT-FIN-B00 — Auditoria Financiera FE&CE 2025") */
  footerNote?:    string;
  /** Oculta la leyenda legal de confidencialidad (por defecto va en todo PDF —
   * ver LEGAL_NOTICE). Solo para casos donde no aplica (ej. plantillas vacías
   * para que el usuario las llene, sin contenido real todavía). */
  hideLegalNotice?: boolean;
  /** Portada con el logo oficial (lockup), título, subtítulo, fecha y el aviso de derechos completo. Para informes; no para hojas selladas ni plantillas. */
  cover?: boolean;
}

const MESES_CORTOS = ['ene.', 'feb.', 'mar.', 'abr.', 'may.', 'jun.', 'jul.', 'ago.', 'sep.', 'oct.', 'nov.', 'dic.'];

/** Fecha como la pide el manual de marca: «31 de dic. de 2025». */
export function formatDocDate(d: Date): string {
  return `${d.getDate()} de ${MESES_CORTOS[d.getMonth()]} de ${d.getFullYear()}`;
}

/** Imagen en línea (data URI) de un SVG: el pie de página de Puppeteer es HTML aparte y no ve los archivos de la página. */
const svgDataUri = (svg: string) => `data:image/svg+xml;base64,${Buffer.from(svg, 'utf-8').toString('base64')}`;

/** Fondo de CSS con las cuatro barras del riesgo (1 a 4 encendidas) para el ícono de cada etiqueta, sin tocar el HTML de cada informe. */
function barsBackground(bars: number): string {
  const paths = RISK_BAR_PATHS.map((d, i) => `<path d='${d}' stroke-opacity='${i < bars ? 1 : 0.25}'/>`).join('');
  const svg = `<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 16 16' fill='none' stroke='${SEMAFORO_INK}' stroke-width='2.5'>${paths}</svg>`;
  return `url("data:image/svg+xml;base64,${Buffer.from(svg, 'utf-8').toString('base64')}")`;
}

// ─── Leyenda legal de confidencialidad (2026-08-24) ──────────────────────────
// Verificada contra texto oficial vigente a esa fecha — no cambiar sin
// reconfirmar (leyes salvadoreñas, pueden reformarse):
//   - Ley de Protección de Datos Personales: D.L. 144, 12-nov-2024, DO 219 T.445
//   - Ley Especial Contra los Delitos Informáticos y Conexos: D.L. 260, 2016
//     (Art. 12 — Espionaje Informático, agravado por revelar info confidencial
//     o secreto bancario)
//   - Código Penal Art. 187 — Revelación de Secreto Profesional
const LEGAL_NOTICE =
  'Documento confidencial — protegido por la Ley de Protección de Datos Personales (D.L. 144/2024) y la ' +
  'Ley Especial Contra los Delitos Informáticos y Conexos (Art. 12, D.L. 260/2016). Su divulgación no autorizada ' +
  'puede constituir revelación de secreto profesional (Art. 187 C.Pn.).';

const MAX_CONCURRENT_PDFS = 3;

@Injectable()
export class PdfService implements OnModuleDestroy {
  private readonly logger = new Logger(PdfService.name);
  private browser: Browser | null = null;
  private launchPromise: Promise<Browser> | null = null;
  /** PDF en curso y en espera: cada página de Chromium pesa mucho, y sin tope se agotaba la memoria. */
  private rendering = 0;
  private readonly waiting: Array<() => void> = [];

  private async withTurn<T>(work: () => Promise<T>): Promise<T> {
    while (this.rendering >= MAX_CONCURRENT_PDFS) await new Promise<void>((resolve) => this.waiting.push(resolve));
    this.rendering++;
    try {
      return await work();
    } finally {
      this.rendering--;
      this.waiting.shift()?.();
    }
  }

  /** Lazy singleton — el browser se lanza al primer uso. */
  private async getBrowser(): Promise<Browser> {
    if (this.browser && this.browser.connected) return this.browser;

    if (!this.launchPromise) {
      this.launchPromise = (async () => {
        try {
          // puppeteer-core NO trae Chromium — usamos el binario del sistema.
          // Railway: instalado vía Dockerfile (apt chromium) + PUPPETEER_EXECUTABLE_PATH.
          // Local: el dev puede setear PUPPETEER_EXECUTABLE_PATH a su Chrome.
          // eslint-disable-next-line @typescript-eslint/no-require-imports
          const puppeteer = require('puppeteer-core');

          // Resolver el ejecutable de Chromium
          const candidates = [
            process.env.PUPPETEER_EXECUTABLE_PATH,
            // Prefer real non-snap Chrome/Chromium (snap builds fail in PM2)
            '/usr/bin/google-chrome-stable',
            '/usr/bin/google-chrome',
            '/opt/google/chrome/google-chrome',
            '/usr/bin/chromium',
            '/usr/bin/chromium-browser',
            // Windows (dev local)
            'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
            'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
          ].filter(Boolean) as string[];

          let executablePath = candidates[0];
          // En entornos no-Docker, intentar encontrar uno que exista
          try {
            // eslint-disable-next-line @typescript-eslint/no-require-imports
            const fs = require('fs');
            for (const c of candidates) {
              if (c && fs.existsSync(c)) { executablePath = c; break; }
            }
          } catch { /* ignore */ }

          return await puppeteer.launch({
            headless: true,
            executablePath,
            args: [
              '--no-sandbox',
              '--disable-setuid-sandbox',
              '--disable-dev-shm-usage',
              '--disable-gpu',
            ],
          });
        } catch (err) {
          this.logger.error(`[PDF] Chromium no disponible. Causa: ${(err as Error).message}`);
          throw new ServiceUnavailableException(
            'El servicio de PDF no está disponible (Chromium no se pudo iniciar).',
          );
        }
      })();
    }

    try {
      this.browser = await this.launchPromise;
    } finally {
      // También si falló: dejar guardada la promesa rechazada impedía cualquier PDF hasta reiniciar la API.
      this.launchPromise = null;
    }
    return this.browser;
  }

  async onModuleDestroy() {
    if (this.browser) {
      await this.browser.close().catch(() => { /* ignore */ });
    }
  }

  // ─── Public API ──────────────────────────────────────────────────────────

  /**
   * Genera un PDF a partir de HTML completo.
   * @param html  HTML completo (incluye <!DOCTYPE> + <html> + <body>)
   * @param opts  Opciones de página
   * @returns Buffer con el PDF
   */
  async generateFromHtml(html: string, opts: PdfOptions = {}): Promise<Buffer> {
    return this.withTurn(() => this.render(html, opts));
  }

  private async render(html: string, opts: PdfOptions): Promise<Buffer> {
    const start = Date.now();
    const browser = await this.getBrowser();
    const page = await browser.newPage();

    try {
      // SIN JavaScript (revisión de seguridad 2026-12-03). Chromium corre con --no-sandbox, así que un script dentro de una página sería la forma de
      // aprovecharlo. Todos los PDF salen de plantillas HTML/CSS/SVG estáticas (ninguna trae <script>, canvas ni manejadores de eventos; los gráficos son
      // SVG o barras CSS) y esta pantalla nunca ejecuta React: se comprobó que el PDF sale idéntico con y sin JavaScript (pdf.service.spec.ts).
      await page.setJavaScriptEnabled(false);
      // SSRF: el HTML trae contenido del usuario (títulos, textos de papeles).
      // Chromium solo puede cargar data:/about: y hosts PÚBLICOS por http(s) —
      // nunca 127.0.0.1 (ai-service, Stirling, la propia API), redes privadas
      // ni metadatos de la nube. Logos/fuentes externos públicos siguen
      // funcionando.
      await page.setRequestInterception(true);
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      page.on('request', (req: any) => {
        void (async () => {
          try {
            const u = req.url();
            if (u.startsWith('data:') || u.startsWith('about:')) return await req.continue();
            const parsed = new URL(u);
            const permitido = (parsed.protocol === 'https:' || parsed.protocol === 'http:')
              && await isPublicHost(parsed.hostname);
            return permitido ? await req.continue() : await req.abort('blockedbyclient');
          } catch {
            await req.abort('blockedbyclient').catch(() => undefined);
          }
        })();
      });

      await page.setContent(html, {
        waitUntil: 'load',
        timeout:   30_000,
      });

      const footerTemplate = opts.printPageNumbers
        ? `<div style="width: 100%; padding: 0 15mm; font-family: ${BRAND_FONT.body};">
             <div style="border-top: 1px solid ${BRAND.line}; padding-top: 2mm; display: flex; justify-content: space-between; align-items: center; font-size: 8px; color: ${BRAND.muted};">
               <span>Nova-AudiTech${opts.footerNote ? ` &middot; ${escFooter(opts.footerNote)}` : ''}</span>
               <span>Página <span class="pageNumber"></span> de <span class="totalPages"></span></span>
             </div>
             ${opts.hideLegalNotice ? '' : `<div style="padding-top: 1mm; font-size: 6.5px; color: ${BRAND.muted}; line-height: 1.3;">${escFooter(LEGAL_NOTICE)}</div>`}
             <div style="padding-top: 1mm; display: flex; align-items: center; gap: 4px; font-size: 10px; color: ${BRAND.muted}; line-height: 1.2;">
               <img src="${svgDataUri(NT_ISOTYPE_CLARO_SVG)}" width="10" height="10" style="display: block;" />
               <span>${escFooter(copyrightText('short'))}</span>
             </div>
           </div>`
        : '<div></div>';

      const paper = PAPER_IN[opts.format ?? 'Letter'];
      const pdfBuffer = await page.pdf({
        width:            `${paper.width}in`,
        height:           `${paper.height}in`,
        landscape:        opts.landscape ?? false,
        printBackground:  true,
        margin:           opts.margin ?? { top: '22mm', right: '15mm', bottom: '20mm', left: '15mm' },
        displayHeaderFooter: opts.printPageNumbers ?? true,
        headerTemplate:   '<div></div>',
        footerTemplate,
      });

      this.logger.log(`[PDF] Generated in ${Date.now() - start}ms (${pdfBuffer.length} bytes)`);
      return Buffer.from(pdfBuffer);
    } catch (err) {
      this.logger.error(`[PDF] Generation failed: ${(err as Error).message}`);
      throw err;
    } finally {
      await page.close().catch(() => { /* ignore */ });
    }
  }

  /**
   * Helper que envuelve el body con el layout base Nova-AudiTech.
   * Si pasas HTML completo, usa generateFromHtml directamente.
   */
  async generateBranded(opts: {
    title:    string;
    subtitle?: string;
    body:     string;
    options?: PdfOptions;
  }): Promise<Buffer> {
    const html = this.renderBrandedLayout({ ...opts, cover: opts.options?.cover, format: opts.options?.format });
    return this.generateFromHtml(html, opts.options);
  }

  // ─── Layout HTML base ────────────────────────────────────────────────────

  renderBrandedLayout(opts: {
    title:    string;
    subtitle?: string;
    body:     string;
    cover?:   boolean;
    /** Tamaño de papel: carta (por defecto) u oficio. La portada ocupa una página completa de ese tamaño. */
    format?:  PaperFormat;
  }): string {
    const now = new Date();
    const format = opts.format ?? 'Letter';
    // Alto de la portada = alto útil de la página (carta 11 in / oficio 13 in, menos márgenes de 22 y 20 mm) con holgura para no dejar una segunda página casi vacía.
    const coverHeight = coverHeightMm(format);
    // Etiquetas del semáforo (manual p. 11): relleno del color + texto en tinta oscura + ícono de barras; 3 px, sin píldora. El amarillo nunca es texto.
    const fill = (c: keyof typeof SEMAFORO) => `background: ${SEMAFORO[c]}; color: ${SEMAFORO_INK}; border: 0;`;
    const levelCss = (cls: string, level: keyof typeof RISK_LEVELS) =>
      `.${cls} { ${fill(RISK_LEVELS[level].color)} } .${cls}::before { content: ''; display: inline-block; width: 3.2mm; height: 3.2mm; margin-right: 1.2mm; vertical-align: -0.6mm; background: ${barsBackground(RISK_LEVELS[level].bars)} center / contain no-repeat; }`;
    const semCss = SEM_ORDER.map((c) => `.sem-${c} { ${fill(c)} }`).join(' ');
    return `<!DOCTYPE html>
<html lang="es">
<head>
  <meta charset="utf-8">
  <title>${escFooter(opts.title)}</title>
  <style>
    /* Identidad Nova-AudiTech, dirección «Cuaderno contable» (lámina R1): papel claro, reglas finas, esquinas de ${BRAND_RADIUS_PX} px y cifras tabulares. Los valores salen de common/brand/brand.ts. */
    @page { size: ${pageSizeCss(format)}; }
    * { box-sizing: border-box; }
    body {
      margin: 0; padding: 0;
      font-family: ${BRAND_FONT.body};
      color: ${BRAND.text}; font-size: 11pt; line-height: 1.5;
      background: ${BRAND.panel};
    }
    .pdf-cover {
      height: ${coverHeight}mm; page-break-after: always; display: flex; flex-direction: column; justify-content: space-between;
      background: ${BRAND.bg}; padding: 18mm 15mm 10mm 15mm; border-bottom: 3px double ${BRAND.text};
    }
    .pdf-cover .logo { width: 120mm; }
    .pdf-cover .logo svg { display: block; width: 100%; height: auto; }
    .pdf-cover .cover-title { font-family: ${BRAND_FONT.display}; font-size: 26pt; font-weight: 600; line-height: 1.15; letter-spacing: -0.5px; margin: 0; }
    .pdf-cover .cover-subtitle { font-size: 14pt; color: ${BRAND.muted}; margin: 4mm 0 0 0; }
    .pdf-cover .cover-date { font-size: 10.5pt; color: ${BRAND.muted}; margin: 8mm 0 0 0; }
    .copyright { display: flex; align-items: center; gap: 2mm; font-size: 10px; color: ${BRAND.muted}; line-height: 1.3; }
    .copyright img { width: 3.2mm; height: 3.2mm; flex: none; }
    .pdf-end { margin-top: 10mm; padding-top: 3mm; border-top: 1px solid ${BRAND.line}; page-break-inside: avoid; }
    .pdf-header {
      background: ${BRAND.bg};
      color: ${BRAND.text};
      padding: 16mm 15mm 8mm 15mm;
      border-bottom: 3px double ${BRAND.text};
      page-break-after: avoid;
    }
    .pdf-header .brand {
      font-family: ${BRAND_FONT.display};
      font-size: 9pt; font-weight: 600; letter-spacing: 1.5px;
      color: ${BRAND.accent}; text-transform: uppercase;
    }
    .pdf-header .title {
      font-family: ${BRAND_FONT.display};
      font-size: 22pt; font-weight: 600; margin-top: 5mm; line-height: 1.2;
      letter-spacing: -0.3px;
    }
    .pdf-header .subtitle {
      font-size: 11pt; margin-top: 3mm; color: ${BRAND.muted};
    }
    .pdf-body {
      padding: 8mm 15mm 12mm 15mm;
    }
    h1 { font-family: ${BRAND_FONT.display}; font-weight: 600; font-size: 16pt; margin: 12mm 0 4mm 0; color: ${BRAND.text}; page-break-after: avoid; }
    h2 { font-family: ${BRAND_FONT.display}; font-weight: 600; font-size: 13pt; margin: 10mm 0 3mm 0; color: ${BRAND.text}; page-break-after: avoid; border-bottom: 1px solid ${BRAND.line}; padding-bottom: 2mm; }
    h3 { font-family: ${BRAND_FONT.display}; font-weight: 600; font-size: 11pt; margin: 6mm 0 2mm 0; color: ${BRAND.text}; page-break-after: avoid; }
    p { margin: 0 0 3mm 0; }
    table { width: 100%; border-collapse: collapse; margin: 4mm 0; font-size: 9.5pt; page-break-inside: auto; font-variant-numeric: tabular-nums; }
    thead { display: table-header-group; }
    tr { page-break-inside: avoid; }
    th, td { border: 0; border-bottom: 1px solid ${BRAND.line}; padding: 2.5mm 3mm; text-align: left; vertical-align: top; }
    th { background-color: transparent; color: ${BRAND.muted}; font-weight: 600; font-size: 9pt; text-transform: uppercase; letter-spacing: 0.5px; border-bottom: 1px solid ${BRAND.text}; }
    tfoot td { border-top: 1px solid ${BRAND.text}; border-bottom: 3px double ${BRAND.text}; font-weight: 600; }
    .badge {
      display: inline-block; padding: 1mm 2.5mm; border-radius: 3px;
      font-size: 8.5pt; font-weight: 600; line-height: 1;
    }
    /* Riesgo en cuatro niveles: Crítico 4 barras rojo, Alto 3 naranja, Medio 2 amarillo, Bajo 1 verde; sin nivel, gris. */
    ${levelCss('badge-critical', 'critico')}
    ${levelCss('badge-high', 'alto')}
    ${levelCss('badge-medium', 'medio')}
    ${levelCss('badge-low', 'bajo')}
    .badge-info { ${fill('gris')} }
    /* Estados (no son nivel de riesgo, sin barras): rojo incumplimiento, naranja alerta, amarillo en revisión, verde conforme, gris cerrado. */
    ${semCss}
    .grid-2 { display: grid; grid-template-columns: 1fr 1fr; gap: 4mm; }
    .kv { font-size: 9.5pt; }
    .kv-label { font-weight: 600; color: ${BRAND.muted}; }
    .meta-strip {
      background-color: ${BRAND.bg}; border: 1px solid ${BRAND.line}; border-radius: ${BRAND_RADIUS_PX}px;
      padding: 4mm 5mm; margin: 4mm 0; font-size: 10pt;
    }
    .meta-strip dt { font-weight: 600; color: ${BRAND.muted}; }
    .meta-strip dd { margin: 0 0 2mm 0; }
    .text-muted { color: ${BRAND.muted}; }
    .text-small { font-size: 9pt; }
    .pre-wrap { white-space: pre-wrap; }
    .page-break { page-break-after: always; }
    .no-break { page-break-inside: avoid; }
    .mono { font-family: ${BRAND_FONT.mono}; font-variant-numeric: tabular-nums; }
    .signature-block {
      margin-top: 16mm; padding-top: 6mm; border-top: 1px solid ${BRAND.lineStrong};
      font-size: 10pt;
    }
    .signature-line { display: inline-block; width: 70mm; border-bottom: 1px solid ${BRAND.text}; margin-bottom: 1mm; }
    blockquote {
      border-left: 3px solid ${BRAND.accent};
      padding: 2mm 0 2mm 5mm;
      margin: 4mm 0;
      background-color: ${BRAND.bg};
      font-style: italic;
      color: ${BRAND.muted};
    }
  </style>
</head>
<body>
  ${opts.cover ? `<section class="pdf-cover">
    <div class="logo">${LOCKUP_CLARO_SVG}</div>
    <div>
      <h1 class="cover-title" style="margin:0;border:0;padding:0">${escFooter(opts.title)}</h1>
      ${opts.subtitle ? `<p class="cover-subtitle">${escFooter(opts.subtitle)}</p>` : ''}
      <p class="cover-date">${formatDocDate(now)}</p>
    </div>
    <p class="copyright"><img src="${svgDataUri(NT_ISOTYPE_CLARO_SVG)}" alt="" /><span>${escFooter(copyrightText('full', now.getFullYear()))}</span></p>
  </section>` : ''}
  <header class="pdf-header">
    <div class="brand">Nova-AudiTech</div>
    <div class="title">${escFooter(opts.title)}</div>
    ${opts.subtitle ? `<div class="subtitle">${escFooter(opts.subtitle)}</div>` : ''}
  </header>
  <main class="pdf-body">
    ${opts.body}
    <p class="copyright pdf-end"><img src="${svgDataUri(NT_ISOTYPE_CLARO_SVG)}" alt="" /><span>${escFooter(copyrightText('full', now.getFullYear()))}</span></p>
  </main>
</body>
</html>`;
  }
}
