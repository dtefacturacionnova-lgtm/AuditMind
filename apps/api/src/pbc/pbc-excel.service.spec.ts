/* eslint-disable @typescript-eslint/no-explicit-any */
import { NotFoundException, ServiceUnavailableException, UnprocessableEntityException } from '@nestjs/common';
import { Workbook } from 'exceljs';
import { PbcExcelService } from './pbc-excel.service';
import { PBC_MAX_ITEMS_PER_PACKAGE } from './pbc-limits';

/**
 * Capa fina de importar/exportar Excel (docs/requerimientos-f2-diseno.md §6.2, §6.5): acceso (organización + modo investigación), antivirus y NO escribir
 * en la base. La lectura y la escritura de archivos tienen su propio spec (pbc-excel.util.spec.ts).
 */
const NOW = new Date('2026-12-01T21:30:00Z');
const USER: any = { id: 'u1', role: 'AUDITOR', organizationId: 'org1', name: 'Ana Auditora', email: 'ana@despacho.com' };

async function xlsx(rows: any[][]): Promise<Buffer> {
  const wb = new Workbook();
  const ws = wb.addWorksheet('Requerimientos');
  rows.forEach((r) => ws.addRow(r));
  return Buffer.from(await wb.xlsx.writeBuffer());
}

function build(over: { pkg?: any | null; audit?: any | null; items?: any[]; itemCount?: number; scan?: any } = {}) {
  const pkg = over.pkg === null ? null : {
    id: 'p1', auditId: 'aud1', organizationId: 'org1', title: 'Cierre 2026', requestedToEmail: 'juan@cliente.com', requestedToName: 'Juan Pérez',
    dueDate: new Date('2026-12-31T00:00:00Z'), audit: { title: 'Auditoría 2026' }, ...over.pkg,
  };
  const audit = over.audit === null ? null : { isInvestigationMode: false, team: [], ...over.audit };
  const writes: string[] = [];
  const prisma: any = {
    pbcRequest: {
      findFirst: jest.fn(async ({ where }: any) => (pkg && where.id === pkg.id && where.organizationId === pkg.organizationId ? pkg : null)),
      update: jest.fn(async () => writes.push('pbcRequest.update')),
    },
    audit: { findFirst: jest.fn(async () => audit) },
    pbcItem: {
      count: jest.fn(async () => over.itemCount ?? 0),
      findMany: jest.fn(async () => over.items ?? []),
      create: jest.fn(async () => writes.push('pbcItem.create')),
      createMany: jest.fn(async () => writes.push('pbcItem.createMany')),
      update: jest.fn(async () => writes.push('pbcItem.update')),
      delete: jest.fn(async () => writes.push('pbcItem.delete')),
    },
    $transaction: jest.fn(async () => writes.push('$transaction')),
    $executeRaw: jest.fn(async () => writes.push('$executeRaw')),
  };
  const clam: any = { scan: over.scan ?? jest.fn(async () => ({ status: 'CLEAN' })) };
  return { service: new PbcExcelService(prisma, clam), prisma, clam, writes };
}

const item = (over: any = {}) => ({
  code: '1', section: 'Bancos', title: 'Estados de cuenta', description: 'x', priority: 'HIGH', dueDate: new Date('2026-12-15T00:00:00Z'), status: 'ACCEPTED',
  submittedAt: new Date('2026-12-02T15:00:00Z'), acceptedAt: new Date('2026-12-03T15:00:00Z'), rejectionReason: null, notApplicableReason: null, _count: { files: 2 }, ...over,
});

