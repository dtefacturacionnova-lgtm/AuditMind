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

## Lo que cambia en el trabajo diario

Cada despliegue bueno actualiza `/home/deploy/auditmind/deploy/` (solo los guiones; el código y lo compilado allí no cambian).

| Necesidad | Orden (como `deploy`) |
|---|---|
| Aplicar un cambio del `.env` sin recompilar | `bash /home/deploy/auditmind/deploy/recargar.sh <api\|ai\|web\|todo>` |
| Rotar la clave interna | `bash /home/deploy/auditmind/deploy/rotar-clave-interna.sh` |
| Usar el método anterior a propósito | `bash /home/deploy/auditmind/deploy/deploy.sh --forzar-metodo-anterior` |

`deploy.sh` sin esa opción y el flujo `deploy-vps.yml` de GitHub se niegan mientras producción se despliegue por versiones.
No usar `pm2 reload ecosystem.config.cjs` a mano desde la carpeta vieja: mezclaría versiones.
Si un despliegue avisa que **no** pudo actualizar `deploy/` en la carpeta vieja, no usar los guiones de allí: usar los de `/home/deploy/auditmind-current/deploy/`.

## Lo que este método no cubre

- Un SQL que solo cambia datos, índices o permisos no lo detecta el freno (falta V7).
- Sin el cambio en nginx (V5) hay unos segundos de 502 por servicio.
- Un corte total del servidor a mitad del cambio no tiene regreso automático: usar `volver.sh`.
- No se ha comprobado con PM2 real. Si PM2 no conservara la ruta `auditmind-current`, el script lo detecta y se detiene o regresa.
