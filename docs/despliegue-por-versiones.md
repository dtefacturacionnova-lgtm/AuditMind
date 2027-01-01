# Despliegue por versiones: cómo usarlo

Programado el 2027-01-01 (diseño: `diseno-respaldos-y-despliegue.md`, §3). **Todavía no se ha usado en el servidor.**
Compila la versión nueva en una carpeta aparte, la prueba en otros puertos y solo entonces la activa. Si falla después del cambio, regresa sola.

## Antes de la primera vez (solo lectura)

Se entra como root; PM2 siempre con `su - deploy`.

| Qué revisar | Orden | Debe dar |
|---|---|---|
| Tareas programadas no apagadas en el `.env` | `grep -c '^SCHEDULED_TASKS_ENABLED=false' /home/deploy/auditmind/.env` | `0` |
| Espacio (pide 15 GB libres) | `df -h /home; free -h` | |
| Puertos de prueba libres | `ss -ltn \| grep -E ':(3018\|4013\|8013) '` | nada |
| `deploy` puede usar Docker | `su - deploy -c "docker ps --format '{{.Names}}'"` | la lista, sin error |

Además, el resto de comandos de §7 del diseño. Los SQL de la tanda 1 (`despliegue-tanda-1.md`) deben estar aplicados: sin ellos el script se detiene.

## Primera vez

El commit debe estar ya en `origin/main` (o sea: después del push). Como usuario `deploy`:

```bash
cd /home/deploy/auditmind && git fetch origin main        # no usar git reset ni checkout aquí
mkdir -p /home/deploy/herramientas
git archive origin/main deploy infrastructure/db-migrations | tar -x -C /home/deploy/herramientas
cd /home/deploy/herramientas
bash deploy/respaldo-bd.sh
bash deploy/aplicar-sql.sh infrastructure/db-migrations/<archivo de la tanda 1>.sql
bash deploy/desplegar.sh <commit> --solo-candidata        # no cambia producción; se puede repetir
bash deploy/desplegar.sh <commit>
```

Conviene hacerlo fuera de horas de trabajo: hay unos segundos de corte por servicio y las transcripciones y análisis en curso se cortan.

## Después

```bash
cd /home/deploy/auditmind && git fetch origin main
bash /home/deploy/auditmind-current/deploy/desplegar.sh <commit>
bash /home/deploy/auditmind-current/deploy/volver.sh                      # a la que estaba antes
bash /home/deploy/auditmind-current/deploy/volver.sh --metodo-anterior    # a /home/deploy/auditmind
```

Los registros quedan en `/home/deploy/auditmind-shared/registros`. Volver de versión **no** revierte SQL.

Después del primer despliegue bueno, probar `volver.sh` a propósito y volver a la nueva.

## No usar después del primer despliegue (falta el paso V6)

- `deploy/deploy.sh` y el flujo `deploy-vps.yml` de GitHub: trabajan sobre la carpeta vieja y pueden devolver producción a ella.
- `deploy/rotar-clave-interna.sh`: recarga con la configuración vieja. No rotar la clave hasta hacer V6.
- `pm2 reload ecosystem.config.cjs` desde `/home/deploy/auditmind`. Para aplicar un cambio del `.env` sin recompilar: `volver.sh <versión activa>`.

## Lo que este método no cubre

- Un SQL que solo cambia datos, índices o permisos no lo detecta el freno (falta V7).
- Sin el cambio en nginx (V5) hay unos segundos de 502 por servicio.
- Un corte total del servidor a mitad del cambio no tiene regreso automático: usar `volver.sh`.
- No se ha comprobado con PM2 real. Si PM2 no conservara la ruta `auditmind-current`, el script lo detecta y se detiene o regresa.