describe('PbcExcelService · acceso (§6: 404, nunca 403, y la auditoría visible)', () => {
  it('paquete de OTRA organización → 404 en las dos rutas con paquete; ni siquiera se lee el archivo', async () => {
    const h = build();
    const other: any = { ...USER, organizationId: 'otra' };
    await expect(h.service.preview('p1', { originalname: 'a.xlsx', buffer: await xlsx([['Título']]) }, other)).rejects.toBeInstanceOf(NotFoundException);
    await expect(h.service.export('p1', other)).rejects.toBeInstanceOf(NotFoundException);
    expect(h.clam.scan).not.toHaveBeenCalled();
    expect(h.prisma.pbcItem.findMany).not.toHaveBeenCalled();
    expect(h.prisma.pbcRequest.findFirst).toHaveBeenCalledWith(expect.objectContaining({ where: { id: 'p1', organizationId: 'otra' } }));
  });

  it('paquete inexistente → 404 «Solicitud no encontrada»', async () => {
    const h = build({ pkg: null });
    await expect(h.service.export('nada', USER)).rejects.toThrow('Solicitud no encontrada');
  });

  it('auditoría en modo investigación ajena al equipo → 404 (el 403 del helper no revela que el paquete existe); del equipo o con rol privilegiado → pasa', async () => {
    const closed = build({ audit: { isInvestigationMode: true, team: [{ userId: 'otro' }] } });
    await expect(closed.service.export('p1', USER)).rejects.toBeInstanceOf(NotFoundException);
    await expect(closed.service.preview('p1', { originalname: 'a.xlsx', buffer: await xlsx([['Título']]) }, USER)).rejects.toBeInstanceOf(NotFoundException);
    expect(closed.clam.scan).not.toHaveBeenCalled();
    const open = build({ audit: { isInvestigationMode: true, team: [{ userId: 'u1' }] } });
    await expect(open.service.export('p1', USER, NOW)).resolves.toHaveProperty('name');
    const cae = build({ audit: { isInvestigationMode: true, team: [] } });
    await expect(cae.service.export('p1', { ...USER, role: 'CAE' }, NOW)).resolves.toHaveProperty('name');
  });

  it('auditoría que no es de la organización → 404', async () => {
    const h = build({ audit: null });
    await expect(h.service.export('p1', USER)).rejects.toBeInstanceOf(NotFoundException);
  });
});

describe('PbcExcelService.preview', () => {
  it('devuelve la vista previa con el cupo restante (300 − ítems actuales) y NO escribe en la base', async () => {
    const h = build({ itemCount: 295 });
    const p = await h.service.preview('p1', { originalname: 'lista.xlsx', buffer: await xlsx([['Título', 'Prioridad'], ['a', 'alta'], ['b', null]]) }, USER, NOW);
    expect(p.summary).toEqual({ total: 2, valid: 2, invalid: 0, remainingCapacity: 5 });
    expect(p.rows[0].item).toMatchObject({ title: 'a', priority: 'HIGH' });
    expect(h.prisma.pbcItem.count).toHaveBeenCalledWith({ where: { packageId: 'p1' } });
    expect(h.writes).toEqual([]);
  });

  it('cupo agotado o sobrepasado → 0 (nunca negativo) con advertencia', async () => {
    const h = build({ itemCount: PBC_MAX_ITEMS_PER_PACKAGE + 3 });
    const p = await h.service.preview('p1', { originalname: 'l.xlsx', buffer: await xlsx([['Título'], ['a']]) }, USER, NOW);
    expect(p.summary.remainingCapacity).toBe(0);
    expect(p.warnings.join()).toMatch(/solo admite 0/);
  });

  it('sin archivo → 422; archivo que no es Excel → 422 y el antivirus ni se llama', async () => {
    const h = build();
    await expect(h.service.preview('p1', undefined, USER)).rejects.toBeInstanceOf(UnprocessableEntityException);
    await expect(h.service.preview('p1', { originalname: 'a.xlsx', buffer: Buffer.from('no soy excel') }, USER)).rejects.toBeInstanceOf(UnprocessableEntityException);
    expect(h.clam.scan).not.toHaveBeenCalled();
  });

  it('antivirus: INFECTED → 422; ERROR → 503 (falla cerrado); se escanea el archivo original', async () => {
    const buf = await xlsx([['Título'], ['x']]);
    const infected = build({ scan: jest.fn(async () => ({ status: 'INFECTED', signature: 'Eicar' })) });
    await expect(infected.service.preview('p1', { originalname: 'a.xlsx', buffer: buf }, USER)).rejects.toThrow(/antivirus/);
    const broken = build({ scan: jest.fn(async () => ({ status: 'ERROR', error: 'sin conexión' })) });
    await expect(broken.service.preview('p1', { originalname: 'a.xlsx', buffer: buf }, USER)).rejects.toBeInstanceOf(ServiceUnavailableException);
    const clean = build();
    await clean.service.preview('p1', { originalname: 'a.xlsx', buffer: buf }, USER, NOW);
    expect(clean.clam.scan).toHaveBeenCalledWith(buf);
  });
});

