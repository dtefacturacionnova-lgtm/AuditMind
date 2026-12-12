# Nova-AudiTech (nombre interno del repositorio: AuditMind)

Plataforma web de auditoría y consultoría para firmas de auditoría de El Salvador y Centroamérica. Lleva un encargo de principio a fin
(cliente y propuesta, planificación y riesgos, papeles de trabajo, pruebas con análisis de datos, hallazgos, informe, cierre y calidad) y
la gestión de la firma (horas, honorarios, rentabilidad, capacidad del equipo). La IA propone borradores, análisis y búsquedas en la
normativa; **las conclusiones son del auditor**.

> Este documento describe lo que el código hace hoy. No es material comercial: lo que se puede afirmar en público lo decide el brief de
> producto de NovaTech, no este archivo. No hay calificaciones ni cifras de calidad aquí a propósito.

## Stack

| Capa | Tecnología (según `package.json` / `requirements.txt`) |
|------|-----------|
| Panel del auditor (`apps/web`) | Next.js 15, React, TypeScript, TailwindCSS |
| Portal del auditado y firma por enlace (`apps/portal`) | Next.js 15 |
| API (`apps/api`) | NestJS 10, TypeScript, Prisma 5 |
| Servicio de IA y análisis de datos (`apps/ai-service`) | FastAPI (Python): pandas, scikit-learn, scipy, statsmodels |
| Modelos de lenguaje | OpenRouter como vía principal, con respaldo a Gemini y luego a Claude (`apps/ai-service/app/services/llm_router.py`) |
| Base de datos | PostgreSQL en Supabase, con pgvector para la búsqueda en normativa (RAG) |
| Autenticación | Supabase Auth + JWT; roles propios (SUPER_ADMIN, ADMIN, CAE, AUDIT_MANAGER, SENIOR_AUDITOR, AUDITOR, AUDITEE, READ_ONLY) |
| Correo | Resend |
| Herramientas de PDF | Stirling-PDF en contenedor propio (`infrastructure/stirling-pdf`) |

**Lo que este repositorio NO incluye** (versiones anteriores del README lo anunciaban y el código no lo respalda): SAML, MFA propio,
BullMQ, Upstash Redis, Meilisearch y LangChain. No hay un módulo de ESG ni de continuidad (BCP/DRP); solo existen perfiles de redacción
del asistente con esos nombres.

## Estructura del monorepo

```
apps/
  web/          Panel de auditores (Next.js, puerto 3000)
  api/          API (NestJS; puerto 3001 por defecto en desarrollo, variable PORT_API)
  ai-service/   Servicio de IA y análisis de datos (FastAPI; el API lo busca en AI_SERVICE_URL, por defecto http://localhost:3003)
  portal/       Portal del auditado (Next.js, puerto 3002)
packages/
  shared/       Tipos compartidos
  ui/           Componentes
  config/       Configuración de ESLint y TypeScript
infrastructure/
  scripts/        pgvector_setup.sql y rls.sql
  db-migrations/  SQL manual con su reversa (se aplica a mano, ver docs)
  db-security/    SQL de cierre de acceso público a la base
  test-db/        rebuild_test_db.py: arma la base local de pruebas
  stirling-pdf/   Contenedor de herramientas de PDF
  clamav/         Antivirus de archivos subidos
  docker/         docker-compose de desarrollo (hoy incluye Redis, Meilisearch y MailHog que el código no usa)
docs/             Diseños, guías y planes (ver abajo)
deploy/           Scripts y notas de despliegue al VPS
```

## Inicio rápido (desarrollo)

Requisitos: Node.js 22 o superior, Python 3.11 o superior y un proyecto de Supabase.

> **Cuidado:** si apuntas tu `.env` local a la base de producción, tu desarrollo local escribe en producción. Usa una base propia o la
> base de pruebas local (`infrastructure/test-db`).

1. Variables de entorno: copia `.env.example` a `.env` y completa tus propias credenciales. **Nunca versiones un `.env` con valores reales.**
   Para sincronizar los usuarios demo (`POST /auth/setup-demo`, solo fuera de producción) define `DEMO_USERS_PASSWORD` (mínimo 12 caracteres).
