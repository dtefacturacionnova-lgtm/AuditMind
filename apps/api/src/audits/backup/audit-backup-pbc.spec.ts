/* eslint-disable @typescript-eslint/no-explicit-any */
import * as crypto from 'crypto';
import { Prisma } from '@prisma/client';
import { AuditBackupRestoreService } from './audit-backup-restore.service';
import { AuditBackupPackageService } from './audit-backup-package.service';
import { construirBackupManifest } from './audit-backup-manifest';
import { AUDIT_SCOPED_MODELS } from './audit-backup.types';

/**
 * Respaldo y restauración del portal PBC con paquetes e ítems (fase F2, paso P2; docs/requerimientos-f2-diseno.md §2.1, §9.1 y P2).
 *
 * Sin Postgres real (Docker apagado): la base es un DOBLE EN MEMORIA que emula solo lo que estas pruebas necesitan de las restricciones reales:
 *  · el ÚNICO de `pbc_requests.portalTokenHash` (P2002),
 *  · las llaves foráneas simples a paquete/ítem y la COMPUESTA (itemId, requestId) → (id, packageId) de archivos y mensajes,
 *  · el único (packageId, seq) de la bitácora.
 * Reproduce el CÓDIGO que arma las filas (qué se le manda a la base), no a Postgres: el choque real lo sigue dando la base.
 */
type Fila = Record<string, any>;

const SECRET = 'secreto-de-prueba-del-respaldo';
const ORG = 'org1';
const AUDIT = 'aud_orig';
const PKG = 'pkg_orig';
const USER_ID = 'u1';

const MODELOS_PBC = ['pbcRequest', 'pbcItem', 'pbcPaperLink', 'pbcMessage', 'pbcFile', 'pbcPackageEvent'];

function error(code: string, message: string) { return Object.assign(new Error(message), { code }); }

function crearBaseFalsa(inicial: Record<string, Fila[]> = {}, plantillaItemsDeLaOrg: string[] = []) {
  const tablas: Record<string, Fila[]> = {};
  for (const m of AUDIT_SCOPED_MODELS) tablas[m.model] = [];
  for (const [k, v] of Object.entries(inicial)) tablas[k] = v.map(f => ({ ...f }));
  let contador = 0;
  const creaciones: { modelo: string; data: Fila }[] = [];
  const borrados: string[] = [];

  function validar(modelo: string, data: Fila) {
    if (modelo === 'pbcRequest' && data.portalTokenHash != null && tablas.pbcRequest.some(f => f.portalTokenHash === data.portalTokenHash)) {
      throw error('P2002', 'Unique constraint failed on the fields: (`portalTokenHash`)');
    }
    if ((modelo === 'pbcItem' || modelo === 'pbcPackageEvent') && !tablas.pbcRequest.some(f => f.id === data.packageId)) {
      throw error('P2003', `Foreign key constraint failed on ${modelo}.packageId`);
    }
    if ((modelo === 'pbcFile' || modelo === 'pbcMessage') && !tablas.pbcRequest.some(f => f.id === data.requestId)) {
      throw error('P2003', `Foreign key constraint failed on ${modelo}.requestId`);
    }
    // FK COMPUESTA de la base: un archivo o mensaje con ítem solo puede colgar de un ítem DEL MISMO paquete.
    if ((modelo === 'pbcFile' || modelo === 'pbcMessage') && data.itemId && !tablas.pbcItem.some(i => i.id === data.itemId && i.packageId === data.requestId)) {
      throw error('P2003', `Foreign key constraint failed on ${modelo}_itemId_package_fkey`);
    }
    if (modelo === 'pbcPackageEvent') {
      if (tablas.pbcPackageEvent.some(e => e.packageId === data.packageId && e.seq === data.seq)) throw error('P2002', 'Unique constraint failed on (packageId, seq)');
      if (data.itemId && !tablas.pbcItem.some(i => i.id === data.itemId)) throw error('P2003', 'Foreign key constraint failed on pbcPackageEvent.itemId');
    }
  }

  const delegados: Record<string, any> = {};
  for (const m of AUDIT_SCOPED_MODELS) {
    delegados[m.model] = {
      create: async ({ data }: { data: Fila }) => {
        validar(m.model, data);
        const fila = { ...data, id: `nuevo_${m.model}_${++contador}` };
        tablas[m.model].push(fila);
        creaciones.push({ modelo: m.model, data: { ...data } });
        return fila;
      },
      findMany: async () => tablas[m.model].map(f => ({ ...f })),
      deleteMany: async ({ where }: { where: { id: { in: string[] } } }) => {
        borrados.push(m.model);
        const antes = tablas[m.model].length;
        tablas[m.model] = tablas[m.model].filter(f => !where.id.in.includes(f.id));
        return { count: antes - tablas[m.model].length };
      },
    };
  }

  const prisma: any = {
    ...delegados,
    user: { findMany: async () => [{ id: USER_ID }] },
    auditEntity: { findMany: async () => [] },
    auditTemplate: { findMany: async () => [] },
    pbcTemplateItem: { findMany: async () => plantillaItemsDeLaOrg.map(id => ({ id })) },
    hoursCloseSettings: { findUnique: async () => null },
    timeEntry: { findMany: async () => [] },
    paperSection: { findMany: async () => [] },
    audit: {
      create: async ({ data }: { data: Fila }) => ({ ...data, id: 'aud_nuevo' }),
      update: async ({ data }: { data: Fila }) => ({ ...data, id: AUDIT }),
      findUnique: async () => ({ id: AUDIT, title: 'Encargo X', organizationId: ORG }),
      findUniqueOrThrow: async () => ({ id: AUDIT, title: 'Encargo X', organizationId: ORG }),
    },
    auditRestoreLog: { create: async () => ({}) },
    $transaction: async (fn: any) => fn(prisma),
  };
  return { prisma, tablas, creaciones, borrados };
}

