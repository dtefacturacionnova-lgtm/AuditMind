/* eslint-disable @typescript-eslint/no-explicit-any */
import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { FakeDb } from '../signatures/testing/fake-db';
import { user } from '../signatures/testing/harness';
import { assertCanSign, assertPaperDeletable, isPaperLocked } from '../common/utils/paper-lock.util';
import { PaperSectionsService } from './paper-sections.service';
import { WorkingPapersService } from './working-papers.service';

process.env.SUPABASE_URL ??= 'https://proyecto.supabase.co';
process.env.SUPABASE_SERVICE_ROLE_KEY ??= 'clave-de-prueba';

const auditor = user('AUDITOR', 'u-team');
const manager = user('AUDIT_MANAGER', 'u-manager');

function setup(paper: Record<string, unknown>) {
  const fake = new FakeDb();
  fake.seedAudit({ isInvestigationMode: false });
  fake.seedPaper(paper);
  fake.seedSection();
  const prisma = fake.client;
  const papers = new WorkingPapersService(prisma, null as any, null as any, null as any, null as any, null as any, null as any);
  const sections = new PaperSectionsService(prisma, null as any, null as any, null as any, null as any);
  return { fake, papers, sections, row: () => fake.tables.workingPaper.find((p) => p.id === 'wp1') };
}

const LOCKED: Array<[string, Record<string, unknown>]> = [
  ['firmado', { status: 'SIGNED_OFF' }],
  ['cerrado', { status: 'CLOSED' }],
  ['aprobado (estado antiguo)', { status: 'APPROVED' }],
  ['archivado', { status: 'ARCHIVED' }],
  ['con firma final y estado sin cambiar', { status: 'REVIEWED', signedOffAt: new Date('2026-12-01'), signedOffById: 'u-manager' }],
];

describe('Papeles firmados o cerrados', () => {
  it.each(LOCKED)('%s: no se editan ni el papel ni sus secciones ni sus procedimientos', async (_, paper) => {
    const { papers, sections } = setup(paper);
    await expect(papers.update('wp1', { conclusion: 'cambiada' }, manager)).rejects.toThrow(/firmado o cerrado/);
    await expect(papers.appendProcedure('wp1', {} as any, manager)).rejects.toThrow(/firmado o cerrado/);
    await expect(papers.checkout('wp1', manager)).rejects.toThrow(/firmado o cerrado/);
    await expect(sections.updateSection('wp1', 'S1', 'cambiada', auditor)).rejects.toThrow(/firmado o cerrado/);
    await expect(sections.propagateAjustes('wp1', auditor)).rejects.toThrow(/firmado o cerrado/);
  });

  it.each(LOCKED)('%s: no se elimina, ni siquiera por un gerente', async (_, paper) => {
    const { papers, row } = setup(paper);
    await expect(papers.remove('wp1', manager)).rejects.toBeInstanceOf(BadRequestException);
    expect(row()).toBeDefined();
  });

  it('un papel cerrado y luego reabierto sigue sin poder eliminarse durante el plazo de conservación', async () => {
    const { papers } = setup({ status: 'RETURNED', retentionUntil: new Date(Date.now() + 86_400_000) });
    await expect(papers.remove('wp1', manager)).rejects.toThrow(/conservarse/);
  });

  it('un papel en proceso se elimina como antes', async () => {
    const { papers } = setup({ status: 'IN_PROGRESS' });
    await expect(papers.remove('wp1', auditor)).resolves.toEqual({ deleted: true });
  });

  it('un auditor no puede reabrir; un gerente necesita motivo', async () => {
    const { papers, row } = setup({ status: 'SIGNED_OFF' });
    await expect(papers.updateStatus('wp1', { status: 'IN_PROGRESS' } as any, auditor)).rejects.toBeInstanceOf(ForbiddenException);
    await expect(papers.updateStatus('wp1', { status: 'RETURNED' } as any, manager)).rejects.toThrow(/motivo/);
    expect(row()!.status).toBe('SIGNED_OFF');
  });

  it('reabrir anula la firma final y deja constancia del motivo', async () => {
    const { fake, papers, row } = setup({ status: 'SIGNED_OFF', signedOffAt: new Date('2026-12-01'), signedOffById: 'u-manager' });
    await papers.updateStatus('wp1', { status: 'RETURNED', reviewNotes: 'Falta una confirmación' } as any, manager);
    expect(row()).toMatchObject({ status: 'RETURNED', signedOffAt: null, signedOffById: null, signedOffPdfPath: null });
    expect(fake.tables.workingPaperComment?.[0].content).toMatch(/Reapertura.*firma final anulada.*Falta una confirmación/);
  });

  it('pasar de firmado a cerrado no es reapertura', async () => {
    const { papers, row } = setup({ status: 'SIGNED_OFF', signedOffAt: new Date('2026-12-01') });
    await papers.updateStatus('wp1', { status: 'CLOSED' } as any, manager);
    expect(row()!.status).toBe('CLOSED');
    expect(row()!.signedOffAt).not.toBeNull();
  });

  it.each(['SIGNED_OFF', 'CLOSED', 'ARCHIVED'])('un auditor no pone un papel en %s', async status => {
    const { papers, row } = setup({ status: 'REVIEWED' });
    await expect(papers.updateStatus('wp1', { status } as any, auditor)).rejects.toBeInstanceOf(ForbiddenException);
    expect(row()!.status).toBe('REVIEWED');
  });

  it('una firma ya puesta no se sobrescribe', async () => {
    const firmado = setup({ status: 'IN_PROGRESS', signedOffAt: new Date('2026-12-01'), signedOffById: 'u-manager' });
    for (const level of ['prepare', 'review', 'signoff'] as const) {
      await expect(firmado.papers.signOff('wp1', level, manager)).rejects.toThrow(/ya está firmado/);
    }
    const aprobado = setup({ status: 'APPROVED', reviewedAt: new Date('2026-12-01') });
    await expect(aprobado.papers.signOff('wp1', 'review', manager)).rejects.toThrow(/ya está firmado/);
    expect(() => assertCanSign({ status: 'SIGNED_OFF' }, 'signoff')).not.toThrow();
  });

  it('reglas puras', () => {
    expect(isPaperLocked({ status: 'IN_PROGRESS' })).toBe(false);
    expect(isPaperLocked({ status: 'PENDING_REVIEW' })).toBe(false);
    expect(() => assertPaperDeletable({ status: 'IN_PROGRESS', retentionUntil: new Date('2020-01-01') })).not.toThrow();
  });
});
