# Clave interna API ↔ servicio de IA: exigirla en todo, desplegar y rotar sin corte

Rama `fix/seguridad-clave-interna-sello` · 2026-12-03. Cierra los hallazgos 1, 2 y 3 del informe de datos a terceros (el 4, Chromium `--no-sandbox`, se atiende con JavaScript desactivado en las páginas de PDF).

## Qué cambia

| Tema | Antes | Ahora |
|---|---|---|
| Clave por defecto | Estaba en el repositorio (ya quitada el 2026-12-02 y rotada; sigue en el historial de git) | Sin valor por defecto en ningún archivo |
| Rutas del servicio de IA sin clave | 15 (`/connectors/*`, `/rag/search`, `/rag/bases`, `GET /rag/documents…`, `/rag/agents-with-rag`, `/rag/ingest/text`, `/agents/list`, `/sampling/*`) | **Ninguna** salvo `/health`: la clave se exige en cada router desde `main.py`, así que una ruta nueva queda protegida aunque se olvide de comprobarla |
| Rutas sin llamador | `/connectors/upload/csv`, `/rag/ingest/text` | Eliminadas |
| `/docs`, `/redoc`, `/openapi.json` | Publicados sin clave | 404 (solo con `ENABLE_API_DOCS=true`, para desarrollo) |
| Arranque sin clave | El servicio arrancaba y respondía 401 a todo | **No arranca** (a menos que `ALLOW_NO_INTERNAL_KEY=true`, solo desarrollo y pruebas) |
| Comparación | `!=` | Tiempo constante (`hmac.compare_digest`) |
| Texto «undefined» | PM2 podía pasar la variable ausente como el texto `undefined`, que ambos lados tomaban por clave | Se trata como ausente (API, servicio de IA y `ecosystem.config.cjs` con `|| ''`) |
| Llamadas de la API al servicio de IA | 6 sin la cabecera (`/agents/list`, `/rag/search`, `/rag/bases`, `/rag/documents` lista y detalle, `/rag/agents-with-rag`) | Todas la llevan; una prueba lo exige para cualquier llamada nueva |
| Dockerfile / Procfile / nixpacks | `--host 0.0.0.0` | `--host ${HOST:-127.0.0.1}` |
| Sello de tiempo | El servicio aceptaba cualquier URL que le pasara el código | Lista cerrada de URLs exactas, sin IP, y que resuelvan a direcciones públicas (`tsa-url.util.ts`) |
| PDF | Chromium con JavaScript | Sin JavaScript (23 tipos de PDF idénticos con y sin él) |
| PM2 | La web y la IA conservaban la clave vieja en `AI_SERVICE_INTERNAL_KEY` (heredada del demonio de PM2, sin usarla) | `ecosystem.config.cjs` la vacía en esos dos procesos |

## Variables

| Variable | Dónde | Notas |
|---|---|---|
| `AI_SERVICE_INTERNAL_KEY` | `.env` del servidor | **Obligatoria.** La API la manda; `ecosystem.config.cjs` se la pasa al servicio de IA como `INTERNAL_API_KEY`. Si falta, el servicio de IA no arranca |
| `AI_SERVICE_INTERNAL_KEY_PREVIOUS` | `.env`, **solo durante una rotación** | Clave anterior que el servicio de IA acepta junto a la vigente. **Se quita (vacía) al terminar de rotar**: mientras exista, la clave vieja sigue valiendo |
| `ALLOW_NO_INTERNAL_KEY`, `ENABLE_API_DOCS`, `HOST` | solo desarrollo local o contenedores | No se definen en producción |

## Despliegue (orden y comprobaciones)

1. **Antes** (solo lectura): `ssh vps-muestreo 'sudo -u deploy bash -s' < deploy/verificar-clave-interna.sh`. Debe marcar OK en la sección 1 (la variable existe en el `.env` y en los procesos con el nombre exacto que lee el código); la sección 2 fallará hasta desplegar.
2. Desplegar (como `deploy`): por versiones (`despliegue-por-versiones.md`) o con `bash ./deploy/deploy.sh` si aún no se usa. Con `deploy.sh`, `pm2 reload` recarga en el orden del archivo: **la API (que ya manda la clave en todo) antes que el servicio de IA (que ya la exige en todo)**, así no hay una ventana en la que una llamada sin clave llegue a una IA que la exige. El servicio de IA tarda en volver (hasta ~90 s) y, como siempre, no atiende durante ese tiempo.
3. **Después**: el mismo script. Debe terminar en `TODO EN ORDEN` (todas las rutas responden 401 sin clave, `/docs` 404, la clave del `.env` pasa).
4. Probar en la aplicación una función de IA (chat de un agente, búsqueda RAG) para confirmar que la API sigue hablando con la IA.

Si el servicio de IA no levanta (`pm2 logs auditmind-ai`): el mensaje dice que falta la clave. Poner `AI_SERVICE_INTERNAL_KEY` en el `.env` y `bash /home/deploy/auditmind/deploy/recargar.sh todo` (carga el `.env` y recarga la versión en producción). **No** se necesita rotar la clave para este despliegue: la de producción ya no es la del repositorio (comprobado el 2026-12-03).

## Rotación sin corte (cuando se decida)

Con el script (usuario `deploy`): `cd /home/deploy/auditmind && bash deploy/rotar-clave-interna.sh`. Sirve con los dos métodos de despliegue: pregunta a PM2 qué versión está en producción y recarga esa. Lo que hace, con verificación en cada paso y restauración automática del `.env` si algo falla:

