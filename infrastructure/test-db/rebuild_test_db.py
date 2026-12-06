# -*- coding: utf-8 -*-
"""Reconstruye la base de pruebas de Docker cuando está vacía.

El contenedor `auditmind-cobros-test` (postgres:17-alpine, puerto 54329, base cobros_test, usuario postgres / clave test) NO tiene volumen:
si Docker se reinicia, la base queda vacía. Uso (con Docker Desktop encendido):

    docker start auditmind-cobros-test
    python infrastructure/test-db/rebuild_test_db.py

Las pruebas de integración se corren con
    COLLECTIONS_TEST_DATABASE_URL=postgresql://postgres:test@localhost:54329/cobros_test npx jest   (desde apps/api)

En el CI (.github/workflows/ci.yml, job «Test API») el mismo script arma una base nueva en un servicio de Postgres: ahí la base `cobros_test` ya existe
(la crea el servicio) y se llama con TEST_DB_PSQL="psql -h localhost -p 5432 -U postgres" y PGPASSWORD=test.

Arma el esquema de Prisma SIN los modelos que crean las migraciones SQL de cobranza (para que esas migraciones, con sus claves compuestas,
CHECK, índices parciales y RLS, se apliquen tal cual), y después aplica esas migraciones en orden.
"""
import os
import re
import subprocess
import sys
import io
import tempfile

sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding="utf-8", errors="replace", line_buffering=True)
ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
API = os.path.join(ROOT, "apps", "api")
MIG = os.path.join(ROOT, "infrastructure", "db-migrations")
TMP = tempfile.gettempdir()

MODELS = ["EngagementFee", "EngagementFeeAmendment", "BillingScheduleItem", "ClientInvoice", "ClientPayment", "PaymentApplication",
          "InvoiceWithholding", "CollectionLog", "ClientCreditNote", "ClientWriteOff", "CollectionNote", "ClientInvoiceHour",
          "BillingPlan", "BillingPlanPrice", "BillingSubscription", "BillingSettings", "BillingEvent",
          "UsageLedger", "AddonPack", "AddonPurchase", "BillingPayment", "StorageEgressDaily", "AuditVisit"]
ENUMS = ["FeeType", "FeeSource", "FeeProgressMethod", "ScheduleItemKind", "ScheduleItemStatus", "ClientInvoiceStatus", "ClientPaymentStatus",
         "ClientPaymentMethod", "WithholdingTaxType", "CollectionLogAction", "CreditNoteStatus", "WriteOffStatus", "CollectionContactMethod", "PromiseStatus",
         "BillingAudience", "SubscriptionStatus", "EnforcementMode",
         "AddonKind", "AddonPurchaseStatus", "BillingPaymentKind", "BillingPaymentMethod", "BillingPaymentStatus",
         "AuditVisitKind", "AuditVisitStatus"]
MIGRATIONS = ["2026-10-cobros-3a.sql", "2026-10-cobros-3a-fix1.sql", "2026-10-cobros-3d.sql", "2026-10-cobros-3d-fix1.sql",
              "2026-10-cobros-4.sql", "2026-10-pbc-portal-otp.sql", "2026-11-suscripciones-1-nucleo.sql",
              "2026-11-suscripciones-2-medicion-pagos.sql", "2026-11-suscripciones-3-descargas.sql", "2026-11-visitas-1-saldos.sql",
              # Portal PBC: F0 (tabla pbc_files), F1 (6 columnas de avisos en pbc_requests) y F2 (paquetes e ítems, con FK compuestas).
              "2026-11-pbc-archivos.sql", "2026-12-pbc-avisos.sql", "2026-12-pbc-paquetes.sql"]

# Portal PBC: la tabla pbc_files la crea 2026-11-pbc-archivos.sql (y F2 le agrega itemId/round).
MODELS += ["PbcFile"]
# F2 (2026-12-pbc-paquetes.sql). Se recortan TODOS o NINGUNO: antes de que el paso P2 los agregue a schema.prisma no existen y el SQL los
# crea igual; si existe solo una parte, el esquema está a medias y se aborta (no se adivina).
MODELS_F2 = ["PbcItem", "PbcPackageEvent", "PbcTemplate", "PbcTemplateItem"]
ENUMS_F2 = ["PbcItemStatus", "PbcItemPriority"]
# Columnas que las migraciones SQL agregan a modelos que SÍ se quedan: se quitan del esquema base para que el SQL las cree tal cual
# (tipos, valores por defecto, índices y FK compuestas), como se hizo con las de visitas en TrialBalance.
PBC_REQUEST_F1 = ["clientNoticesEnabled", "reminderStage", "lastReminderAt", "reminderFailures", "lastClientNoticeAt", "inviteSentAt"]
PBC_REQUEST_F2 = ["formatVersion", "clientDoneAt", "reminderAnchor", "lastRejectNoticeAt", "eventSeq"]

