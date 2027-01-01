# Despliegue de la tanda 2 (operación, respaldo y seguridad del servidor)

> Si ya se despliega **por versiones** (`despliegue-por-versiones.md`), no use `deploy.sh` ni `pm2 reload ecosystem.config.cjs`: esa guía manda.

La rama `fix/tanda2` va encima de la tanda 1: desplegarla publica las dos. Por eso **los SQL de la tanda 1 siguen siendo obligatorios**
(`docs/despliegue-tanda-1.md`). La tanda 2 no agrega SQL ni cambia el esquema.

## Pasos

Los mismos de la guía de la tanda 1, subiendo `fix/tanda2` en lugar de `fix/etapa6-hallazgos-informe`. Al final, `deploy.sh` corre solo
`deploy/comprobar.sh` (solo lee) y avisa si algo no responde.

## Qué cambia al desplegar

- La web deja de recibir las claves del `.env`: solo las variables `NEXT_PUBLIC_*`.
- Las tareas programadas solo corren con `NODE_ENV=production` (el servidor ya lo tiene). En un equipo local, `SCHEDULED_TASKS_ENABLED=true`.
- `/api/v1/auth/health` responde 503 si no hay base de datos e informa si el servicio de IA contesta.
- Límites por usuario y por minuto: 60 llamadas de IA, 30 de PDF y 120 subidas. Archivos de hasta 50 MB (lo que nginx ya aceptaba).
- Python se instala con las versiones de `apps/ai-service/constraints.txt` (las que ya están en el servidor).
- Stirling-PDF y ClamAV quedan fijados a la imagen que ya corre; no hace falta recrear los contenedores.
- Las listas de papeles ya no traen el contenido; la pantalla de evidencia de campo consulta un estado liviano.

## Después de desplegar, probar a mano

1. Subir una evidencia de audio o video y ver que pasa sola de «en proceso» a lista.
2. Abrir el índice de papeles de un encargo y un papel.
3. Correr un análisis de datos con un Excel real.

## Cómo volver atrás

Igual que en la tanda 1. No hay nada que revertir en la base por la tanda 2.

## Pruebas hechas (2027-01-01, copia limpia)

- API: 2832 de 2832 con Postgres local, sin la suite `pbc-migration` (Windows tiene reservado su puerto; el CI sí la corre). Tres pruebas de
  avisos fallan si se conecta por `localhost` en el equipo de desarrollo (tarda 2 s); por `127.0.0.1` pasan.
- Web: tipos, 1356 pruebas y compilación. IA: 316. API: compilación.
- SQL manuales desde 2026-12: aplicar, repetir, revertir y volver a aplicar, sin diferencias de esquema.
- Sin probar: el CI en GitHub con los pasos nuevos, y el despliegue en el servidor.

## Pendiente de la tanda 2

Respaldo nocturno cifrado (2.1), despliegue por versiones (2.2), firma de los archivos del respaldo (2.9) y respaldo por encargo completo
(2.11), que piden diseño con Opus. Actualizar la librería `xlsx` de la web (requiere descargarla del sitio del fabricante). El recorrido de
humo completo (crear encargo, firmar, emitir) necesita un entorno de pruebas.
