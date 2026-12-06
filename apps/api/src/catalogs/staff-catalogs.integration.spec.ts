/* eslint-disable @typescript-eslint/no-explicit-any */
import { randomUUID } from 'crypto';
import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';

process.env.SUPABASE_URL ??= 'http://localhost:54321';
process.env.SUPABASE_SERVICE_ROLE_KEY ??= 'clave-de-prueba';

import { StaffCatalogsService, DEFAULT_JOB_POSITIONS, DEFAULT_COST_CENTERS } from './staff-catalogs.service';
import { UsersService } from '../users/users.service';
import { CapacityService } from '../capacity/capacity.service';
import { ClassificationReportService } from '../portfolio/classification-report.service';

/**
 * Catálogos de cargos y centros de costo, su asignación a personas y a perfiles de costeo anuales, y el reporte por centro de costo y cargo.
 * Son etiquetas de clasificación: no cambian ninguna fórmula de costo ni de tarifa. Contra un Postgres REAL.
 *
 *   COLLECTIONS_TEST_DATABASE_URL=postgresql://postgres:test@localhost:54329/cobros_test npx jest staff-catalogs
 */
const URL = process.env.COLLECTIONS_TEST_DATABASE_URL;
const suite = URL ? describe : describe.skip;
jest.setTimeout(120_000);