1. Genera la clave nueva y deja la vigente como anterior. **Recarga solo el servicio de IA**, que acepta las dos (la API sigue con la vieja y no se entera).
2. **Recarga solo la API** con la clave nueva (verificada por huella, sin mostrarla).
3. **Quita la anterior** y recarga el servicio de IA: la vieja deja de valer (se comprueba con un 401).

Nunca imprime una clave. Al terminar quedan dos tareas a mano: probar una función de IA y **borrar la copia del `.env`** que el script deja (`shred -u …`), porque contiene la clave vieja.

> `ecosystem.config.cjs` carga el `.env` con `dotenv`, que **no pisa** variables que ya existan en el entorno. Por eso el script carga el `.env` en el entorno antes de cada recarga: si una clave vieja quedara en el entorno del shell o del demonio de PM2, ganaría sobre el `.env`.

## Higiene pendiente en el VPS (a mano, no es parte del código)

El 2026-12-03 se comprobó que **ningún otro servicio** del VPS (las otras 14 aplicaciones de PM2 ni los contenedores Docker) usa la clave vieja. Sí aparece, sin usarse, en:

- el entorno de los procesos `auditmind-web` y `auditmind-ai` (variable `AI_SERVICE_INTERNAL_KEY` heredada del demonio de PM2): la limpia la siguiente recarga con este `ecosystem.config.cjs`;
- los archivos de PM2 `/home/deploy/.pm2/dump.pm2` y sus copias (`pm2 save` los reescribe con el entorno limpio tras esa recarga; las copias `dump.pm2.bak*` hay que borrarlas);
- varias copias de respaldo del `.env` (`/home/deploy/.auditmind-env.bak-20261017`, `/home/deploy/.env.bak-antes-firma`, `/home/deploy/auditmind/.env.bak-*`). **Esas copias contienen también todos los demás secretos de entonces**: revisarlas y borrar las que ya no hagan falta.

### Lista de limpieza del VPS (la ejecuta una persona, no el código)

Inventario del 2026-12-03 (usuario `deploy`). **Advertencia: todas estas copias contienen, además de la clave interna, los demás secretos de su fecha** (base de datos, claves de Supabase, de IA, de correo, etc.). Antes de borrar cada una, decide si todavía sirve para volver atrás; `shred -u` sobrescribe y borra, y **no se puede deshacer**. Un respaldo que contiene secretos vigentes es un riesgo igual que el `.env`: no los dejes «por si acaso».

Respaldos del `.env` (5 en el repositorio del servidor + 2 en el directorio personal), todos con modo `600`:

```bash
shred -u /home/deploy/auditmind/.env.bak-pre-marca                              # 2026-11-29
shred -u /home/deploy/auditmind/.env.bak-antes-firma2                           # 2026-11-30
shred -u /home/deploy/auditmind/.env.bak-antes-remitente                        # 2026-11-30
shred -u /home/deploy/auditmind/.env.bak-antes-remitente2                       # 2026-11-30
shred -u /home/deploy/auditmind/.env.bak-antes-tsa-https-20261202-224833        # 2026-12-02
shred -u /home/deploy/.auditmind-env.bak-20261017                               # el más antiguo; fuera del repositorio
shred -u /home/deploy/.env.bak-antes-firma                                      # 2026-10-17; fuera del repositorio
```

Copias de PM2 (`dump.pm2` guarda el entorno de cada proceso, **incluida la clave vieja**):

```bash
shred -u /home/deploy/.pm2/dump.pm2.bak-20261130-puente                         # copia manual del 2026-11-30
shred -u /home/deploy/.pm2/dump.pm2.bak                                         # copia automática de PM2
pm2 save                                                                        # reescribe dump.pm2 con el entorno ya limpio (tras recargar con este ecosystem)
chmod 600 /home/deploy/.pm2/dump.pm2                                            # hoy está en 664 (legible por otros usuarios del servidor)
```

- **No** hagas `shred -u` de `/home/deploy/.pm2/dump.pm2`: PM2 lo usa para volver a levantar los procesos tras un reinicio del servidor (`pm2 resurrect`). Se **reescribe** con `pm2 save`, y solo después de desplegar y recargar con el `ecosystem.config.cjs` nuevo (si guardas antes, el dump conserva el entorno viejo).
- **No** borres el `.env` vigente ni `.env.example`.
- Si ejecutas `deploy/rotar-clave-interna.sh`, deja además `/home/deploy/auditmind/.env.bak-rotacion-<fecha>` (también con `shred -u`, cuando verifiques que todo funciona).
- Para borrar todo de una vez después de revisar: `ls /home/deploy/auditmind/.env.bak-* /home/deploy/.env.bak-* /home/deploy/.auditmind-env.bak-*` y luego `shred -u` sobre cada archivo listado (nunca con comodines sin haber mirado antes la lista).
- Dentro de un SSD o un sistema de archivos con copia al escribir (btrfs, ZFS, LVM con instantáneas) `shred` no garantiza borrar físicamente; lo que sí garantiza es que el archivo desaparezca. La protección real es que **la clave vieja ya esté rotada** y que los demás secretos de esas copias se roten cuando toque (la contraseña de la base de datos sigue pendiente de rotar).

## Lo que no cambia ni se resuelve aquí

- La clave vieja sigue en el historial de git y en conversaciones: se debe tratar como comprometida (ya está rotada).
- Chromium sigue con `--no-sandbox` (el VPS tiene `apparmor_restrict_unprivileged_userns=1`); se reduce el riesgo quitándole JavaScript. Un perfil de AppArmor para Chromium, o correrlo en un contenedor aparte, sería el arreglo de fondo.
