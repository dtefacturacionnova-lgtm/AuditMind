import { readFileSync } from 'fs';
import { join } from 'path';

/**
 * «Nueva solicitud» del módulo PBC: el botón de la auditoría manda `?auditId=`; la página debe leerlo y no pedir a mano el ID interno
 * (que no se ve en ninguna pantalla). Sin `?auditId=` se elige la auditoría de una lista, nunca se teclea un ID.
 */
const src = readFileSync(join(__dirname, 'page.tsx'), 'utf-8');

describe('PBC: auditoría de la dirección', () => {
  it('lee ?auditId=, lo manda al formulario y filtra el listado por esa auditoría', () => {
    expect(src).toContain('useSearchParams()');
    expect(src).toContain("params.get('auditId')");
    expect(src).toContain('fixedAuditId={auditId || undefined}');
    expect(src).toContain('usePbcRequestsForAudit(auditId)');
  });

  it('el formulario no pregunta el ID: con auditoría fija muestra su título; sin ella, una lista para elegir', () => {
    expect(src).not.toContain('ID de auditoría');
    expect(src).not.toContain('ej. clxxx');
    expect(src).toContain('fixedAudit.data?.title');
    expect(src).toContain('<select');
    expect(src).toContain('useAudits({ limit: 100 })');
  });

  it('la solicitud se crea con la auditoría fija o la elegida, y no se envía sin auditoría', () => {
    expect(src).toContain("const auditId = fixedAuditId || form.auditId;");
    // F2: el cuerpo lleva además lo que se pide (plantilla, lista, vacío); la auditoría sigue siendo la fija o la elegida.
    expect(src).toContain('...form, auditId,');
    expect(src).toContain('create.mutateAsync(payload)');
    expect(src).toContain('disabled={create.isPending || !auditId ||');
  });

  it('la página va en Suspense (useSearchParams en Next 15)', () => {
    expect(src).toMatch(/<Suspense fallback=\{null\}>\s*<PbcContent \/>/);
  });
});
