/* eslint-disable @typescript-eslint/no-explicit-any */
import { PaperVersionsService } from './paper-versions.service';
import { conservarAdjuntosEnContenido, conservarAdjuntosEnFilas } from './preserve-evidence';

const user: any = { id: 'u1', organizationId: 'o1' };
const paper = { id: 'wp1', version: 3, content: { text: 'actual' }, narrative: 'Narrativa actual' };

function setup(target: any) {
  const update = jest.fn();
  const prisma: any = {
    workingPaperVersion: { findUnique: jest.fn().mockResolvedValue({ paperId: 'wp1', version: 2, ...target }), create: jest.fn() },
    paperSection: { findMany: jest.fn().mockResolvedValue([]), updateMany: jest.fn() },
    workingPaper: { update, findUnique: jest.fn().mockResolvedValue({ version: 4 }) },
  };
  const svc = new PaperVersionsService(prisma);
  jest.spyOn(svc as any, 'assertPaperAccess').mockResolvedValue(paper);
  return { svc, update };
}

describe('restaurar una versión de un papel', () => {
  it('una versión de guardado devuelve el contenido y no borra la narrativa', async () => {
    const { svc, update } = setup({ content: { text: 'anterior' }, narrative: null, sectionsSnapshot: null });
    await svc.restoreVersion('wp1', 'v2', undefined, user);
    const data = update.mock.calls[0][0].data;
    expect(data.content).toEqual({ text: 'anterior' });
    expect(data).not.toHaveProperty('narrative');
  });

  it('una versión sin nada que restaurar lo dice en vez de responder que restauró', async () => {
    const { svc, update } = setup({ content: {}, narrative: null, sectionsSnapshot: null });
    await expect(svc.restoreVersion('wp1', 'v2', undefined, user)).rejects.toThrow('no guardó contenido');
    expect(update).not.toHaveBeenCalled();
  });
});

describe('restaurar no retrocede la evidencia adjunta', () => {
  const doc = { id: 'a1', filename: 'contrato.pdf' };

  it('en el contenido conserva los adjuntos de hoy y las filas con evidencia que la versión no tenía', () => {
    const actual = {
      procedures: [{ id: 'p1', text: 'nuevo', attachments: [doc] }, { id: 'p2', text: 'agregado', attachments: [doc] }],
      accountScheduleEvidence: { r1: { attachments: [doc] } },
    };
    const out = conservarAdjuntosEnContenido(actual, { procedures: [{ id: 'p1', text: 'viejo' }] });
    expect(out.procedures).toEqual([{ id: 'p1', text: 'viejo', attachments: [doc] }, actual.procedures[1]]);
    expect(out.accountScheduleEvidence).toEqual(actual.accountScheduleEvidence);
  });

  it('no reaparece un adjunto que se quitó, y en una tabla la fila sin identificador se reconoce por sus datos', () => {
    const vigente = [{ _id: 'f1', riesgo: 'X', _attachments: '[{"id":"a1"}]' }, { _id: 'f2', riesgo: 'Y' }];
    const version = [{ riesgo: 'X' }, { _id: 'f2', riesgo: 'Y anterior', _attachments: '[{"id":"quitado"}]' }];
    expect(conservarAdjuntosEnFilas(vigente, version)).toEqual([
      { _id: 'f1', riesgo: 'X', _attachments: '[{"id":"a1"}]' },
      { _id: 'f2', riesgo: 'Y anterior' },
    ]);
  });
});

describe('restaurar una cédula no repite cuentas', () => {
  const doc = { id: 'a1' };

  it('reconoce la cuenta aunque la versión no tenga identificador o tenga otro, y usa el vigente', () => {
    const today = [{ id: 'nuevo', cuenta: '1101', saldo_actual: 100, nota_auditor: 'ok', attachments: [doc] }];
    for (const version of [[{ cuenta: '1101', saldo_actual: 90 }], [{ id: 'viejo', cuenta: '1101', saldo_actual: 90 }]]) {
      expect(conservarAdjuntosEnFilas(today, version)).toEqual([{ id: 'nuevo', cuenta: '1101', saldo_actual: 90, attachments: [doc] }]);
    }
  });

  it('no quita una fila cuyos adjuntos están guardados aparte', () => {
    const today = [{ id: 'r9', cuenta: '1200' }];
    expect(conservarAdjuntosEnFilas(today, [], { r9: { attachments: [doc] } })).toEqual(today);
  });
});
