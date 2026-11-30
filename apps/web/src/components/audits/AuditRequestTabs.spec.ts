import { readFileSync } from 'fs';
import { join } from 'path';

const read = (...p: string[]) => readFileSync(join(__dirname, '..', '..', ...p), 'utf-8');
const tabs = readFileSync(join(__dirname, 'AuditRequestTabs.tsx'), 'utf-8');

/** Las pestañas PBC y Confirmaciones de la auditoría muestran el listado dentro de la auditoría (antes eran un «aparecerán aquí» con un enlace). */
describe('pestañas PBC y Confirmaciones de la auditoría', () => {
  it('la auditoría las monta con su ID y ya no usa la pestaña vacía', () => {
    const page = read('app', 'dashboard', 'audits', '[id]', 'page.tsx');
    expect(page).toContain("{activeTab === 'pbc' && <PbcAuditTab auditId={id} />}");
    expect(page).toContain("{activeTab === 'confirmations' && <ConfirmationsAuditTab auditId={id} />}");
    expect(page).not.toContain('EmptyTab');
    expect(page).not.toContain('aparecerán aquí');
  });

  it('cada pestaña lista las de ESA auditoría y cada fila lleva al detalle', () => {
    expect(tabs).toContain('usePbcRequestsForAudit(auditId)');
    expect(tabs).toContain('useConfirmationsForAudit(auditId)');
    expect(tabs).toContain('href={`/dashboard/pbc/${req.id}`}');
    expect(tabs).toContain('href={`/dashboard/confirmations/${conf.id}`}');
  });

  it('«Nueva…» abre el formulario del módulo con la auditoría puesta (?auditId=…&nueva=1) y hay estado de carga, vacío y error', () => {
    expect(tabs).toContain('`${base}&nueva=1`');
    expect(tabs).toContain('No hay solicitudes PBC en esta auditoría');
    expect(tabs).toContain('No hay confirmaciones externas en esta auditoría');
    expect(tabs).toContain('No se pudieron cargar las solicitudes PBC.');
    expect(tabs).toContain('No se pudieron cargar las confirmaciones.');
    expect(tabs).toContain('animate-pulse');
  });

  it('las dos páginas del módulo abren el formulario con ?nueva=1', () => {
    expect(read('app', 'dashboard', 'pbc', 'page.tsx')).toContain("useState(params.get('nueva') === '1')");
    expect(read('app', 'dashboard', 'confirmations', 'page.tsx')).toContain("useState(params.get('nueva') === '1')");
  });
});
