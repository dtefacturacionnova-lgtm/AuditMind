import { PaperConsolidationService } from './paper-consolidation.service';
import { PROPOSAL_REASON, pendingProposal, planConsolidation, readRecord } from './consolidation-proposals';

describe('planConsolidation', () => {
  const existing = (o: Record<string, unknown>) => new Map(Object.entries(o));

  it('llena lo vacío, conserva lo escrito y propone la versión nueva', () => {
    const plan = planConsolidation(existing({ S2: '', S8: 'Mi conclusión' }), { S2: 'IA 2', S8: 'IA 8', S99: 'no existe' }, {});
    expect(plan.write).toEqual({ S2: 'IA 2' });
    expect(plan.proposed).toEqual(['S8']);
    expect(plan.record.S8.proposal).toBe('IA 8');
    expect(plan.record.S99).toBeUndefined();
  });

  it('lo que redactó la IA y nadie tocó se actualiza; si se corrigió una palabra, no', () => {
    const first = planConsolidation(existing({ S2: null, S3: null }), { S2: 'Texto IA', S3: 'Otro IA' }, {});
    const second = planConsolidation(existing({ S2: 'Texto IA', S3: 'Otro IA corregido' }), { S2: 'Nuevo 2', S3: 'Nuevo 3' }, first.record);
    expect(second.write).toEqual({ S2: 'Nuevo 2' });
    expect(second.proposed).toEqual(['S3']);
  });

  it('aceptar la propuesta deja el texto como de la IA; rechazarla lo sigue protegiendo', () => {
    const { record } = planConsolidation(existing({ S8: 'Mío' }), { S8: 'IA' }, {});
    expect(planConsolidation(existing({ S8: 'IA' }), { S8: 'IA otra' }, record).write).toEqual({ S8: 'IA otra' });
    expect(planConsolidation(existing({ S8: 'Mío' }), { S8: 'IA otra' }, record).proposed).toEqual(['S8']);
  });

  it('la propuesta solo se ofrece mientras el aviso sea el de la consolidación', () => {
    const { record } = planConsolidation(existing({ S8: 'Mío' }), { S8: 'IA' }, {});
    expect(pendingProposal({ sectionKey: 'S8', isStale: true, staleReason: PROPOSAL_REASON }, record)).toBe('IA');
    expect(pendingProposal({ sectionKey: 'S8', isStale: false, staleReason: null }, record)).toBeNull();
    expect(pendingProposal({ sectionKey: 'S8', isStale: true, staleReason: 'Cambió PT-A2' }, record)).toBeNull();
  });
});

describe('reconsolidar PT-MEMO', () => {
  async function run(mode?: 'merge' | 'overwrite') {
    const rows: Record<string, { value: unknown; isStale?: boolean; staleReason?: string | null }> = {
      S2: { value: '' }, S8: { value: 'Conclusión del auditor' },
    };
    let paper: Record<string, unknown> = { status: 'DRAFT', signedOffAt: null, narrative: null, version: 1, content: { procedures: [1] } };
    const prisma = {
      workingPaper: { findUnique: async () => paper, update: async ({ data }: { data: Record<string, unknown> }) => { paper = { ...paper, ...data }; } },
      workingPaperVersion: { create: async () => undefined },
      paperSection: {
        findMany: async () => Object.entries(rows).map(([sectionKey, r]) => ({ sectionKey, ...r })),
        updateMany: async ({ where, data }: { where: { sectionKey: string | { in: string[] } }; data: object }) => {
          const keys = typeof where.sectionKey === 'string' ? [where.sectionKey] : where.sectionKey.in;
          for (const k of keys) if (rows[k]) Object.assign(rows[k], data);
        },
      },
      $queryRaw: async () => [],
      $transaction: async (fn: (tx: unknown) => unknown) => fn(prisma),
    };
    const service = new PaperConsolidationService(prisma as never, { get: () => undefined } as never);
    jest.spyOn(service as never as { generateSections: () => unknown }, 'generateSections')
      .mockResolvedValue({ S2: 'Negocio IA', S8: 'Conclusión IA' } as never);
    await service.handleConsolidate({ paperId: 'p', paperCode: 'PT-MEMO', auditId: 'a', auditTitle: 'A', sourceData: [], mode });
    return { rows, paper };
  }

  it('no toca la conclusión del auditor y deja la propuesta', async () => {
    const { rows, paper } = await run();
    expect(rows.S2.value).toBe('Negocio IA');
    expect(rows.S8).toMatchObject({ value: 'Conclusión del auditor', isStale: true, staleReason: PROPOSAL_REASON });
    expect(readRecord(paper.content).S8.proposal).toBe('Conclusión IA');
    expect((paper.content as { procedures: unknown }).procedures).toEqual([1]);
    expect(paper.narrative).toContain('Conclusión del auditor');
    expect(paper.narrative).not.toContain('Conclusión IA');
  });

  it('con «reemplazar todo» sí lo cambia', async () => {
    expect((await run('overwrite')).rows.S8).toMatchObject({ value: 'Conclusión IA', isStale: false });
  });
});