/** Un paquete de formato 1, rechazado, con enlace entregado y código/bloqueo en uso; 2 ítems, mensajes, archivos y bitácora. */
function datosDelPaquete(): Record<string, Fila[]> {
  return {
    audit: [{ id: AUDIT, organizationId: ORG, title: 'Encargo X' }],
    pbcRequest: [{
      id: PKG, auditId: AUDIT, organizationId: ORG, title: 'Paquete de cierre', description: 'd', requestedToEmail: 'cliente@x.com',
      dueDate: '2026-12-31T00:00:00.000Z', status: 'REJECTED',
      portalTokenHash: 'hash-original', portalTokenEncrypted: 'iv.tag.cifrado', portalTokenExpiresAt: '2027-01-31T00:00:00.000Z',
      portalOtpHash: 'otp-hmac', portalOtpExpiresAt: '2026-12-01T10:00:00.000Z', portalOtpAttempts: 2, portalOtpFailuresHour: 2,
      portalOtpWindowStart: '2026-12-01T09:00:00.000Z', portalOtpSentCount: 3, portalOtpLastSentAt: '2026-12-01T09:50:00.000Z',
      portalLockedUntil: '2026-12-02T00:00:00.000Z', portalLockCount: 1,
      clientNoticesEnabled: true, reminderStage: 2, formatVersion: 1, eventSeq: 2, clientDoneAt: null, createdById: USER_ID,
    }],
    pbcItem: [
      { id: 'item_a', packageId: PKG, position: 0, title: 'Estados de cuenta', description: '', priority: 'HIGH', dueDate: '2026-12-31T00:00:00.000Z', status: 'REJECTED', origin: 'TEMPLATE', templateItemId: 'tpl_vive', rejectionCount: 1, createdById: USER_ID },
      { id: 'item_b', packageId: PKG, position: 1, title: 'Conciliaciones', description: '', priority: 'MEDIUM', dueDate: '2026-12-31T00:00:00.000Z', status: 'SUBMITTED', origin: 'TEMPLATE', templateItemId: 'tpl_borrada', rejectionCount: 0, createdById: USER_ID },
    ],
    pbcMessage: [
      { id: 'msg_a', requestId: PKG, itemId: 'item_a', senderEmail: 'cliente@x.com', isAuditor: false, content: 'del ítem A' },
      { id: 'msg_gen', requestId: PKG, itemId: null, senderEmail: 'cliente@x.com', isAuditor: false, content: 'general' },
    ],
    pbcFile: [
      { id: 'file_a0', requestId: PKG, itemId: 'item_a', round: 0, messageId: 'msg_a', originalName: 'a.pdf', quarantinePath: `pbc-requests/${AUDIT}/${PKG}/quarantine/file_a0.pdf`, safePath: `pbc-requests/${AUDIT}/${PKG}/file_a0.pdf`, submitted: true },
      { id: 'file_b0', requestId: PKG, itemId: 'item_b', round: 0, messageId: null, originalName: 'b.pdf', quarantinePath: 'q', safePath: 's', submitted: true },
      { id: 'file_gen', requestId: PKG, itemId: null, round: 0, messageId: null, originalName: 'g.pdf', quarantinePath: 'q', safePath: 's', submitted: false },
    ],
    pbcPackageEvent: [
      { id: 'ev_1', packageId: PKG, seq: 1, itemId: 'item_a', type: 'ITEM_REJECTED', actorKind: 'TEAM' },
      { id: 'ev_2', packageId: PKG, seq: 2, itemId: null, type: 'PACKAGE_CREATED', actorKind: 'SYSTEM' },
    ],
  };
}

