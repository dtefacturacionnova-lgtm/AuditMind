# -*- coding: utf-8 -*-
"""Prueba los SQL que se aplican a mano (y sus reversas) sobre la base de pruebas.

Se corre DESPUÉS de rebuild_test_db.py y usa las mismas variables (TEST_DB_PSQL y PGPASSWORD). Por cada SQL con reversa, desde 2026-12:
aplica, vuelve a aplicar (debe poder repetirse), revierte, aplica otra vez y compara columnas, índices, restricciones y enumeraciones con las
que había antes. Así salen antes de producción una reversa rota y un SQL que crea algo distinto de lo que dice schema.prisma.

Las migraciones nuevas entran solas: basta con que tengan su archivo `.REVERSA.sql`. Una migración sin reversa hace fallar la comprobación.
"""
import glob
import io
import os
import subprocess
import sys

sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding="utf-8", errors="replace", line_buffering=True)
ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
MIG = os.path.join(ROOT, "infrastructure", "db-migrations")
PSQL = os.environ.get("TEST_DB_PSQL") or "docker exec -i auditmind-cobros-test psql -U postgres"
DESDE = "2026-12"

SNAPSHOT = r"""
select 'columna', table_name, column_name, data_type, udt_name, is_nullable, coalesce(column_default, '')
  from information_schema.columns where table_schema = 'public' and table_name not like '\_respaldo%'
union all select 'indice', tablename, indexname, indexdef, '', '', '' from pg_indexes where schemaname = 'public' and tablename not like '\_respaldo%'
union all select 'restriccion', conrelid::regclass::text, conname, pg_get_constraintdef(oid), '', '', ''
  from pg_constraint where connamespace = 'public'::regnamespace and conrelid <> 0 and conrelid::regclass::text not like '%\_respaldo%'
union all select 'enum', t.typname, e.enumlabel, '', '', '', '' from pg_enum e join pg_type t on t.oid = e.enumtypid
order by 1, 2, 3;
"""


def run(sql_text, extra=""):
    return subprocess.run(f"{PSQL} -d cobros_test -v ON_ERROR_STOP=1 -q {extra}", shell=True, input=sql_text,
                          capture_output=True, encoding="utf-8", errors="replace")


def snapshot():
    p = run(SNAPSHOT, "-A -t")
    assert p.returncode == 0, p.stderr[-900:]
    return set(p.stdout.splitlines())


def read(path):
    with open(path, encoding="utf-8") as f:
        return f.read()


fallos = []
for path in sorted(glob.glob(os.path.join(MIG, "*.sql"))):
    name = os.path.basename(path)
    if name < DESDE or name.endswith((".REVERSA.sql", ".CONTEO.sql")):
        continue
    reversa = path[:-4] + ".REVERSA.sql"
    if not os.path.exists(reversa):
        fallos.append(f"{name}: no tiene archivo .REVERSA.sql")
        continue
    antes = snapshot()
    for paso, archivo in (("aplicar", path), ("repetir", path), ("revertir", reversa), ("volver a aplicar", path)):
        p = run(read(archivo))
        if p.returncode != 0:
            fallos.append(f"{name}: falla al {paso}\n{(p.stderr or '')[-900:]}")
            break
    else:
        despues = snapshot()
        if despues != antes:
            cambios = [f"  - {l}" for l in sorted(antes - despues)] + [f"  + {l}" for l in sorted(despues - antes)]
            fallos.append(f"{name}: el esquema no queda igual después de revertir y volver a aplicar\n" + "\n".join(cambios[:20]))
        else:
            print("ok   ", name)

for f in fallos:
    print("FALLO", f)
sys.exit(1 if fallos else 0)
