# CI: qué verifica y qué falta

Contexto: el CI de GitHub Actions nunca había pasado (desde 2026-05-23). El arreglo del 2026-12-03 corrigió dos fallos de configuración (Prisma sin `DIRECT_URL` y `cache: pip` sin dependencias) y dejó los workflows de Railway y Vercel como manuales. Ese arreglo **no cambió qué se verifica**; el segundo paso (abajo) sí.

## Hecho: el CI corre las pruebas (jest y pytest)

Además de type-check, lint, `prisma validate` y las compilaciones, `.github/workflows/ci.yml` ejecuta tres jobs de pruebas. La puerta final «CI Passed» exige los tres.

| Job | Qué corre | Pruebas (2026-12-03) | Notas |
|---|---|---|---|
| **Test Web** | `jest` de `apps/web` | 1275 | Sin base de datos ni variables de entorno. |
| **Test API** | `jest` de `apps/api`, **incluidas las 25 suites contra Postgres real** | 2540 (131 suites) | Servicio `postgres:17-alpine` en el puerto **54329**, con el esquema armado por `infrastructure/test-db/rebuild_test_db.py` (el mismo script que se usa en local, con `TEST_DB_PSQL` apuntando al servicio). |
| **Test AI Service** | `pytest` de `apps/ai-service` | 181 | Dependencias de `apps/ai-service/requirements-test.txt` (sin torch ni pyannote). |

### Por qué están así

- **Sin base de datos, jest omite 25 suites en silencio** y el resultado parece completo. Por eso Test API levanta Postgres y **falla si queda alguna prueba omitida** (`numPendingTests`/`numPendingTestSuites` > 0). Dos de esas suites (`confirmations.module`, `interview-signature.module`) además se conectan de verdad a la base al armar el módulo.
- **Puerto 54329:** `pbc-migration.integration.spec.ts` exige ese puerto para no correr nunca contra una base real. No lo cambies sin cambiar esa guarda.
- **Valores de relleno, no secretos:** `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `SUPABASE_ANON_KEY`, `GEMINI_API_KEY`, `DATABASE_URL`… son marcadores. Varias pruebas de módulo (`signatures`, `confirmations`, `interview-signature`, `pbc`) fallan sin ellos.
- **`requirements-test.txt` fija FastAPI** a la versión de producción (0.141.1). Desde ~0.141 `app.routes` trae rutas diferidas (`_IncludedRouter`); `tests/test_internal_key.py` ya sabe aplanarlas, pero si se sube FastAPI en producción hay que subirlo también aquí. Si una prueba nueva falla en el CI con `ModuleNotFoundError`, falta la dependencia en ese archivo.
- **Zona horaria fija en el web:** `apps/web/jest.global-setup.js` fija `TZ=America/El_Salvador`. Algunas pruebas de fechas (`lib/billing/org-plans.spec.ts`) esperan la hora de El Salvador y el CI corre en UTC, donde la misma fecha cae un día después. Probado con UTC, Nueva York y Tokio.
- **Dos pruebas estaban rotas sin que nadie lo viera** (la suite se omitía sin base) y se corrigieron al activarlas: `investigation-sweep.integration.spec.ts` («PBC: marcar vencidas») no se actualizó con F2 —ahora marca ítems, no solicitudes—, y `test_internal_key.py` enumeraba rutas con una estructura de FastAPI que ya no es la de producción.

### Tiempos medidos y costo en minutos de Actions

Medido en la ejecución `47207127280` (2026-12-03, rama `ci/pruebas-jest-pytest`, todos los jobs en verde):

| Job | Tiempo |
|---|---|
| Test Web | 1 min 18 s |
| Test API | 1 min 52 s (`npm ci` 46 s, armar la base de pruebas 2 s, jest 38 s) |
| Test AI Service | 42 s |
| **Total de la ejecución** | **≈ 5 min de reloj** (los jobs corren en paralelo; los minutos facturables son la suma de los jobs) |

Si los minutos aprietan: dejar `push` solo en `main` y `pull_request` (hoy corre en cada push de cualquier rama) es el recorte más grande.

### Incidente no explicado: `npm ci` de 17 minutos en Test API

En la **primera** ejecución con pruebas (`47203101129`, 2026-12-03) el paso «Install dependencies» de Test API tardó **17 minutos** (21:06:59 → 21:23:45) con el registro mudo, mientras el mismo `npm ci` tardó ≈ 53 s en los demás jobs de esa ejecución. Después terminó bien (jest, 131 suites, 0 omitidas). En la ejecución siguiente (`47207127280`, con el mismo job) tardó 46 s y **no se repitió**.

**La causa NO se identificó.** Se descartó lo que se pudo mirar: el proyecto no define scripts `postinstall`/`preinstall`/`prepare` propios y la caché de npm se restauró bien. Podría ser un fallo puntual de GitHub o de la red, o algo propio de ese job (servicio de Postgres, variables de relleno); con un solo caso no se puede afirmar. Como salvaguarda, los tres jobs de prueba tienen `timeout-minutes` (15, 30 y 15) y el paso de instalación de Test API tiene tope de 10 min y corre `npm ci --foreground-scripts`: si se vuelve a atascar, el job se corta a los 10 minutos y el registro mostrará qué script se colgó. **Si se repite, abrir la investigación con ese registro.** (Un run atascado no se puede cancelar sin permisos de administrador del repositorio; un push nuevo a la misma rama lo cancela por la regla `concurrency` de `ci.yml`.)

## Pendiente

- Actualizar `actions/checkout`, `setup-node`, `setup-python` y `upload-artifact` por el aviso de Node 20 en desuso (GitHub los fuerza a Node 24; hoy no rompe nada).
- Lint de la API (`@typescript-eslint` no está instalado en `apps/api`; el type-check cubre la calidad por ahora).
- Repetir la medición de tiempos tras varias ejecuciones (hay un solo dato bueno) y vigilar si el atasco de `npm ci` reaparece.

## Otras notas

- Los workflows `deploy-api.yml`, `deploy-ai-service.yml` y `deploy-web.yml` quedan solo con `workflow_dispatch` (no borrados). El despliegue real es manual por SSH al VPS (`deploy/deploy.sh`); en el VPS el archivo no tiene permiso de ejecución, así que se corre con `bash ./deploy/deploy.sh` como el usuario `deploy`.
- Los secretos del repositorio (`RAILWAY_*`, `VERCEL_*`) los revisa el responsable con la cuenta de la organización.