src = open(os.path.join(API, "prisma", "schema.prisma"), encoding="utf-8").read().replace("\r\n", "\n")
_f2_presentes = [m for m in MODELS_F2 if re.search(r"^model " + m + r" \{", src, flags=re.M)] + \
                [e for e in ENUMS_F2 if re.search(r"^enum " + e + r" \{", src, flags=re.M)]
assert len(_f2_presentes) in (0, len(MODELS_F2) + len(ENUMS_F2)), ("schema.prisma tiene F2 a medias", _f2_presentes)
F2_EN_PRISMA = len(_f2_presentes) > 0
print("modelos de F2 en schema.prisma:", "sí (se recortan)" if F2_EN_PRISMA else "no (aún sin el paso P2; el SQL los crea igual)")
if F2_EN_PRISMA:
    MODELS += MODELS_F2
    ENUMS += ENUMS_F2

for name in MODELS:
    src, n = re.subn(r"(?:///[^\n]*\n)*model " + name + r" \{.*?\n\}\n", "", src, flags=re.S)
    assert n == 1, ("modelo", name, n)
for name in ENUMS:
    src, n = re.subn(r"(?://[^\n]*\n)*enum " + name + r" \{.*?\n\}\n", "", src, flags=re.S)
    assert n == 1, ("enum", name, n)
# Los campos de relación de los modelos que se quedan (p. ej. Organization.billingSubscription) que apuntan a un modelo recortado
# quedarían colgando: se quitan, porque la migración SQL crea esas tablas con sus propias claves foráneas.
for name in MODELS:
    src = re.sub(r"^[ \t]+\w+[ \t]+" + name + r"(\[\])?\??[^\n]*\n", "", src, flags=re.M)
# Las 2 columnas que la migración de visitas agrega a trial_balances (visitId, asOfDate) y su índice: la migración SQL las crea ella misma.
def _sin_visitas(m):
    return re.sub(r"^[ \t]*(?:visitId|asOfDate|@@index\(\[visitId\]\))[^\n]*\n", "", m.group(1), flags=re.M)


src, n = re.subn(r"(model TrialBalance \{.*?\n\}\n)", _sin_visitas, src, count=1, flags=re.S)
_tb = re.search(r"model TrialBalance \{.*?\n\}\n", src, flags=re.S).group(0)
assert n == 1 and "visitId" not in _tb and "asOfDate" not in _tb, "no se pudieron quitar las columnas de visitas de TrialBalance"


# Portal PBC: las columnas de F1 (y de F2, si ya están) en PbcRequest y el itemId de F2 en PbcMessage (con su índice) las crean las
# migraciones 2026-12-pbc-avisos.sql y 2026-12-pbc-paquetes.sql. Las relaciones a modelos recortados ya se quitaron arriba.
def _quitar_campos(modelo, campos, extra_lineas=()):
    def _f(m):
        cuerpo = m.group(1)
        for c in campos:
            cuerpo, k = re.subn(r"^[ \t]+" + c + r"\b[^\n]*\n", "", cuerpo, flags=re.M)
            assert k == 1, ("campo", modelo, c, k)
        for patron in extra_lineas:
            cuerpo, k = re.subn(patron, "", cuerpo, flags=re.M)
            assert k == 1, ("línea", modelo, patron, k)
        return cuerpo
    global src
    src, k = re.subn(r"(model " + modelo + r" \{.*?\n\}\n)", _f, src, count=1, flags=re.S)
    assert k == 1, ("modelo", modelo)


_quitar_campos("PbcRequest", PBC_REQUEST_F1 + (PBC_REQUEST_F2 if F2_EN_PRISMA else []))
if F2_EN_PRISMA:
    _quitar_campos("PbcMessage", ["itemId"], [r"^[ \t]*@@index\(\[itemId\]\)[^\n]*\n"])
_pr = re.search(r"model PbcRequest \{.*?\n\}\n", src, flags=re.S).group(0)
assert not any(re.search(r"^[ \t]+" + c + r"\b", _pr, flags=re.M) for c in PBC_REQUEST_F1 + PBC_REQUEST_F2), "quedaron columnas de F1/F2 en PbcRequest"
assert "itemId" not in re.search(r"model PbcMessage \{.*?\n\}\n", src, flags=re.S).group(0), "quedó itemId en PbcMessage"
trimmed = os.path.join(TMP, "auditmind_schema_trimmed.prisma")
open(trimmed, "w", encoding="utf-8").write(src)

