import { readFileSync } from 'fs';
import { join } from 'path';
import { PAPER_FORMATS, PAPER_IN, coverHeightMm, pageSizeCss, parsePaper } from './paper';

/** Carta (8.5 × 11 in) u oficio (8.5 × 13 in): el tamaño de papel de los PDF en Latinoamérica. Nunca A4. */
describe('tamaño de papel de los PDF', () => {
  it('carta mide 8.5 × 11 pulgadas y oficio 8.5 × 13 (no el Legal de 8.5 × 14)', () => {
    expect(PAPER_IN.Letter).toEqual({ width: 8.5, height: 11 });
    expect(PAPER_IN.Oficio).toEqual({ width: 8.5, height: 13 });
    expect([...PAPER_FORMATS]).toEqual(['Letter', 'Oficio']);
  });

  it('el parámetro «papel» de la dirección: solo «oficio» (sin importar mayúsculas ni espacios) cambia la carta por defecto', () => {
    expect(parsePaper('oficio')).toBe('Oficio');
    expect(parsePaper('Oficio')).toBe('Oficio');
    expect(parsePaper(' OFICIO ')).toBe('Oficio');
    for (const v of [undefined, null, '', 'carta', 'letter', 'legal', 'a4', 'A4', 42, ['oficio'], {}]) expect(parsePaper(v)).toBe('Letter');
  });

  it('@page usa las pulgadas exactas de cada formato', () => {
    expect(pageSizeCss('Letter')).toBe('Letter');
    expect(pageSizeCss('Oficio')).toBe('8.5in 13in');
  });

  it('la portada cabe en una página: alto útil (alto - 42 mm de márgenes) menos 7 mm de holgura', () => {
    expect(coverHeightMm('Letter')).toBe(230);
    expect(coverHeightMm('Oficio')).toBe(281);
    for (const f of PAPER_FORMATS) expect(coverHeightMm(f)).toBeLessThanOrEqual(PAPER_IN[f].height * 25.4 - 42 - 3);
  });
});

describe('los PDF que se descargan aceptan ?papel=oficio', () => {
  const src = (...p: string[]) => readFileSync(join(__dirname, '..', ...p), 'utf-8');
  const count = (text: string, needle: string) => text.split(needle).length - 1;

  it('informe y hallazgo, papel de trabajo, control interno y CAATs leen el parámetro y lo pasan al generador (carta si no viene)', () => {
    const reports = src('reports', 'reports.controller.ts');
    expect(count(reports, "@Query('papel') papel?: string")).toBe(2);
    expect(reports).toContain('generateAuditPdf(id, user, parsePaper(papel))');
    expect(reports).toContain('generateFindingPdf(id, user, parsePaper(papel))');
    const papers = src('working-papers', 'working-papers.controller.ts');
    expect(papers).toContain('generatePaperPdf(id, user, parsePaper(papel))');
    expect(papers).toContain('format: parsePaper(papel), cover: true');
    const ai = src('ai', 'ai.controller.ts');
    expect(ai).toContain('format: paper,');
    expect(ai).toContain('const paper = parsePaper(papel);');
  });

  it('el generador pide a Puppeteer el ancho y el alto exactos del formato (nada de A4 ni Legal)', () => {
    const svc = src('pdf', 'pdf.service.ts');
    expect(svc).toContain("const paper = PAPER_IN[opts.format ?? 'Letter'];");
    expect(svc).toContain('width:            `${paper.width}in`,');
    expect(svc).toContain('height:           `${paper.height}in`,');
    expect(svc).not.toMatch(/'A4'|'Legal'/);
  });

  it('el PDF que se guarda al firmar un papel sigue en carta (no depende de lo que elija quien descarga)', () => {
    expect(src('working-papers', 'working-papers.service.ts')).toContain("paper: PaperFormat = 'Letter'");
  });
});
