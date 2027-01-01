import { PaperSectionsService } from './paper-sections.service';

/** Volver a pulsar un botón de traer datos no borra lo que el auditor escribió. */
type Row = Record<string, unknown>;

function serviceWith(paperCode: string, sections: Record<string, Row[]>, team: string[] = []) {
  const saved: Record<string, Row[]> = {};
  const prisma = {
    workingPaper: { findFirst: async ({ where }: { where: { paperCode: string } }) => ({ id: where.paperCode }) },
    paperSection: {
      findUnique: async ({ where }: { where: { paperId_sectionKey: { paperId: string; sectionKey: string } } }) => {
        const { paperId, sectionKey } = where.paperId_sectionKey;
        const value = sections[`${paperId}:${sectionKey}`];
        return value ? { value } : null;
      },
      update: async ({ where, data }: { where: { paperId_sectionKey: { sectionKey: string } }; data: { value: Row[] } }) => {
        saved[where.paperId_sectionKey.sectionKey] = data.value;
      },
    },
    auditTeam: { findMany: async () => team.map((name) => ({ role: 'AUDITOR', user: { name } })) },
  };
  const service = new PaperSectionsService(
    prisma as never, { onSectionUpdated: async () => undefined } as never, {} as never, {} as never, {} as never,
  );
  jest.spyOn(service as never as { assertPaperWritable: () => unknown }, 'assertPaperWritable')
    .mockResolvedValue({ paperCode, auditId: 'a' } as never);
  return { service, saved };
}

describe('traer datos conserva el trabajo del auditor', () => {
  it('riesgos de PT-A2: la fila con controles se queda y solo entra el riesgo nuevo', async () => {
    const evaluated = { _origen: 'PT_A2', _clave: 'fraude en ingresos', Riesgo: 'Fraude en ingresos', 'Control Mitigante': 'Doble firma' };
    const { service, saved } = serviceWith('PT-MRCI', {
      'm:S1': [evaluated],
      'PT-A2:S6': [{ 'Área': 'Ingresos', 'Riesgo significativo': 'Fraude en ingresos' }, { 'Área': 'Inventario', 'Riesgo significativo': 'Inventario obsoleto' }],
    });
    const out = await service.propagateRiesgosToMrci('m', {} as never);
    expect(out).toMatchObject({ added: 1 });
    expect(saved.S1).toHaveLength(2);
    expect(saved.S1[0]).toMatchObject({ 'Control Mitigante': 'Doble firma' });
  });

  it('segregación: no reescribe la conclusión ni duplica, y la fila nueva nace sin conclusión', async () => {
    const source = [{ 'Proceso': 'Compras', '¿Segregación Adecuada?': 'No' }];
    const first = serviceWith('PT-MRCI', { 'PT-A3:S10': source });
    await first.service.propagateSegregacionToMrci('m', {} as never);
    expect(first.saved.S1[0]['Impacto Potencial en el Dictamen']).toBe('');

    const judged = { ...first.saved.S1[0], 'Impacto Potencial en el Dictamen': 'Salvedad' };
    const again = serviceWith('PT-MRCI', { 'PT-A3:S10': source, 'm:S1': [judged] });
    const result = await again.service.propagateSegregacionToMrci('m', {} as never);
    expect(result.added).toBe(0);
    expect(again.saved.S1).toBeUndefined();
  });

  it('equipo: las horas digitadas se conservan al agregar a la persona nueva', async () => {
    const { service, saved } = serviceWith('PT-MEMO', { 'm:S6': [{ _origen: 'AUDIT_TEAM', Nombre: 'Ana', 'Fase Ejecución': '40' }] }, ['Ana', 'Beto']);
    await service.propagateEquipoToMemo('m', {} as never);
    expect(saved.S6).toHaveLength(2);
    expect(saved.S6[0]).toMatchObject({ Nombre: 'Ana', 'Fase Ejecución': '40' });
  });
});

describe('abrir un campo y salir no es editarlo', () => {
  it('un valor igual no escribe ni marca a los papeles que dependen de él', async () => {
    const current = { value: { b: 2, a: 1 }, isStale: true };
    const { service } = serviceWith('PT-A1', {});
    const prisma = (service as never as { prisma: { paperSection: Record<string, unknown> } }).prisma;
    const upsert = jest.fn();
    prisma.paperSection.findUnique = async () => current;
    prisma.paperSection.upsert = upsert;
    await expect(service.updateSection('p', 'S1', { a: 1, b: 2 }, {} as never)).resolves.toBe(current);
    expect(upsert).not.toHaveBeenCalled();
  });
});