r = subprocess.run(f'npx prisma migrate diff --from-empty --to-schema-datamodel "{trimmed}" --script', cwd=API, shell=True,
                   capture_output=True, encoding="utf-8", errors="replace")
assert r.returncode == 0, r.stderr[-1500:]
base = r.stdout
print("esquema base generado:", base.count("CREATE TABLE"), "tablas")


# Cómo se llama a `psql`. Por defecto, dentro del contenedor Docker local. En el CI de GitHub Actions no hay contenedor con nombre sino un servicio de
# Postgres en localhost: se pasa TEST_DB_PSQL="psql -h localhost -p 5432 -U postgres" (y PGPASSWORD en el entorno). El resto del script no cambia.
PSQL = os.environ.get("TEST_DB_PSQL") or "docker exec -i auditmind-cobros-test psql -U postgres"


def psql(sql_text, label):
    p = subprocess.run(f"{PSQL} -d cobros_test -v ON_ERROR_STOP=1 -q", shell=True, input=sql_text,
                       capture_output=True, encoding="utf-8", errors="replace")
    ok = p.returncode == 0
    print(("ok    " if ok else "FALLO "), label, "" if ok else "\n" + (p.stderr or "")[-900:])
    return ok


def psql_admin(sql_text, label):
    """Sentencias que no pueden ir dentro de una transacción ni de una base ocupada (CREATE/DROP DATABASE): se conecta a `postgres`."""
    p = subprocess.run(f"{PSQL} -d postgres -v ON_ERROR_STOP=1 -q", shell=True, input=sql_text,
                       capture_output=True, encoding="utf-8", errors="replace")
    ok = p.returncode == 0
    print(("ok    " if ok else "FALLO "), label, "" if ok else "\n" + (p.stderr or "")[-900:])
    return ok


assert psql("DROP SCHEMA public CASCADE; CREATE SCHEMA public; "
            "DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='anon') THEN CREATE ROLE anon NOLOGIN; END IF; "
            "IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='authenticated') THEN CREATE ROLE authenticated NOLOGIN; END IF; END $$;",
            "esquema vacío y roles anon/authenticated")
assert psql(base, "esquema base de Prisma")

# cobros-0 y encargo-cancelado-ejercicio: solo los índices (las columnas y el tipo del encargo ya vienen en el esquema de Prisma)
assert psql("""
DROP INDEX IF EXISTS "engagements_clientId_fiscalYear_key";
CREATE UNIQUE INDEX "engagements_audit_client_year_key" ON "engagements"("clientId", "fiscalYear") WHERE "kind" = 'AUDIT' AND "status" <> 'CANCELLED';
CREATE INDEX IF NOT EXISTS "engagements_clientId_fiscalYear_idx" ON "engagements"("clientId", "fiscalYear");
CREATE UNIQUE INDEX IF NOT EXISTS "engagements_id_clientId_key" ON "engagements"("id", "clientId");
CREATE UNIQUE INDEX IF NOT EXISTS "engagements_organizationId_id_key" ON "engagements"("organizationId", "id");
CREATE UNIQUE INDEX IF NOT EXISTS "clients_organizationId_id_key" ON "clients"("organizationId", "id");
""", "índices de cobros-0 y de encargos cancelados")

# La migración de F2 se aplica AL FINAL: antes se guarda una plantilla (`cobros_test_pref2`) con el esquema anterior a F2, de la que
# `pbc-migration.integration.spec.ts` clona una base desechable por prueba para correr el SQL de F2 sobre datos «de antes» (§11.3 del diseño).
F2_SQL = "2026-12-pbc-paquetes.sql"
for f in [m for m in MIGRATIONS if m != F2_SQL]:
    assert psql(open(os.path.join(MIG, f), encoding="utf-8").read(), f)

# Una plantilla (IS_TEMPLATE) no se puede borrar: se des-marca antes (si no existe, el UPDATE no toca nada), así el script se puede correr más de una vez.
assert psql_admin("UPDATE pg_database SET datistemplate = false WHERE datname = 'cobros_test_pref2'", "des-marcar plantilla anterior")
assert psql_admin("DROP DATABASE IF EXISTS cobros_test_pref2 WITH (FORCE)", "quitar plantilla anterior")
assert psql_admin("CREATE DATABASE cobros_test_pref2 TEMPLATE cobros_test IS_TEMPLATE true", "plantilla cobros_test_pref2 (esquema anterior a F2)")
assert psql(open(os.path.join(MIG, F2_SQL), encoding="utf-8").read(), F2_SQL)

p = subprocess.run(f"{PSQL} -d cobros_test -t -c "
                   "\"select count(*) from information_schema.tables where table_schema='public'\"",
                   shell=True, capture_output=True, encoding="utf-8", errors="replace")
print("tablas en la base de pruebas:", p.stdout.strip())
