# Requerimientos de información — Fase F2 «Paquetes e ítems»: diseño detallado

> Estado: **DISEÑO, nada construido.** Fecha: 2026-12-01. Lo escribió Opus sobre el código de la rama `feat/pbc-avisos-f1` (commits `71da794`, `b3ec88c`, `94efa5f`, `cc1146b`; F1 aún sin desplegar) y sobre la propuesta `docs/requerimientos-informacion-cliente-propuesta.md` (§3, §4, §6, §7, §9, §12).
> Lo construye Sonnet **siguiendo este documento al pie de la letra**. Si algo no está aquí o contradice el código, se para y se pregunta; no se adivina.
> Convención: «verificado» = lo leí en el archivo citado; «no verificado» = suposición que hay que confirmar al construir.

---

## 0. Resumen ejecutivo

1. **Recomendación central: la solicitud PBC actual (`pbc_requests`, modelo `PbcRequest`) pasa a ser el PAQUETE, y se agrega una tabla nueva de ÍTEMS (`pbc_items`) que cuelga de ella.** No se crea una tabla de paquete nueva.
2. Así la decisión §6.3.1 («mover el código por correo y la sesión del ítem al paquete») **desaparece**: el enlace, la huella del token, el código, el bloqueo, las sesiones, el `SELECT … FOR UPDATE` y las 6 columnas de F1 ya viven en `pbc_requests` y se quedan ahí. Ningún enlace entregado cambia.
3. El estado del paquete (`pbc_requests.status`, mismo enum) se **deriva** de sus ítems y se recalcula dentro de la misma transacción que cambia un ítem, bajo el candado de fila que F0/F1 ya usan.
4. SQL **solo «expandir»**, idempotente, en un solo archivo que se corre antes del despliegue y otra vez justo después (sincroniza lo que el código viejo haya escrito en la ventana). La única solicitud existente (organización Empresa Demo, estado REJECTED, verificada en la base el 2026-12-01) queda como paquete de 1 ítem, con su enlace, sus archivos y su conversación intactos.
5. Avisos por **paquete**, nunca por ítem: un recordatorio por paquete (ancla = fecha más próxima de lo que falta), rechazo masivo = un correo, entregas agrupadas cada 10 minutos.
6. Se agrega una bitácora **sin cadena** por paquete (`pbc_package_events`, con `seq` asignado bajo el candado): F3 solo le añadirá la huella encadenada, no rehace F2.
7. **Tres decisiones que bloquean el inicio** (§12): D1 aprobar «solicitud actual = paquete»; D2 qué significa «Terminé este paquete» con ítems pendientes; D3 los topes de archivos y almacenamiento por paquete.

---

## 1. Glosario y nombres (para no confundirse en el código)

| Concepto (pantalla) | Tabla | Modelo Prisma | Nota |
|---|---|---|---|
| **Requerimiento / paquete** | `pbc_requests` | `PbcRequest` | No se renombra nada. En el código nuevo, la variable se llama `pkg` o `packageId`; las FK viejas siguen llamándose `requestId`/`pbcId`. |
| **Ítem** | `pbc_items` (nueva) | `PbcItem` | `packageId` → `pbc_requests.id`. |
| Archivo entregado | `pbc_files` | `PbcFile` | Columnas nuevas `itemId`, `round`. |
| Mensaje | `pbc_messages` | `PbcMessage` | Columna nueva `itemId` (null = conversación general del paquete). |
| Bitácora del paquete | `pbc_package_events` (nueva) | `PbcPackageEvent` | Sin cadena de hash en F2. |
| Plantilla | `pbc_templates`, `pbc_template_items` (nuevas) | `PbcTemplate`, `PbcTemplateItem` | De la organización, no del encargo. |
| Accesos del portal | `pbc_portal_sessions`, `pbc_portal_events` | sin cambios | Siguen colgando del paquete (`requestId`). |

En la interfaz se mantienen los rótulos actuales («Solicitud PBC», «Nueva solicitud») salvo donde se dice lo contrario en §7: no se cambian opciones existentes sin necesidad.

---

## 2. Qué hay hoy (verificado) y qué condiciona el diseño

| Hecho | Dónde | Consecuencia para F2 |
|---|---|---|
| El token del enlace se busca por `portalTokenHash` (único) en `pbc_requests` | `pbc-portal.service.ts`, `loadByToken` | Si el paquete es `pbc_requests`, la búsqueda no cambia. |
| Código, intentos, bloqueos: 9 columnas `portalOtp*`/`portalLock*` en `pbc_requests`; se leen y escriben bajo `SELECT id FROM pbc_requests WHERE id = … FOR UPDATE` | `pbc-portal.service.ts`, `lockRow`, `sendOtp`, `verifyOtp` | No se tocan. |
| La sesión del portal cuelga de `requestId` | `PbcPortalSession`, `requireSession` | No se toca. |
| Subida: escaneo fuera de la transacción, registro bajo el candado de la solicitud, topes 20 archivos / 100 MB **por solicitud** | `pbc-files.service.ts`, `accept`, `assertWithinLimits`, `PBC_FILE_LIMITS` | Los topes pasan a ser por ítem y por paquete (§8). |
| `submit` marca toda la solicitud SUBMITTED y todos los archivos pendientes como entregados | `pbc-portal.service.ts`, `submit`; `pbc-files.service.ts`, `markSubmitted` | Pasa a ser «entregar un ítem» (§3). |
| F1: 6 columnas en `pbc_requests` (`clientNoticesEnabled`, `reminderStage`, `lastReminderAt`, `reminderFailures`, `lastClientNoticeAt`, `inviteSentAt`); aviso al equipo con enfriamiento por `entityId` = id de la solicitud | `schema.prisma`; `pbc-notifier.service.ts`, `notifyTeam`, `notifyClient`, `sendInvite` | Quedan como columnas **del paquete**: justo lo que se quiere (un aviso por paquete). |
| F1: recordatorios por `dueDate` de la solicitud; vencida automática = `PENDING` y `dueDate < overdueCutoff` | `pbc-reminders.scheduler.ts`, `markOverdueDue`, `sendReminders` | Cambian (§3.6). |
| F1: rechazar reabre (opción B) y fija `reminderStage = reminderStageFor(daysLeft(...))` | `pbc.service.ts`, `review` | Se conserva por ítem. |
| `PbcPaperLink.pbcId` → `pbc_requests.id`, único `(pbcId, paperId, sectionKey, rowId)`, `upsert` sobre ese único | `schema.prisma`; `working-papers.service.ts`, `linkPbc`, `linkPbcToRow` | Sigue funcionando sin cambios (vínculo a nivel paquete). El vínculo por ítem se difiere a F3 (§13). |
| Respaldo/borrado: `pbcRequest` nivel 1; `pbcPaperLink`, `pbcMessage`, `pbcFile` nivel 2 vía `pbcId`; borrado en orden inverso de la lista; FKs remapeadas leyendo el DMMF de Prisma | `audits/backup/audit-backup.types.ts`, `audit-backup-restore.service.ts` (`remapearFila`, `eliminarDatosExistentes` línea ~516 `reverse()`), `audit-backup-schema.ts` | Las tablas nuevas del encargo entran en la lista en un orden preciso (§2.1). `verificarCompletitudModelos()` solo detecta modelos con `auditId`: **no detectará** `pbcItem` ni `pbcPackageEvent`; hay que agregarlos a mano y probarlo. |
| Storage: `pbc-requests/<auditId>/<requestId>/…`; `ownerOfPath` devuelve null (nunca se firma); huérfanos reconocidos por `ownerOfStoredPath`; borrado del encargo por prefijo | `pbc-files.service.ts` `pbcFolder`; `common/storage/storage-url.service.ts:71`; `common/storage/storage-orphans.util.ts:33`; `audits/backup/audit-delete.service.ts:114` | **Las rutas no cambian** en F2 (no se mete el id del ítem en la ruta). |
| Otros que cuentan solicitudes por estado: `audits.service.ts` (`_count.pbcRequests`, `groupBy status` ~l.878), `dashboard.service.ts` (~l.51, ~l.144, ~l.453), `reports.service.ts` (~l.129-236) | | Seguirán contando **paquetes**. Se ajustan en el paso P10 (§10). |
| Excel en el API: `exceljs` 4.4.0 con `cargarConTimeout`; saneo de celdas `sanearValorCelda` (fórmula → resultado cacheado, hipervínculo → texto) | `working-papers/excel-templates/excel-template-engine.service.ts`, `excel-cell-utils.ts` | Se reutilizan para importar. |
| Revisión estricta de `.xlsx` (macros, OLE, vínculos externos, bombas ZIP) | `pbc/office-file.util.ts`, `inspectOffice`, `readZipDirectory` | Se ejecuta **antes** de abrir el Excel de importación. |
| Biblioteca editable por organización con pantalla de administración | `content-library/*`, `apps/web/src/app/dashboard/admin/content-library` | Patrón para las plantillas. |
| No hay limitador global en rutas autenticadas; `PublicThrottlerGuard` cuenta por IP | `app.module.ts:109-111`; `signatures/public-throttle.ts` | Las rutas de importación lo usan explícitamente (§9). |

**Hallazgo previo, no de F2 (por lectura, no ejecutado):** el respaldo exporta la fila completa de `pbc_requests`, incluidos `portalTokenHash`, `portalTokenEncrypted` y el estado del código. «Restaurar como nuevo encargo» mientras el original existe debería fallar por el único de `portalTokenHash` (P2002), y además copia el enlace cifrado. Se corrige en el paso P2 (§10) porque F2 toca esa lista. Confirmarlo primero con una prueba.

### 2.1 Orden exacto en `AUDIT_SCOPED_MODELS`

```
nivel 1: … 'pbcRequest' (sin cambio) …
nivel 2, en este orden y ANTES de pbcPaperLink:
  { model: 'pbcItem',         filtro: { tipo: 'via_pbcId', pbcIdField: 'packageId' }, nivel: 2 },
  { model: 'pbcPaperLink',    … (sin cambio) },
  { model: 'pbcMessage',      … (sin cambio, ahora remapea también itemId) },
  { model: 'pbcFile',         … (sin cambio, ahora remapea también itemId) },
  { model: 'pbcPackageEvent', filtro: { tipo: 'via_pbcId', pbcIdField: 'packageId' }, nivel: 2 },
```

Razón: al restaurar, `pbcItem` debe estar en el `idMap` antes que mensajes, archivos y eventos (remapean `itemId`); al borrar (orden inverso) eventos, archivos y mensajes se borran antes que los ítems (la FK de archivo/mensaje a ítem es `NO ACTION`). `pbcPaperLink` no referencia ítems en F2.

`PbcTemplateItem` no es del encargo: `PbcItem.templateItemId` se agrega a `conjuntosPorModelo` en `audit-backup-restore.service.ts` (como `User`, `AuditEntity`, `AuditTemplate`, línea ~74) con los ids de `pbc_template_items` de la organización: si existe se conserva, si no queda en null con advertencia.

---

## 3. Decisión de modelo (§6.3.1 de la propuesta)

### 3.1 Las dos alternativas

| | **A. Paquete = tabla nueva; `pbc_requests` = ítem** (lo que tanteó §6.1 de la propuesta) | **B. Paquete = `pbc_requests`; ítems = tabla nueva** (recomendada) |
|---|---|---|
| Enlace, huella, token cifrado, vencimiento del enlace | Se copian a la tabla nueva; `loadByToken`, `regenerateToken`, `getPortalLink` se reescriben | No se mueven |
| Código por correo, bloqueos, `FOR UPDATE` | Se copian 9 columnas; `sendOtp`/`verifyOtp` cambian de tabla de candado; un error en la copia de `portalLockCount` desbloquea un enlace bloqueado para siempre | No se mueven |
| Sesiones y eventos de acceso | `pbc_portal_sessions.requestId` → paquete: columna nueva + relleno; las sesiones vivas se cortan | Sin cambio |
| Columnas F1 | Se mueven 6 columnas; el planificador y el notificador cambian de tabla | Quedan donde están; ya son del paquete |
| Convivencia código viejo/SQL nuevo | El código viejo sigue escribiendo token y contadores en `pbc_requests`: hay que re-copiar después del despliegue y decidir quién gana | El código viejo escribe donde siempre; solo hay que crear el ítem de lo que nazca en la ventana |
| `PbcPaperLink` | Sigue apuntando al ítem (bien) | Apunta al paquete; el vínculo por ítem queda para F3 |
| Conteos de otros módulos (`dashboard`, `reports`, `audits`) | Siguen contando ítems sin cambios | Pasan a contar paquetes salvo que se ajusten (paso P10) |
| Nombres en el código | Naturales (request = ítem) | `PbcRequest` significa paquete: hay que leer el glosario |
| Riesgo | Alto: toca el código de seguridad más delicado del portal (contadores y candados revisados por Opus en F0) | Bajo: el código de acceso no se toca |

**Recomiendo B.** Lo que se pierde: nombres menos claros en el código, `PbcPaperLink` a nivel paquete hasta F3 y tener que ajustar a mano los conteos de 3 servicios. Lo que se gana: el problema §6.3.1 no existe, los enlaces entregados no corren ningún riesgo, y F1 ya quedó construido «por paquete» sin saberlo.

### 3.2 Compatibilidad: paquetes «de formato 0» y «de formato 1»

Columna nueva `pbc_requests."formatVersion"` (`INTEGER NOT NULL DEFAULT 0`):

