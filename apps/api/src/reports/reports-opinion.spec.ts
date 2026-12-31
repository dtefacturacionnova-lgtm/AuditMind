/* eslint-disable @typescript-eslint/no-explicit-any */
import { ReportsService } from './reports.service';

/** El reporte solo muestra la opinión que definió el auditor; los hallazgos dan un indicador aparte. */
const user = { id: 'u1', role: 'AUDIT_MANAGER', organizationId: 'org1' } as any;

async function report(opts: { auditOpinion?: string; dictamen?: any; findings?: any[] } = {}) {
  const audit = {
    id: 'a1', title: 'A', auditOpinion: opts.auditOpinion ?? null, isInvestigationMode: false,
    findings: opts.findings ?? [], workingPapers: [], pbcRequests: [], externalConfirmations: [], team: [],
    organization: { name: 'Org' }, auditEntity: null, estimatedHours: 0, actualHours: 0,
  };
  const prisma: any = {
    audit: { findFirst: async () => audit },
    workingPaper: { findFirst: async () => opts.dictamen ?? null },
  };
  return (await new ReportsService(prisma, {} as any).getAuditReport('a1', user)) as any;
}

const dictamen = (value: string, status = 'IN_PROGRESS') => ({ status, signedOffAt: null, sections: [{ value }] });

describe('Opinión del reporte de auditoría', () => {
  it('sin hallazgos ni dictamen: «Sin calificación», no «Satisfactorio»', async () => {
    const r = await report();
    expect(r).toMatchObject({ overallOpinion: 'NOT_RATED', opinionSource: 'NONE', findingsIndicator: 'SATISFACTORY' });
  });

  it('toma la opinión del dictamen y avisa si no está firmado', async () => {
    const r = await report({ dictamen: dictamen('OPINION_ADVERSA') });
    expect(r).toMatchObject({ overallOpinion: 'OPINION_ADVERSA', opinionSource: 'DICTAMEN', opinionDraft: true });
    expect((await report({ dictamen: dictamen('SIN_MODIFICAR', 'SIGNED_OFF') })).opinionDraft).toBe(false);
  });

  it('un hallazgo crítico abierto cambia el indicador, no la opinión', async () => {
    const r = await report({ findings: [{ severity: 'CRITICAL', status: 'OPEN', actions: [] }] });
    expect(r).toMatchObject({ overallOpinion: 'NOT_RATED', findingsIndicator: 'CRITICAL' });
  });

  it('un dictamen firmado manda sobre la calificación guardada en la auditoría', async () => {
    const firmado = { ...dictamen('OPINION_ADVERSA'), signedOffAt: new Date() };
    const r = await report({ auditOpinion: 'SATISFACTORY', dictamen: firmado });
    expect(r).toMatchObject({ overallOpinion: 'OPINION_ADVERSA', opinionSource: 'DICTAMEN', opinionDraft: false });
  });

  it('la calificación guardada en la auditoría tiene prioridad sobre un borrador', async () => {
    const r = await report({ auditOpinion: 'NEEDS_IMPROVEMENT', dictamen: dictamen('OPINION_ADVERSA') });
    expect(r).toMatchObject({ overallOpinion: 'NEEDS_IMPROVEMENT', opinionSource: 'AUDIT' });
  });
});
