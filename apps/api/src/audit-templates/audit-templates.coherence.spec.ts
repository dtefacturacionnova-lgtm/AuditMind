import { AuditType, FieldType, WpKind } from '@prisma/client';
import { linkSections } from '../working-papers/link-fields';
import { ALLOWED_CODES_BY_AUDIT_TYPE, PAPER_CATALOGUE } from '../working-papers/paper-catalogue';
import { PAPER_TEMPLATES } from '../working-papers/paper-templates';
import { PULLS, REFERENCE_SECTIONS, parseSourceRef } from '../working-papers/source-sections';
import { parseColumnsFromAiHint } from '../../../web/src/lib/matrix-columns';
import { AuditTemplatesService } from './audit-templates.service';

/** Red para las plantillas: cada regla evita un papel que el auditor abriría vacío, roto o con una promesa falsa. */
interface Seed { name: string; auditTypes: string[]; sections: { weight?: number }[]; papers: { code: string; wpKind: WpKind; paperCode?: string }[]; links?: { sourceCode: string; targetCode: string; sourceField: string; targetField: string }[] }
const seeds = (new AuditTemplatesService(null as never, null as never) as unknown as { getSystemTemplates(): Seed[] }).getSystemTemplates();
const all = Object.entries(PAPER_TEMPLATES).flatMap(([code, list]) => list.map((s) => ({ id: `${code}::${s.sectionKey}`, code, s })));

/** Secciones que de verdad llena el sistema, además de las de referencia. Si agrega una aquí, debe existir el código que la escribe. */
const FILLED_BY_CODE = new Set([
  'PT-A4::S3', 'PT-A4::S4', 'PT-A4::S5',                                                             // cálculo de materialidad
  ...['S2', 'S3', 'S4', 'S3b', 'S5b', 'S3c', 'S4b'].map((k) => `PT-MEMO::${k}`),                       // consolidar memorando
  ...['B01', 'B02', 'B03', 'B04', 'B05', 'B06'].flatMap((b) => ['S1', 'S2', 'S3', 'S4', 'S5'].map((k) => `PT-FIN-${b}::${k}`)), // cédulas sumarias
  'PT-FIN-B07::S1', 'PT-FIN-B08::S1', 'PT-FIN-B08::S2', 'PT-FIN-B08::S3', 'PT-FIN-B09::S1', 'PT-NIA530::S4',
]);
const isReference = (code: string, key: string) => !!REFERENCE_SECTIONS[code]?.includes(key);

describe('coherencia de las plantillas del sistema', () => {
  it('todo papel inteligente tiene su formato', () => {
    expect(seeds.flatMap((t) => t.papers.filter((p) => p.wpKind === WpKind.SMART && !PAPER_TEMPLATES[p.paperCode ?? '']).map((p) => `${t.name} ${p.code}`))).toEqual([]);
  });

  it('los pesos de avance de cada plantilla suman 100', () => {
    for (const t of seeds) expect([t.name, t.sections.reduce((s, x) => s + (x.weight ?? 0), 0)]).toEqual([t.name, 100]);
  });

  it('todos los tipos de auditoría tienen plantilla', () => {
    const covered = new Set(seeds.flatMap((t) => t.auditTypes));
    expect(Object.values(AuditType).filter((x) => !covered.has(x))).toEqual([]);
  });

  it('los vínculos apuntan a papeles de la plantilla y a secciones que existen', () => {
    const broken = seeds.flatMap((t) => (t.links ?? []).flatMap((l) => [[l.sourceCode, l.sourceField], [l.targetCode, l.targetField]].flatMap(([code, field]) => {
      const paper = t.papers.find((p) => p.code === code || p.paperCode === code);
      if (!paper) return [`${t.name}: no existe ${code}`];
      const sections = PAPER_TEMPLATES[paper.paperCode ?? ''];
      return sections ? linkSections(field).filter((k) => !sections.some((s) => s.sectionKey === k)).map((k) => `${t.name}: ${code}::${k}`) : [];
    })));
    expect(broken).toEqual([]);
  });

  it('lo que dice llenarse solo tiene quién lo llene', () => {
    expect(all.filter(({ id, code, s }) => s.isAutoFilled && !FILLED_BY_CODE.has(id) && !isReference(code, s.sectionKey)).map((x) => x.id)).toEqual([]);
  });

  it('las secciones de referencia y las de «Traer» existen, y sus fuentes también', () => {
    for (const [code, keys] of Object.entries(REFERENCE_SECTIONS)) for (const key of keys) {
      const s = PAPER_TEMPLATES[code].find((x) => x.sectionKey === key)!;
      expect(s).toMatchObject({ fieldType: FieldType.REFERENCE, isAutoFilled: true });
      if (s.sourceRef === 'audit::header') continue;
      for (const { paper, section } of parseSourceRef(s.sourceRef!)) expect(PAPER_TEMPLATES[paper].map((x) => x.sectionKey)).toContain(section);
    }
    for (const [id, pull] of Object.entries(PULLS)) {
      expect(all.map((x) => x.id)).toContain(id);
      if (pull.from) expect(PAPER_TEMPLATES[pull.from]).toBeDefined();
    }
  });

  it('las tablas que llena el auditor tienen columnas', () => {
    expect(all.filter(({ s }) => s.fieldType === FieldType.MATRIX && !s.isAutoFilled && !parseColumnsFromAiHint(s.aiHint).length).map((x) => x.id)).toEqual([]);
  });

  it('todo formato está en el catálogo y todo lo del catálogo tiene formato', () => {
    expect(PAPER_CATALOGUE.map((c) => c.code).sort()).toEqual(Object.keys(PAPER_TEMPLATES).sort());
  });

  it('el catálogo de cada tipo de auditoría ofrece los formatos que usa su plantilla', () => {
    const missing = seeds.flatMap((t) => t.auditTypes.flatMap((type) => t.papers
      .filter((p) => p.paperCode && PAPER_TEMPLATES[p.paperCode] && !ALLOWED_CODES_BY_AUDIT_TYPE[type]?.includes(p.paperCode))
      .map((p) => `${type} ${p.paperCode}`)));
    expect([...new Set(missing)]).toEqual([]);
  });
});