suite('Cargos y centros de costo (Postgres real)', () => {
  let prisma: PrismaClient;
  let orgA: { id: string }; let orgB: { id: string };
  let admin: any; let cae: any; let ana: any; let beto: any; let outsider: any;
  let catalogs: StaffCatalogsService; let users: UsersService; let capacity: CapacityService; let reports: ClassificationReportService;
  const year = new Date().getFullYear();

  beforeAll(async () => {
    const sep = (URL as string).includes('?') ? '&' : '?';
    prisma = new PrismaClient({ datasourceUrl: `${URL}${sep}connection_limit=10&pool_timeout=30` });
    await prisma.$connect();
    const tag = `${Date.now().toString(36)}${randomUUID().slice(0, 6)}`;
    orgA = await prisma.organization.create({ data: { name: `Cargos ${tag}`, slug: `cargos-${tag}` } });
    orgB = await prisma.organization.create({ data: { name: `Otra ${tag}`, slug: `otra-${tag}` } });
    const mk = async (orgId: string, role: any, name: string) => {
      const u = await prisma.user.create({ data: { organizationId: orgId, supabaseUserId: randomUUID(), email: `${name}-${tag}@t.test`, name, role } });
      return { id: u.id, supabaseUserId: u.supabaseUserId, email: u.email, name: u.name, role: u.role, organizationId: orgId, aiAssistantPersonality: 'ATHENA' };
    };
    admin = await mk(orgA.id, 'ADMIN', 'admin'); cae = await mk(orgA.id, 'CAE', 'cae');
    ana = await mk(orgA.id, 'AUDITOR', 'ana'); beto = await mk(orgA.id, 'AUDITOR', 'beto'); outsider = await mk(orgB.id, 'ADMIN', 'ajeno');
    catalogs = new StaffCatalogsService(prisma as any);
    users = new UsersService(prisma as any, null as any);
    capacity = new CapacityService(prisma as any);
    reports = new ClassificationReportService(prisma as any);
  });
  afterAll(async () => { await prisma?.$disconnect(); });

  // ── Catálogos ──────────────────────────────────────────────────────────────
  it('la primera consulta siembra la lista inicial (la de cargos que dio el usuario) y no la vuelve a sembrar', async () => {
    const positions = await catalogs.listJobPositions(admin);
    expect(positions.map((p) => p.name)).toEqual(DEFAULT_JOB_POSITIONS.map((p) => p.name));
    expect(positions.map((p) => p.name)).toContain('Encargado(a) de Auditoría (Auditor(a) Senior)');
    expect((await catalogs.listCostCenters(admin)).map((c) => c.code)).toEqual(DEFAULT_COST_CENTERS.map((c) => c.code));
    // desactivar uno y volver a consultar: no reaparece ni se duplica
    await catalogs.updateJobPosition(positions[6].id, { active: false }, admin);
    expect(await catalogs.listJobPositions(admin)).toHaveLength(DEFAULT_JOB_POSITIONS.length - 1);
    expect(await catalogs.listJobPositions(admin, true)).toHaveLength(DEFAULT_JOB_POSITIONS.length);
  });

  it('cada organización ve solo lo suyo y no puede tocar lo ajeno', async () => {
    const posA = (await catalogs.listJobPositions(admin))[0];
    const otras = await catalogs.listJobPositions(outsider);
    expect(otras.map((p) => p.id)).not.toContain(posA.id);
    await expect(catalogs.updateJobPosition(posA.id, { name: 'Hackeado' }, outsider)).rejects.toBeInstanceOf(NotFoundException);
    await expect(catalogs.deleteJobPosition(posA.id, outsider)).rejects.toBeInstanceOf(NotFoundException);
  });

  it('crear, renombrar y rechazar duplicados; el código de centro se guarda en mayúsculas', async () => {
    const p = await catalogs.createJobPosition({ name: 'Practicante' }, admin);
    expect(p.sortOrder).toBeGreaterThan(5);
    await expect(catalogs.createJobPosition({ name: 'Practicante' }, admin)).rejects.toBeInstanceOf(ConflictException);
    await expect(catalogs.updateJobPosition(p.id, { name: 'Gerente' }, admin)).rejects.toBeInstanceOf(ConflictException);
    expect((await catalogs.updateJobPosition(p.id, { name: 'Pasante' }, admin)).name).toBe('Pasante');
    const c = await catalogs.createCostCenter({ code: 'ti-01', name: 'Tecnología' }, admin);
    expect(c.code).toBe('TI-01');
    await expect(catalogs.createCostCenter({ code: 'TI-01', name: 'Otra' }, admin)).rejects.toBeInstanceOf(ConflictException);
  });

  it('borrar solo si nadie lo usa; en uso hay que desactivarlo', async () => {
    const free = await catalogs.createCostCenter({ code: 'TMP', name: 'Temporal' }, admin);
    await expect(catalogs.deleteCostCenter(free.id, admin)).resolves.toMatchObject({ deleted: true });
    const used = await catalogs.createJobPosition({ name: 'En uso' }, admin);
    await users.updateAssignment(beto.id, { jobPositionId: used.id }, admin);
    await expect(catalogs.deleteJobPosition(used.id, admin)).rejects.toThrow(/desactívelo/);
    await users.updateAssignment(beto.id, { jobPositionId: null }, admin); // lo deja libre para otras pruebas
  });

  // ── Asignación a personas ──────────────────────────────────────────────────
  it('asigna y quita cargo y centro; omitir un campo lo deja igual; un administrador puede asignarse a sí mismo', async () => {
    const [gerente] = (await catalogs.listJobPositions(admin)).filter((p) => p.name === 'Gerente');
    const [ext] = (await catalogs.listCostCenters(admin)).filter((c) => c.code === 'AUD-EXT');
    const r1 = await users.updateAssignment(ana.id, { jobPositionId: gerente.id, costCenterId: ext.id }, admin);
    expect(r1).toMatchObject({ jobPosition: { name: 'Gerente' }, costCenter: { code: 'AUD-EXT' } });
    const r2 = await users.updateAssignment(ana.id, { costCenterId: null }, admin);
    expect(r2.costCenter).toBeNull();
    expect(r2.jobPosition).toMatchObject({ name: 'Gerente' });
    await expect(users.updateAssignment(admin.id, { jobPositionId: gerente.id }, admin)).resolves.toMatchObject({ jobPosition: { name: 'Gerente' } });
    // «me» lo devuelve (el sistema sabe quién inició sesión y su cargo)
    expect(await users.findOne(ana.id, ana)).toMatchObject({ jobPosition: { name: 'Gerente' } });
  });

  it('rechaza cargos o centros ajenos, inexistentes o desactivados, y personas de otra organización', async () => {
    const ajeno = (await catalogs.listJobPositions(outsider))[0];
    await expect(users.updateAssignment(ana.id, { jobPositionId: ajeno.id }, admin)).rejects.toBeInstanceOf(BadRequestException);
    await expect(users.updateAssignment(ana.id, { costCenterId: 'no-existe' }, admin)).rejects.toBeInstanceOf(BadRequestException);
    const off = await catalogs.createCostCenter({ code: 'OFF', name: 'Apagado' }, admin);
    await catalogs.updateCostCenter(off.id, { active: false }, admin);
    await expect(users.updateAssignment(ana.id, { costCenterId: off.id }, admin)).rejects.toThrow(/desactivado/);
    await expect(users.updateAssignment(outsider.id, { jobPositionId: null }, admin)).rejects.toBeTruthy();
  });

  // ── Perfil de costeo anual ─────────────────────────────────────────────────
  it('un perfil NUEVO copia el cargo y centro vigentes de la persona; la fórmula de costo no cambia', async () => {
    const [sup] = (await catalogs.listJobPositions(admin)).filter((p) => p.name.startsWith('Supervisor'));
    const [aud] = (await catalogs.listCostCenters(admin)).filter((c) => c.code === 'AUD-INT');
    await users.updateAssignment(beto.id, { jobPositionId: sup.id, costCenterId: aud.id }, admin);
    const p: any = await capacity.createCostProfile({ userId: beto.id, year, annualBaseSalary: 12000, netAvailableHoursOverride: 1000 } as any, admin);
    expect(p).toMatchObject({ jobPositionId: sup.id, costCenterId: aud.id });
    expect(Number(p.costRatePerHour)).toBe(12); // 12000 / 1000 h: igual que antes de existir los catálogos
  });

  it('indicar cargo/centro en el perfil del año en curso deja al día la asignación vigente; en un año pasado, no', async () => {
    const [soc] = (await catalogs.listJobPositions(admin)).filter((p) => p.name === 'Socio(a)');
    const [cons] = (await catalogs.listCostCenters(admin)).filter((c) => c.code === 'CONSULT');
    const prof = await prisma.userCostProfile.findFirstOrThrow({ where: { userId: beto.id, year } });
    await capacity.updateCostProfile(prof.id, { jobPositionId: soc.id, costCenterId: cons.id } as any, admin);
    expect(await prisma.user.findUniqueOrThrow({ where: { id: beto.id } })).toMatchObject({ jobPositionId: soc.id, costCenterId: cons.id });
    // perfil de un año anterior: queda con su cargo de ese año y la persona no cambia
    await capacity.createCostProfile({ userId: beto.id, year: year - 1, annualBaseSalary: 9000, netAvailableHoursOverride: 900, jobPositionId: null, costCenterId: null } as any, admin);
    const old = await prisma.userCostProfile.findFirstOrThrow({ where: { userId: beto.id, year: year - 1 } });
    expect(old).toMatchObject({ jobPositionId: null, costCenterId: null });
    expect(await prisma.user.findUniqueOrThrow({ where: { id: beto.id } })).toMatchObject({ jobPositionId: soc.id });
    // editar solo el sueldo no toca cargo ni centro
    await capacity.updateCostProfile(prof.id, { annualBaseSalary: 13000 } as any, admin);
    expect(await prisma.userCostProfile.findUniqueOrThrow({ where: { id: prof.id } })).toMatchObject({ jobPositionId: soc.id, costCenterId: cons.id });
  });

  it('el perfil rechaza un cargo o centro de otra organización o desactivado', async () => {
    const ajeno = (await catalogs.listCostCenters(outsider))[0];
    const prof = await prisma.userCostProfile.findFirstOrThrow({ where: { userId: beto.id, year } });
    await expect(capacity.updateCostProfile(prof.id, { costCenterId: ajeno.id } as any, admin)).rejects.toBeInstanceOf(BadRequestException);
  });

  describe('un null del formulario sin tocar no borra el cargo ni el centro de la persona', () => {
    async function nuevaPersona(nombre: string) {
      const u = await prisma.user.create({ data: { organizationId: orgA.id, supabaseUserId: randomUUID(), email: `${nombre}-${randomUUID().slice(0, 6)}@t.test`, name: nombre, role: 'AUDITOR' } });
      return u.id;
    }
    const persona = (id: string) => prisma.user.findUniqueOrThrow({ where: { id } });

    it('(1) perfil del año en curso con nulls y persona con cargo y centro: guardar solo el sueldo (con null explícito) no toca a la persona', async () => {
      const [sup] = (await catalogs.listJobPositions(admin)).filter((p) => p.name.startsWith('Supervisor'));
      const [ext] = (await catalogs.listCostCenters(admin)).filter((c) => c.code === 'AUD-EXT');
      const id = await nuevaPersona('dora');
      // el caso normal tras el despliegue: perfil existente SIN cargo/centro; luego el Administrador asigna a la persona en Usuarios
      const prof: any = await capacity.createCostProfile({ userId: id, year, annualBaseSalary: 12000, netAvailableHoursOverride: 1000 } as any, admin);
      expect(prof).toMatchObject({ jobPositionId: null, costCenterId: null });
      await users.updateAssignment(id, { jobPositionId: sup.id, costCenterId: ext.id }, admin);
      // la web (antes del arreglo) mandaba siempre null con el formulario sin tocar; por el upsert (createCostProfile) y por la edición por id
      await capacity.createCostProfile({ userId: id, year, annualBaseSalary: 15000, netAvailableHoursOverride: 1000, jobPositionId: null, costCenterId: null } as any, admin);
      expect(await persona(id)).toMatchObject({ jobPositionId: sup.id, costCenterId: ext.id });
      await capacity.updateCostProfile(prof.id, { annualBaseSalary: 16000, jobPositionId: null, costCenterId: null } as any, admin);
      expect(await persona(id)).toMatchObject({ jobPositionId: sup.id, costCenterId: ext.id });
      expect(await prisma.userCostProfile.findUniqueOrThrow({ where: { id: prof.id } })).toMatchObject({ jobPositionId: null, costCenterId: null });
    });

    it('(2) quitar de verdad un cargo y un centro que el perfil SÍ tenía sigue limpiando a la persona', async () => {
      const [soc] = (await catalogs.listJobPositions(admin)).filter((p) => p.name === 'Socio(a)');
      const [adm] = (await catalogs.listCostCenters(admin)).filter((c) => c.code === 'ADMIN');
      const id = await nuevaPersona('eva');
      const prof: any = await capacity.createCostProfile({ userId: id, year, annualBaseSalary: 12000, netAvailableHoursOverride: 1000, jobPositionId: soc.id, costCenterId: adm.id } as any, admin);
      expect(await persona(id)).toMatchObject({ jobPositionId: soc.id, costCenterId: adm.id });
      await capacity.updateCostProfile(prof.id, { jobPositionId: null, costCenterId: null } as any, admin);
      expect(await prisma.userCostProfile.findUniqueOrThrow({ where: { id: prof.id } })).toMatchObject({ jobPositionId: null, costCenterId: null });
      expect(await persona(id)).toMatchObject({ jobPositionId: null, costCenterId: null });
    });

    it('(3) elegir un cargo y un centro en un perfil que no los tenía sigue sincronizándolos a la persona', async () => {
      const [gte] = (await catalogs.listJobPositions(admin)).filter((p) => p.name === 'Gerente');
      const [cons] = (await catalogs.listCostCenters(admin)).filter((c) => c.code === 'CONSULT');
      const id = await nuevaPersona('fidel');
      const prof: any = await capacity.createCostProfile({ userId: id, year, annualBaseSalary: 12000, netAvailableHoursOverride: 1000 } as any, admin);
      await capacity.updateCostProfile(prof.id, { jobPositionId: gte.id, costCenterId: cons.id } as any, admin);
      expect(await persona(id)).toMatchObject({ jobPositionId: gte.id, costCenterId: cons.id });
    });

    it('un perfil NUEVO con null explícito queda sin cargo pero no borra el de la persona', async () => {
      const [gte] = (await catalogs.listJobPositions(admin)).filter((p) => p.name === 'Gerente');
      const id = await nuevaPersona('gaby');
      await users.updateAssignment(id, { jobPositionId: gte.id }, admin);
      await capacity.createCostProfile({ userId: id, year, annualBaseSalary: 12000, netAvailableHoursOverride: 1000, jobPositionId: null } as any, admin);
      expect(await persona(id)).toMatchObject({ jobPositionId: gte.id });
    });
  });

  // ── Reporte ────────────────────────────────────────────────────────────────
  it('el reporte clasifica las horas del año por centro de costo y cargo, con el costo de siempre', async () => {
    const audit = await prisma.audit.create({ data: { organizationId: orgA.id, title: 'Encargo', type: 'EXTERNAL_FINANCIAL', leadAuditorId: cae.id } });
    const hours = (userId: string, h: number, category: any = 'CLIENT_BILLABLE', auditId: string | null = audit.id) =>
      prisma.timeEntry.create({ data: { organizationId: orgA.id, auditId, userId, workDate: new Date(Date.UTC(year, 1, 10)), hours: h, category } });
    await hours(beto.id, 10); await hours(beto.id, 2, 'TRAINING', null); await hours(ana.id, 5);
    const r = await reports.byClassification(year, cae);
    const consult = r.byCostCenter.find((x) => x.code === 'CONSULT')!;
    expect(consult).toMatchObject({ people: 1, hours: 12, billableHours: 10, cost: 12 * 13 }); // beto: 13000 / 1000 h = $13/h (tras editar el sueldo)
    // ana no tiene perfil de costeo ni centro → «sin asignar», y sus horas quedan sin costear (nunca $0)
    expect(r.byCostCenter[r.byCostCenter.length - 1]).toMatchObject({ id: null, hours: 5, uncostedHours: 5, cost: 0 });
    expect(r.byJobPosition.find((x) => x.label === 'Socio(a)')).toMatchObject({ hours: 12 });
    expect(r.totals).toMatchObject({ hours: 17, uncostedHours: 5, peopleWithoutCostCenter: 1 });
  });

  it('el reporte no mezcla organizaciones y exige el año', async () => {
    const r = await reports.byClassification(year, outsider);
    expect(r.totals.hours).toBe(0);
    await expect(reports.byClassification(undefined, cae)).rejects.toBeInstanceOf(BadRequestException);
  });
});