async function empaquetar(data: Record<string, Fila[]>, auditId = AUDIT): Promise<Buffer> {
  const dataJson = JSON.stringify(data);
  const manifest = construirBackupManifest(SECRET, {
    auditId, organizationId: ORG, auditTitulo: 'Encargo X', generadoEn: '2026-12-01T12:00:00.000Z', generadoPor: USER_ID,
    conteoPorModelo: {}, hashDatos: crypto.createHash('sha256').update(dataJson).digest('hex'),
  });
  return new AuditBackupPackageService().empaquetar(manifest, dataJson, new Map());
}

function servicio(prisma: any) {
  const config: any = { get: (k: string, d?: string) => (k === 'AUDIT_BACKUP_SECRET' ? SECRET : d) };
  const copia: any = { exportar: async () => ({ buffer: Buffer.from('') }) };
  return new AuditBackupRestoreService(prisma, new AuditBackupPackageService(), { subirArchivo: async () => undefined } as any, config, copia);
}

const USUARIO: any = { id: USER_ID, organizationId: ORG };
/** El original SIGUE EXISTIENDO en la base (caso normal de «restaurar como nuevo»): su fila tiene la misma huella de token que trae el respaldo. */
const ORIGINAL_VIVO = () => ({ pbcRequest: [{ id: PKG, auditId: AUDIT, portalTokenHash: 'hash-original' }] });

describe('respaldo del portal PBC — orden en AUDIT_SCOPED_MODELS (§2.1)', () => {
  const orden = AUDIT_SCOPED_MODELS.map(m => m.model);
  const pos = (m: string) => orden.indexOf(m);

  it('pbcItem y pbcPackageEvent están en la lista, con el filtro por paquete', () => {
    for (const m of ['pbcItem', 'pbcPackageEvent']) {
      const def = AUDIT_SCOPED_MODELS.find(x => x.model === m)!;
      expect(def).toBeDefined();
      expect(def.nivel).toBe(2);
      expect(def.filtro).toEqual({ tipo: 'via_pbcId', pbcIdField: 'packageId' });
    }
  });

  it('pbcItem va después de pbcRequest y ANTES de pbcMessage/pbcFile; pbcPackageEvent después de ellos', () => {
    expect(pos('pbcRequest')).toBeGreaterThanOrEqual(0);
    expect(pos('pbcItem')).toBeGreaterThan(pos('pbcRequest'));
    expect(pos('pbcItem')).toBeLessThan(pos('pbcMessage'));
    expect(pos('pbcItem')).toBeLessThan(pos('pbcFile'));
    expect(pos('pbcPackageEvent')).toBeGreaterThan(pos('pbcItem'));
    expect(pos('pbcPackageEvent')).toBeGreaterThan(pos('pbcMessage'));
    expect(pos('pbcPackageEvent')).toBeGreaterThan(pos('pbcFile'));
  });

  it('red de seguridad: todo modelo del schema que cuelga de PbcRequest o PbcItem está en la lista (salvo los registros de acceso del portal, que caen por cascada)', () => {
    const SIN_RESPALDO = new Set(['PbcPortalSession', 'PbcPortalEvent']); // accesos y huellas de sesión: nunca se respaldan ni se restauran
    const colgantes = Prisma.dmmf.datamodel.models
      .filter(m => m.fields.some(f => f.kind === 'object' && (f.type === 'PbcRequest' || f.type === 'PbcItem') && (f.relationFromFields?.length ?? 0) > 0))
      .map(m => m.name);
    expect(colgantes).toEqual(expect.arrayContaining(['PbcMessage', 'PbcFile', 'PbcItem', 'PbcPackageEvent', 'PbcPaperLink']));
    for (const nombre of colgantes) {
      if (SIN_RESPALDO.has(nombre)) continue;
      expect(orden).toContain(nombre.charAt(0).toLowerCase() + nombre.slice(1));
    }
  });
});

