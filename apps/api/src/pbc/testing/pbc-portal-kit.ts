/* eslint-disable @typescript-eslint/no-explicit-any */
import { PbcFilesService } from '../pbc-files.service';
import { PbcPortalService } from '../pbc-portal.service';
import { generateToken, hashToken } from '../../signatures/signature-crypto.util';
import { SESSION_TTL_MS } from '../../signatures/otp-limits';
import { dayFromToday } from './fake-pbc-db';
import { KEY, makeKit, seedItem, seedPackage } from './pbc-test-kit';

export const INFO = { ip: '203.0.113.7', userAgent: 'Jest' };

/**
 * Portal del auditado (F2, pasos P5 y P6) sobre la base falsa en memoria del kit de pruebas: el `PbcFilesService` y el `PbcPortalService` REALES, con la
 * cadena de defensa de archivos (tipo real, antivirus, Storage) como dobles que registran lo que guardan y lo que borran. La concurrencia contra Postgres de
 * verdad vive en los `*.integration.spec.ts`; aquí las transacciones se serializan y se deshacen si algo lanza (como el candado de fila).
 */
export function makePortalKit(opts: Parameters<typeof makeKit>[0] = {}) {
  const kit = makeKit(opts);
  const stored = new Set<string>();
  const removed: string[] = [];
  let n = 0;
  const attachments: any = {
    acceptStandalone: jest.fn(async (file: { originalname: string; buffer: Buffer }, folder: string) => {
      const id = `f${++n}`;
      const out = {
        id, name: file.originalname, sizeBytes: file.buffer.length, originalSha256: 'o'.repeat(64), safePath: `${folder}/${id}.pdf`,
        safeSha256: 's'.repeat(64), quarantinePath: `${folder}/quarantine/${id}.pdf`, detectedType: 'pdf',
      };
      stored.add(out.safePath); stored.add(out.quarantinePath);
      return out;
    }),
  };
  const clam: any = { scan: jest.fn(async () => ({ status: 'CLEAN' })) };
  const storage: any = {
    upload: jest.fn(async (path: string) => { stored.add(path); }),
    remove: jest.fn(async (paths: string[]) => { paths.filter(Boolean).forEach((p) => { removed.push(p); stored.delete(p); }); }),
    download: jest.fn(async () => Buffer.from('%PDF-1.7 copia limpia')),
  };
  const files = new PbcFilesService(kit.prisma, attachments, storage, clam, kit.events);
  const config: any = { get: (k: string, d?: string) => (k === 'ENCRYPTION_KEY' ? KEY : d) };
  const email: any = { portalUrl: (t: string) => `https://app.test/portal#${t}`, sendPbcPortalOtp: jest.fn(), sendPbcPortalLockedAlert: jest.fn() };
  const portal = new PbcPortalService(kit.prisma, config, email, files, kit.notifier, kit.events);

  /** Paquete de formato 1 (con ítems opcionales) con su enlace y UNA sesión vigente: devuelve los tokens en claro que el auditado manda en las cabeceras. */
  function openPackage(over: Record<string, any> = {}, itemSpecs: Array<Record<string, any>> = []) {
    const token = generateToken();
    const sessionToken = generateToken();
    const seeded = seedPackage(kit, { portalTokenHash: hashToken(token), ...over }, itemSpecs);
    const session: any = {
      id: `ses_${seeded.id}`, requestId: seeded.id, tokenHash: hashToken(sessionToken), expiresAt: new Date(Date.now() + SESSION_TTL_MS), revokedAt: null, createdAt: new Date(),
    };
    kit.db.pbcPortalSession.push(session);
    const pkg = kit.db.pbcRequest.find((p) => p.id === seeded.id)!;
    return { id: seeded.id, pkg, items: seeded.items as any[], token, sessionToken, session };
  }

  /** Otra sesión del mismo paquete (p. ej. para comprobar que la sesión de OTRO paquete no sirve). */
  function sessionFor(requestId: string) {
    const sessionToken = generateToken();
    kit.db.pbcPortalSession.push({
      id: `ses_${requestId}_${kit.db.pbcPortalSession.length}`, requestId, tokenHash: hashToken(sessionToken), expiresAt: new Date(Date.now() + SESSION_TTL_MS), revokedAt: null, createdAt: new Date(),
    });
    return sessionToken;
  }

  const pdf = (name = 'estados.pdf', bytes = 1000) => ({ originalname: name, buffer: Buffer.alloc(bytes, 1) });
  const eventsOf = (packageId: string) => kit.db.pbcPackageEvent.filter((e) => e.packageId === packageId).sort((a, b) => a.seq - b.seq);

  return { ...kit, files, attachments, clam, storage, stored, removed, portal, openPackage, sessionFor, pdf, eventsOf, seedItem, dayFromToday };
}
export type PortalKit = ReturnType<typeof makePortalKit>;
