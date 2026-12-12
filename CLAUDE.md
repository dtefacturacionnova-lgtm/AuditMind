# CLAUDE.md — Nova-AudiTech (AuditMind)

Guía para sesiones de Claude Code en este repositorio. Describe lo que el código hace hoy; el README tiene el panorama general.

## Qué es
Monorepo (Turborepo + npm workspaces): `apps/web` (Next.js 15), `apps/portal` (Next.js 15, portal del auditado y firma por enlace),
`apps/api` (NestJS 10 + Prisma 5), `apps/ai-service` (FastAPI: análisis de datos CAATs, muestreo, RAG, agentes). Base: PostgreSQL en Supabase.
Producción corre en un VPS con PM2 (`ecosystem.config.cjs`: web 3008, api 4003, ai-service 8003 solo en 127.0.0.1) detrás de nginx.

## Reglas que no se rompen
- **Dev local y producción pueden compartir la misma base Supabase** si el `.env` local apunta a ella. Antes de escribir datos, confirma contra qué base corres. No hagas migraciones ni borrados sobre producción desde aquí.
- **Cambios de esquema:** un commit que cambia `apps/api/prisma/schema.prisma` no se despliega hasta aplicar su SQL a mano (`infrastructure/db-migrations/`, con su `.REVERSA.sql`); si no, el API falla con P2022. Avisa de esto antes de proponer un despliegue.
- **Nada de secretos en el repo:** ni claves ni contraseñas en código, README o scripts; van en variables de entorno (`.env*` está en `.gitignore`; `.env.example` lleva solo marcadores). Si encuentras un secreto, reporta archivo y línea (nunca el valor) y di qué rotar.
- **Toda consulta por id lleva filtro de organización** (`assertInOrg` y los helpers de `apps/api/src/common/utils`). Tablas nuevas: RLS activo y sin permisos para `anon`/`authenticated` (ver `docs/cobros-honorarios-diseno.md` y `infrastructure/db-security`).
- **La IA propone, el auditor decide.** Ninguna función de IA escribe en el expediente sin confirmación del usuario. No escribas textos de producto que digan «cumple las NIA», «certificado», «sin errores» ni que prometan confidencialidad total.
- **Todo texto de cara al usuario va en español de El Salvador.**
- No uses `git worktree remove` en un worktree con `node_modules` enlazados por junction sin quitar antes las junctions: puede vaciar carpetas del checkout principal. El push y el despliegue solo se hacen cuando el dueño lo pide; los minutos de GitHub Actions son limitados, así que se acumulan commits y se despliega una vez.

## Comandos
```bash
npm run dev                                   # web + api + portal (Turborepo); el servicio de IA se levanta aparte
npm run type-check --workspace=apps/api       # tsc --noEmit
npm run type-check --workspace=apps/web
cd apps/api && npx jest <ruta-del-spec>       # suites con Postgres necesitan la base de pruebas local en el puerto 54329
cd apps/web && npx jest <ruta-del-spec>
cd apps/ai-service && python -m unittest discover -s tests -t . -v     # el CI corre pytest
python infrastructure/test-db/rebuild_test_db.py                       # reconstruye la base local de pruebas
```
El CI (`.github/workflows/ci.yml`) corre tipos, lint, `prisma validate`, compilaciones y las pruebas de web, API e IA. Un error de `next lint` rompe el build.
Después de un despliegue, verifica que `/login` responda 200 (un build fallido deja la web en 500). Detalle: `docs/ci-tareas-pendientes.md`, `deploy/`.

## Dónde está cada cosa
| Tema | Código |
|---|---|
| Papeles de trabajo, secciones, grafo, consolidación | `apps/api/src/working-papers` (catálogo en `paper-catalogue.ts`; plantillas en `audit-templates`) |
| Muestreo (MUS, atributos, selección) | `apps/ai-service/app/routers/sampling.py`; evaluación de resultados en `apps/api/src/working-papers/mus-evaluation.ts` |
| Análisis de datos (CAATs) | `apps/ai-service/app/routers/analytics.py` y `app/services/caats/` |
| Asistente de IA | chat: `apps/api/src/ai`, `apps/ai-service/app/routers/agents.py`, `app/services/agent_prompts.py`; botones del papel: `working-papers/paper-ai-*.ts`. Ficha: `docs/asistente-virtual.md` |
| Modelos de lenguaje | `apps/ai-service/app/services/llm_router.py` (OpenRouter → Gemini → Claude) y `apps/api/src/common/llm` |
| PBC y portal del cliente | `apps/api/src/pbc`, `apps/portal` |
| Firma electrónica por enlace | `apps/api/src/signatures`, `docs/guia-firma-electronica.md` |
| Sanciones (OFAC, ONU, Reino Unido) | `apps/api/src/watchlists`, motor `sanctions_screening` |
| Cobranza y honorarios | `apps/api/src/collections` (registro; no emite DTE) |
| Roles | `apps/api/src/common/guards/roles.guard.ts` (jerarquía: `@Roles(X)` permite X y superiores) |

## Verificación de afirmaciones
Lo que se puede decir en público de este producto lo decide el brief de NovaTech (`briefs/nova-auditech.md` en el repo WebNovaTech), no este repositorio.
La verificación de cada afirmación contra el código está en `docs/verificacion-afirmaciones.md`.