describe('restaurar COMO NUEVO un paquete PBC con el original vivo (P2: secretos del portal)', () => {
  it('el paquete se restaura sin chocar con el único de portalTokenHash y SIN el enlace ni el estado del código del original', async () => {
    const { prisma, creaciones } = crearBaseFalsa(ORIGINAL_VIVO());
    const res = await servicio(prisma).restaurarComoNuevo(await empaquetar(datosDelPaquete()), USUARIO, 'Copia');

    expect(res.advertencias.filter(a => a.modelo === 'pbcRequest')).toEqual([]);
    const paquetes = creaciones.filter(c => c.modelo === 'pbcRequest');
    expect(paquetes).toHaveLength(1);
    const d = paquetes[0].data;
    // El enlace del cliente es del original: la copia no lo hereda (hay que «Regenerar enlace»).
    expect(d.portalTokenHash ?? null).toBeNull();
    expect(d.portalTokenEncrypted ?? null).toBeNull();
    expect(d.portalTokenExpiresAt ?? null).toBeNull();
    // Ni el código por correo ni el bloqueo.
    for (const campo of ['portalOtpHash', 'portalOtpExpiresAt', 'portalOtpWindowStart', 'portalOtpLastSentAt', 'portalLockedUntil']) expect(d[campo] ?? null).toBeNull();
    for (const campo of ['portalOtpAttempts', 'portalOtpFailuresHour', 'portalOtpSentCount', 'portalLockCount']) expect(d[campo] ?? 0).toBe(0);
    // Lo demás del paquete viaja intacto.
    expect(d).toMatchObject({ title: 'Paquete de cierre', status: 'REJECTED', formatVersion: 1, eventSeq: 2, requestedToEmail: 'cliente@x.com', organizationId: ORG, auditId: 'aud_nuevo', createdById: USER_ID });
  });

  it('restaurar sobre el mismo encargo (modo destructivo) CONSERVA el enlace y el estado del código', async () => {
    const { prisma, creaciones } = crearBaseFalsa({}, ['tpl_vive', 'tpl_borrada']); // el borrado previo ya dejó vacío el encargo
    const res = await servicio(prisma).restaurarDestructivo(AUDIT, await empaquetar(datosDelPaquete()), USUARIO, 'Encargo X');

    expect(res.advertencias).toEqual([]);
    const d = creaciones.find(c => c.modelo === 'pbcRequest')!.data;
    expect(d).toMatchObject({
      portalTokenHash: 'hash-original', portalTokenEncrypted: 'iv.tag.cifrado', portalOtpHash: 'otp-hmac',
      portalOtpAttempts: 2, portalOtpFailuresHour: 2, portalOtpSentCount: 3, portalLockCount: 1,
    });
    expect(d.portalTokenExpiresAt).toBe('2027-01-31T00:00:00.000Z');
    expect(d.portalLockedUntil).toBe('2026-12-02T00:00:00.000Z');
  });

  it('un paquete de 2 ítems con archivos, mensajes y bitácora: ids nuevos y llaves foráneas (incluida la compuesta itemId) remapeadas', async () => {
    const { prisma, tablas } = crearBaseFalsa(ORIGINAL_VIVO(), ['tpl_vive']);
    const res = await servicio(prisma).restaurarComoNuevo(await empaquetar(datosDelPaquete()), USUARIO);

    // Solo la advertencia esperada: la plantilla 'tpl_borrada' ya no existe en la organización.
    expect(res.advertencias.map(a => `${a.modelo}:${a.filaId}`)).toEqual(['pbcItem:item_b']);
    expect(res.advertencias[0].mensaje).toContain('templateItemId');

    const paquete = tablas.pbcRequest.find(f => String(f.id).startsWith('nuevo_'))!;
    const items = tablas.pbcItem;
    expect(items).toHaveLength(2);
    expect(items.every(i => i.id !== 'item_a' && i.id !== 'item_b')).toBe(true);
    expect(items.every(i => i.packageId === paquete.id)).toBe(true);
    const itemA = items.find(i => i.title === 'Estados de cuenta')!;
    const itemB = items.find(i => i.title === 'Conciliaciones')!;
    expect(itemA.templateItemId).toBe('tpl_vive');   // existe en la organización: se conserva
    expect(itemB.templateItemId).toBeNull();          // ya no existe: queda vacío (con advertencia)
    expect(itemA.rejectionCount).toBe(1);

    // Mensajes y archivos: FK simple (requestId) y compuesta (itemId) apuntan a lo NUEVO.
    expect(tablas.pbcMessage).toHaveLength(2);
    const msgA = tablas.pbcMessage.find(m => m.content === 'del ítem A')!;
    const msgGen = tablas.pbcMessage.find(m => m.content === 'general')!;
    expect(msgA).toMatchObject({ requestId: paquete.id, itemId: itemA.id });
    expect(msgGen).toMatchObject({ requestId: paquete.id, itemId: null });

    expect(tablas.pbcFile).toHaveLength(3);
    const fA = tablas.pbcFile.find(f => f.originalName === 'a.pdf')!;
    const fB = tablas.pbcFile.find(f => f.originalName === 'b.pdf')!;
    const fG = tablas.pbcFile.find(f => f.originalName === 'g.pdf')!;
    expect(fA).toMatchObject({ requestId: paquete.id, itemId: itemA.id, messageId: msgA.id, round: 0 });
    expect(fB).toMatchObject({ requestId: paquete.id, itemId: itemB.id, messageId: null });
    expect(fG).toMatchObject({ requestId: paquete.id, itemId: null });

    // Bitácora: mismo seq, ítem remapeado, paquete nuevo.
    expect(tablas.pbcPackageEvent).toHaveLength(2);
    const ev1 = tablas.pbcPackageEvent.find(e => e.seq === 1)!;
    const ev2 = tablas.pbcPackageEvent.find(e => e.seq === 2)!;
    expect(ev1).toMatchObject({ packageId: paquete.id, itemId: itemA.id });
    expect(ev2).toMatchObject({ packageId: paquete.id, itemId: null });

    // El original no se tocó: sigue ahí y sin cambios.
    expect(tablas.pbcRequest.find(f => f.id === PKG)).toEqual({ id: PKG, auditId: AUDIT, portalTokenHash: 'hash-original' });
  });

  it('el orden de creación respeta las dependencias: paquete → ítems → (mensajes, archivos) → bitácora', async () => {
    const { prisma, creaciones } = crearBaseFalsa(ORIGINAL_VIVO());
    await servicio(prisma).restaurarComoNuevo(await empaquetar(datosDelPaquete()), USUARIO);
    const orden = creaciones.map(c => c.modelo).filter(m => MODELOS_PBC.includes(m));
    const primera = (m: string) => orden.indexOf(m);
    expect(primera('pbcRequest')).toBeLessThan(primera('pbcItem'));
    expect(primera('pbcItem')).toBeLessThan(primera('pbcMessage'));
    expect(primera('pbcItem')).toBeLessThan(primera('pbcFile'));
    expect(primera('pbcItem')).toBeLessThan(primera('pbcPackageEvent'));
  });

  it('un respaldo anterior a F2 (sin pbcItem ni pbcPackageEvent, sin itemId) se restaura sin advertencias', async () => {
    const data = datosDelPaquete();
    delete data.pbcItem; delete data.pbcPackageEvent;
    data.pbcMessage = data.pbcMessage.map(({ itemId: _i, ...resto }) => resto);
    data.pbcFile = data.pbcFile.map(({ itemId: _i, round: _r, ...resto }) => resto);
    const { prisma, tablas } = crearBaseFalsa(ORIGINAL_VIVO());
    const res = await servicio(prisma).restaurarComoNuevo(await empaquetar(data), USUARIO);
    expect(res.advertencias).toEqual([]);
    expect(tablas.pbcItem).toHaveLength(0); // el código de F2 crea el ítem LEGACY al abrir el paquete (formatVersion 0, ensureLegacyItem)
    expect(tablas.pbcFile).toHaveLength(3);
  });
});

describe('borrado del encargo con paquetes PBC: orden inverso al de creación', () => {
  it('borra bitácora, archivos y mensajes ANTES que los ítems, y los ítems antes que el paquete', async () => {
    const d = datosDelPaquete();
    const { prisma, borrados } = crearBaseFalsa({
      pbcRequest: d.pbcRequest, pbcItem: d.pbcItem, pbcMessage: d.pbcMessage, pbcFile: d.pbcFile, pbcPackageEvent: d.pbcPackageEvent,
    });
    await servicio(prisma).eliminarDatosExistentes(AUDIT, []);
    const pos = (m: string) => borrados.indexOf(m);
    for (const m of ['pbcPackageEvent', 'pbcFile', 'pbcMessage', 'pbcItem', 'pbcRequest']) expect(pos(m)).toBeGreaterThanOrEqual(0);
    expect(pos('pbcPackageEvent')).toBeLessThan(pos('pbcItem'));
    expect(pos('pbcFile')).toBeLessThan(pos('pbcItem'));
    expect(pos('pbcMessage')).toBeLessThan(pos('pbcItem'));
    expect(pos('pbcItem')).toBeLessThan(pos('pbcRequest'));
  });
});
