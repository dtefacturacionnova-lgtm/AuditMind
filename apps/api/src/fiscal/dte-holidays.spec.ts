import { dteHolidays } from './dte-holidays';
import { DteValidatorService } from './dte-validator.service';

const prisma = (rows: Array<{ date: string; recurring: boolean }>) => ({
  holidayConfig: {
    findMany: async ({ where }: { where: { recurring?: boolean } }) =>
      rows.filter((r) => where.recurring === undefined || r.recurring === where.recurring).map((r) => ({ date: new Date(r.date), recurring: r.recurring })),
  },
}) as never;

describe('feriados de la validación de DTE', () => {
  it('un año sin calendario propio queda como no evaluado, pero los recurrentes se aplican', async () => {
    const out = await dteHolidays(prisma([{ date: '2026-09-15', recurring: true }]), 'o', ['2027-03-01', '2026-03-01']);
    expect(out.missingYears).toEqual([2027]);
    expect(out.holidays).toEqual(expect.arrayContaining(['2027-09-15', '2026-12-25']));
    const result = new DteValidatorService().validate([{ numeroCorrelativo: '1', fecha: '2027-03-01' } as never], out.holidays, out.missingYears);
    expect(result.recommendation).toContain('Feriados NO evaluados para 2027');
  });

  it('con el calendario del año cargado no hay aviso', async () => {
    const out = await dteHolidays(prisma([{ date: '2027-03-25', recurring: false }]), 'o', ['2027-03-25']);
    expect(out).toEqual({ holidays: ['2027-03-25'], missingYears: [] });
  });
});