describe('PbcExcelService.export', () => {
  it('consulta los ítems de ESTE paquete en orden, cuenta solo archivos entregados, y arma el archivo con nombre, tipo y resumen', async () => {
    const h = build({
      items: [
        item(),
        item({ title: 'Planilla', status: 'REJECTED', rejectionReason: 'Falta firma', acceptedAt: null, _count: { files: 0 } }),
        item({ title: 'N/A', status: 'NOT_APPLICABLE', notApplicableReason: 'No hay planilla', rejectionReason: 'viejo', acceptedAt: null }),
      ],
    });
    const out = await h.service.export('p1', USER, NOW);
    const call = h.prisma.pbcItem.findMany.mock.calls[0][0];
    expect(call.where).toEqual({ packageId: 'p1' });
    expect(call.orderBy).toEqual([{ position: 'asc' }, { createdAt: 'asc' }]);
    expect(call.select._count).toEqual({ select: { files: { where: { submitted: true } } } });
    expect(out.name).toBe('Requerimientos_Cierre-2026_2026-12-01.xlsx');
    expect(out.contentType).toContain('spreadsheetml.sheet');
    const wb = new Workbook();
    await wb.xlsx.load(out.data as any);
    const ws = wb.getWorksheet('Requerimientos')!;
    expect(ws.getRow(2).getCell(3).value).toBe('Estados de cuenta');
    expect(ws.getRow(2).getCell(9).value).toBe(2);
    expect(ws.getRow(3).getCell(11).value).toBe('Falta firma');
    expect(ws.getRow(4).getCell(11).value).toBe('No hay planilla'); // «no aplica» usa su propio motivo
    const resumen = JSON.stringify(wb.getWorksheet('Resumen')!.getSheetValues());
    for (const frag of ['Cierre 2026', 'Auditoría 2026', 'Juan Pérez <juan@cliente.com>', 'Ana Auditora', '01/12/2026 15:30', '50 %']) expect(resumen).toContain(frag); // 1 aceptado de 2 aplicables
    expect(h.writes).toEqual([]);
  });

  it('sin nombre de contacto usa el correo; paquete vacío exporta solo encabezados con «Sin requerimientos»', async () => {
    const h = build({ pkg: { requestedToName: null }, items: [] });
    const out = await h.service.export('p1', USER, NOW);
    const wb = new Workbook();
    await wb.xlsx.load(out.data as any);
    const resumen = JSON.stringify(wb.getWorksheet('Resumen')!.getSheetValues());
    expect(resumen).toContain('juan@cliente.com');
    expect(resumen).not.toContain('<juan');
    expect(resumen).toContain('Sin requerimientos');
    expect(wb.getWorksheet('Requerimientos')!.rowCount).toBe(1);
  });

  it('el título del paquete con fórmula no sale como fórmula ni en el nombre del archivo', async () => {
    const h = build({ pkg: { title: '=HYPERLINK("http://evil","x")' } });
    const out = await h.service.export('p1', USER, NOW);
    expect(out.name).toBe('Requerimientos_HYPERLINK-http-evil-x_2026-12-01.xlsx');
    const wb = new Workbook();
    await wb.xlsx.load(out.data as any);
    expect(JSON.stringify(wb.getWorksheet('Resumen')!.getSheetValues())).toContain("'=HYPERLINK");
  });
});

describe('PbcExcelService.emptyTemplate', () => {
  it('formato vacío con nombre fijo y tipo xlsx; no consulta la base', async () => {
    const h = build();
    const out = await h.service.emptyTemplate();
    expect(out.name).toBe('Formato_requerimientos.xlsx');
    expect(out.contentType).toContain('spreadsheetml.sheet');
    const wb = new Workbook();
    await wb.xlsx.load(out.data as any);
    expect(wb.worksheets.map((w) => w.name)).toEqual(['Requerimientos', 'Instrucciones']);
    expect(h.prisma.pbcRequest.findFirst).not.toHaveBeenCalled();
  });
});