2. Dependencias: `npm install` en la raíz instala los espacios de trabajo de Node. Para el servicio de IA: `pip install -r apps/ai-service/requirements.txt`.
3. Base de datos: en el editor SQL de Supabase ejecuta `infrastructure/scripts/pgvector_setup.sql` y `infrastructure/scripts/rls.sql`; luego
   `npm run db:generate` y `npm run db:seed` (el seed crea datos de demostración). Los cambios de esquema posteriores se aplican con el SQL
   de `infrastructure/db-migrations/` y su reversa; no los corras contra producción sin revisión.
4. Servicios: `npm run dev` levanta web, API y portal con Turborepo. El servicio de IA se levanta aparte
   (`apps/ai-service/start.bat` en Windows, o `uvicorn main:app --port 3003`).

No hace falta levantar el `docker-compose` de `infrastructure/docker`: el código actual no usa Redis ni Meilisearch.

## Pruebas y verificación

| Qué | Comando |
|---|---|
| Tipos del API | `npm run type-check --workspace=apps/api` |
| Tipos del panel | `npm run type-check --workspace=apps/web` |
| Pruebas del API | `cd apps/api && npx jest` (hay suites que necesitan Postgres local en el puerto 54329; ver `docs/ci-tareas-pendientes.md`) |
| Pruebas del panel | `cd apps/web && npx jest` |
| Pruebas del servicio de IA | `cd apps/ai-service && python -m unittest discover -s tests -t . -v` (el CI usa `pytest`) |

El CI de GitHub Actions (`.github/workflows/ci.yml`) corre tipos, lint, `prisma validate`, compilaciones y las pruebas anteriores.
El despliegue al servidor es manual. Detalle de qué verifica el CI y qué falta: `docs/ci-tareas-pendientes.md`.

## Qué hay en el sistema

Las áreas con código en `apps/api/src` y su pantalla en `apps/web/src/app/dashboard` (la lista no es una promesa de calidad ni de cumplimiento normativo):

- **Cartera y encargos:** clientes, aceptación, propuesta y carta de encargo, aprobación que crea el encargo con sus papeles; plan anual y universo de auditoría.
- **Plantillas de encargo:** interna, externa, financiera, fiscal, forense, AML/PLD, TI y gubernamental.
- **Papeles de trabajo:** secciones, versiones, referencias cruzadas y grafo de dependencias, papel consolidador, Excel de ida y vuelta, PDF.
- **Riesgos y control interno:** matriz de riesgos, materialidad, evaluación COSO, memo de planificación.
- **Muestreo:** cálculo de muestra por unidad monetaria (MUS) y por atributos, selección con semilla, registro de partidas y evaluación del resultado.
- **Análisis de datos (CAATs):** pruebas por área en `apps/ai-service/app/services/caats`, con datos de ejemplo o archivo propio y exportación a PDF; cruce con listas de sanciones.
- **Evidencia de campo:** texto, audio, fotos, video corto y PDF, con huella SHA-256.
- **Solicitudes al cliente (PBC) y confirmaciones externas:** portal con enlace y código por correo; firma electrónica simple por enlace.
- **Hallazgos, informes, comité de auditoría, QAIP/calidad.**
- **Horas, honorarios y cobranza, capacidad del equipo.** Es registro y estimación; no emite documentos tributarios electrónicos ni los transmite a Hacienda.
- **Asistente de IA:** chat con perfiles por tema y botones de ayuda dentro del papel de trabajo. Ver `docs/asistente-virtual.md`.
- **Organizaciones, usuarios, invitaciones, planes y suscripciones.**

## Documentación

Las guías y los diseños viven en `docs/`. Para empezar: `docs/guia-de-marca-nova-auditech.md`, `docs/ci-tareas-pendientes.md`,
`docs/guia-firma-electronica.md`, `docs/backup-restauracion-encargos.md` y `docs/motor-caats-estado-y-plan.md`.
La guía de contribución para sesiones de Claude Code está en `CLAUDE.md`.
