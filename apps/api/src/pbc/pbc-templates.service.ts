import {
  ConflictException, ForbiddenException, Injectable, NotFoundException, UnprocessableEntityException,
} from '@nestjs/common';
import { Workbook } from 'exceljs';
import { AuditType, PbcItemPriority, Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { AuthUser } from '../auth/jwt.strategy';
import { assertAuditVisible } from '../common/utils/investigation-scope.util';
import { cleanText, PbcTextError, safeCellText } from './pbc-items.util';
import { PBC_TEMPLATE_LIMITS, PBC_TEXT_LIMITS } from './pbc-limits';
import { salvadorDay } from './pbc-reminders.util';
import {
  CreatePbcTemplateDto, ListPbcTemplatesQueryDto, ReplaceTemplateItemsDto, TemplateFromPackageDto, TemplateItemDto, UpdatePbcTemplateDto,
} from './dto/pbc-templates.dto';

/**
 * Plantillas de requerimientos de la ORGANIZACIÓN (docs/requerimientos-f2-diseno.md, §6.3, fase F2, paso P8).
 *
 * Decisión D6: no hay plantillas «de sistema» ni contenido sembrado; el despacho carga sus listas (a mano, por Excel o guardando un paquete ya armado).
 * Una plantilla es una COPIA de partida: aplicarla a un paquete copia sus ítems, así que editarla o borrarla después no cambia ni rompe paquetes ya creados
 * (`PbcItem.templateItemId` queda en null por la FK `SET NULL`).
 *
 * Aislamiento: TODA consulta lleva `organizationId` del usuario y otra organización recibe 404 (no 403: no se revela que existe). Los ítems siempre se
 * tocan con `templateId` en el `where`. Todo texto libre pasa por `cleanText` y un `PbcTextError` se responde como 422.
 */

/** Transacciones con varias escrituras (lección #32: el tiempo por defecto de Prisma, 5 s, se queda corto con cientos de filas). */
const TX_OPTIONS = { timeout: 30_000, maxWait: 10_000 } as const;
const DAY_MS = 24 * 3600 * 1000;

type Match = 'exact' | 'type' | 'generic' | 'other';
const MATCH_RANK: Record<Match, number> = { exact: 0, type: 1, generic: 2, other: 3 };

/** Ítem ya limpio y listo para escribir (sin ids de plantilla ni posición: los pone quien lo guarda). */
interface PreparedItem {
  id?: string;
  code: string | null;
  section: string | null;
  title: string;
  description: string;
  priority: PbcItemPriority;
  dueOffsetDays: number | null;
}

const PRIORITY_LABEL: Record<PbcItemPriority, string> = { HIGH: 'Alta', MEDIUM: 'Media', LOW: 'Baja' };

const normalizeKey = (s: string): string => s.trim().toLocaleLowerCase('es');

/**
 * Cómo calza una plantilla con el tipo (y subtipo) de la auditoría pedidos:
 *  - `exact`   → su lista de tipos incluye el pedido y el subtipo también calza (sin subtipo pedido, o sin subtipos en la plantilla = «cualquiera», o lo incluye);
 *  - `type`    → calza el tipo pero la plantilla es de otros subtipos;
 *  - `generic` → sin tipos (sirve para cualquier auditoría);
 *  - `other`   → el resto (incluye todo lo que tiene tipos cuando no se pidió ninguno).
 */
export function matchTemplate(
  t: { auditTypes: AuditType[]; subtypes: string[] },
  auditType?: AuditType,
  subtype?: string,
): Match {
  if (t.auditTypes.length === 0) return 'generic';
  if (!auditType || !t.auditTypes.includes(auditType)) return 'other';
  const wanted = subtype ? normalizeKey(subtype) : '';
  const subtypeOk = !wanted || t.subtypes.length === 0 || t.subtypes.some((s) => normalizeKey(s) === wanted);
  return subtypeOk ? 'exact' : 'type';
}

/** Nombre de una copia: «X (copia)», «X (copia 2)»… sin pasar del largo máximo ni chocar con uno existente. */
export function copyName(base: string, taken: ReadonlySet<string>): string | null {
  for (let n = 1; n < 1000; n++) {
    const suffix = n === 1 ? ' (copia)' : ` (copia ${n})`;
    const name = base.slice(0, PBC_TEXT_LIMITS.templateName - suffix.length).trimEnd() + suffix;
    if (!taken.has(name)) return name;
  }
  return null;
}

const isUniqueViolation = (e: unknown): boolean => typeof e === 'object' && e !== null && (e as { code?: string }).code === 'P2002';

@Injectable()
export class PbcTemplatesService {
  constructor(private readonly prisma: PrismaService) {}

  // ─── Validación y limpieza ──────────────────────────────────────────────────────────────────────────────────────

  /** `cleanText` con el error traducido a 422 y con el nombre del campo para que el mensaje se entienda en pantalla. */
  private clean(value: string, max: number, label: string): string {
    try {
      return cleanText(value, max);
    } catch (e) {
      if (e instanceof PbcTextError) throw new UnprocessableEntityException(`${label}: ${e.message}`);
      throw e;
    }
  }

  private cleanName(value: string): string {
    const name = this.clean(value, PBC_TEXT_LIMITS.templateName, 'Nombre');
    if (!name) throw new UnprocessableEntityException('El nombre de la plantilla no puede estar vacío.');
    return name;
  }

  private cleanDescription(value: string | null | undefined): string | null {
    if (value === null || value === undefined) return null;
    return this.clean(value, PBC_TEXT_LIMITS.templateDescription, 'Descripción') || null;
  }

  private cleanAuditTypes(values: AuditType[]): AuditType[] {
    return [...new Set(values)];
  }

  /** Subtipos: limpios, no vacíos y sin repetir (sin distinguir mayúsculas). */
  private cleanSubtypes(values: string[]): string[] {
    const seen = new Set<string>();
    const out: string[] = [];
    for (const raw of values) {
      const s = this.clean(raw, PBC_TEMPLATE_LIMITS.maxSubtypeLength, 'Subtipo');
      if (!s || seen.has(normalizeKey(s))) continue;
      seen.add(normalizeKey(s));
      out.push(s);
    }
    return out;
  }

  private prepareItems(items: TemplateItemDto[], allowIds: boolean): PreparedItem[] {
    if (items.length > PBC_TEMPLATE_LIMITS.maxItems) {
      throw new UnprocessableEntityException(`Una plantilla admite hasta ${PBC_TEMPLATE_LIMITS.maxItems} ítems.`);
    }
    const seenIds = new Set<string>();
    return items.map((raw, idx) => {
      const n = idx + 1;
      const label = (field: string) => `Ítem ${n} (${field})`;
      const title = this.clean(raw.title, PBC_TEXT_LIMITS.title, label('título'));
      if (!title) throw new UnprocessableEntityException(`Ítem ${n}: el título no puede estar vacío.`);
      const offset = raw.dueOffsetDays ?? null;
      if (offset !== null && (!Number.isInteger(offset) || offset < PBC_TEMPLATE_LIMITS.minDueOffsetDays || offset > PBC_TEMPLATE_LIMITS.maxDueOffsetDays)) {
        throw new UnprocessableEntityException(
          `Ítem ${n}: el plazo debe ser un número entero de días entre ${PBC_TEMPLATE_LIMITS.minDueOffsetDays} y ${PBC_TEMPLATE_LIMITS.maxDueOffsetDays}.`,
        );
      }
      let id: string | undefined;
      if (raw.id !== undefined && raw.id !== null && raw.id !== '') {
        // Solo `PUT items` conoce ids; en el alta un id no significa nada y se rechaza en vez de ignorarse (un cliente que lo manda se equivocó de ruta).
        if (!allowIds) throw new UnprocessableEntityException(`Ítem ${n}: una plantilla nueva no puede traer ids de ítems.`);
        if (seenIds.has(raw.id)) throw new UnprocessableEntityException(`Ítem ${n}: el id viene repetido en la lista.`);
        seenIds.add(raw.id);
        id = raw.id;
      }
      return {
        ...(id && { id }),
        code: this.clean(raw.code ?? '', PBC_TEXT_LIMITS.code, label('código')) || null,
        section: this.clean(raw.section ?? '', PBC_TEXT_LIMITS.section, label('sección')) || null,
        title,
        description: this.clean(raw.description ?? '', PBC_TEXT_LIMITS.description, label('descripción')),
        priority: raw.priority ?? PbcItemPriority.MEDIUM,
        dueOffsetDays: offset,
      };
    });
  }

  // ─── Vistas ─────────────────────────────────────────────────────────────────────────────────────────────────────

  private static readonly ITEM_SELECT = {
    id: true, position: true, code: true, section: true, title: true, description: true, priority: true, dueOffsetDays: true,
  } as const;

  /** Una plantilla de la organización con sus ítems ordenados; 404 si no existe o es de otra organización. */
  private async loadView(id: string, user: AuthUser) {
    const t = await this.prisma.pbcTemplate.findFirst({
      where: { id, organizationId: user.organizationId },
      include: { items: { orderBy: [{ position: 'asc' }, { createdAt: 'asc' }], select: PbcTemplatesService.ITEM_SELECT } },
    });
    if (!t) throw new NotFoundException('Plantilla no encontrada');
    const { items, ...meta } = t;
    return { ...meta, itemCount: items.length, items };
  }

  /** Falla con 409 en español si la base rechaza el nombre repetido de la misma organización (carrera entre dos altas con el mismo nombre). */
  private conflictIfDuplicateName(e: unknown): never {
    if (isUniqueViolation(e)) throw new ConflictException('Ya existe una plantilla con ese nombre en tu organización.');
    throw e;
  }

  private async assertNameFree(name: string, user: AuthUser, exceptId?: string): Promise<void> {
    const clash = await this.prisma.pbcTemplate.findFirst({
      where: { organizationId: user.organizationId, name, ...(exceptId && { id: { not: exceptId } }) },
      select: { id: true },
    });
    if (clash) throw new ConflictException('Ya existe una plantilla con ese nombre en tu organización.');
  }

  // ─── Consultas ──────────────────────────────────────────────────────────────────────────────────────────────────

  /**
   * Lista de la organización con `itemCount` y `matches`. Orden: las que calzan con el tipo (y subtipo) pedido, luego las genéricas, luego el resto;
   * dentro de cada grupo, por nombre. Por defecto solo las activas.
   */
  async list(user: AuthUser, q: ListPbcTemplatesQueryDto = {}) {
    const rows = await this.prisma.pbcTemplate.findMany({
      where: { organizationId: user.organizationId, ...(!q.includeInactive && { active: true }) },
      include: { _count: { select: { items: true } } },
      orderBy: { name: 'asc' },
      take: 500, // tope de seguridad: un despacho tiene decenas, no miles
    });
    return rows
      .map(({ _count, ...t }) => ({ ...t, itemCount: _count.items, matches: matchTemplate(t, q.auditType, q.subtype) }))
      .sort((a, b) => MATCH_RANK[a.matches] - MATCH_RANK[b.matches] || a.name.localeCompare(b.name, 'es'));
  }

  findOne(id: string, user: AuthUser) {
    return this.loadView(id, user);
  }

  // ─── Escrituras ─────────────────────────────────────────────────────────────────────────────────────────────────

  async create(dto: CreatePbcTemplateDto, user: AuthUser) {
    const name = this.cleanName(dto.name);
    const description = this.cleanDescription(dto.description);
    const auditTypes = this.cleanAuditTypes(dto.auditTypes ?? []);
    const subtypes = this.cleanSubtypes(dto.subtypes ?? []);
    const items = this.prepareItems(dto.items ?? [], false);
    await this.assertNameFree(name, user);

    const id = await this.createWithItems({ name, description, auditTypes, subtypes, active: true }, items, user);
    return this.loadView(id, user);
  }

  /** Crea la plantilla y todos sus ítems en una sola transacción (o queda todo o nada). */
  private async createWithItems(
    meta: { name: string; description: string | null; auditTypes: AuditType[]; subtypes: string[]; active: boolean },
    items: PreparedItem[],
    user: AuthUser,
  ): Promise<string> {
    try {
      return await this.prisma.$transaction(async (tx) => {
        const t = await tx.pbcTemplate.create({ data: { ...meta, organizationId: user.organizationId, createdById: user.id }, select: { id: true } });
        if (items.length > 0) {
          await tx.pbcTemplateItem.createMany({
            data: items.map(({ id: _ignored, ...it }, position) => ({ ...it, position, templateId: t.id })),
          });
        }
        return t.id;
      }, TX_OPTIONS);
    } catch (e) {
      return this.conflictIfDuplicateName(e);
    }
  }

  async update(id: string, dto: UpdatePbcTemplateDto, user: AuthUser) {
    const current = await this.prisma.pbcTemplate.findFirst({ where: { id, organizationId: user.organizationId }, select: { id: true, name: true } });
    if (!current) throw new NotFoundException('Plantilla no encontrada');

    const data: Prisma.PbcTemplateUpdateManyMutationInput = {};
    if (dto.name !== undefined) {
      const name = this.cleanName(dto.name);
      if (name !== current.name) await this.assertNameFree(name, user, id);
      data.name = name;
    }
    if (dto.description !== undefined) data.description = this.cleanDescription(dto.description);
    if (dto.auditTypes !== undefined) data.auditTypes = this.cleanAuditTypes(dto.auditTypes);
    if (dto.subtypes !== undefined) data.subtypes = this.cleanSubtypes(dto.subtypes);
    if (dto.active !== undefined) data.active = dto.active;

    if (Object.keys(data).length > 0) {
      try {
        // updateMany con la organización en el where: el aislamiento se comprueba en la misma sentencia que escribe (no solo en la lectura de arriba).
        const res = await this.prisma.pbcTemplate.updateMany({ where: { id, organizationId: user.organizationId }, data });
        if (res.count !== 1) throw new NotFoundException('Plantilla no encontrada');
      } catch (e) {
        if (e instanceof NotFoundException) throw e;
        this.conflictIfDuplicateName(e);
      }
    }
    return this.loadView(id, user);
  }

  /**
   * Reemplazo completo de la lista de ítems, en UNA transacción y con la fila de la plantilla bloqueada (dos «Guardar» a la vez se serializan):
   * los ítems que no vienen se borran, los que vienen con id se actualizan (el id debe ser de ESTA plantilla) y los que no traen id se crean.
   * El orden de la lista pasa a ser `position`. Los ítems de paquetes que salieron de un ítem borrado conservan su copia (`templateItemId` → null).
   */
  async replaceItems(id: string, dto: ReplaceTemplateItemsDto, user: AuthUser) {
    const items = this.prepareItems(dto.items, true);

    await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM pbc_templates WHERE id = ${id} AND "organizationId" = ${user.organizationId} FOR UPDATE`;
      const template = await tx.pbcTemplate.findFirst({ where: { id, organizationId: user.organizationId }, select: { id: true } });
      if (!template) throw new NotFoundException('Plantilla no encontrada');

      const existing = new Set((await tx.pbcTemplateItem.findMany({ where: { templateId: id }, select: { id: true } })).map((r) => r.id));
      const keep = items.filter((it) => it.id !== undefined);
      const foreign = keep.find((it) => !existing.has(it.id as string));
      // Un id que no es de esta plantilla NO se crea ni se actualiza: podría ser de otra organización.
      if (foreign) throw new UnprocessableEntityException('La lista trae un ítem que no pertenece a esta plantilla. Vuelve a cargarla e inténtalo de nuevo.');

      await tx.pbcTemplateItem.deleteMany({ where: { templateId: id, id: { notIn: keep.map((it) => it.id as string) } } });

      const toCreate: Array<Omit<PreparedItem, 'id'> & { position: number; templateId: string }> = [];
      for (let position = 0; position < items.length; position++) {
        const { id: itemId, ...fields } = items[position];
        if (itemId === undefined) {
          toCreate.push({ ...fields, position, templateId: id });
          continue;
        }
        const res = await tx.pbcTemplateItem.updateMany({ where: { id: itemId, templateId: id }, data: { ...fields, position } });
        if (res.count !== 1) throw new UnprocessableEntityException('La lista cambió mientras se guardaba. Vuelve a cargarla e inténtalo de nuevo.');
      }
      if (toCreate.length > 0) await tx.pbcTemplateItem.createMany({ data: toCreate });
      await tx.pbcTemplate.update({ where: { id }, data: { updatedAt: new Date() } });
    }, TX_OPTIONS);

    return this.loadView(id, user);
  }

  async duplicate(id: string, user: AuthUser) {
    const src = await this.prisma.pbcTemplate.findFirst({
      where: { id, organizationId: user.organizationId },
      include: { items: { orderBy: [{ position: 'asc' }, { createdAt: 'asc' }], select: PbcTemplatesService.ITEM_SELECT } },
    });
    if (!src) throw new NotFoundException('Plantilla no encontrada');

    const taken = new Set((await this.prisma.pbcTemplate.findMany({ where: { organizationId: user.organizationId }, select: { name: true }, take: 2000 })).map((r) => r.name));
    const name = copyName(src.name, taken);
    if (!name) throw new ConflictException('Ya hay demasiadas copias de esta plantilla. Cambia el nombre de alguna.');

    // La copia nace ACTIVA (se duplica para usarla); el resto de los metadatos se conserva.
    const newId = await this.createWithItems(
      { name, description: src.description, auditTypes: src.auditTypes, subtypes: src.subtypes, active: true },
      src.items.map((it) => ({
        code: it.code, section: it.section, title: it.title, description: it.description, priority: it.priority, dueOffsetDays: it.dueOffsetDays,
      })),
      user,
    );
    return this.loadView(newId, user);
  }

  /**
   * «Guardar como plantilla» un paquete que el equipo ya armó. Exige que el usuario VEA el paquete: de su organización y, si el encargo está en modo
   * investigación, del equipo (o CAE/ADMIN). Quien no lo ve recibe 404, igual que otra organización (no se revela que existe).
   * Copia título, descripción, sección, código y prioridad; la fecha de cada ítem se vuelve `dueOffsetDays` (diferencia con la fecha del paquete) solo si
   * cabe en el rango permitido; si no, queda sin plazo (= la fecha del paquete). La plantilla nace sin tipos de auditoría (sirve para cualquiera).
   */
  async createFromPackage(packageId: string, dto: TemplateFromPackageDto, user: AuthUser) {
    const name = this.cleanName(dto.name);
    const pkg = await this.prisma.pbcRequest.findFirst({
      where: { id: packageId, organizationId: user.organizationId },
      select: { id: true, auditId: true, dueDate: true },
    });
    if (!pkg) throw new NotFoundException('Solicitud no encontrada');
    try {
      await assertAuditVisible(this.prisma, pkg.auditId, user);
    } catch (e) {
      if (e instanceof ForbiddenException || e instanceof NotFoundException) throw new NotFoundException('Solicitud no encontrada');
      throw e;
    }

    const rows = await this.prisma.pbcItem.findMany({
      where: { packageId: pkg.id },
      orderBy: [{ position: 'asc' }, { createdAt: 'asc' }],
      select: { code: true, section: true, title: true, description: true, priority: true, dueDate: true },
    });
    if (rows.length === 0) throw new UnprocessableEntityException('Este requerimiento aún no tiene ítems para guardar como plantilla.');
    if (rows.length > PBC_TEMPLATE_LIMITS.maxItems) {
      throw new UnprocessableEntityException(`Una plantilla admite hasta ${PBC_TEMPLATE_LIMITS.maxItems} ítems.`);
    }
    await this.assertNameFree(name, user);

    const items: PreparedItem[] = rows.map((r) => {
      const diff = Math.round((r.dueDate.getTime() - pkg.dueDate.getTime()) / DAY_MS);
      const inRange = diff >= PBC_TEMPLATE_LIMITS.minDueOffsetDays && diff <= PBC_TEMPLATE_LIMITS.maxDueOffsetDays;
      return {
        code: r.code, section: r.section, title: r.title, description: r.description, priority: r.priority,
        dueOffsetDays: inRange ? diff : null,
      };
    });
    const newId = await this.createWithItems({ name, description: null, auditTypes: [], subtypes: [], active: true }, items, user);
    return this.loadView(newId, user);
  }

  /** Borrado real: los paquetes ya creados no dependen de la plantilla (copiaron sus ítems). */
  async remove(id: string, user: AuthUser) {
    const res = await this.prisma.pbcTemplate.deleteMany({ where: { id, organizationId: user.organizationId } });
    if (res.count !== 1) throw new NotFoundException('Plantilla no encontrada');
    return { deleted: true };
  }

  // ─── Exportación ────────────────────────────────────────────────────────────────────────────────────────────────

  /**
   * `.xlsx` de la plantilla. Hoja «Requerimientos» con los mismos encabezados que usa la importación (Código, Sección, Título, Descripción, Prioridad)
   * más «Plazo (días)», así el archivo exportado se puede volver a importar. Todo texto se escribe como cadena y pasa por `safeCellText`
   * (nunca `{ formula }`): defensa contra la inyección de fórmulas si el usuario lo guarda como CSV.
   */
  async exportXlsx(id: string, user: AuthUser): Promise<{ filename: string; buffer: Buffer }> {
    const t = await this.loadView(id, user);
    const wb = new Workbook();
    const ws = wb.addWorksheet('Requerimientos', { views: [{ state: 'frozen', ySplit: 1 }] });
    ws.columns = [
      { header: 'Código', key: 'code', width: 12 },
      { header: 'Sección', key: 'section', width: 24 },
      { header: 'Título', key: 'title', width: 50 },
      { header: 'Descripción', key: 'description', width: 60 },
      { header: 'Prioridad', key: 'priority', width: 12 },
      { header: 'Plazo (días)', key: 'offset', width: 14 },
    ];
    ws.getRow(1).font = { bold: true };
    for (const it of t.items) {
      ws.addRow({
        code: safeCellText(it.code),
        section: safeCellText(it.section),
        title: safeCellText(it.title),
        description: safeCellText(it.description),
        priority: PRIORITY_LABEL[it.priority],
        offset: it.dueOffsetDays ?? '',
      });
    }
    ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: 6 } };

    const safeName = t.name
      .normalize('NFD').replace(/[̀-ͯ]/g, '')
      .replace(/[^A-Za-z0-9]+/g, '-').replace(/^-+|-+$/g, '')
      .slice(0, 60) || 'plantilla';
    const raw = await wb.xlsx.writeBuffer();
    return { filename: `Plantilla_${safeName}_${salvadorDay(new Date())}.xlsx`, buffer: Buffer.from(raw as ArrayBuffer) };
  }
}