- **0** = creado por el código anterior a F2 (incluida la fila real y cualquier fila que el código viejo cree en la ventana entre el SQL y el despliegue). El SQL le crea **un ítem** con id determinista `'pbci_' || id` y `origin = 'LEGACY'`.
- **1** = creado por el código de F2. Nunca lo toca el relleno.

El código de F2 trata igual ambos formatos, con dos excepciones: (a) las rutas viejas de compatibilidad (§6.4) y (b) la autocuración: si al leer o bloquear un paquete de formato 0 no tiene ítems, lo crea en ese momento (§3.3, `ensureLegacyItem`).

### 3.3 Candado único y recálculo

Toda operación que cambie un ítem, un archivo, un mensaje o el estado del paquete corre en una transacción que empieza con:

```ts
// pbc/pbc-package-lock.ts (nuevo). TX_OPTIONS = { timeout: 30_000, maxWait: 10_000 } como en pbc-portal.service.ts.
export async function lockPackage(tx: Prisma.TransactionClient, packageId: string): Promise<PbcRequest> {
  await tx.$queryRaw`SELECT id FROM pbc_requests WHERE id = ${packageId} FOR UPDATE`;
  const pkg = await tx.pbcRequest.findUniqueOrThrow({ where: { id: packageId } });
  if (pkg.formatVersion === 0) await ensureLegacyItem(tx, pkg); // idempotente: createMany con skipDuplicates sobre id 'pbci_' + pkg.id
  return pkg;
}
```

Es el mismo candado que ya toman `PbcPortalService.lockRow` y `PbcFilesService.lockRequest` (verificado): **todo** lo que toca un paquete queda en fila, incluidos los contadores del código. Los dos helpers viejos pasan a llamar a `lockPackage` (mismo SQL; no cambia su comportamiento).

