# Se carga con `source` desde los scripts de este directorio. Lee DIRECT_URL del .env y la reparte en variables PG*: así la contraseña no aparece
# en la lista de procesos ni en pantalla. Define además IMAGE (cliente de Postgres 17 en Docker: el del sistema es 16 y el servidor puede ser 17).
REPO_DIR="${REPO_DIR:-/home/deploy/auditmind}"
IMAGE="postgres:17"
eval "$(cd "$REPO_DIR" && node -e '
  const linea = require("fs").readFileSync(".env", "utf8").split(/\r?\n/).find((l) => l.startsWith("DIRECT_URL="));
  if (!linea) { console.error("Falta DIRECT_URL en .env"); process.exit(1); }
  const u = new URL(linea.slice("DIRECT_URL=".length).trim().replace(/^["\x27]|["\x27]$/g, ""));
  const q = (v) => "\x27" + String(v).replace(/\x27/g, "\x27\\\x27\x27") + "\x27";
  const datos = { PGHOST: u.hostname, PGPORT: u.port || "5432", PGUSER: decodeURIComponent(u.username),
    PGPASSWORD: decodeURIComponent(u.password), PGDATABASE: u.pathname.slice(1) || "postgres", PGSSLMODE: u.searchParams.get("sslmode") || "require" };
  for (const [k, v] of Object.entries(datos)) console.log("export " + k + "=" + q(v));
')"
[ -n "${PGHOST:-}" ] || { echo "ERROR: no se pudo leer la conexión" >&2; exit 1; }
PG_ENV=(-e PGHOST -e PGPORT -e PGUSER -e PGPASSWORD -e PGDATABASE -e PGSSLMODE)
