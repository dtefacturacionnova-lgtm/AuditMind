import { readFileSync } from 'fs';
import { join } from 'path';

/** Igual que PBC: el botón de la auditoría manda `?auditId=`; la página lo lee y no pide el ID interno a mano. */
const src = readFileSync(join(__dirname, 'page.tsx'), 'utf-8');

describe('Confirmaciones: auditoría de la dirección', () => {
  it('lee ?auditId=, lo manda al formulario y filtra el listado por esa auditoría', () => {
    expect(src).toContain('useSearchParams()');
    expect(src).toContain("params.get('auditId')");
    expect(src).toContain('fixedAuditId={auditId || undefined}');
    expect(src).toContain('useConfirmationsForAudit(auditId)');
  });

  it('el formulario no pregunta el ID: con auditoría fija muestra su título; sin ella, una lista para elegir', () => {
    expect(src).not.toContain('ID de Auditoría');
    expect(src).not.toContain('ej. audit-01');
    expect(src).toContain('fixedAudit.data?.title');
    expect(src).toContain('<select required value={form.auditId}');
    expect(src).toContain('useAudits({ limit: 100 })');
  });

  it('se crea con la auditoría fija o la elegida y no se envía sin auditoría', () => {
    expect(src).toContain('const auditId = fixedAuditId || form.auditId;');
    expect(src).toContain('create.mutateAsync({ ...form, auditId })');
    expect(src).toContain('disabled={create.isPending || !auditId}');
  });

  it('la página va en Suspense (useSearchParams en Next 15)', () => {
    expect(src).toMatch(/<Suspense fallback=\{null\}>\s*<ConfirmationsContent \/>/);
  });
});