Dentro del candado, cada decisión «una sola vez» se **reclama** con `updateMany` condicional y se exige `count === 1` (lección #45): leer el estado antes de la transacción solo sirve para mensajes.

Al final de toda transacción que cambie ítems se llama a `recomputePackage(tx, packageId, now)` (§4.3). Nunca se escribe `pbc_requests.status` a mano en código de F2 fuera de esa función.

---

## 4. Modelo de datos

### 4.1 SQL: `infrastructure/db-migrations/2026-12-pbc-paquetes.sql`

Borrador completo. Idempotente (se puede correr dos veces: antes del despliegue y justo después). Solo «expandir». **Nunca `prisma db push`.** Aplicarlo es una escritura en producción (lección #39): requiere aprobación del usuario y una prueba previa en transacción deshecha (§11.3).

```sql
-- ════════════════════════════════════════════════════════════════════════════
-- Requerimientos de información, fase F2: paquetes e ítems (docs/requerimientos-f2-diseno.md)
-- La solicitud PBC actual (pbc_requests) pasa a ser el PAQUETE; se agregan los ÍTEMS (pbc_items), plantillas por organización,
-- bitácora del paquete sin cadena (pbc_package_events) y la columna itemId en archivos y mensajes.
-- SOLO "EXPANDIR": tablas y columnas nuevas con valor por defecto. El código desplegado hoy no las conoce y sigue funcionando.
-- IDEMPOTENTE: se corre ANTES del despliegue y OTRA VEZ justo DESPUÉS (crea el ítem de lo que el código viejo haya creado en la ventana
-- y sincroniza el estado de los paquetes de formato 0 que el código viejo haya cambiado).
-- NO usar `prisma db push`. Reversa: 2026-12-pbc-paquetes.REVERSA.sql. Verificación: 2026-12-pbc-paquetes-verificar.js antes|despues.
-- ════════════════════════════════════════════════════════════════════════════

BEGIN;

-- ── 1. Tipos ────────────────────────────────────────────────────────────────
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type t JOIN pg_namespace n ON n.oid = t.typnamespace
                 WHERE n.nspname = 'public' AND t.typname = 'PbcItemStatus') THEN
    CREATE TYPE "PbcItemStatus" AS ENUM ('PENDING', 'SUBMITTED', 'ACCEPTED', 'REJECTED', 'OVERDUE', 'NOT_APPLICABLE');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_type t JOIN pg_namespace n ON n.oid = t.typnamespace
                 WHERE n.nspname = 'public' AND t.typname = 'PbcItemPriority') THEN
    CREATE TYPE "PbcItemPriority" AS ENUM ('HIGH', 'MEDIUM', 'LOW');
  END IF;
END $$;

-- ── 2. Columnas nuevas del paquete ──────────────────────────────────────────
ALTER TABLE "pbc_requests"
  ADD COLUMN IF NOT EXISTS "formatVersion"      INTEGER      NOT NULL DEFAULT 0,  -- 0 = anterior a F2 (relleno); el código F2 crea con 1
  ADD COLUMN IF NOT EXISTS "clientDoneAt"       TIMESTAMP(3),                     -- el auditado pulsó «Terminé este paquete» (se borra al rechazar/reabrir/agregar)
  ADD COLUMN IF NOT EXISTS "reminderAnchor"     TIMESTAMP(3),                     -- fecha a la que se refiere reminderStage (la más próxima de lo que falta)
  ADD COLUMN IF NOT EXISTS "lastRejectNoticeAt" TIMESTAMP(3),                     -- último correo «necesita ajustes»: máximo uno cada 10 min por paquete
  ADD COLUMN IF NOT EXISTS "eventSeq"           INTEGER      NOT NULL DEFAULT 0;  -- último seq de pbc_package_events (se incrementa bajo el candado)

-- ── 3. Plantillas (de la organización) ──────────────────────────────────────
CREATE TABLE IF NOT EXISTS "pbc_templates" (
  "id"             TEXT          NOT NULL,
  "organizationId" TEXT          NOT NULL,
  "name"           VARCHAR(150)  NOT NULL,
  "description"    TEXT,
  "auditTypes"     "AuditType"[] NOT NULL DEFAULT ARRAY[]::"AuditType"[],  -- vacío = sirve para cualquier tipo
  "subtypes"       TEXT[]        NOT NULL DEFAULT ARRAY[]::TEXT[],         -- vacío = cualquier subtipo
  "active"         BOOLEAN       NOT NULL DEFAULT true,
  "createdById"    TEXT          NOT NULL,
  "createdAt"      TIMESTAMP(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt"      TIMESTAMP(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "pbc_templates_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "pbc_templates_name_nonblank" CHECK (char_length(btrim("name")) > 0)
);
CREATE UNIQUE INDEX IF NOT EXISTS "pbc_templates_organizationId_name_key" ON "pbc_templates"("organizationId", "name");
CREATE INDEX        IF NOT EXISTS "pbc_templates_organizationId_idx"      ON "pbc_templates"("organizationId");

CREATE TABLE IF NOT EXISTS "pbc_template_items" (
  "id"            TEXT              NOT NULL,
  "templateId"    TEXT              NOT NULL,
  "position"      INTEGER           NOT NULL DEFAULT 0,
  "code"          VARCHAR(20),
  "section"       VARCHAR(120),
  "title"         VARCHAR(300)      NOT NULL,
  "description"   TEXT              NOT NULL DEFAULT '',
  "priority"      "PbcItemPriority" NOT NULL DEFAULT 'MEDIUM',
  "dueOffsetDays" INTEGER,                                        -- días respecto de la fecha del paquete (negativo = antes); null = la del paquete
  "createdAt"     TIMESTAMP(3)      NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt"     TIMESTAMP(3)      NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "pbc_template_items_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "pbc_template_items_title_nonblank" CHECK (char_length(btrim("title")) > 0),
  CONSTRAINT "pbc_template_items_offset_range"   CHECK ("dueOffsetDays" IS NULL OR "dueOffsetDays" BETWEEN -365 AND 365)
);
CREATE INDEX IF NOT EXISTS "pbc_template_items_templateId_position_idx" ON "pbc_template_items"("templateId", "position");

-- ── 4. Ítems ────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS "pbc_items" (
  "id"                  TEXT              NOT NULL,
  "packageId"           TEXT              NOT NULL,
  "position"            INTEGER           NOT NULL DEFAULT 0,
  "code"                VARCHAR(20),
  "section"             VARCHAR(120),
  "title"               VARCHAR(300)      NOT NULL,
  "description"         TEXT              NOT NULL DEFAULT '',
  "priority"            "PbcItemPriority" NOT NULL DEFAULT 'MEDIUM',
  "dueDate"             TIMESTAMP(3)      NOT NULL,              -- día límite a las 00:00 UTC, igual que pbc_requests.dueDate
  "status"              "PbcItemStatus"   NOT NULL DEFAULT 'PENDING',
  "origin"              VARCHAR(10)       NOT NULL DEFAULT 'MANUAL',
  "templateItemId"      TEXT,
  "submittedAt"         TIMESTAMP(3),
  "submittedByEmail"    TEXT,
  "acceptedAt"          TIMESTAMP(3),
  "reviewedAt"          TIMESTAMP(3),
  "reviewedById"        TEXT,
  "rejectionReason"     TEXT,
  "rejectionCount"      INTEGER           NOT NULL DEFAULT 0,    -- = ronda de entrega vigente (0 = primera)
  "notApplicableReason" TEXT,
  "createdById"         TEXT              NOT NULL,
  "createdAt"           TIMESTAMP(3)      NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt"           TIMESTAMP(3)      NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "pbc_items_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "pbc_items_title_nonblank"   CHECK (char_length(btrim("title")) > 0),
  CONSTRAINT "pbc_items_origin_valid"     CHECK ("origin" IN ('MANUAL', 'TEMPLATE', 'IMPORT', 'LEGACY')),
  CONSTRAINT "pbc_items_rejection_count"  CHECK ("rejectionCount" >= 0)
);
-- Único (id, packageId): destino de las FK compuestas de archivos y mensajes (la base garantiza que un archivo nunca cuelga de un ítem de OTRO paquete).
CREATE UNIQUE INDEX IF NOT EXISTS "pbc_items_id_packageId_key"        ON "pbc_items"("id", "packageId");
CREATE INDEX        IF NOT EXISTS "pbc_items_packageId_position_idx"  ON "pbc_items"("packageId", "position");
CREATE INDEX        IF NOT EXISTS "pbc_items_status_dueDate_idx"      ON "pbc_items"("status", "dueDate");
CREATE INDEX        IF NOT EXISTS "pbc_items_templateItemId_idx"      ON "pbc_items"("templateItemId");

-- ── 5. Bitácora del paquete (sin cadena; F3 le agrega prevHash/hash) ────────
CREATE TABLE IF NOT EXISTS "pbc_package_events" (
  "id"          TEXT         NOT NULL,
  "packageId"   TEXT         NOT NULL,
  "seq"         INTEGER      NOT NULL,
  "itemId"      TEXT,
  "type"        VARCHAR(40)  NOT NULL,
  "actorKind"   VARCHAR(10)  NOT NULL,
  "actorUserId" TEXT,
  "actorEmail"  TEXT,
  "ip"          TEXT,
  "userAgent"   TEXT,
  "detail"      JSONB,
  "at"          TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "pbc_package_events_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "pbc_package_events_actor_valid" CHECK ("actorKind" IN ('TEAM', 'CLIENT', 'SYSTEM')),
  CONSTRAINT "pbc_package_events_seq_positive" CHECK ("seq" > 0)
);
CREATE UNIQUE INDEX IF NOT EXISTS "pbc_package_events_packageId_seq_key" ON "pbc_package_events"("packageId", "seq");
CREATE INDEX        IF NOT EXISTS "pbc_package_events_itemId_idx"        ON "pbc_package_events"("itemId");

-- ── 6. Archivos y mensajes por ítem ─────────────────────────────────────────
ALTER TABLE "pbc_files"
  ADD COLUMN IF NOT EXISTS "itemId" TEXT,                       -- null = adjunto de la conversación general
  ADD COLUMN IF NOT EXISTS "round"  INTEGER NOT NULL DEFAULT 0; -- ronda de entrega del ítem (= rejectionCount al subirlo)
CREATE INDEX IF NOT EXISTS "pbc_files_itemId_idx" ON "pbc_files"("itemId");

ALTER TABLE "pbc_messages" ADD COLUMN IF NOT EXISTS "itemId" TEXT; -- null = conversación general del paquete
CREATE INDEX IF NOT EXISTS "pbc_messages_itemId_idx" ON "pbc_messages"("itemId");

-- ── 7. Claves foráneas (solo si no existen: volver a correr no las suelta) ──
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'pbc_templates_organizationId_fkey') THEN
    ALTER TABLE "pbc_templates" ADD CONSTRAINT "pbc_templates_organizationId_fkey"
      FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'pbc_template_items_templateId_fkey') THEN
    ALTER TABLE "pbc_template_items" ADD CONSTRAINT "pbc_template_items_templateId_fkey"
      FOREIGN KEY ("templateId") REFERENCES "pbc_templates"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'pbc_items_packageId_fkey') THEN
    ALTER TABLE "pbc_items" ADD CONSTRAINT "pbc_items_packageId_fkey"
      FOREIGN KEY ("packageId") REFERENCES "pbc_requests"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'pbc_items_templateItemId_fkey') THEN
    ALTER TABLE "pbc_items" ADD CONSTRAINT "pbc_items_templateItemId_fkey"
      FOREIGN KEY ("templateItemId") REFERENCES "pbc_template_items"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'pbc_package_events_packageId_fkey') THEN
    ALTER TABLE "pbc_package_events" ADD CONSTRAINT "pbc_package_events_packageId_fkey"
      FOREIGN KEY ("packageId") REFERENCES "pbc_requests"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'pbc_package_events_itemId_fkey') THEN
    ALTER TABLE "pbc_package_events" ADD CONSTRAINT "pbc_package_events_itemId_fkey"
      FOREIGN KEY ("itemId") REFERENCES "pbc_items"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
  -- Compuestas: (itemId, requestId) → (id, packageId). Con itemId null no se comprueba (MATCH SIMPLE). NO ACTION (no RESTRICT): al borrar
  -- el paquete, la cascada borra ítems y archivos en la misma sentencia y la comprobación se hace al final.
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'pbc_files_itemId_package_fkey') THEN
    ALTER TABLE "pbc_files" ADD CONSTRAINT "pbc_files_itemId_package_fkey"
      FOREIGN KEY ("itemId", "requestId") REFERENCES "pbc_items"("id", "packageId") ON DELETE NO ACTION ON UPDATE NO ACTION;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'pbc_messages_itemId_package_fkey') THEN
    ALTER TABLE "pbc_messages" ADD CONSTRAINT "pbc_messages_itemId_package_fkey"
      FOREIGN KEY ("itemId", "requestId") REFERENCES "pbc_items"("id", "packageId") ON DELETE NO ACTION ON UPDATE NO ACTION;
  END IF;
END $$;

-- ── 8. Seguridad: RLS activo y nada para anon/authenticated (project_security_audit, 2026-10-18) ──
ALTER TABLE "pbc_templates"      ENABLE ROW LEVEL SECURITY;
ALTER TABLE "pbc_template_items" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "pbc_items"          ENABLE ROW LEVEL SECURITY;
ALTER TABLE "pbc_package_events" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE "pbc_templates", "pbc_template_items", "pbc_items", "pbc_package_events" FROM anon, authenticated;

-- ── 9. Relleno de los paquetes de formato 0 (idempotente) ───────────────────
-- 9a. Un ítem por paquete de formato 0 que aún no tenga ítems. Id determinista: volver a correr no duplica.
INSERT INTO "pbc_items" ("id", "packageId", "position", "title", "description", "priority", "dueDate", "status", "origin",
                         "submittedAt", "submittedByEmail", "acceptedAt", "rejectionReason", "rejectionCount",
                         "createdById", "createdAt", "updatedAt")
SELECT 'pbci_' || r."id", r."id", 0,
       left(COALESCE(NULLIF(btrim(r."title"), ''), '(sin título)'), 300),  -- el paquete conserva el título completo
       COALESCE(r."description", ''), 'MEDIUM', r."dueDate",
       (r."status"::text)::"PbcItemStatus", 'LEGACY',
       r."submittedAt", CASE WHEN r."submittedAt" IS NOT NULL THEN r."requestedToEmail" END,
       r."acceptedAt", r."rejectionReason",
       CASE WHEN r."status" = 'REJECTED' THEN 1 ELSE 0 END,
       r."createdById", r."createdAt", CURRENT_TIMESTAMP
FROM "pbc_requests" r
WHERE r."formatVersion" = 0
  AND NOT EXISTS (SELECT 1 FROM "pbc_items" i WHERE i."packageId" = r."id")
ON CONFLICT ("id") DO NOTHING;

-- 9b. Sincronizar el estado del ítem de un paquete de formato 0 cuando el CÓDIGO VIEJO cambió el paquete (ventana SQL→despliegue).
--     Solo si el paquete tiene exactamente ese ítem LEGACY y el auditado no pulsó «Terminé» (eso solo lo hace el código nuevo).
--     Correspondencia ítem→paquete: NOT_APPLICABLE se ve como ACCEPTED; los demás estados son iguales.
UPDATE "pbc_items" i
SET "status"          = (r."status"::text)::"PbcItemStatus",
    "submittedAt"     = r."submittedAt",
    "acceptedAt"      = r."acceptedAt",
    "rejectionReason" = r."rejectionReason",
    "rejectionCount"  = CASE WHEN r."status" = 'REJECTED' AND i."status" <> 'REJECTED' THEN i."rejectionCount" + 1 ELSE i."rejectionCount" END,
    "updatedAt"       = CURRENT_TIMESTAMP
FROM "pbc_requests" r
WHERE i."id" = 'pbci_' || r."id"
  AND i."origin" = 'LEGACY'
  AND r."formatVersion" = 0
  AND r."clientDoneAt" IS NULL
  AND (SELECT count(*) FROM "pbc_items" x WHERE x."packageId" = r."id") = 1
  AND r."status"::text <> (CASE WHEN i."status" = 'NOT_APPLICABLE' THEN 'ACCEPTED' ELSE i."status"::text END);

-- 9c. Archivos de paquetes de formato 0 sin ítem → su ítem LEGACY (todos son de la ronda 0: no hay fecha de rechazo para separarlos).
UPDATE "pbc_files" f
SET "itemId" = 'pbci_' || f."requestId"
FROM "pbc_requests" r
WHERE r."id" = f."requestId" AND r."formatVersion" = 0 AND f."itemId" IS NULL
  AND EXISTS (SELECT 1 FROM "pbc_items" i WHERE i."id" = 'pbci_' || f."requestId");
-- Los MENSAJES de formato 0 se quedan en la conversación general (itemId null): no se reparten.

-- 9d. Ancla de recordatorios de los paquetes de formato 0 que esperan al auditado (reminderStage ya lo fijó el SQL de F1).
UPDATE "pbc_requests" r
SET "reminderAnchor" = i."dueDate"
FROM "pbc_items" i
WHERE i."id" = 'pbci_' || r."id" AND r."formatVersion" = 0 AND r."reminderAnchor" IS NULL
  AND i."status" IN ('PENDING', 'OVERDUE', 'REJECTED');

COMMIT;
```

Notas para quien lo construye:
- `ALTER TABLE … ADD COLUMN IF NOT EXISTS` con valor por defecto constante no reescribe la tabla en Postgres ≥ 11 (no verificado contra la versión exacta de Supabase; las tablas tienen pocas filas, así que no importa).
- Las FK compuestas **no** se declaran así en Prisma (Prisma ve una relación simple `itemId → id`, §4.2). Es intencional: la base impone más de lo que Prisma sabe. Nunca correr `prisma db push`, que intentaría «arreglarlo».
- 9b no se ejecuta en la práctica la primera vez (no hay diferencias); existe para la segunda corrida.

### 4.2 `schema.prisma`

```prisma
enum PbcItemStatus {
  PENDING          // espera al auditado
  SUBMITTED        // entregado, espera revisión del equipo
  ACCEPTED
  REJECTED         // el equipo pidió ajustes: vuelve a esperar al auditado
  OVERDUE          // pendiente después de su fecha límite (día de El Salvador)
  NOT_APPLICABLE   // el equipo lo dio por no aplicable, con motivo
}

enum PbcItemPriority {
  HIGH
  MEDIUM
  LOW
}

model PbcRequest {
  // … todos los campos actuales SIN CAMBIOS …
  // F2 (docs/requerimientos-f2-diseno.md; SQL 2026-12-pbc-paquetes.sql): esta fila es el PAQUETE. `status` se DERIVA de los ítems (recomputePackage).
  formatVersion      Int       @default(0) // 0 = creado antes de F2 (tiene un ítem LEGACY); 1 = creado por F2
  clientDoneAt       DateTime?           // el auditado pulsó «Terminé este paquete»
  reminderAnchor     DateTime?           // fecha a la que se refiere reminderStage
  lastRejectNoticeAt DateTime?           // último correo «necesita ajustes» (1 cada 10 min por paquete)
  eventSeq           Int       @default(0) // último seq de PbcPackageEvent

  items  PbcItem[]
  events PbcPackageEvent[]
  // … relaciones actuales sin cambios …
}

model PbcItem {
  id                  String          @id @default(cuid())
  packageId           String
  position            Int             @default(0)
  code                String?         @db.VarChar(20)
  section             String?         @db.VarChar(120)
  title               String          @db.VarChar(300)
  description         String          @default("")
  priority            PbcItemPriority @default(MEDIUM)
  dueDate             DateTime
  status              PbcItemStatus   @default(PENDING)
  origin              String          @default("MANUAL") @db.VarChar(10) // MANUAL | TEMPLATE | IMPORT | LEGACY
  templateItemId      String?
  submittedAt         DateTime?
  submittedByEmail    String?
  acceptedAt          DateTime?
  reviewedAt          DateTime?
  reviewedById        String?
  rejectionReason     String?
  rejectionCount      Int             @default(0)
  notApplicableReason String?
  createdById         String
  createdAt           DateTime        @default(now())
  updatedAt           DateTime        @updatedAt

  package      PbcRequest       @relation(fields: [packageId], references: [id], onDelete: Cascade)
  templateItem PbcTemplateItem? @relation(fields: [templateItemId], references: [id], onDelete: SetNull)
  files        PbcFile[]
  messages     PbcMessage[]
  events       PbcPackageEvent[]

  @@unique([id, packageId])
  @@index([packageId, position])
  @@index([status, dueDate])
  @@index([templateItemId])
  @@map("pbc_items")
}

model PbcPackageEvent {
  id          String   @id @default(cuid())
  packageId   String
  seq         Int
  itemId      String?
  type        String   @db.VarChar(40)
  actorKind   String   @db.VarChar(10) // TEAM | CLIENT | SYSTEM
  actorUserId String?
  actorEmail  String?
  ip          String?
  userAgent   String?
  detail      Json?
  at          DateTime @default(now())

  package PbcRequest @relation(fields: [packageId], references: [id], onDelete: Cascade)
  item    PbcItem?   @relation(fields: [itemId], references: [id], onDelete: SetNull)

  @@unique([packageId, seq])
  @@index([itemId])
  @@map("pbc_package_events")
}

model PbcTemplate {
  id             String      @id @default(cuid())
  organizationId String
  name           String      @db.VarChar(150)
  description    String?
  auditTypes     AuditType[] @default([])
  subtypes       String[]    @default([])
  active         Boolean     @default(true)
  createdById    String
  createdAt      DateTime    @default(now())
  updatedAt      DateTime    @updatedAt

  organization Organization      @relation(fields: [organizationId], references: [id], onDelete: Cascade)
  items        PbcTemplateItem[]

  @@unique([organizationId, name])
  @@index([organizationId])
  @@map("pbc_templates")
}

model PbcTemplateItem {
  id            String          @id @default(cuid())
  templateId    String
  position      Int             @default(0)
  code          String?         @db.VarChar(20)
  section       String?         @db.VarChar(120)
  title         String          @db.VarChar(300)
  description   String          @default("")
  priority      PbcItemPriority @default(MEDIUM)
  dueOffsetDays Int?
  createdAt     DateTime        @default(now())
  updatedAt     DateTime        @updatedAt

  template PbcTemplate @relation(fields: [templateId], references: [id], onDelete: Cascade)
  items    PbcItem[]

  @@index([templateId, position])
  @@map("pbc_template_items")
}
```

En `PbcFile`: `itemId String?`, `round Int @default(0)`, `item PbcItem? @relation(fields: [itemId], references: [id], onDelete: NoAction, onUpdate: NoAction)`, `@@index([itemId])`.
En `PbcMessage`: `itemId String?`, `item PbcItem? @relation(fields: [itemId], references: [id], onDelete: NoAction, onUpdate: NoAction)`, `@@index([itemId])`.
En `Organization`: `pbcTemplates PbcTemplate[]` (solo relación, no cambia la base).

`pbc_requests.templateId` (existe, sin relación, verificado) **no se usa** en F2: la procedencia de plantilla se guarda por ítem (`templateItemId`), porque un paquete puede mezclar plantillas, importación y ítems manuales. El verificador comprueba que hoy esté en null en todas las filas.

### 4.3 Funciones puras (archivo nuevo `pbc/pbc-items.util.ts`, sin Prisma ni reloj propio)

```ts
export const AWAITING_CLIENT = ['PENDING', 'OVERDUE', 'REJECTED'] as const;      // el auditado tiene que hacer algo
export const FINAL = ['ACCEPTED', 'NOT_APPLICABLE'] as const;

/** Estado del paquete a partir de sus ítems. ORDEN ESTRICTO: la primera regla que se cumple gana. */
export function derivePackageStatus(items: { status: PbcItemStatus }[], clientDoneAt: Date | null): PbcRequestStatus {
  if (items.length === 0) return 'PENDING';                                           // 1. paquete vacío
  if (items.every(i => FINAL.includes(i.status))) return 'ACCEPTED';                  // 2. todo cerrado (incluye «todo no aplica»)
  if (clientDoneAt) return 'SUBMITTED';                                               // 3. el auditado dijo «terminé»: le toca al equipo
  if (items.some(i => i.status === 'REJECTED')) return 'REJECTED';                    // 4. hay algo que corregir
  if (!items.some(i => i.status === 'PENDING' || i.status === 'OVERDUE')) return 'SUBMITTED'; // 5. nada espera al auditado
  if (items.some(i => i.status === 'OVERDUE')) return 'OVERDUE';                      // 6.
  return 'PENDING';                                                                   // 7.
}

/** Avance. Los «no aplica» salen del denominador. Se redondea HACIA ABAJO: 39,9 % nunca se muestra como 40 %, y 100 % solo si de verdad está todo. */
export function packageProgress(items: { status: PbcItemStatus; dueDate: Date }[], now: Date) {
  const applicable = items.filter(i => i.status !== 'NOT_APPLICABLE');
  const accepted = applicable.filter(i => i.status === 'ACCEPTED').length;
  const received = applicable.filter(i => i.status === 'ACCEPTED' || i.status === 'SUBMITTED').length;
  const awaiting = items.filter(i => AWAITING_CLIENT.includes(i.status));
  const pct = (n: number) => applicable.length === 0 ? (items.length > 0 ? 100 : null) : Math.floor((n * 100) / applicable.length);
  return {
    total: items.length,
    applicable: applicable.length,
    accepted, received,
    awaitingClient: awaiting.length,
    toReview: items.filter(i => i.status === 'SUBMITTED').length,
    overdue: awaiting.filter(i => daysLeft(i.dueDate, now) < 0).length,              // OVERDUE, o REJECTED/PENDING con fecha ya pasada
    dueThisWeek: awaiting.filter(i => { const d = daysLeft(i.dueDate, now); return d >= 0 && d <= 6; }).length,
    percentAccepted: pct(accepted),   // número principal del tablero
    percentReceived: pct(received),   // secundario: «recibido»
  };
}

/** Fecha más próxima de lo que espera al auditado; null si nada. Ancla de los recordatorios. */
export function nextClientDue(items: { status: PbcItemStatus; dueDate: Date }[]): Date | null;
```

`daysLeft`, `reminderStageFor`, `overdueCutoff`, `salvadorDay` se importan de `pbc-reminders.util.ts` (F1, sin cambios). **Avance = solo lo ACEPTADO cuenta como hecho**; lo entregado sin revisar se muestra aparte como «recibido». Sin pesos por prioridad.

`recomputePackage(tx, packageId, now, opts?: { resetStageToToday?: boolean })` (en `pbc/pbc-package-lock.ts`), siempre dentro del candado:
1. Lee `status, dueDate` de los ítems y `clientDoneAt, reminderAnchor, reminderStage, submittedAt, acceptedAt` del paquete.
2. `status = derivePackageStatus(...)`. Si cambia a `SUBMITTED` → `submittedAt = now`; si cambia a `ACCEPTED` → `acceptedAt = now`; si sale de `ACCEPTED` → `acceptedAt = null`.
3. Ancla: `next = nextClientDue(items)`.
   - `next === null` → `reminderAnchor = null` (no se toca `reminderStage`).
   - `reminderAnchor === null` → `reminderAnchor = next` sin tocar la etapa (paquete nuevo: etapa 0, como F1).
   - `reminderAnchor ≠ next` (otro día) → `reminderAnchor = next`, `reminderStage = reminderStageFor(daysLeft(next, now))`, `reminderFailures = 0` (no se repite hoy una etapa ya pasada, mismo criterio que F1 al rechazar).
   - `opts.resetStageToToday` (lo pasa el rechazo y el «reabrir») → además `reminderStage = reminderStageFor(daysLeft(reminderAnchor, now))`, `reminderFailures = 0`. Es exactamente la regla de F1 en `pbc.service.ts` `review`.
4. Un solo `update` del paquete.

---

## 5. Máquina de estados

### 5.1 Ítem

| De | A | Quién | Acción (ruta §6) | Condiciones (comprobadas BAJO el candado) | Efectos |
|---|---|---|---|---|---|
| PENDING, OVERDUE, REJECTED | SUBMITTED | Auditado | `deliver` | Paquete no ACCEPTED; enlace vigente; sesión vigente; hay ≥1 archivo del ítem con `submitted=false` **o** una nota no vacía | Archivos del ítem con `submitted=false` → `submitted=true`; los sin mensaje cuelgan del mensaje de la nota si la hay; `submittedAt`, `submittedByEmail`; evento `ITEM_DELIVERED`; aviso al equipo `SUBMITTED` (§5.4) |
| SUBMITTED | SUBMITTED | Auditado | `deliver` (agregar a la entrega) | Igual | Igual (no cambia el estado; `submittedAt` se actualiza) |
| SUBMITTED | ACCEPTED | Equipo | `review` ACCEPT | — | `acceptedAt`, `reviewedAt/By`; evento; **sin correo** al auditado (igual que F1) |
| SUBMITTED | REJECTED | Equipo | `review` REJECT | Motivo 1–2000 caracteres | `rejectionReason`, `rejectionCount+1`, `reviewedAt/By`; nueva fecha opcional; mensaje del equipo en el hilo del ítem con el motivo; `clientDoneAt = null`; `recompute(resetStageToToday)`; correo «necesita ajustes» (§5.4) |
| PENDING, OVERDUE, REJECTED, SUBMITTED | NOT_APPLICABLE | Equipo | `review` NOT_APPLICABLE | Motivo obligatorio | `notApplicableReason`, `reviewedAt/By`; mensaje en el hilo del ítem; sin correo |
| ACCEPTED | REJECTED | Equipo | `review` REOPEN | Motivo obligatorio | Como un rechazo (es pedir corrección de algo ya aceptado): `rejectionCount+1`, correo, `clientDoneAt = null` |
| NOT_APPLICABLE | PENDING (u OVERDUE si su fecha ya pasó) | Equipo | `review` REOPEN | Motivo obligatorio | `notApplicableReason = null`; mensaje en el hilo; `clientDoneAt = null`; sin correo automático (el equipo puede usar «Avisar al cliente») |
| PENDING | OVERDUE | Sistema | cron | `dueDate < overdueCutoff(now)` | Evento `ITEM_OVERDUE` (actor SYSTEM); recálculo |
| OVERDUE | PENDING | Equipo | editar fecha | Nueva fecha ≥ hoy (El Salvador) | Recálculo |
| PENDING, OVERDUE | (borrado) | Equipo | borrar ítem | Sin archivos (de ninguna ronda) y sin mensajes | Evento `ITEM_DELETED` con el título en `detail` |

**Transiciones inválidas** (→ 409 con mensaje en español): el auditado sobre ACCEPTED o NOT_APPLICABLE; el equipo ACCEPT/REJECT sobre algo que no está SUBMITTED; borrar con archivos o mensajes; cualquier cosa sobre un ítem de otro paquete (→ 404). El equipo **no** puede aceptar un ítem que el auditado no entregó por el portal (propuesta §10: «que lo pedido nunca se acepte por fuera sin registrarlo»); ver decisión D7.

El cron de vencidas solo mira PENDING (decisión de F1, verificado en `markOverdueDue`): un REJECTED con fecha pasada **no** pasa a OVERDUE (sigue siendo «necesita ajustes») pero cuenta como atrasado en `progress.overdue`.

### 5.2 Paquete

No tiene transiciones propias: su estado es `derivePackageStatus` (§4.3). Lo único que el paquete guarda aparte es `clientDoneAt`:

| Evento | Efecto en `clientDoneAt` |
|---|---|
| El auditado pulsa «Terminé este paquete» | `= now` (reclamado: `updateMany where clientDoneAt null`, `count === 1`; si ya estaba, 409 «Ya avisaste que terminaste») |
| El equipo rechaza o reabre un ítem, o agrega ítems | `= null` |
| Cualquier otra cosa | sin cambio |

Consecuencias: paquete ACCEPTED = portal de solo lectura (igual que la solicitud aceptada de hoy); agregar un ítem a un paquete ACCEPTED lo reabre (vuelve a PENDING).

### 5.3 Cómo se ve el estado viejo con el modelo nuevo (formato 0)

La única fila real (REJECTED) queda: paquete REJECTED con un ítem REJECTED, `rejectionCount = 1`, `rejectionReason` copiado, sus archivos en el ítem (ronda 0) y su conversación como conversación general. El auditado ve lo mismo que hoy (un pedido «Requiere ajustes» con su motivo) y lo corrige con «Entregar».

### 5.4 Cómo cambia F1 (avisos) al pasar a paquetes

| Aviso | F1 (hoy, por solicitud) | F2 (por paquete) | Archivo |
|---|---|---|---|
| Invitación | Al crear, si se marca «Enviar ahora»; tope 50/org/24 h | Igual, por paquete. `requestCount` = ítems que esperan al auditado. Nueva acción «Avisar al cliente» (reenvío manual, mismo tope y misma plantilla) | `pbc-notifier.service.ts` `sendInvite` |
| Recordatorios | Etapas 7/3/0/−3 sobre `dueDate` de la solicitud | Mismas etapas sobre `reminderAnchor` (lo más próximo que espera al auditado). Solo paquetes con `clientDoneAt = null`. Texto con conteo: «Tienes N requerimientos pendientes; el más próximo vence en 3 días» | `pbc-reminders.scheduler.ts` `sendReminders`, `email.service.ts` `sendPbcReminder` (+`pendingCount`) |
| Vencida automática | Solicitud PENDING → OVERDUE | **Ítem** PENDING → OVERDUE; se recalcula cada paquete afectado (§5.5) | `pbc-reminders.scheduler.ts` `markOverdueDue`; `pbc.service.ts` `markOverdue` |
| Al equipo: mensaje | Campana siempre; correo 1/10 min por solicitud | Igual, por paquete (mensajes generales y de ítem cuentan igual) | `notifyTeam('MESSAGE')` |
| Al equipo: entrega | Campana siempre; correo 1/10 min | **Campana y correo como máximo 1 cada 10 min por paquete y usuario**, texto «entregó requerimientos en «paquete»». Con 40 entregas seguidas: 1 campana y 1 correo | `notifyTeam('SUBMITTED')` |
| Al equipo: «Terminé» (nuevo) | — | Campana + correo **siempre** (el reclamo de `clientDoneAt` garantiza uno por ciclo) | `notifyTeam('CLIENT_DONE')`, plantilla nueva |
| Al auditado: respuesta | 1/10 min por solicitud (`lastClientNoticeAt`) | Igual, por paquete | `notifyClient('RESPONSE')` |
| Al auditado: rechazo | Nunca se frena | **Uno por acción** (rechazo masivo de 15 ítems = 1 correo) y como máximo 1 cada 10 min por paquete, con su **propia** columna `lastRejectNoticeAt`: una respuesta reciente no se traga el rechazo (se respeta la intención de la decisión 7 de F1). Texto: «Algunos requerimientos necesitan ajustes» | `notifyClient('REJECTED')` |
| Bloqueo del portal | Correo a quien creó | Sin cambio | `pbc-portal.service.ts` `notifyCreator` |

El interruptor `PBC_CLIENT_NOTICES_ENABLED` y `clientNoticesEnabled` por paquete siguen mandando sobre todo correo automático al auditado. Ningún correo lleva títulos de ítems, contenido ni nombres de archivos (regla de F1).

### 5.5 Tareas programadas (cambios en `pbc-reminders.scheduler.ts`)

**Vencidas (`'10 * * * *'`, guardia `once('overdue')` sin cambios):**
1. `SELECT id, "packageId" FROM pbc_items WHERE status = 'PENDING' AND "dueDate" < overdueCutoff(now) ORDER BY "packageId" LIMIT 500` (Prisma `findMany`).
2. Agrupar por paquete. Por cada paquete, una transacción: `lockPackage`; `updateMany({ where: { id: { in: ids }, packageId, status: 'PENDING' }, data: { status: 'OVERDUE' } })`; un evento `ITEM_OVERDUE` por ítem que de verdad cambió (releer cuáles quedaron OVERDUE dentro de la misma transacción); `recomputePackage`.
3. Un fallo en un paquete se registra y no detiene los demás.

**Recordatorios (`'25 * * * *'`):** la consulta de F1 cambia solo en el filtro; el reclamo de etapa, los reintentos (`MAX_REMINDER_ATTEMPTS`) y el paginado por id quedan **iguales**:

```ts
where: {
  id: { gt: after },
  status: { in: ['PENDING', 'OVERDUE', 'REJECTED'] },   // derivado: hay algo que espera al auditado
  clientDoneAt: null,
  reminderAnchor: { not: null, gte: now - 60 días, lte: now + 8 días },
  clientNoticesEnabled: true,
  reminderStage: { lt: LAST_REMINDER_STAGE },
  portalTokenEncrypted: { not: null },
  createdAt: { lte: now - 1 día },
}
// left = daysLeft(r.reminderAnchor, now); stage = reminderStageFor(left); el resto como hoy.
// El correo recibe pendingCount = count(items AWAITING_CLIENT del paquete) (consulta aparte, solo si se reclamó la etapa).
```

El filtro `submittedAt: null` de F1 desaparece: con el estado derivado, un paquete sin nada pendiente ya no está en PENDING/OVERDUE/REJECTED.

**Limpieza de archivos sin enviar (`pbc-files.scheduler.ts`):** archivos de la conversación general (`itemId null`) a las **24 h** como hoy; archivos de un ítem sin entregar a los **7 días** (con 40 ítems, el auditado sube a lo largo de varios días antes de entregar). `purgeStalePending` recibe dos cortes; la consulta pasa a `OR: [{ itemId: null, createdAt < corte24h }, { itemId: { not: null }, createdAt < corte7d }]` con `messageId: null, submitted: false`. Un archivo adjunto a un mensaje de ítem (messageId no nulo) nunca se purga (igual que hoy).

---

## 6. API

Todas las rutas del equipo: `@ApiBearerAuth()`, roles con la jerarquía de `roles.guard.ts` (READ_ONLY puede GET). Cada servicio:
1. carga el paquete con `findFirst({ where: { id, organizationId: user.organizationId } })` → si no, **404** «Solicitud no encontrada» (no 403: no se revela que existe; las rutas viejas que hoy dan 403 se dejan como están);
2. `assertAuditVisible(pkg.auditId, user)` (helper privado de `PbcService`, que usa `assertInvestigationAccess`; verificado);
3. el ítem se carga **siempre** con `where: { id: itemId, packageId: pkg.id }` → si no, 404.

Los listados que mezclan auditorías filtran con `audit: visibleAuditWhere(user)` (verificado en `findAllForOrg`).

Validación: DTOs con `class-validator`; booleanos con `@StrictBoolean()` (lección #40); fechas como texto `AAAA-MM-DD` con `@Matches(/^\d{4}-\d{2}-\d{2}$/)` más comprobación de fecha real; se guardan como `new Date(`${d}T00:00:00.000Z`)` (mismo criterio que `dueDate` hoy). Todo texto libre pasa por `cleanText()` (§9.3) antes de guardarse.

### 6.1 DTOs nuevos (archivo `pbc/dto/pbc-items.dto.ts`)

| DTO | Campos |
|---|---|
| `CreateItemDto` | `title` 1–300; `description?` ≤4000; `section?` ≤120; `code?` ≤20; `priority?` `HIGH|MEDIUM|LOW` (def. MEDIUM); `dueDate?` AAAA-MM-DD (def. la del paquete) |
| `AddItemsDto` | `items: CreateItemDto[]` 1–300 (`@ValidateNested({ each: true })`, `@Type`); `origin?` `MANUAL|IMPORT` (def. MANUAL; TEMPLATE solo por su ruta) |
| `UpdateItemDto` | todos opcionales de `CreateItemDto` |
| `ReorderItemsDto` | `itemIds: string[]` 1–300, únicos, cada uno ≤64 |
| `ReviewItemsDto` | `itemIds` 1–300 únicos; `decision` `ACCEPT|REJECT|NOT_APPLICABLE|REOPEN`; `reason?` ≤2000 (obligatorio salvo ACCEPT); `newDueDate?` AAAA-MM-DD (solo REJECT) |
| `UpdatePackageDto` | `title?` 1–300; `description?` ≤4000; `dueDate?`; `dueDateScope?` `PACKAGE_ONLY|ITEMS_WITH_OLD_DATE|ALL_OPEN_ITEMS` (def. `ITEMS_WITH_OLD_DATE`: mueve los ítems no finales que tenían la fecha vieja del paquete) |
| `CreatePbcRequestDto` (existente, se amplía) | + `items?: CreateItemDto[]` ≤300; + `templateId?` ≤64. Regla: si no vienen ni `items` ni `templateId` → **un ítem** con `title`/`description`/`dueDate` del paquete (lo que hace hoy el formulario). `items: []` explícito → paquete vacío |
| `PortalDeliverDto` | `note?` ≤2000 |
| `PortalDoneDto` | `note?` ≤2000 (obligatoria si hay ítems que esperan al auditado) |
| `AddPortalMessageDto` (existente) | se reutiliza para el hilo de ítem; `fileIds` deben ser archivos pendientes **de ese ítem** |
| Plantillas | `CreatePbcTemplateDto { name 1–150; description? ≤2000; auditTypes: AuditType[] ≤16 (@IsEnum each); subtypes: string[] ≤20, cada uno ≤40; items: TemplateItemDto[] ≤300 }`; `TemplateItemDto` = `CreateItemDto` sin `dueDate` + `dueOffsetDays?` entero −365..365; `UpdatePbcTemplateDto` (metadatos + `active?`); `ReplaceTemplateItemsDto { items ≤300 }` |

### 6.2 Rutas del equipo (`PbcController`, prefijo `pbc`) — nuevas o cambiadas

| Método y ruta | Rol | Cuerpo | Respuesta | Errores |
|---|---|---|---|---|
| `POST /pbc` (cambia) | AUDITOR | `CreatePbcRequestDto` ampliado | paquete + `items` + `progress` + `inviteSent` | 404 auditoría/plantilla; 422 >300 ítems |
| `GET /pbc/org` (cambia) | AUDITOR | — | como hoy + `progress` por paquete y `nextDue` (= `reminderAnchor`) | — |
| `GET /pbc/by-audit/:auditId` (cambia) | AUDITOR | — | como hoy + `progress`, `nextDue` | 404 |
| `GET /pbc/:id` (cambia) | AUDITOR | — | `PackageDetail` (abajo) | 404/403 como hoy |
| `PATCH /pbc/:id` | AUDITOR | `UpdatePackageDto` | `PackageDetail` | 404 |
| `POST /pbc/:id/items` | AUDITOR | `AddItemsDto` | `{ created: number, items: ItemView[] }` | 422 tope de ítems |
| `PATCH /pbc/:id/items/:itemId` | AUDITOR | `UpdateItemDto` | `ItemView` | 409 si se cambia título/descr./sección/código de un ítem que ya no está PENDING/OVERDUE (lo pedido no se reescribe después de entregado; la fecha y la prioridad sí se pueden cambiar en cualquier estado no final) |
| `PUT /pbc/:id/items/order` | AUDITOR | `ReorderItemsDto` (todos los ids del paquete) | `{ ok: true }` | 422 si faltan o sobran ids |
| `DELETE /pbc/:id/items/:itemId` | AUDITOR | — | `{ deleted: true }` | 409 con archivos/mensajes o estado no PENDING/OVERDUE |
| `POST /pbc/:id/items/review` | AUDITOR | `ReviewItemsDto` | `PackageDetail` | 409 si **algún** ítem no admite la decisión: **todo o nada**, el mensaje lista los títulos que fallaron |
| `POST /pbc/:id/items/:itemId/messages` | AUDITOR | `AddAuditorMessageDto` (sin `attachmentUrls` en ítems) | mensaje | 404 |
| `POST /pbc/:id/message` (sin cambio) | AUDITOR | — | — | Sigue siendo la conversación general |
| `POST /pbc/:id/apply-template` | AUDITOR | `{ templateId }` | `{ created }` | 404 plantilla de otra organización o inactiva; 422 tope |
| `POST /pbc/:id/items/import/preview` | AUDITOR | multipart `file` (.xlsx ≤2 MB) | `ImportPreview` (§6.5) | 422 archivo rechazado; 429 |
| `GET /pbc/:id/export` | AUDITOR | — | `.xlsx` adjunto, `Cache-Control: private, no-store` | 404 |
| `GET /pbc/import-template` | AUDITOR | — | `.xlsx` vacío con encabezados e instrucciones | — |
| `POST /pbc/:id/notify-client` | AUDITOR | — | `{ sent: boolean }` | 409 si nada espera al auditado; tope diario |
| `GET /pbc/:id/events` | AUDITOR | `?itemId=` | `PbcPackageEvent[]` (más reciente primero, máx. 500) | 404 |
| `PATCH /pbc/:id/review` (compatibilidad) | AUDITOR | como hoy | como hoy | Si el paquete tiene **exactamente 1 ítem** → se traduce a `items/review` sobre ese ítem; si no → 409 «Este requerimiento tiene varios ítems: revisa cada uno» |
| `POST /pbc/admin/mark-overdue` (cambia) | AUDIT_MANAGER | — | `{ updated }` = ítems pasados a OVERDUE | Mismo criterio que el cron, limitado a la organización y `visibleAuditWhere` |
| `GET /pbc/stats/:auditId` (cambia) | AUDITOR | — | `{ byStatus, overdue }` **de ítems** (con `NOT_APPLICABLE`) + `packages: { byStatus }` | El `overdue` pasa a contarse por día de El Salvador (corrige la nota «conocido y aceptado» de F1) |

`GET /pbc/files/:fileId/download` no cambia (verificado: ya filtra por organización y visibilidad).

Formas de respuesta (TypeScript, se copian a `apps/web/src/hooks/usePbc.ts`):

```ts
interface ItemView {
  id: string; position: number; code: string | null; section: string | null; title: string; description: string;
  priority: 'HIGH' | 'MEDIUM' | 'LOW'; dueDate: string; status: PbcItemStatus; origin: string;
  submittedAt: string | null; acceptedAt: string | null; reviewedAt: string | null; reviewedBy: { id: string; name: string } | null;
  rejectionReason: string | null; rejectionCount: number; notApplicableReason: string | null;
  fileCount: number; messageCount: number;
}
interface PackageDetail extends /* lo que devuelve hoy findOneForAuditor */ PbcRequest {
  items: ItemView[];                    // orden: position, createdAt
  files: (PbcFileInfo & { itemId: string | null; round: number })[];
  messages: (PbcMessage & { itemId: string | null })[];
  progress: ReturnType<typeof packageProgress>;
  nextDue: string | null;
  clientDoneAt: string | null;
  portalLock: { permanent: boolean; until: string | null } | null;   // como hoy
}
```

`withoutPortalSecrets` se sigue aplicando a toda respuesta que lleve la fila del paquete (verificado: `PORTAL_SECRET_FIELDS`). Se agrega `eventSeq` a esa lista (no es secreto, pero no le sirve a nadie fuera del servidor).

### 6.3 Rutas de plantillas (`PbcTemplatesController`, prefijo `pbc-templates`, módulo PBC)

| Método y ruta | Rol | Notas |
|---|---|---|
| `GET /pbc-templates?auditType=&subtype=&includeInactive=` | AUDITOR | Lista de la organización con `itemCount`. Orden: primero las que coinciden con el tipo (y subtipo) pedido, luego las genéricas (`auditTypes` vacío), luego el resto; dentro, por nombre. Cada una lleva `matches: 'exact' | 'type' | 'generic' | 'other'` |
| `GET /pbc-templates/:id` | AUDITOR | Con ítems ordenados |
| `POST /pbc-templates` | AUDIT_MANAGER | 409 si el nombre ya existe en la organización |
| `PATCH /pbc-templates/:id` | AUDIT_MANAGER | Metadatos y `active` |
| `PUT /pbc-templates/:id/items` | AUDIT_MANAGER | Reemplaza la lista completa en una transacción (borra los que no vienen por id, actualiza los que vienen con id de ESA plantilla, crea los nuevos). Los ítems de paquetes que salieron de un ítem borrado quedan con `templateItemId = null` (FK `SET NULL`) |
| `POST /pbc-templates/:id/duplicate` | AUDIT_MANAGER | Nombre «<nombre> (copia)», con sufijo numérico si choca |
| `POST /pbc-templates/from-package/:packageId` | AUDIT_MANAGER | `{ name }`; copia los ítems del paquete (sin fechas; `dueOffsetDays` = diferencia con la fecha del paquete si está en −365..365). Requiere ver el paquete (org + investigación) |
| `DELETE /pbc-templates/:id` | AUDIT_MANAGER | Borrado real (los paquetes ya creados no dependen de ella) |
| `POST /pbc-templates/import/preview` | AUDIT_MANAGER | Mismo parser que §6.5, con la columna de plazo en días en vez de fecha |
| `GET /pbc-templates/:id/export` | AUDITOR | `.xlsx` |

Todas filtran `organizationId: user.organizationId` y responden 404 a otra organización. Aplicar una plantilla a un paquete exige que sea de la **misma** organización que el paquete y `active = true`.

Al aplicar: cada ítem copia título, descripción, sección, código, prioridad; `dueDate = pkg.dueDate + dueOffsetDays` (o la del paquete), recortado a no antes de hoy (El Salvador); `origin = 'TEMPLATE'`, `templateItemId`; `position` continúa después del último ítem. Es una **copia**: editar la plantilla después no cambia paquetes existentes.

### 6.4 Rutas del portal (`PbcPortalController`, prefijo `pbc-portal`)

Todas: `@Public()`, cabeceras `X-Portal-Token` y `X-Portal-Session`, `Cache-Control: no-store`, `PublicThrottlerGuard` (verificado). Pasan por `authorize`/`authorizeWithSession` (sin cambios). El ítem se carga con `where: { id: itemId, packageId: request.id }` → 404 «Requerimiento no encontrado».

| Ruta | Límite | Qué hace |
|---|---|---|
| `GET /` , `POST otp/send`, `POST otp/verify` | sin cambio | Sin cambio |
| `GET request` (cambia) | read | `PORTAL_SELECT` ampliado: + `clientDoneAt`, `items` (ver lista blanca abajo), `files[].itemId/round`, `messages[].itemId`, `progress`. Conserva TODOS los campos de hoy: una página vieja abierta en el navegador del auditado sigue pintando |
| `POST items/:itemId/files` (nueva) | `PBC_PORTAL_LIMITS.upload` | Sube un archivo al ítem (misma tubería de F0) |
| `POST files` (compatibilidad) | upload | Formato 0: al ítem LEGACY. Formato 1: adjunto de la conversación general (`itemId` null) |
| `DELETE files/:id` | write | Sin cambio: quita un archivo pendiente (de ítem o general) |
| `POST items/:itemId/messages` (nueva) | write | Hilo del ítem; `fileIds` = pendientes de ese ítem |
| `POST message` | write | Sin cambio: conversación general; `fileIds` = pendientes generales |
| `POST items/:itemId/deliver` (nueva) | write | §5.1 |
| `POST done` (nueva) | write | «Terminé este paquete» (§5.2) |
| `POST submit` (compatibilidad) | write | Paquete con exactamente 1 ítem → `deliver` de ese ítem con `auditeeNotes` como nota; si no → 409 «Actualiza la página para ver la lista de requerimientos» |

`PBC_PORTAL_LIMITS` (archivo `pbc/pbc-limits.ts`): copia de `PUBLIC_LIMITS` con `upload: { default: { limit: 30, ttl: MINUTE } }`. Con 10/min (el límite de la firma) un auditado con 60 archivos tarda 6 minutos como mínimo. No se cambia `PUBLIC_LIMITS` (es de la firma).

Lista blanca de lo que ve el auditado por ítem: `id, position, code, section, title, description, priority, dueDate, status, submittedAt, acceptedAt, rejectionReason, notApplicableReason, rejectionCount`. **Nunca**: `reviewedById`, `createdById`, `origin`, `templateItemId`, huellas, rutas.

### 6.5 Importar y exportar Excel

**Formato (importación de ítems, y el mismo con «Plazo (días)» para plantillas):**

| Columna (fila 1) | Encabezados aceptados (se comparan en minúsculas, sin tildes, sin signos ni espacios dobles) | Obligatoria | Regla |
|---|---|---|---|
| Código | `codigo`, `n`, `no`, `numero`, `ref`, `referencia` | No | ≤20 caracteres |
| Sección | `seccion`, `area`, `rubro` | No | ≤120 |
| Título | `titulo`, `requerimiento`, `documento`, `solicitud` | **Sí** | 1–300 |
| Descripción | `descripcion`, `detalle`, `instrucciones` | No | ≤4000 |
| Prioridad | `prioridad` | No | `Alta`/`Media`/`Baja` (también `A`/`M`/`B`, `High`/`Medium`/`Low`); vacío = Media |
| Fecha límite | `fecha limite`, `fecha`, `vence`, `vencimiento` | No | Celda de fecha de Excel, o texto `dd/mm/aaaa` o `aaaa-mm-dd`. Vacío = fecha del paquete. **Nunca** `new Date(texto)` (lección #37). Número suelto → error «Escribe la fecha como dd/mm/aaaa». Fecha pasada → advertencia (el ítem nacerá vencido) |
| Plazo (días) — solo plantillas | `plazo`, `plazo dias`, `dias` | No | Entero −365..365 |

Reglas de lectura:
- Hoja: la llamada «Requerimientos» (sin importar mayúsculas) si existe; si no, la **primera hoja visible**. Las demás se ignoran.
- Encabezado repetido → error de archivo. Falta «Título» → error de archivo. Columnas desconocidas → advertencia «Se ignoró la columna X» (así un archivo exportado por el sistema, que trae Estado, etc., se puede volver a importar).
- Filas totalmente vacías: se saltan. Más de **500** filas con datos → error de archivo.
- Valor de celda: `sanearValorCelda` de `excel-cell-utils.ts` (fórmula → solo su resultado guardado; hipervínculo → solo el texto; error de fórmula → error de esa fila). Luego `cleanText()` (§9.3).
- Fechas de celda: ExcelJS entrega `Date`; se toma `toISOString().slice(0, 10)` (componentes UTC) — **no verificado** cómo maneja ExcelJS la zona de una fecha sin hora: probarlo con un archivo real hecho en Excel en Windows y en LibreOffice antes de darlo por bueno (lección #52: validar contra archivos reales).

**Defensas, en este orden (todas antes de abrir con ExcelJS):**
1. Multer: `fileSize: 2 MB, files: 1, fields: 0, parts: 2, fieldSize: 1024` (lección #52: `parts: 2`, no 1).
2. Firma ZIP; `.xls`/`.xlsm`/plantillas → 422 con el mensaje de `office-file.util.ts`.
3. `inspectOffice(buffer, name)` debe devolver `kind === 'xlsx'` (rechaza macros, OLE, ActiveX, conexiones, vínculos externos peligrosos, ZIP manipulados, bombas).
4. Con `readZipDirectory(buffer)`: suma de tamaños descomprimidos ≤ **20 MB** (más estricto que el 200 MB general de `OFFICE_LIMITS`, que no se toca).
5. ClamAV (`ClamAvService.scan`, falla cerrado), igual que un archivo del portal.
6. `workbook.xlsx.load` con tiempo máximo de **15 s** (copiar `cargarConTimeout` a `pbc/pbc-excel.util.ts`; la nota de ese método vale aquí: el tiempo máximo no detiene la CPU).
7. `@UseGuards(PublicThrottlerGuard) @Throttle({ default: { limit: 10, ttl: 60_000 } })` en las dos rutas de vista previa (cuenta por IP; el usuario ya está autenticado).
8. El archivo **no se guarda** en ninguna parte: se lee en memoria y se descarta.

**Respuesta de la vista previa (`ImportPreview`):**

```ts
{
  sheet: string;
  fileErrors: string[];                         // si no está vacío, rows viene vacío
  warnings: string[];                           // del archivo (columnas ignoradas, hojas ignoradas)
  rows: Array<{
    rowNumber: number;                          // número de fila de Excel
    item: CreateItemDto | null;                 // null si la fila tiene errores
    errors: string[]; warnings: string[];
  }>;
  summary: { total: number; valid: number; invalid: number; remainingCapacity: number };  // capacidad = 300 − ítems actuales
}
```

Confirmar = `POST /pbc/:id/items` con `{ items: filasVálidasElegidas, origin: 'IMPORT' }`. El servidor **vuelve a validar todo** con el DTO: nunca confía en lo que devolvió la vista previa. Sin estado guardado entre vista previa y confirmación.

**Exportación** (`GET /pbc/:id/export`, con ExcelJS):
- Hoja «Requerimientos»: Código, Sección, Título, Descripción, Prioridad, Fecha límite (celda de fecha, formato `dd/mm/aaaa`), Estado (en español), Entregado el, Archivos entregados (número), Aceptado el, Motivo (rechazo o no aplica). Fila 1 en negrita, inmovilizada, autofiltro.
- Hoja «Resumen»: paquete, auditoría, a quién se pidió, fecha general, avance (aceptado y recibido), fecha y hora de exportación (El Salvador), quién exportó.
- Todo texto se escribe como cadena (nunca `{ formula }`) y pasa por `safeCellText()`: si empieza con `=`, `+`, `-`, `@`, tabulación o retorno de carro se antepone `'`. En un `.xlsx` una cadena no se evalúa, pero el usuario puede guardarlo como CSV (inyección de fórmulas): la defensa va igual.
- Nombre: `Requerimientos_<titulo-sin-tildes-ni-signos, máx. 60>_<AAAA-MM-DD>.xlsx`; cabecera con `filename*=UTF-8''…` como `downloadFile` (verificado en `pbc.controller.ts`).
- Los primeros 6 encabezados son los de importación: el archivo exportado se puede volver a importar (columnas extra → advertencias).

`GET /pbc/import-template`: hoja «Requerimientos» con los 6 encabezados y sin datos; hoja «Instrucciones» con las reglas de esta tabla en español sencillo. **Sin ejemplos inventados de requerimientos del despacho**: una sola fila de ejemplo neutra está prohibida; las instrucciones explican el formato, no el contenido.

---

## 7. Interfaz

Reglas: tokens de marca `nc-*` y los componentes ya usados en `dashboard/pbc` (verificado: `bg-nc-accent`, `text-nc-text`); textos en español de El Salvador; todo lo que escribe el auditado o viene de un Excel se pinta como **texto** (nunca `dangerouslySetInnerHTML`, enlaces no clicables, igual que hoy); fechas con el día de El Salvador. No se quitan botones existentes (copiar/regenerar enlace, aceptar/rechazar de los paquetes de 1 ítem).

### 7.1 Equipo — tablero del paquete (`apps/web/src/app/dashboard/pbc/[id]/page.tsx`)

Se reescribe el cuerpo de la página en componentes nuevos bajo `apps/web/src/components/pbc/`:

| Componente | Contenido |
|---|---|
| `PackageHeader` | Título, auditoría, a quién (nombre y correo), fecha general, estado del paquete (`PBC_STATUS_CONFIG`), barra de avance «Aceptado 12 de 38 (31 %) · Recibido 20 de 38», «Próximo vencimiento», aviso si el auditado pulsó «Terminé» (con fecha). Botones existentes de enlace + «Avisar al cliente», «Exportar Excel», menú «Agregar ítems» (uno a uno / desde plantilla / importar Excel), «Editar paquete» |
| `PackageFilters` | Chips con contador: Todos · Por revisar (SUBMITTED) · Esperan al cliente (PENDING+OVERDUE+REJECTED) · Vencen esta semana · Atrasados · Aceptados · No aplica. Buscador por título/código. Filtro y búsqueda en el cliente (máx. 300 ítems) |
| `ItemsTable` | Agrupada por sección (en el orden de aparición; «Sin sección» al final). Columnas: casilla, código, título, prioridad, fecha (rojo si atrasado, ámbar si vence en ≤6 días), estado, archivos, mensajes, «Ver». Orden por arrastre o flechas (llama a `PUT items/order`) |
| `BulkActionsBar` | Aparece con ≥1 casilla: Aceptar · Rechazar (un motivo para todos, fecha nueva opcional) · No aplica (motivo) · Cambiar fecha · Eliminar. Si la acción no vale para alguno, se deshabilita con la explicación «3 de los seleccionados no están entregados» |
| `ItemPanel` (panel lateral) | Descripción; archivos por ronda («Entrega 1», «Entrega 2 — tras ajustes») con descarga y huellas plegadas; hilo del ítem; acciones según §5.1 con diálogo de motivo; historial (`GET events?itemId=`) |
| `GeneralThread` | La conversación de hoy (`itemId` null), sin cambios de comportamiento |
| `AddItemsDialog`, `ApplyTemplateDialog`, `ImportItemsModal` | Alta manual (varias filas a la vez); selector de plantilla con las coincidentes primero; importación: subir → vista previa con filas en rojo/ámbar → «Importar N filas válidas» |

Estados: cargando (esqueleto); paquete vacío («Este requerimiento aún no tiene ítems. Agrégalos desde una plantilla, importa tu lista en Excel o agrégalos uno a uno.»); error de carga; paquete aceptado (banner «Todo aceptado»). Un paquete de 1 ítem se ve con el mismo tablero; el botón de aceptar/rechazar del encabezado de hoy desaparece porque las acciones están en el ítem.

### 7.2 Equipo — crear (`dashboard/pbc/page.tsx`, `CreatePbcModal`) y listas

- El formulario actual se conserva (auditoría, a quién, título, fecha, casillas F1). Se agrega «Contenido»: (a) **Un solo pedido** (descripción como hoy; por defecto), (b) **Desde una plantilla** (selector filtrado por el tipo y subtipo de la auditoría elegida), (c) **Vacío** (agregar o importar después). En (b) y (c) la descripción pasa a ser «Instrucciones generales».
- Lista `/dashboard/pbc` y pestaña `PbcAuditTab` (`components/audits/AuditRequestTabs.tsx`): cada fila agrega una barra de avance pequeña «12/38» y, si los hay, «3 atrasados». El indicador «vencida» calculado en la web con UTC se reemplaza por `progress.overdue > 0`.

### 7.3 Administración de plantillas (`apps/web/src/app/dashboard/admin/pbc-templates/`)

- Entrada en `components/layout/nav-config.ts` junto a «Biblioteca de contenido» (actualizar `__fixtures__/nav-golden.json`). Visible para AUDITOR (solo lectura) y editable para AUDIT_MANAGER+.
- Lista: nombre, tipos de auditoría (etiquetas de `apps/web/src/lib/audit-types.ts`), subtipos, número de ítems, activa. Acciones: nueva, duplicar, exportar, borrar.
- Editor: metadatos; tipos de auditoría (selección múltiple, vacío = todas); subtipos (etiquetas libres); tabla editable de ítems (agregar fila, reordenar, borrar); «Importar desde Excel» (misma vista previa; al confirmar reemplaza o agrega, a elección); «Guardar» llama a `PUT items`.
- **Estado vacío (el punto donde el despacho carga su contenido):** «Tu despacho aún no tiene plantillas de requerimientos. Descarga el formato, llena tu lista estándar por tipo de auditoría y súbela aquí, o guarda como plantilla un requerimiento que ya hayas armado.» con botones «Descargar formato», «Importar Excel» y «Crear en blanco». En el tablero del paquete, menú «Guardar como plantilla» (AUDIT_MANAGER+).

### 7.4 Auditado — portal (`apps/web/src/app/portal/page.tsx`)

Se conserva todo el flujo de entrada (portada, código, sesión de 30 min, borradores en `drafts`). `PortalContent` pasa a componer componentes nuevos bajo `apps/web/src/components/portal/`:

| Componente | Contenido |
|---|---|
| `PortalPackageHeader` | Despacho, título, fecha general, avance «Entregaste 20 de 38 · Aceptados 12», aviso de privacidad de hoy |
| Banners | Todo aceptado (solo lectura); «N requerimientos necesitan ajustes»; «N vencidos»; «Avisaste que terminaste el …» |
| Pestañas | Pendientes (PENDING+OVERDUE+REJECTED; por defecto) · Entregados · Aceptados · Todos |
| `PortalItemCard` | Icono de estado (☐ pendiente, ◐ entregado, ☑ aceptado, ⚠ necesita ajustes, — no aplica, ⏰ vencido), título, fecha, prioridad. Al abrir: descripción, motivo del rechazo, zona para arrastrar y soltar varios archivos, lista de archivos con su estado, hilo del ítem, botón «Entregar este requerimiento» (nota opcional; obligatoria si no hay archivos nuevos) |
| `usePortalUploadQueue` (hook) | Sube **de a uno** (no en paralelo); ante 429 espera y reintenta (hasta 3); estados por archivo: «Revisando seguridad…» (mientras dura la petición: el antivirus corre dentro de ella), «Listo para entregar» (con quitar), «Entregado el …», «Error: <mensaje del servidor>» |
| `GeneralThread` (portal) | Conversación general de hoy |
| `DoneButton` | «Terminé este paquete»: diálogo que lista lo que sigue pendiente; si hay pendientes, pide una nota («Explica qué falta y por qué»); tras confirmar, banner fijo |

Errores: los de hoy (enlace vencido 410, inválido 404, bloqueo 423, sesión vencida 401 → vuelve a pedir el código sin perder borradores). Nuevos: 409 «Este requerimiento ya fue aceptado» (refresca), 422 de tope de archivos con el texto del servidor.

---

## 8. Archivos por ítem

| Tema | Decisión |
|---|---|
| Vínculo | `pbc_files.itemId` (null = adjunto general). La FK compuesta `(itemId, requestId) → (id, packageId)` impide en la base colgar un archivo de un ítem de otro paquete |
| Orden | `createdAt` dentro de cada ronda; rondas ascendentes |
| Versiones al corregir | Nunca se reemplaza ni se borra un archivo entregado. Cada archivo guarda `round = item.rejectionCount` al registrarse (bajo el candado). Tras un rechazo, lo nuevo es la ronda siguiente. El equipo ve todas las rondas; la constancia de F3 podrá listar todas |
| Quitar | Solo pendientes (`submitted = false` y `messageId` null), como hoy (`removePending`) |
| Topes (constantes en `pbc/pbc-limits.ts`, valores propuestos, ver D3) | Por archivo 10 MB (sin cambio, Multer); **por ítem 20 archivos y 100 MB** (todas las rondas; es el tope actual por solicitud, así un paquete de 1 ítem se comporta igual que hoy); **por paquete 600 archivos y 500 MB**; adjuntos generales cuentan para el paquete. Se comprueban dos veces como en F0: antes de escanear (barato) y bajo el candado al registrar (`assertWithinLimits` recibe ítem y paquete) |
| Ruta en Storage | **Sin cambio**: `pbc-requests/<auditId>/<packageId>/…`. El id del ítem no va en la ruta: la fila es la autoridad y un archivo nunca se sirve por URL firmada (`ownerOfPath` → null). `ownerOfStoredPath`, el borrado por prefijo y el respaldo no cambian |

**§6.3.3 (aislamiento en el almacenamiento) — qué entra en F2:** nada nuevo en Storage (las rutas ya llevan encargo y paquete, la descarga es solo autenticada y filtrada por organización e investigación, el bucket es privado). Lo que sí entra: la FK compuesta y las pruebas de §11.2 (otra organización, otro paquete, otro ítem). **Se difiere a F3:** que el auditado descargue sus propios archivos (hoy no puede; agregarlo abre una ruta pública de lectura de Storage que conviene diseñar junto con la constancia).

**§6.3.4 (retención y borrado) — qué entra en F2:** solo reglas que no destruyen: archivos entregados y bitácora no se borran nunca desde la aplicación; un ítem con archivos o mensajes no se puede borrar; no hay ruta para borrar paquetes (hoy tampoco, verificado en `pbc.controller.ts`). **Se difiere a F3:** plazo de conservación tras cerrar el encargo y purga (depende de la decisión §9.5 de la propuesta y de la constancia sellada); y el ajuste del borrado completo del encargo, que hoy borra todo sin preguntar por retención.

Cuota por plan: las subidas del portal siguen sin contar en `StorageUsageService` (pendiente conocido de #52; la cuota está apagada). No se cambia en F2.

---

## 9. Seguridad

### 9.1 Amenazas nuevas respecto de §6.2 de la propuesta

| Amenaza | Respuesta en F2 |
|---|---|
| El auditado nombra un `itemId` de otro paquete (IDOR en el portal) | El ítem siempre se busca con `packageId = paquete del token`; FK compuesta en la base para archivos y mensajes; pruebas |
| Un usuario del equipo nombra un ítem/plantilla de otra organización | Carga por `{ id, organizationId }`/`packageId`; 404; plantillas solo de la organización del paquete |
| Encargo en modo investigación | `assertAuditVisible` en cada ruta; listados y `mark-overdue` con `visibleAuditWhere`; «Guardar como plantilla» exige ver el paquete |
| Excel hostil (macros, OLE, vínculos externos, bomba ZIP, 10 000 filas, cadenas enormes, fórmulas, hipervínculos, control bidi) | §6.5: tamaño, `inspectOffice`, tope descomprimido 20 MB, antivirus, tiempo máximo, 500 filas, longitudes, solo resultado de fórmulas, sin URLs, `cleanText` |
| CPU del servidor con la importación | 2 MB + 20 MB descomprimido + 15 s + 10/min por IP. Riesgo residual: ExcelJS no se puede cancelar (igual que en papeles de trabajo) |
| Inyección de fórmulas al exportar | `safeCellText()`; nunca celdas de fórmula |
| Correos en masa por acciones masivas | Rechazo masivo = 1 correo; 1/10 min por paquete; entregas agrupadas; «Avisar al cliente» con el tope diario de invitaciones |
| Llenar el almacenamiento (300 ítems × 20 archivos) | Topes por ítem y por paquete; 30 subidas/min por IP |
| Carreras: doble clic en aceptar, revisión mientras el auditado entrega, subidas en paralelo que pasan el tope | Todo bajo `lockPackage` + reclamos condicionales con `count === 1` (lección #45) |
| Fuga de datos internos al portal | Lista blanca por ítem (§6.4) |
| Texto con caracteres de dirección (U+202E) que disfrazan títulos | `cleanText()` |
| Rutas viejas usadas contra paquetes nuevos | `submit` y `review` viejos solo valen con 1 ítem; `POST files` sin ítem va a la conversación general |
| Restaurar un respaldo duplica el enlace del auditado | P2: al «restaurar como nuevo» se anulan `portalTokenHash`, `portalTokenEncrypted`, `portalTokenExpiresAt` y el estado del código/bloqueo (habrá que «Regenerar enlace»); al restaurar sobre el mismo encargo se conservan |

### 9.2 Pruebas de seguridad exigidas

Ver §11.2: cada ruta nueva con usuario de otra organización → 404; con usuario fuera del equipo de una investigación → 404; portal con token A sobre ítem/archivo de B → 404; importaciones hostiles; mutaciones (lección #45e: romper a propósito cada regla y ver fallar su prueba).

### 9.3 `cleanText(s, max)` (en `pbc-items.util.ts`)

Quita caracteres de control C0/C1 salvo `\n` y `\t`; quita U+200B–U+200F, U+202A–U+202E, U+2066–U+2069, U+FEFF; normaliza a NFC; recorta espacios; colapsa más de 2 saltos de línea seguidos; si queda más largo que `max` → error de validación (no se trunca en silencio). Se aplica a título, descripción, sección, código, motivos, notas y nombres de plantilla.

---

## 10. Plan de construcción

Antes de empezar: `git worktree list` y revisar ramas abiertas que toquen `apps/api/src/pbc` o `apps/web/src/app/portal` (lección #26). Se trabaja sobre una rama nueva `feat/pbc-paquetes-f2` **creada desde `feat/pbc-avisos-f1`** (F1 no está en `main`).

| Paso | Entrega | Archivos probables | «Hecho» cuando | Modelo | Paralelo con |
|---|---|---|---|---|---|
| **P1** SQL y verificación | `2026-12-pbc-paquetes.sql` (§4.1), `.REVERSA.sql`, `-verificar.js antes|despues`, `-probar.js` (aplica el SQL dentro de `BEGIN … ROLLBACK` contra la base que se le indique e imprime las comprobaciones de «despues»); script de Docker actualizado | `infrastructure/db-migrations/…`, `infrastructure/test-db/rebuild_test_db.py` (agregar `2026-11-pbc-archivos.sql`, `2026-12-pbc-avisos.sql`, `2026-12-pbc-paquetes.sql` a `MIGRATIONS` y sus modelos/enums a `MODELS`/`ENUMS`, lección #47) | En Docker: correr el SQL 2 veces sin error; `verificar despues` en verde; con una copia sintética de la fila real (REJECTED, 3 mensajes, archivos) el ítem LEGACY sale REJECTED/1 y los archivos con `itemId`. Contra la base compartida: **solo** `-probar.js` (se deshace) y solo con aprobación del usuario | **Opus** (migración con cliente real) | — |
| **P2** Prisma y respaldo | §4.2 en `schema.prisma`; `prisma generate`; `AUDIT_SCOPED_MODELS` (§2.1); `conjuntosPorModelo` con `PbcTemplateItem`; anular secretos del portal al «restaurar como nuevo» (con un parámetro de modo en `remapearFila`; primero una prueba que demuestre el P2002 de hoy) | `prisma/schema.prisma`, `audits/backup/*` | `tsc` limpio; prueba nueva: `pbcItem` y `pbcPackageEvent` están en la lista, después de `pbcRequest` y antes de `pbcMessage`/`pbcFile`; prueba de restaurar-como-nuevo con un paquete de 2 ítems y archivos | Sonnet | P3 |
| **P3** Lógica pura | `pbc-items.util.ts` (§4.3, `cleanText`, `safeCellText`, transiciones como tabla `ALLOWED[decision] = estados`), `pbc-limits.ts` | `apps/api/src/pbc/` | Pruebas unitarias de cada fila de §5.1 (válidas e inválidas), las 7 reglas de `derivePackageStatus`, avance con N/A, redondeo hacia abajo, ancla; 100 % de ramas | Sonnet | P2 |
| **P4** Núcleo del equipo | `pbc-package-lock.ts` (`lockPackage`, `ensureLegacyItem`, `recomputePackage`), `pbc-events.service.ts` (`record(tx, …)`: `UPDATE pbc_requests SET "eventSeq" = "eventSeq" + 1 … RETURNING` y `create`), `pbc-items.service.ts` (crear/agregar/editar/reordenar/borrar/revisar/aplicar plantilla), cambios en `pbc.service.ts` (`create`, `findOneForAuditor`, `findAllFor*`, `review` de compatibilidad, `markOverdue`, `getStats`, `addAuditorMessage` registra evento), DTOs, controlador | `apps/api/src/pbc/` | Pruebas de servicio con dobles; prueba de integración (Postgres) de §11.1 puntos 1–6 | Sonnet (revisión obligatoria en P12) | P8, P9 |
| **P5** Portal | `pbc-portal.service.ts`: `getRequest` ampliado, `deliver`, `done`, mensajes de ítem, `submit` y `POST files` de compatibilidad; `PORTAL_SELECT`; controlador con `PBC_PORTAL_LIMITS` | `pbc-portal.service.ts`, `pbc-portal.controller.ts`, DTOs | Pruebas de controlador (Multer, cabeceras, 404 de ítem ajeno) y de servicio; integración §11.1 puntos 7–9 | Sonnet | P8, P9, P11b (contra el contrato de §6.4) |
| **P6** Archivos | `pbc-files.service.ts`: `accept(req, item|null, …)` con topes por ítem y paquete, `round`, `deliverItem(tx, …)`, purga con dos cortes, evento `FILE_UPLOADED`/`FILE_REMOVED` | `pbc-files.service.ts`, `pbc-files.scheduler.ts` | Pruebas existentes de F0 siguen verdes (adaptadas); integración: 25 subidas en paralelo a un ítem con tope 20 → exactamente 20 filas y 5 archivos borrados de Storage (doble) | Sonnet | después de P4 |
| **P7** Avisos | `pbc-notifier.service.ts` (agrupado de entregas, `CLIENT_DONE`, `lastRejectNoticeAt`, `requestCount`), `pbc-reminders.scheduler.ts` (§5.5), `email.service.ts` (plantilla «Terminé», textos con conteo) | | Pruebas de F1 adaptadas + nuevas: 40 entregas → 1 correo; rechazo masivo → 1 correo; respuesta + rechazo en 2 min → 2 correos; ancla cambia sin repetir etapa | Sonnet | P8 |
| **P8** Plantillas | `pbc-templates.service.ts`, controlador, DTOs | `apps/api/src/pbc/` | CRUD, unicidad de nombre, 404 entre organizaciones, `from-package` respeta investigación, `PUT items` en una transacción | Sonnet | P4–P7 |
| **P9** Excel | `pbc-excel.util.ts` (lectura con las defensas de §6.5, escritura con `safeCellText`), rutas de vista previa, exportación y formato vacío | | Pruebas con archivos reales (Excel de Windows, LibreOffice, el exportado por el propio sistema) y hostiles (§11.4) | Sonnet; **revisión de seguridad Opus** en P12 | P4–P8 |
| **P10** Otros consumidores | `dashboard.service.ts`, `reports.service.ts`, `audits.service.ts`: decidir por cada conteo si es de paquetes o de ítems (recomendado: ítems para «pendientes/atrasados/aceptados», paquetes para «número de solicitudes»); `working-papers.service.ts` sin cambios funcionales | | Pruebas de cada conteo; respuesta compatible (campos nuevos se agregan, ninguno se quita) | Haiku (mecánico, con la lista de este documento) | P4–P9 |
| **P11a** Web equipo | Hooks (`usePbc.ts` tipos + nuevos `usePbcItems.ts`, `usePbcTemplates.ts`), tablero §7.1, crear §7.2, listas, administración §7.3, ayuda contextual (`lib/contextualHelpContent.ts`) | `apps/web/src/...` | `tsc`, `next lint` con **0 `Error:`** contados en la salida completa (lección #49), pruebas de componentes; revisión visual en navegador de 2–3 pantallas (lección #51) | Sonnet | P11b |
| **P11b** Web portal | §7.4, `usePortalUploadQueue`, `lib/portal-api.ts` (rutas nuevas) | `apps/web/src/app/portal`, `components/portal` | Igual que P11a; probar con la sesión vencida a mitad de una cola de subidas | Sonnet | P11a |
| **P12** Revisión independiente | Revisión de seguridad, concurrencia y migración, **leyendo el código, no este resumen** | — | Hallazgos corregidos y con prueba | **Opus** | — |
| **P13** Pruebas contra Postgres real | §11.1 y §11.3 completos | `*.integration.spec.ts` | Todas verdes en Docker; si Docker está apagado, `-probar.js` en la base compartida (transacción deshecha, con aprobación) | Sonnet | — |
| **P14** Guías | Actualizar `docs/guia-avisos-requerimientos.md`; guía nueva `docs/guia-requerimientos-paquetes.md` (equipo, auditado, administración: cómo cargar plantillas); §13 «F2 construida» en la propuesta | `docs/` | Revisión del usuario | Haiku | P12 |

### 10.1 Orden de aplicación y despliegue único

1. **Pedir aprobación del SQL** al usuario (lección #39: es producción). Correr `-verificar.js antes` (guardar la salida: trae la huella de los tokens) y `-probar.js` contra la base compartida.
2. Aplicar `2026-12-pbc-paquetes.sql` **justo antes** del despliegue (la ventana debe durar minutos: durante ella el código viejo sigue funcionando, pero un cambio que haga queda para la segunda corrida). `-verificar.js despues`.
3. Un solo push de la rama (F1 + F2 juntas, o F2 sobre F1 ya desplegado; ver D8) y `deploy.sh`.
4. **Inmediatamente:** correr el mismo SQL otra vez y `-verificar.js despues` (debe dar 0 paquetes de formato 0 sin ítem, 0 diferencias de estado, la misma huella de tokens que en el paso 1).
5. Verificación en producción (lección #50): commit del VPS, `pm2 list`, `/login` 200, `/portal` 200, `/dashboard` 307, rutas nuevas sin sesión 401 (`/pbc/x/items`, `/pbc-templates`) y portal sin token 404 (`/pbc-portal/request`), log de errores sin crecer. Abrir con sesión del equipo el paquete real: 1 ítem «Rechazada» con su motivo, sus archivos descargables y su conversación. **Para comprobar que el enlace del cliente sigue sirviendo, usar solo `GET /pbc-portal` con su token (la portada: no manda correo). No pedir un código: le llegaría un correo al cliente real.**
6. Recordar: la primera corrida del cron de vencidas pasará a OVERDUE los **ítems** pendientes ya vencidos de todas las organizaciones (lo mismo que avisó F1 para solicitudes); la reversa no lo deshace.

Si un commit cambia `schema.prisma`, no se despliega antes de su SQL (memoria `feedback_schema_sql_antes_de_deploy`).

### 10.2 Reversa

`2026-12-pbc-paquetes.REVERSA.sql`, **después** de volver al código anterior: soltar las FK compuestas; `DROP TABLE pbc_package_events, pbc_items, pbc_template_items, pbc_templates`; soltar `pbc_files.itemId/round`, `pbc_messages.itemId`, las 5 columnas nuevas de `pbc_requests`; soltar los dos tipos. **Pierde** los ítems de los paquetes de formato 1 (el código viejo verá cada uno como una solicitud con el título del paquete y su último estado derivado) y la bitácora. Solo es inocua si aún no se creó ningún paquete de formato 1; el documento de despliegue debe decirlo.

---

## 11. Pruebas

### 11.1 Contra Postgres real (patrón de `pbc-portal.integration.spec.ts`: se omiten sin `COLLECTIONS_TEST_DATABASE_URL`)

1. Doble clic: dos `review ACCEPT` simultáneos del mismo ítem → uno gana, el otro 409; un evento; `acceptedAt` una vez.
2. Revisión del equipo y entrega del auditado a la vez sobre el mismo ítem → resultado serializado (o aceptado y la entrega 409, o entregado de nuevo y la aceptación 409); nunca ACCEPTED con archivos fuera de ronda.
3. Rechazo masivo de 15 ítems + 15 mensajes → 1 correo, 15 mensajes, 15 eventos con `seq` consecutivos sin huecos.
4. 50 eventos concurrentes en el mismo paquete (subidas + mensajes + cron) → `seq` 1..50 sin repetidos (el único `(packageId, seq)` no se dispara).
5. Cron de vencidas mientras el auditado entrega el mismo ítem → o queda SUBMITTED o queda OVERDUE y la entrega lo pasa a SUBMITTED; nunca OVERDUE con `submittedAt` de esa ronda.
6. FK compuesta: insertar a mano un `pbc_files` con `itemId` de otro paquete → error de la base.
7. 25 subidas en paralelo a un ítem con tope 20 → 20 filas.
8. Sesión revocada (regenerar enlace) entre el escaneo y el registro → 401 y archivo borrado (regla F0, se conserva).
9. `done` dos veces en paralelo → un correo `CLIENT_DONE`.
10. Restaurar como nuevo un encargo con un paquete de 2 ítems, archivos y eventos → ítems, `itemId` y `seq` remapeados; el paquete restaurado sin enlace; el original intacto.
11. Borrado completo del encargo con paquetes de formato 0 y 1 → sin errores de FK (orden inverso de §2.1).

### 11.2 Aislamiento y abuso (unitarias/controlador)

- Cada ruta nueva del equipo y de plantillas con un usuario de otra organización → 404; con un usuario fuera del equipo de una investigación → 404; READ_ONLY puede GET y recibe 403 en escrituras.
- Portal: token del paquete A con `itemId`/`fileId` del paquete B → 404; sin sesión → 401; con paquete ACCEPTED → 409 en subir/entregar/escribir.
- Lista blanca del portal: la respuesta de `GET request` no contiene `reviewedById`, `createdById`, `origin`, `templateItemId`, `portalToken*`, `portalOtp*`, `eventSeq`.
- Rutas de compatibilidad: `submit`/`review` viejos con 2 ítems → 409; con 1 ítem → comportamiento de hoy.
- Mutaciones (lección #45e): invertir cada condición de `ALLOWED`, quitar el `packageId` del `where` del ítem, quitar el `count === 1`: cada mutación debe romper al menos una prueba.

### 11.3 Migración con datos reales

- Docker: reconstruir con `rebuild_test_db.py`, insertar una copia **sintética** de la fila real (mismo estado REJECTED, 3 mensajes, archivos, columnas F1 como las dejó su SQL), aplicar el SQL dos veces, comprobar §10.1 paso 4.
- Sin Docker (como en F1): `-probar.js` contra la base compartida dentro de `BEGIN … ROLLBACK`, con aprobación del usuario, imprimiendo las comprobaciones de «despues» antes del `ROLLBACK`. Escribir el script con la herramienta Write (heredocs largos fallan, lección #52). Usar `connection_limit=1` y `$disconnect()` siempre (lección #38).
- Simular la ventana: aplicar el SQL, ejecutar con el **código viejo** (cliente Prisma de `main`) un `submit` del portal sobre la fila copiada, volver a aplicar el SQL → el ítem pasa a SUBMITTED y el archivo nuevo queda en el ítem.

### 11.4 Importación hostil (con archivos de prueba en `apps/api/test/fixtures/pbc-import/`, generados por script, no descargados)

`.xlsm` renombrado a `.xlsx`; `.xls`; ZIP con bytes extra; bomba (entrada de 1 KB que declara 1 MB y descomprime 300 MB); vínculo externo a `\\servidor\`; celda con `=HYPERLINK(...)` y `=cmd|' /C calc'!A0` (debe quedar solo el resultado guardado o vacío); 10 000 filas; título de 5 000 caracteres; U+202E en el título; encabezado «Título» repetido; sin columna Título; fechas `03/04/2026` (debe ser 3 de abril), `2026-04-03`, número `45000`, `31/02/2026`; hoja «Requerimientos» oculta y primera hoja visible distinta; archivo de 3 MB (Multer 413/422); 11 vistas previas en un minuto (429).

---

## 12. Decisiones abiertas para el usuario

### Bloquean el inicio de la construcción

| # | Decisión | Recomendación | Si se elige otra cosa |
|---|---|---|---|
| **D1** | ¿La solicitud actual pasa a ser el paquete (B) o se crea una tabla de paquete nueva (A)? (§3) | **B** | A: se rehace §3, §4 y el portal; hay que mover token, código, bloqueos, sesiones y las columnas de F1 con convivencia; +1 semana aprox. y revisión Opus del portal completo |
| **D2** | ¿«Terminé este paquete» se permite con ítems pendientes? | **Sí, con nota obligatoria**; pausa los recordatorios hasta que el equipo rechace, reabra o agregue algo | «Solo cuando no queda nada pendiente»: el botón casi no aporta (el estado ya lo dice) y el auditado sin un documento no tiene cómo decirlo salvo en la conversación |
| **D3** | Topes: por ítem 20 archivos/100 MB; por paquete 600 archivos/500 MB; 300 ítems por paquete (§8) | Esos valores, revisables luego (son constantes) | Mayores: confirmar antes el plan de Supabase (la memoria del proyecto dice plan Free al 2026-10-17; **no verificado hoy**) y el límite de cuerpo de nginx (no verificado desde F0). Se relaciona con §9.4 de la propuesta |

### Se pueden decidir después (no detienen P1–P11)

| # | Decisión | Recomendación | Efecto si cambia |
|---|---|---|---|
| D4 | Rechazos agrupados: 1 correo por acción y máximo 1 cada 10 min por paquete (cambia un poco la decisión 7 de F1) | Sí | Si se quiere un correo por ítem rechazado: quitar el enfriamiento de `REJECTED` (riesgo de 15 correos seguidos) |
| D5 | ¿Pedir nueva fecha al rechazar? | Campo opcional en el diálogo de rechazo (cerrar el pendiente de F1) | Sin el campo: el equipo edita la fecha aparte |
| D6 | Plantillas solo por organización, sin plantillas «de sistema» | Sí: el despacho carga sus listas (§9.7 de la propuesta sigue abierto) por Excel o a mano | Plantillas para todas las organizaciones: agregar `isSystem` y una semilla como `content-library-seed.ts` (solo con contenido que entregue el despacho) |
| D7 | ¿El equipo puede aceptar algo que no se entregó por el portal (p. ej. recibido en físico)? | No en F2; usar «No aplica» con motivo no es correcto para eso. Si hace falta, «Aceptar sin entrega» con motivo obligatorio y marca visible | Agrega una transición y un evento; la constancia de F3 debe mostrarlo distinto |
| D8 | ¿F1 se despliega sola ya o junto con F2? | F1 está lista: desplegarla cuando se cierre la tanda actual; F2 no lo necesita | Juntas: un solo despliegue, más cambios a verificar a la vez |
| D9 | ¿Solo `.xlsx` para importar? | Sí (CSV y `.xls` fuera) | CSV: parser propio y defensas de codificación; `.xls`: no (formato binario viejo) |
| D10 | Conteos de panel e informes: ¿ítems o paquetes? (P10) | Ítems para pendientes/atrasados/aceptados; paquetes para «cuántas solicitudes» | Si se prefiere todo por paquetes, P10 solo cambia textos |
| D11 | Archivos sin entregar de un ítem se descartan a los 7 días (los generales a las 24 h) | Sí | Otro plazo: una constante |

---

## 13. Riesgos y lo que NO incluye F2

### 13.1 Riesgos

| Riesgo | Mitigación |
|---|---|
| Nombres confusos (`PbcRequest` = paquete) llevan a escribir estado a mano | Glosario §1; regla «solo `recomputePackage` escribe `status`» con una prueba que busca `pbcRequest.update…status` fuera de ese archivo |
| La ventana SQL→despliegue | SQL idempotente corrido dos veces; ventana de minutos; verificación de huella de tokens |
| Paquetes de 300 ítems hacen pesada la página | Una sola consulta por paquete con `_count` de archivos y mensajes por ítem; sin paginación de ítems hasta 300 (medir con 300 ítems sintéticos en Docker) |
| ClamAV con muchas subidas seguidas | Cola de a uno en el navegador y 30/min por IP; capacidad real **no verificada** (pendiente desde la propuesta §3) |
| Fechas de Excel mal interpretadas | Regla dd/mm explícita y pruebas con archivos reales de Windows y LibreOffice |
| Otros módulos cuentan paquetes en vez de ítems | P10 con lista explícita (§2) |

### 13.2 Fuera de F2 (y los ganchos que se dejan)

| Fase | Fuera | Gancho que F2 deja para no rehacerla |
|---|---|---|
| **F3** Bitácora y constancia | Cadena de hash, constancia sellada, exportar la conversación al expediente, vínculo de un **ítem** a un papel, descarga del auditado, retención y purga | `pbc_package_events` con `seq` asignado bajo el candado del paquete (orden estable aunque haya subidas simultáneas: resuelve la base de §6.3.2); F3 agrega `prevHash`/`hash` y calcula la cadena sobre los eventos existentes en orden de `seq`. Archivos de solo agregar con `round`, huellas y quién/IP/navegador. `PbcPaperLink` intacto: F3 le agregará `itemId TEXT NOT NULL DEFAULT ''` y un único nuevo antes de soltar el viejo (el `upsert` actual depende del único `(pbcId, paperId, sectionKey, rowId)`, no se puede soltar en un paso «expandir») |
| **F4** Contactos y vista única | Varios contactos con roles | El acceso sigue en el paquete; los contactos colgarán del paquete con su propio código, sin tocar ítems |
| **F5** IA | Propuesta de lista desde riesgos | `origin` y `templateItemId` por ítem; F5 agregará `origin = 'AI'` (ampliar el CHECK) |

Tampoco entra: mensajería en tiempo real, «leído por», edición de mensajes, cuota de almacenamiento por plan, firma de la constancia.
