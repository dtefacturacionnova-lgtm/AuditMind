# CI: tareas pendientes (separadas del arreglo del 2026-12-03)

Contexto: el CI de GitHub Actions nunca había pasado (desde 2026-05-23). El arreglo del 2026-12-03 solo corrige dos fallos de configuración (Prisma sin `DIRECT_URL` y `cache: pip` sin dependencias) y deja los workflows de Railway y Vercel como manuales. **No cambia qué se verifica.**

## Tarea aparte: que el CI corra las pruebas (jest y pytest)

Hoy el CI hace type-check, lint, `prisma validate`, compila la API y el web, y compila a bytecode el servicio de IA. **No ejecuta ninguna prueba unitaria**: ni `jest` de la API ni del web, ni `pytest` del servicio de IA. Las pruebas se corren a mano antes de cada despliegue (API ≈ 2000 pruebas, web ≈ 1275, Python ≈ 165).

**Por qué no se hizo junto con el arreglo:**

- **25 suites de la API necesitan Postgres.** Se saltan solas cuando no existe la variable `COLLECTIONS_TEST_DATABASE_URL` (son las pruebas contra Postgres real de cobranza, requerimientos PBC, suscripciones, etc.). Sin base, `jest` en el CI correría solo ≈ 104 de 129 suites y daría una falsa sensación de cobertura completa.
- Para correrlas hay que levantar un Postgres en el CI (servicio de Actions) y construir su esquema con el SQL de `infrastructure/db-migrations/` (hoy lo hace `infrastructure/test-db/rebuild_test_db.py` contra Docker). Eso es un trabajo propio, con su propia prueba.
- `pytest` del servicio de IA necesita instalar dependencias pesadas (`rapidfuzz`, `faster-whisper`, `av`…); hoy el job de Python evita instalarlas a propósito.
- **Minutos de Actions:** el responsable ya se ha quedado sin minutos. Sumar jest y pytest alarga cada ejecución; conviene decidirlo con ese costo a la vista.

**Camino sugerido:** primero sumar `jest` del web y `jest` de la API (sin Postgres, las suites que dependen de la base se saltan) y `pytest`, y dejar escrito que esas 25 suites no corren en el CI; después, en una segunda etapa, agregar el servicio Postgres.

## Otras notas

- Los workflows `deploy-api.yml`, `deploy-ai-service.yml` y `deploy-web.yml` quedan solo con `workflow_dispatch` (no borrados). El despliegue real es manual por SSH al VPS (`deploy/deploy.sh`); en el VPS el archivo no tiene permiso de ejecución, así que se corre con `bash ./deploy/deploy.sh` como el usuario `deploy`.
- Los secretos del repositorio (`RAILWAY_*`, `VERCEL_*`) los revisa el responsable con la cuenta de la organización.
