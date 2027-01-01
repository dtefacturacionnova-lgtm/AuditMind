# Despliegue de la tanda 1 (preparado el 2027-01-01, **sin ejecutar**)

> Si ya se despliega **por versiones** (`despliegue-por-versiones.md`), no use `deploy.sh` ni `pm2 reload ecosystem.config.cjs`: esa guía manda.

## Qué sube
La rama `fix/etapa6-hallazgos-informe` completa: unos 80 commits sobre `main` (`4764640`, que es lo que corre hoy en el servidor).
No es solo la tanda 1: incluye también las etapas anteriores de corrección (cálculos, no perder trabajo, seguridad, cierre de auditoría,
hallazgos e informe). `main` es antecesor de la rama, así que no hay que resolver conflictos.

## Cambios que se notan
- Una auditoría cerrada queda bloqueada; reabrirla exige rol de gerente o superior y un motivo.
- Firmar y cerrar papeles exige rol de gerente o superior.
- El informe final necesita el paso «Emitir informe» y el período examinado; ya no se inventan fechas.
- Los modelos de IA de respaldo cambian a `claude-sonnet-5-6`, `claude-opus-5-5`, `claude-haiku-5-5` y `gemini-3.5-flash-lite`.
- La tarea diaria de hallazgos vencidos queda **apagada** (`FINDINGS_OVERDUE_ENABLED`).

## Pasos, en orden
1. **Avisar al equipo.** Durante la compilación la web puede responder error unos minutos.
2. **Subir a `main`** desde la máquina local: `git push origin fix/etapa6-hallazgos-informe:main`.
   Esperar a que el CI de GitHub termine en verde. El push no despliega nada en el servidor.

Los pasos siguientes son en el servidor, como usuario `deploy`, en `/home/deploy/auditmind`.

3. **Traer solo los scripts y los SQL** (lo que está corriendo no cambia):
   `git fetch origin main && git checkout origin/main -- deploy infrastructure/db-migrations`
4. **Respaldo:** `bash deploy/respaldo-bd.sh`. Si no termina con «Respaldo listo», no seguir.
5. **SQL**, antes del código:
   - `bash deploy/aplicar-sql.sh infrastructure/db-migrations/2026-12-reapertura-auditorias.sql` (tabla nueva, obligatorio)
   - `bash deploy/aplicar-sql.sh infrastructure/db-migrations/2026-12-informe-disparador-resto.sql` (solo datos; ver su cabecera)
6. **Desplegar:** `nohup bash deploy/deploy.sh > /tmp/deploy.log 2>&1 &` y seguir con `tail -f /tmp/deploy.log`.
   Si la compilación de la web falla al descargar fuentes de Google (ha pasado antes), repetir `next build` en `apps/web` y terminar con
   `pm2 reload ecosystem.config.cjs --update-env && pm2 save`.

## Comprobar después
- `https://auditoria.ianovatechsystems.com/login` responde 200.
- `pm2 list`: `auditmind-web`, `auditmind-api` y `auditmind-ai` en línea, sin reinicios.
- Una ruta de la API sin sesión responde 401.
- Con sesión: abrir un papel, un hallazgo, el informe final («Emitir informe») y PT-A4.
- **Cambiar las claves de las cuentas demo** y cerrar sus sesiones (la anterior estaba escrita en el código).

## Volver atrás
En el servidor: `git reset --hard 4764640`, `npm install`, `npx prisma generate` (en `apps/api`), `npx nest build` (en `apps/api`),
`npx next build` (en `apps/web`) y `pm2 reload ecosystem.config.cjs --update-env`. Los dos SQL no estorban al código anterior; tienen
archivo `.REVERSA.sql` si hiciera falta. Restaurar el respaldo solo si los datos quedaron dañados (`pg_restore`).

## Comprobado antes (2027-01-01)
- Instalación limpia (`npm ci`) sin cambios en el lock: Next 15.5.31 y multer 2.2.0.
- Compilan la API y la web; la web compilada responde 200 en `/login`, `/portal`, `/firmar` y `/verificar`.
- Los dos SQL: aplicar, repetir, revertir y volver a aplicar en un Postgres local vacío.
- Respaldo probado contra un Postgres local (no contra producción).
- Pruebas de la API con Postgres local: 2813 de 2820 en la primera pasada. De los 7 fallos, 6 eran pruebas atadas a reglas anteriores o a
  la fecha (se corrigieron y pasan) y 1 (40 entregas PBC en paralelo) falla solo con la máquina cargada; sola, pasa. Web 1356 e IA 309.
- Servidor (solo lectura): versión `4764640`, sin cambios en archivos versionados, 211 GB libres; no fija modelos de IA en `.env`.

## No comprobado
- Ninguna pantalla con sesión real.
- Los modelos de IA nuevos contra las API de Anthropic y Google.
- Los SQL contra una copia de los datos de producción.
- La suite `pbc-migration` (Windows tiene reservado el puerto que exige; esta rama no toca esa migración). El CI sí la corre.
