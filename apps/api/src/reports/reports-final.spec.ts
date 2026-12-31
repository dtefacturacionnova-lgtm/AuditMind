import { renderAuditReportBody } from '../pdf/pdf-templates';
import { ReportsService } from './reports.service';

const user = { id: 'u1', role: 'ADMIN', organizationId: 'o1' } as any;
const hallazgo = (id: string, status: string) => ({
  id, status, title: `Hallazgo ${id}`, severity: 'HIGH', condition: 'c', criteria: 'cr', cause: 'ca', effect: 'e', actions: [],
});

function servicio(pdf: any = {}) {
  const prisma: any = {
    audit: { findFirst: jest.fn(async () => ({
      id: 'abcdef123456', title: 'Tesorería 2026', type: 'INTERNAL', status: 'REVIEW', isInvestigationMode: false,
      auditEntity: { name: 'Tesorería' }, organization: { name: 'Org' },
      team: [{ role: 'LEAD', user: { id: 'u1', name: 'Ana Pérez' } }],
      findings: [hallazgo('aprobado', 'APPROVED'), hallazgo('borrador', 'DRAFT')],
      workingPapers: [], pbcRequests: [], externalConfirmations: [],
    })) },
    workingPaper: { findFirst: jest.fn(async () => null), findMany: jest.fn(async () => []) },
  };
  return new ReportsService(prisma, pdf);
}

describe('informe de auditoría', () => {
  it('el final solo lleva hallazgos aprobados; el preliminar los lleva todos', async () => {
    const final: any = await servicio().getAuditReport('a1', user);
    expect(final.findings.map((f: any) => f.id)).toEqual(['aprobado']);
    expect(final.excludedFindings).toBe(1);
    const preliminar: any = await servicio().getAuditReport('a1', user, 'preliminary');
    expect(preliminar.findings).toHaveLength(2);
  });

  it('el PDF sale con los datos del encargo y marcado como borrador', async () => {
    const generateBranded = jest.fn(async (_: any) => Buffer.from(''));
    await servicio({ generateBranded }).generateAuditPdf('a1', user, 'Letter', 'preliminary');
    const { title, subtitle, body } = generateBranded.mock.calls[0][0];
    expect(title).toBe('BORRADOR — Informe de Auditoría — abcdef12');
    expect(subtitle).toBe('Tesorería 2026');
    for (const texto of ['Ana Pérez', 'Auditor responsable', 'Auditoría interna', 'Alto', 'BORRADOR']) expect(body).toContain(texto);
  });

  it('sin respuesta, el final lo dice', () => {
    const body = renderAuditReportBody({ audit: { title: 't', code: 'c', type: 'FISCAL' }, findings: [hallazgo('x', 'APPROVED') as any] });
    expect(body).toContain('No se recibió respuesta.');
  });
});
