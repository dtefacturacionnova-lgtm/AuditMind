# Diseño: respaldos y despliegue (puntos 2.1, 2.2, 2.9 y 2.11)

Fecha: 2027-01-01. Código leído: rama `fix/tanda2`, commit `cbec80c`. **Es solo diseño: no se implementó, no se subió y no se desplegó nada.**
No hubo conexión al servidor ni a Supabase. Lo que depende de ellos dice «por verificar» y tiene su comando en §7.

Abreviaturas: `backup/` = `apps/api/src/audits/backup/`; `esquema` = `apps/api/prisma/schema.prisma`.

---

## 0. Resumen

| Punto | Qué pasa hoy | Qué se propone |
|---|---|---|
| 2.1 | Solo hay un volcado manual de la base, sin cifrar y en el mismo servidor. Los archivos del cliente no tienen copia | Copia nocturna cifrada con `restic` de base, archivos y `.env` a un almacenamiento externo con candado de borrado; prueba mensual que recupera un expediente real |
| 2.2 | `deploy.sh` borra la web compilada antes de compilar la nueva. Si falla, la web queda en 500 | Cada versión se compila en su carpeta, se prueba en otros puertos y se activa cambiando un enlace. Vuelta atrás en cerca de un minuto |
| 2.9 | La firma cubre los datos, no los archivos | Manifiesto v2: huella SHA-256 de cada archivo, todo firmado, comprobado antes de tocar la base |
| 2.11 | Faltan tablas y archivos; nada avisa si se agrega una tabla nueva | Toda tabla queda declarada «incluida» o «fuera, por esta razón», con una prueba que falla si falta alguna. El ZIP dice qué contiene y qué falta |

### Hallazgos nuevos, más allá de lo que ya decía la revisión

1. **Los PDF firmados de los papeles no entran en el respaldo y nadie lo dice.** Se guardan como ruta simple `signed-papers/…` (`working-papers.service.ts:1170`), pero ese prefijo no está en la lista que el respaldo reconoce (`backup/audit-backup-files.service.ts:94`). Comprobado corriendo la misma función con esa ruta: devuelve `null`. Tampoco sale advertencia. Al eliminar un encargo, esos PDF quedan en el almacenamiento.
2. **Restaurar encima de un encargo destruye cosas que el respaldo no trae.**
   - Borra la línea del Plan Anual y las importaciones de conectores, y no las puede volver a crear: su plan y su fuente de datos son obligatorios y no están entre las referencias conocidas (`backup/audit-backup-restore.service.ts:143-156` y `254-256`).
   - Borra en cascada la bitácora y las sesiones del portal del cliente (`esquema:2569` y `2592`).
   - Borra la bitácora de restauraciones anteriores, porque `auditRestoreLog` está entre lo que se reemplaza (`backup/audit-backup.types.ts:98`).
   - Borra los enlaces que papeles de **otros** encargos tenían hacia este (`esquema:2201` y `2256`).
   - Todas las filas reciben un id nuevo. Las solicitudes de firma guardan el id del papel o de la confirmación como texto sin llave foránea (`esquema:3796`), así que quedan apuntando a algo que ya no existe.
3. **Agregar tablas a la lista sin más empeoraría los respaldos viejos.** Un ZIP de hoy no trae la EQR. Si se agrega la EQR a la lista y se restaura encima con ese ZIP, se borraría la EQR actual sin reponerla. La regla que lo evita está en §5.3.
4. **Un respaldo con muchos archivos faltantes puede no descargarse en producción.** Las advertencias viajan en una cabecera HTTP (`backup/audit-backup.controller.ts:46`). Con 50 avisos de ejemplo medí 13,693 bytes; nginx acepta por defecto 4 u 8 KB y la configuración del repositorio no lo cambia. El usuario vería un 502. PROBABLE: no se probó contra nginx.
5. **Un texto con `%` después de una dirección de archivo tumba el respaldo entero.** `decodeURIComponent` (`backup/audit-backup-files.service.ts:99`) lanza `URIError`. Comprobado con un texto de ejemplo.

---

## 1. Orden recomendado

1. **2.2 primero, y usarlo para subir las tandas 1 y 2.** Es el despliegue más grande y con más riesgo. Con el método nuevo, la versión que hoy corre (`4764640`) queda intacta en `/home/deploy/auditmind`, con su compilación, lista para volver.
2. **2.1**, apenas el dueño elija el destino. Mientras tanto, volcado manual antes de cada SQL, como dice la guía de la tanda 1.
3. **2.9 y 2.11 juntos**: comparten el manifiesto v2.

Si el dueño no quiere esperar a 2.2, las tandas 1 y 2 se pueden subir con el `deploy.sh` actual. El costo son los minutos de web caída ya conocidos y una vuelta atrás que obliga a recompilar.

---

## 2. Punto 2.1 · Respaldo nocturno cifrado

### 2.1.1 Qué hay hoy

- `deploy/respaldo-bd.sh` saca los esquemas `public` y `auth` con `pg_dump` 17 en Docker (líneas 17-18) y comprueba que el archivo se pueda leer (líneas 21-22).
- Es manual, queda sin cifrar en `/home/deploy/backups` del mismo servidor y su propio encabezado dice que no incluye los archivos (línea 4).
- No hay tarea programada, copia externa, aviso ni prueba de restauración en el repositorio.
- `docs/suscripciones-puesta-en-marcha.md:50` dice que Supabase está en plan gratuito, sin copias automáticas. **Supuesto, por verificar.**
- Según la documentación de Supabase (consultada el 2027-01-01), el plan Pro guarda copias diarias de la base por 7 días, pero **esas copias no incluyen los archivos de Storage**. Pasar a Pro no resuelve este punto por sí solo.

**Escenarios que hoy no tienen salida:** se borra un archivo del cliente; un SQL manual daña datos y se nota dos días después; se pierde la cuenta de Supabase; se pierde el `.env`, y con él `ENCRYPTION_KEY`, sin la cual las claves de firma no se pueden leer aunque se recupere la base.

### 2.1.2 Qué se respalda

| Qué | Cómo | Por qué |
|---|---|---|
| Base `public` y `auth` | `pg_dump` cada noche, **sin los datos de `rag_chunks`**; los domingos, completo | `rag_chunks` guarda los vectores de las normas: pesa y casi no cambia. Cada volcado cuenta como salida de datos de Supabase y el plan gratuito incluye 5 GB al mes, según `docs/suscripciones-y-planes-propuesta.md:381` |
| Archivos del bucket `audit-files` | Copia espejo en el servidor; cada noche baja solo lo nuevo o cambiado | Evidencia, entregas del cliente, PDF firmados |
| Inventario de archivos | `inventario.json`: ruta, tamaño, tipo, fecha y SHA-256 | Permite comprobar y volver a subir con el tipo correcto |
| `.env` del servidor | Dentro de la misma copia cifrada | Contiene `ENCRYPTION_KEY`, `AUDIT_BACKUP_SECRET`, `EXCEL_MANIFEST_SECRET` y `JWT_SECRET` |
| Commit desplegado y `dump.pm2` | Texto con el SHA y el archivo de PM2 | Saber con qué código abrir la copia |
| Configuración de nginx y volúmenes de Stirling | Solo si `deploy` los puede leer; si no, el aviso lo dice | Reconstruir el servidor |

**Claves de firma.** Las privadas de usuarios y de la organización están en la base, cifradas con `ENCRYPTION_KEY` (`esquema:508` y `537`; `common/utils/signing-key.util.ts`). Hacen falta las dos cosas: base y clave. La prueba mensual lo comprueba.

**No se respalda:** lo que se vuelve a generar (`node_modules`, compilaciones, entorno de Python) ni Redis.

### 2.1.3 Herramienta y cifrado

**`restic`**, binario único, con versión fija y suma SHA-256 comprobada al instalarlo.

- Cifra y autentica todo **antes** de que salga del servidor.
- Solo sube lo nuevo, así que 30 noches no ocupan 30 veces.
- Trae comprobación de integridad (`restic check`) y restauración.

**La clave.**

- El dueño la genera, de 32 bytes o más, y la guarda en **dos lugares fuera del servidor**: su gestor de contraseñas y una copia impresa. Sin ella la copia no se puede abrir; nadie la recupera.
- En el servidor queda en `/home/deploy/.config/auditmind-respaldo/clave`, permiso 600. Las credenciales del destino van en `/home/deploy/.config/auditmind-respaldo/entorno`, permiso 600.
- **No van en `/home/deploy/auditmind/.env`**: `deploy.sh:28-33` exporta todo ese archivo y PM2 lo pasa a los procesos.

**Qué protege y qué no.** Protege si alguien entra al destino externo. No protege de quien ya controla el servidor: esa persona lee los datos vivos con el `.env`. Lo que sí se le impide es **borrar las copias**, con el candado de §2.1.4.

*Descartado:* `age` con clave pública (la prueba automática necesitaría la clave privada en el servidor y habría que programar a mano lo incremental); `gpg` con archivos sueltos (sin copia incremental ni comprobación).

### 2.1.4 Destino y retención

**Recomendado: Cloudflare R2**, en una cuenta del dueño distinta de Supabase y de Hostinger.

- Precio publicado, consultado el 2027-01-01: 10 GB gratis; luego $0.0185 por GB al mes en suscripciones nuevas; sin cobro por descargar. Con 100 GB serían cerca de $1.67 al mes, más operaciones.
- Tiene **candado de bucket por prefijo**: impide borrar y sobrescribir durante los días que se fijen.

Reglas del candado, 35 días, en los prefijos `data/`, `snapshots/` y `keys/`. **No** ponerlo en `locks/` ni en `index/`: `restic` los borra y reescribe en su uso normal, y el índice se puede reconstruir desde `data/`. Este reparto sale de cómo organiza `restic` su repositorio; **hay que ensayarlo con un bucket vacío antes de confiar en él** (paso R1).

**Retención propuesta:**

```
restic forget --keep-within 35d --keep-within-weekly 3m --keep-within-monthly 18m --keep-within-yearly 7y
```

- Se usa `--keep-within` y no `--keep-daily` porque la documentación de `restic` lo recomienda cuando alguien podría meter copias falsas para empujar a las buenas.
- `forget` y `prune` corren una vez al mes, después de una prueba de restauración **aprobada**. Si la prueba falló, ese mes no se borra nada.
- Consecuencia que el dueño debe aceptar: un cliente eliminado sigue dentro de las copias hasta que venzan.

### 2.1.5 Cómo corre cada noche

`deploy/respaldo/nocturno.sh`, con el `crontab` del usuario `deploy` (no requiere root), a las **08:20 UTC (2:20 a. m. en El Salvador)**. Lleva `flock` para que no corran dos a la vez, y `nice` e `ionice` por los otros proyectos del servidor.

1. Comprobar espacio libre y que existan clave y credenciales.
2. Contar filas por tabla → `conteos-antes.json`. Se cuenta con `count(*)`, no con estimaciones.
3. `pg_dump --format=custom --compress=0` a una carpeta de trabajo con permiso 700. Sin comprimir a propósito: así `restic` reconoce lo repetido; él comprime después.
4. Contar otra vez → `conteos-despues.json`.
5. Listar los archivos **desde la base**: `SELECT name, metadata, updated_at FROM storage.objects WHERE bucket_id = 'audit-files'`. Es una sola consulta y no se corta por página. La función existente `listStorageFiles` no sirve aquí: si una carpeta falla, solo deja una nota y sigue (`common/storage/storage-prefix.util.ts:15`).
6. Bajar lo nuevo o cambiado, comparar tamaño y calcular SHA-256. Un archivo que no baja se reintenta 3 veces y queda en `faltantes`.
7. Quitar del espejo lo que ya no está en Supabase. **Freno:** si el listado trae menos del 80 % de la noche anterior, no se borra nada y se avisa.
8. `restic backup` de volcado, espejo, inventario, conteos y `.env`.
9. Domingos: `restic check --read-data-subset=5%`.
10. Borrar el volcado de trabajo. Escribir `estado.json`: fecha, resultado, tamaños, faltantes e id de la copia.

**Conexiones a la base.** El grupo de Supabase tiene 15 y la API usa 8 (`ecosystem.config.cjs:11-17` y `84`). El respaldo usa una a la vez; no usar `pg_dump -j`.

**El espejo queda sin cifrar en el disco del servidor**, con permiso 700. Otros proyectos corren con el mismo usuario `deploy` y podrían leerlo, igual que hoy pueden leer el `.env`. Es un riesgo que ya existe y que esto amplía (ver D6).

### 2.1.6 Avisos

| Falla | Cómo se entera el dueño |
|---|---|
| El respaldo termina con error o con archivos faltantes | Correo por Resend desde el propio script. Solo fecha, paso y código; sin nombres de clientes ni archivos |
| El respaldo no corrió | Segunda tarea a las 14:00 UTC: si `estado.json` tiene más de 26 horas, correo |
| El servidor está apagado o Resend falla | Vigilante externo que avisa si **no** recibe la señal diaria. Requiere una cuenta (D4) |
| Nadie mira los correos | `deploy/comprobar.sh` muestra la edad del último respaldo y falla si pasa de 26 horas |

También un correo mensual con el resultado de la prueba, **aunque salga bien**: un silencio no se debe leer como «todo bien».

### 2.1.7 Prueba mensual de restauración, sin tocar producción

`deploy/respaldo/probar-restauracion.sh`, primer domingo del mes, 09:30 UTC.

1. Bajar la última copia **desde el destino externo**, no desde el espejo, a una carpeta temporal.
2. Levantar un contenedor desechable `auditmind-prueba-restauracion` con Postgres 17 **y pgvector**, publicado solo en `127.0.0.1:55439`. `postgres:17` a secas no sirve: `rag_chunks` usa el tipo `vector` (`rag_pipeline.py:174`).
3. Crear antes lo que el volcado no trae: roles `anon`, `authenticated`, `service_role` y los que pida `auth`, y la extensión `vector`. Luego `pg_restore --no-owner --no-privileges`.
4. Errores de `pg_restore`: se comparan con `deploy/respaldo/errores-esperados.txt`. Uno nuevo hace fallar la prueba. La lista se llena en el primer ensayo, revisada por Opus.
5. Conteos: cada tabla debe quedar entre el conteo de antes y el de después. Una tabla ausente falla.
6. **Clave de firma:** con la `ENCRYPTION_KEY` del `.env` **recuperado**, descifrar una clave de firma de la base recuperada. Responde sí o no; nunca la imprime.
7. **Expediente:** elegir 3 encargos al azar y 1 fijo, comprobar que todos sus archivos estén y que su SHA-256 coincida. Con uno, generar el ZIP (§2.1.8), abrirlo y verificar firma y huellas.
8. Borrar contenedor y carpeta, también si algo falla. Registrar tiempos y mandar el correo.

Seguro obligatorio: los scripts de prueba y de extracción se niegan a correr si el host de la base no es `127.0.0.1` o el puerto no es `55439`.

**Una vez al año**, el dueño hace el ensayo completo **con la clave de su gestor de contraseñas y en otra máquina**. Es lo único que demuestra que la clave guardada sirve.

### 2.1.8 Cómo se recupera

**Un expediente.** Producción sigue funcionando.

1. Levantar la base recuperada en el contenedor (pasos 1 a 3).
2. `apps/api/scripts/encargo-desde-respaldo.ts --encargo <id> --archivos <carpeta>`. Usa los mismos servicios de exportación, con los archivos leídos de la carpeta. Sale un ZIP v2 firmado.
3. Subirlo en pantalla con «Restaurar backup». Si pasa de 50 MB, con `apps/api/scripts/restaurar-encargo.ts` en el servidor, que por defecto solo simula y exige `--aplicar`.

**Un archivo suelto:** restaurarlo desde `restic` y volver a subirlo a su ruta.

**Todo (se perdió el proyecto de Supabase):** proyecto nuevo; extensión `vector`; cargar `public`; cargar **solo los datos** de `auth.users` y `auth.identities`, porque Supabase administra ese esquema; crear el bucket privado; subir los archivos según el inventario; poner el `.env` con las direcciones y claves nuevas; **recompilar la web**, porque sus variables públicas quedan dentro de la compilación. Las direcciones guardadas en los datos llevan el dominio del proyecto viejo: hay que reemplazarlas con un script que primero cuente.

| Qué se pierde | Cuánto trabajo se pierde | Tiempo estimado |
|---|---|---|
| Un archivo | Hasta 24 h | 30 min |
| Un expediente | Hasta 24 h | 1 a 2 h |
| La base completa en el mismo proyecto | Hasta 24 h, o desde el volcado previo al SQL | 2 a 4 h |
| Supabase completo | Hasta 24 h | 1 día hábil |

**Son estimaciones, no mediciones.** La primera prueba pone los números reales.

### 2.1.9 Pasos

Ninguno cambia `schema.prisma` ni requiere SQL.

| # | Qué y dónde | Prueba y cómo se sabe que quedó | Modelo |
|---|---|---|---|
| R0 | **Dueño:** destino, bucket, credencial limitada a ese bucket, clave guardada en dos lugares | Las credenciales existen en el servidor; nunca pasan por el chat | Dueño |
| R1 | `deploy/respaldo/instalar.sh` (versión fija de `restic`, carpetas, permisos) y ensayo del candado | En un bucket de prueba: copiar, agregar, `forget`, `prune` y `check` funcionan. Borrar a mano un objeto de `data/` responde 409 | Opus |
| R2 | `deploy/respaldo/espejo-archivos.js` con `inventario.js` | `node --test` con un cliente falso: nuevo, cambiado, borrado, caída a la mitad, listado recortado. Con el 79 % no borra; con el 80 % sí | Sonnet |
| R3 | `deploy/respaldo/nocturno.sh`; `respaldo-bd.sh` pasa a ser el volcado que ambos usan | Forzar un fallo en cada paso: sale con error, avisa y no deja el volcado sin cifrar. Dos corridas seguidas: la segunda sube muy poco | Sonnet |
| R4 | `deploy/respaldo/avisar.sh`, `vigilar.sh` y línea de edad en `comprobar.sh` | `estado.json` con fecha vieja → llega el correo. El texto no trae datos de clientes | Haiku |
| R5 | `deploy/respaldo/probar-restauracion.sh`, `errores-esperados.txt` y el primer ensayo real | Termina en «APROBADA». Alterar un byte de un archivo, quitar una tabla o usar otra `ENCRYPTION_KEY` la hacen fallar | Opus |
| R6 | `encargo-desde-respaldo.ts` y `restaurar-encargo.ts`. **Después de 2.9 y 2.11** | Un encargo demo recuperado en la base de pruebas coincide fila por fila y archivo por archivo | Opus diseña la prueba, Sonnet construye |
| R7 | `docs/guia-recuperacion.md` y activar el `crontab` | Otra persona recupera un archivo siguiendo solo la guía. Siete noches seguidas en verde | Haiku |

---

## 3. Punto 2.2 · Despliegue por versiones

### 3.1 Qué hay hoy

`deploy/deploy.sh` trabaja sobre la misma carpeta que está corriendo:

| Línea | Qué hace | Qué puede pasar |
|---|---|---|
| 36 | `git reset --hard origin/main` | Cambia el código vivo; no queda la versión anterior |
| 39 | `npm install` | Cambia las dependencias de lo que corre; puede instalar versiones distintas a las del CI, que usa `npm ci` |
| 63 | Actualiza el entorno de Python en uso | Igual |
| 70 | Compila la API encima de la actual | Si PM2 la reinicia por memoria (tope de 1 GB), arranca con código nuevo **aunque falte su SQL** |
| 74 | `rm -rf apps/web/.next` | **La web queda en 500 hasta terminar de compilar; si falla, se queda así** |
| 101 | `pm2 reload` de todo | En modo `fork`, el que usa PM2 cuando no se declara otro, detiene y arranca: hay segundos sin servicio |
| 108 | `comprobar.sh` (tanda 2) | Detecta el problema, pero ya está en producción y no vuelve atrás |

El SQL pendiente solo depende de que alguien lea la guía.

### 3.2 Diseño

```
/home/deploy/auditmind/                 carpeta de hoy. NO se toca: .env, .git y la versión actual ya compilada
/home/deploy/auditmind-releases/
    20270110-0230-ab12cd3/              una carpeta por versión, completa
/home/deploy/auditmind-current          enlace a la versión activa
/home/deploy/auditmind-shared/
    venvs/<huella>/                     entorno de Python, compartido mientras no cambien sus dependencias
    registros/                          registros de despliegue
```

El `.env` **sigue en `/home/deploy/auditmind/.env`**. Lo leen `ecosystem.config.cjs:7`, `deploy/conexion-bd.sh:3` y los dos scripts de la clave interna.

#### Pasos de `deploy/desplegar.sh <commit>`

Todo va dentro de una función `main` para que el archivo no cambie mientras corre. `flock` evita dos despliegues a la vez y evita coincidir con el respaldo.

1. **Requisitos.** No root; commit existente en `origin/main`; 15 GB libres; respaldo de menos de 26 h o un volcado en ese momento.
2. **Carpeta nueva** con `git archive <commit> | tar -x`. Sin tocar el repositorio ni la versión activa.
3. **Dependencias:** `npm ci`, `prisma generate` y entorno de Python. La huella sale de `requirements.txt`, `constraints.txt` y la versión de Python; si no cambió, se reutiliza.
4. **Compilar** API y web dentro de la carpeta nueva, con `nice`. Si falla aquí, **producción no se enteró**.
5. **Archivos estáticos de la versión anterior:** `cp -rn` de su `.next/static` a la nueva. Evita errores a quien tenía la pantalla abierta durante el cambio.
6. **Freno por SQL pendiente** (§3.3). Se puede correr solo, antes, con `--solo-revisar`.
7. **Candidata:** los tres servicios nuevos en puertos aparte (web 3018, API 4013, IA 8013), con nombres `auditmind-cand-web`, `-api` e `-ai`, y `comprobar.sh` contra ellos. El script ya acepta otras direcciones (`comprobar.sh:7-8`).
8. **Cambio del enlace**, atómico: `ln -s "$NUEVA" "$ENLACE.tmp" && mv -T "$ENLACE.tmp" "$ENLACE"`.
9. **Reiniciar uno por uno**, IA → API → web, esperando a que cada uno responda. Comprobar con `readlink /proc/<pid>/cwd` que corre desde la carpeta nueva.
10. **`comprobar.sh` contra producción.** Si falla: enlace a la versión anterior, reiniciar los tres, comprobar y salir con error.
11. Borrar la candidata, `pm2 save` y conservar las últimas 3 versiones. Nunca se borra la activa ni la anterior.

Un `trap` borra siempre la candidata, aunque el script se corte.

#### La candidata no debe trabajar como producción

- **Tareas programadas.** Hoy `app.module.ts:70` las enciende siempre que `NODE_ENV` es `production`. La candidata mandaría recordatorios y sellaría firmas en paralelo. Cambio necesario: que `SCHEDULED_TASKS_ENABLED=false` **gane** sobre `NODE_ENV`.
- **Conexiones.** `connection_limit=2` para la candidata: 8 + 2 deja margen dentro de las 15.
- **IA.** Un solo trabajador. Al arrancar ejecuta `CREATE … IF NOT EXISTS` sobre las tablas de normas (`apps/ai-service/main.py:35`). No borra nada, pero **la candidata sí toca la base real**.
- **API:** su `AI_SERVICE_URL` debe apuntar al puerto 8013.

#### Sin segundos de corte: un cambio único en nginx

Sin tocar nginx, el reinicio deja unos segundos de 502 por servicio. Es mucho menos que hoy, pero no es cero. Para quitarlo, la candidata queda como reserva durante el cambio:

```nginx
upstream auditmind_web { server 127.0.0.1:3008 max_fails=0; server 127.0.0.1:3018 backup; }
upstream auditmind_api { server 127.0.0.1:4003 max_fails=0; server 127.0.0.1:4013 backup; }
# en cada location:  proxy_pass http://auditmind_web;  (o http://auditmind_api/api/;)
#                    proxy_next_upstream error;  proxy_next_upstream_tries 2;
```

- Es **un solo cambio**, como root y con `nginx -t`; después ningún despliegue toca nginx. Solo afecta el archivo de este dominio. Los nombres llevan `auditmind_` para no chocar con otros proyectos.
- nginx no repite un `POST` que ya se envió, así que no duplica escrituras. Que sí lo pase a la reserva cuando la conexión se rechaza se deduce de su documentación: **se comprueba en el paso V5**.
- **No usar** `non_idempotent`.
- Partir de la configuración real del servidor, no de la del repositorio: Certbot le agregó bloques.

Peticiones en curso: agregar `kill_timeout: 15000` a la API. Hoy no está declarado y PM2 corta a los 1.6 s por defecto. Las transcripciones y los análisis largos **sí se cortan**: desplegar fuera de horas de trabajo.

#### Convivencia con los otros proyectos

- Solo se usan los nombres `auditmind-*`. **Prohibido** `pm2 kill`, `pm2 update`, `pm2 delete all`, `pm2 restart all` y `pm2 resurrect`.
- PM2 siempre como `deploy`.
- `pm2 save` guarda la lista de **todos** los proyectos. Antes de guardar, el script revisa que ningún proceso ajeno haya cambiado de estado desde que empezó; si cambió, no guarda y avisa.
- Comprobar que 3018, 4013 y 8013 estén libres; si no, salir antes de compilar.

*Descartado:* alternar dos juegos fijos de puertos y cambiar nginx en cada despliegue (exige root cada vez); modo `cluster` de PM2 (la API guarda en memoria qué encargo se está restaurando, `backup/audit-backup-restore.service.ts:36`); contenedores o compilar en GitHub (más piezas y más minutos de Actions).

### 3.3 Freno por SQL pendiente

Dos revisiones, las dos de solo lectura.

**A. Comparar el esquema que espera el código con el de la base.** `apps/api/scripts/comparar-esquema.js` lee del cliente Prisma recién generado las tablas, columnas y valores de enumeraciones, y los busca en `information_schema` y `pg_enum` con `SELECT`. Si falta algo, lo nombra y **bloquea**. Lo que sobra en la base, como las tablas de normas, solo se informa. Es justo la causa del error P2022.

No detecta los SQL que solo cambian datos, índices o permisos. Para eso:

**B. Registro de SQL aplicados.** Tabla `schema_sql_applied`: nombre del archivo, SHA-256, fecha y quién. Es el punto 8.2 del plan, que ya decía «adelantar».

- `deploy/aplicar-sql.sh` inserta el registro **en la misma transacción** que el SQL. Casi todos los archivos ya traen su propio `BEGIN`/`COMMIT` (53 de 57): el paso V3 revisa uno por uno cómo encajar el registro sin partir la transacción. Si no se puede, el registro va justo después y solo si el SQL terminó bien.
- El freno toma los `.sql` que hay en la versión nueva y no están registrados, sin contar `.REVERSA`, `.CONTEO` ni `PASO2`.
- Un SQL opcional se salta con `--sin-aplicar <archivo> "<motivo>"`, que queda en el registro del despliegue.
- Arranque: los archivos ya aplicados se registran una vez como «aplicado antes del registro», **después de comprobar cada uno**. El plan señala dos sin confirmar: `2026-10-firma-mac-huellas.sql` y `2026-11-biblioteca-papel-1-editable.sql`.

**Exige cambio de `schema.prisma` y SQL a mano.** La tabla va en el esquema porque `check_sql_reversals.py` compara contra él. Lleva RLS activo y sin permisos para `anon` ni `authenticated`. **El freno A funciona sin esta tabla**: 2.2 no se detiene por ella.

**Regla para poder volver atrás:** un SQL previo al despliegue solo **agrega**. Quitar o renombrar columnas va en otro SQL, después de que la versión nueva quede estable. Volver de versión no revierte SQL.

### 3.4 Del esquema actual al nuevo

1. Preparar sin efectos: sacar el script con `git show origin/main:deploy/desplegar.sh` a una carpeta aparte. **No** hacer `git reset` ni `git checkout` en `/home/deploy/auditmind`.
2. `desplegar.sh <commit> --solo-candidata`: compila, revisa el SQL y prueba en los puertos aparte. Se puede repetir sin riesgo.
3. Guardar `pm2 jlist` en un archivo con permiso 600 (contiene claves).
4. Respaldo y SQL de la tanda 1.
5. **Cambio único:** con la candidata atendiendo, `pm2 delete auditmind-web auditmind-api auditmind-ai` y arrancarlos desde `auditmind-current`. Se borran y se crean, en lugar de recargarlos, porque no se comprobó que PM2 actualice la carpeta de un proceso que ya existe. Después ya no hace falta: la ruta del enlace no cambia.
6. Comprobar.

**Volver a lo de antes:** como `deploy`, cargar el `.env` en la sesión (`set -a; . /home/deploy/auditmind/.env; set +a`), borrar los tres procesos y `pm2 start /home/deploy/auditmind/ecosystem.config.cjs`. Cargar el `.env` importa: la configuración de `4764640` no declara `AUDIT_BACKUP_SECRET` y dependía de la sesión. Tarda cerca de un minuto porque no recompila.

La carpeta vieja se conserva así hasta tener **tres despliegues buenos** con el método nuevo. Después queda solo como repositorio y lugar del `.env`.

`ecosystem.config.cjs` debe servir en los dos casos: la base es `AUDITMIND_BASE` si existe; si el archivo está dentro de `auditmind-releases`, es `/home/deploy/auditmind-current`; si no, su propia carpeta.

### 3.5 Qué pasa si falla

| Falla en | Qué ve el usuario | Qué hace el script |
|---|---|---|
| Dependencias o compilación | Nada | Borra la carpeta nueva y sale con error |
| SQL pendiente | Nada | Nombra el archivo o la columna y sale |
| Prueba de la candidata | Nada | Muestra el registro, borra la candidata y sale |
| Después del cambio | Unos segundos, o nada con la reserva | Vuelve a la anterior y lo confirma |
| El servidor se reinicia a la mitad | Lo que tarda en arrancar | PM2 levanta lo último guardado; la candidata no está en esa lista |
| La vuelta atrás también falla | Servicio caído | Imprime el comando exacto de §3.4 |

### 3.6 Pasos

| # | Qué y dónde | Prueba y cómo se sabe que quedó | Modelo | ¿Esquema o SQL? |
|---|---|---|---|---|
| V1 | `app.module.ts`: función `tareasProgramadasActivas()`; `SCHEDULED_TASKS_ENABLED=false` gana | Prueba de la tabla completa de combinaciones; producción sin la variable sigue igual | Haiku | No |
| V2 | `ecosystem.config.cjs`: base variable, modo candidata, `kill_timeout`, pasar `SCHEDULED_TASKS_ENABLED` | Prueba que carga el archivo en los tres modos: sin variables da **las mismas** rutas, puertos y nombres de hoy; la web sigue sin recibir claves | Sonnet | No |
| V3 | `apps/api/scripts/comparar-esquema.js` (freno A), revisión de los `BEGIN`/`COMMIT` y cambio de `aplicar-sql.sh` | Prueba con Postgres: base igual pasa; quitar una columna, una tabla o un valor de enumeración la nombra y sale con error | Sonnet | No |
| V4 | `deploy/desplegar.sh` y `deploy/volver.sh [versión]` | Ensayo en carpeta temporal con `pm2`, `npm` y `curl` falsos: fallar en cada paso y revisar a qué apunta el enlace. `bash -n` y `shellcheck` en el CI | Opus | No |
| V5 | nginx con reserva. **Lo aplica el dueño o con su permiso** | `nginx -t`; pedir `/login` y `/api/v1/auth/health` cada 0.2 s durante un reinicio: cero errores. Un `POST` de prueba llega una sola vez | Opus | No |
| V6 | Actualizar lo que usa la ruta vieja: `rotar-clave-interna.sh` (líneas 53-88), `docs/rotacion-clave-interna.md`, `.github/workflows/deploy-vps.yml` y guías. `deploy.sh` avisa y exige `--forzar-metodo-anterior` | `git grep "pm2 reload ecosystem"` no deja usos en la ruta vieja | Haiku | No |
| V7 | Tabla `schema_sql_applied` (freno B) | `check_sql_reversals.py` en verde; aplicar dos veces no duplica; un SQL que falla no queda registrado | Sonnet | **Sí, las dos** |
| V8 | Primer uso con las tandas 1 y 2 | Los registros muestran cero 500 en `/login`. Ensayar la vuelta atrás **a propósito**, en horario tranquilo, y volver a la nueva | Opus acompaña | El SQL de la tanda 1 |

---

## 4. Punto 2.9 · Firmar los archivos del respaldo

### 4.1 Qué hay hoy

- La firma cubre versión, encargo, organización, fecha, autor y la huella de `data.json` (`backup/audit-backup-manifest.ts:15-19`).
- **No cubre:** los archivos, el título ni los conteos. Estos dos últimos se muestran en la previsualización como si fueran confiables (`backup/audit-backup-restore.service.ts:424-429`).
- Ya está hecho y no se rediseña: la firma se comprueba antes de descomprimir los archivos, con topes de tamaño.

**Escenario.** Alguien abre el ZIP, cambia un estado de cuenta dentro de `files/` conservando el nombre y lo devuelve. La firma sale válida, se restaura y el papel muestra el PDF falso. También se puede quitar un archivo sin que se note: la restauración recorre los que vienen, no los que deberían venir.

**Otro caso al restaurar encima.** Las carpetas con el id del encargo conservan su ruta y la subida usa `upsert: false` (`backup/audit-backup-files.service.ts:149`). Si el archivo ya existe, falla con una advertencia y queda el que estaba, **sin comparar si es el mismo**.

### 4.2 Manifiesto v2

```ts
interface AuditBackupManifestV2 {
  v: 2;
  kid: string;                    // qué clave firmó; no revela la clave
  auditId: string; organizationId: string; auditTitulo: string;
  generadoEn: string; generadoPor: string;
  conteoPorModelo: Record<string, number>;
  hashDatos: string;
  archivos: { ruta: string; bytes: number; sha256: string; mime: string }[];   // ordenados por ruta
  contenido: ContenidoRespaldo;   // §5.4
  firma: string;
}
```

- **Firma:** HMAC-SHA256 de `"nova-audit-backup-v2\n" + canonico(manifiesto sin firma)`. `canonico` es JSON con las claves ordenadas en todos los niveles. Así todo queda firmado, incluido lo que se agregue después.
- **`kid`:** primeros 8 caracteres de `HMAC(clave, "nova-audit-backup-kid")`.
- **Tipo de archivo:** hoy todo se restaura como `application/octet-stream` (líneas 111 y 521). Se guarda y se usa el real.

**Al restaurar, antes de crear o borrar una fila:**

1. Firma válida.
2. `data.json` coincide con su huella.
3. El conjunto de archivos del ZIP es **exactamente** el de la lista: ni uno más, ni uno menos, ni repetido.
4. Cada archivo coincide en tamaño y SHA-256, leído uno a uno con los topes actuales.
5. Cada ruta pasa por `isPlainStoragePath`, que ya existe.

Si algo falla, se rechaza completo y se nombra el archivo. La previsualización hace las mismas comprobaciones: hoy no abre los archivos y el usuario se enteraría del problema al confirmar.

**Al subir, si la ruta ya existe:** bajar el actual y comparar huellas. Igual: correcto. Distinto: no sobrescribir; guardar el del respaldo en `restored/<encargo>/<fecha>/…`, apuntar la referencia ahí y avisar.

*Descartado:* firma con certificado, que solo hace falta si un tercero debe verificar sin Nova-AudiTech; y firmar el ZIP completo, que no diría cuál archivo cambió.

### 4.3 Claves y compatibilidad

| Respaldo | Trato |
|---|---|
| v2 | Comprobación completa |
| v1 (los ya descargados) | Se acepta si su firma v1 vale, con aviso: «Este respaldo es anterior al {fecha}. Sus datos están verificados, pero sus {n} archivos no: no podemos asegurar que sean los originales». Exige marcar una casilla y queda en las advertencias; si es encima de otro, también en la bitácora |
| v1 reescrito como v2, o al revés | Se rechaza: el texto firmado empieza distinto |
| v2 abierto con una versión anterior del sistema | Lo rechaza por versión no soportada. Importa si se vuelve atrás: no se daña, solo hay que esperar |

**Claves aceptadas.** Hoy solo se prueba una, `AUDIT_BACKUP_SECRET` o, si falta, `JWT_SECRET` (`backup/audit-backup-restore.service.ts:45`). La configuración que corre hoy (`4764640`) no declara la primera y la de la tanda 2 sí, cuando está en el `.env`. Como `deploy.sh` exporta el `.env` completo, es posible que el proceso ya la tenga. **Si no la tiene, al subir la tanda 2 se rechazarían todos los ZIP descargados antes.** Comando en §7.

Diseño: se firma solo con la clave vigente y se verifica contra una lista corta: `AUDIT_BACKUP_SECRET`, `AUDIT_BACKUP_SECRET_PREVIOUS` y, **solo para v1**, `JWT_SECRET`. En producción, sin `AUDIT_BACKUP_SECRET` la API arranca, pero el respaldo responde «no configurado» en lugar de firmar con otra clave.

### 4.4 Pasos

Sin cambio de esquema ni SQL.

| # | Qué y dónde | Pruebas | Modelo |
|---|---|---|---|
| F1 | `backup/audit-backup-manifest.ts` (v2, `canonico`, lista de claves), tipos y `ecosystem.config.cjs` | Cambiar cada campo por separado invalida la firma; un ZIP v1 **guardado como archivo de prueba** sigue abriendo; ZIP firmado con la clave anterior abre; v2 firmado con `JWT_SECRET` no | Opus |
| F2 | `backup/audit-backup-package.service.ts`, `audit-backup.service.ts` y `audit-backup-files.service.ts`: huellas y tipo | Ida y vuelta con 3 archivos, uno vacío y uno con tilde | Sonnet |
| F3 | `backup/audit-backup-restore.service.ts`: comprobación previa y subida con comparación | Archivo cambiado, quitado, agregado, repetido o con `..`: **cero** llamadas a `create`, `deleteMany` y `upload`. Ruta ocupada con contenido igual y distinto | Opus |
| F4 | `RestoreBackupModal.tsx` y `DestructiveRestoreModal.tsx`: aviso y casilla para v1 | Prueba del modal: v1 exige la casilla; v2 no la muestra | Sonnet |

---

## 5. Punto 2.11 · Respaldo completo, o que diga qué falta

### 5.1 Qué falta hoy

Recorrí las relaciones de `schema.prisma` con un script: 131 modelos, 42 declarados en `AUDIT_SCOPED_MODELS`. Estos 11 cuelgan del encargo y no están:

| Modelo | Contenido | Propuesta |
|---|---|---|
| `EngagementQualityReview` | Revisión de calidad (EQR) | Incluir |
| `AuditReopening` | Reaperturas y su motivo | Incluir, como bitácora |
| `InvestigationReport` | Informe de investigación | Incluir |
| `CaatsAutoRun` | Corridas automáticas de análisis | Incluir |
| `SignatureRequest`, `SignatureEvent`, `SignatureAttachment` | Firmas, su cadena de eventos y adjuntos | Incluir, con regla propia (§5.3) |
| `PbcPortalEvent` | Accesos del cliente al portal | Incluir, como bitácora |
| `SignatureSession`, `PbcPortalSession` | Sesiones temporales | Fuera: son accesos, no expediente |
| `Engagement` | Registro comercial | Fuera a propósito; se declara |

**Archivos.** Faltan `signed-papers/…` y `signature-requests/…` (`backup/audit-backup-files.service.ts:94`). Las entregas del portal (`pbc-requests/…`) ya entran.

**Referencias sueltas.** Hay columnas que guardan un id sin llave foránea, y la restauración solo cambia las que tienen relación (`backup/audit-backup-schema.ts:28-32`). En la copia quedan con el id viejo `AuditProgram.auditId`, `DataFlag.auditId`, `ComplianceAssessment.auditId`, `FieldEvidenceFinding.promotedToPaperId` y `TrialBalance.benfordFindingId`, entre otras. En las tres primeras, la fila copiada sigue señalando al encargo original. Hoy no encontré código de la API que use esas tres tablas fuera del respaldo, así que el efecto actual es bajo.

**Por qué nada lo nota.** `verificarCompletitudModelos()` (`backup/audit-backup-export.service.ts:121-132`):

- Solo mira modelos con un campo llamado `auditId`. No ve `SignatureEvent`, `SignatureAttachment` ni `PbcPortalEvent`.
- Su comentario dice que «falla ruidosamente», pero la única prueba que la usa revisa un solo modelo (`visits/visit-workflow.spec.ts:65`).

**La pantalla.** Muestra un aviso fijo escrito a mano (`apps/web/src/app/dashboard/audits/[id]/page.tsx:192`). No cambia si falta un archivo, no menciona las reaperturas, y descarta las advertencias del servidor: usa `downloadFile`, que no lee cabeceras.

### 5.2 De dónde sale la lista

La lista sigue escrita a mano: el orden y el trato de cada tabla son decisiones. Lo nuevo es que **todo modelo relacionado debe tener una decisión escrita**. Archivo nuevo `backup/audit-backup-registro.ts`:

```ts
/** Cuelgan de un encargo y NO van en el respaldo. El motivo se muestra al usuario. */
export const MODELOS_FUERA: Record<string, string> = {
  engagement: 'Registro comercial del cliente: sobrevive al encargo',
  signatureSession: 'Accesos temporales de firmantes',
  pbcPortalSession: 'Accesos temporales del portal',
};
/** Columnas con el id de otra fila, sin relación en schema.prisma. */
export const REFERENCIAS_SUELTAS: Record<string, { a: string } | 'usuario' | 'no-aplica'>;  // 'dataFlag.auditId': { a: 'audit' }
/** Columnas que guardan rutas o direcciones de archivos. */
export const COLUMNAS_CON_ARCHIVO: Record<string, 'ruta' | 'url' | 'json' | 'no-aplica'>;   // 'workingPaper.preparedPdfPath': 'ruta'
```

Una sola lista de **familias de rutas** en `common/storage/storage-families.ts`. Hoy hay tres que no coinciden: la del respaldo (sin `signed-papers`), `ownerOfPath` y `ownerOfStoredPath`.

**La prueba que lo detecta:** `backup/audit-backup-completitud.spec.ts`. No necesita base y corre en el CI.

1. **Modelos.** Parte de `Audit` y sigue las relaciones hasta no encontrar más: entra todo modelo con llave foránea a uno ya incluido, o con una columna `auditId`, `paperId`, `findingId` o `requestId`. Cada uno debe estar incluido o en `MODELOS_FUERA`. Un nombre que ya no existe también falla.
2. **Referencias.** Toda columna de texto terminada en `Id` o `Ids`, sin relación, en un modelo incluido, debe estar en `REFERENCIAS_SUELTAS`.
3. **Columnas de archivos.** Toda columna terminada en `Path`, `Key`, `Url` o `Urls` debe estar en `COLUMNAS_CON_ARCHIVO`.
4. **Subidas.** Busca `.upload(` en `apps/api/src` y compara archivo y cantidad con una lista. Una subida nueva obliga a declarar su familia.
5. **Orden.** Todo modelo va después de los que referencia, salvo las autorreferencias.

El mensaje debe decir qué hacer: «`NuevaTabla` cuelga de un encargo. Agréguela a `AUDIT_SCOPED_MODELS` o a `MODELOS_FUERA` con su motivo».

**Segunda prueba, con Postgres:** sigue las llaves foráneas **reales** desde `audits` en `pg_constraint` y las compara con el registro. Detecta tablas creadas por SQL que no estén en Prisma.

*Descartado:* armar la lista sola a partir del esquema. Incluiría sesiones y datos comerciales sin que nadie lo decidiera.

### 5.3 Restaurar sin perder nada

**Regla 1 · Conservar los ids cuando están libres.** Lo están en dos casos: al restaurar encima, porque las filas viejas se acaban de borrar, y al recuperar un encargo que ya no existe. Con los mismos ids siguen válidos las firmas, sus códigos, las notificaciones y las rutas. Solo se asignan ids nuevos si el original existe todavía. Antes se consulta que ningún id esté ocupado; si lo está, se usan nuevos. Esto cambia la decisión 2 de `backup/audit-backup.types.ts:277-280`, pensada para copias junto al original.

**Regla 2 · No borrar lo que el respaldo no trae.** Al restaurar encima solo se reemplazan los modelos **presentes como clave** en `data.json`. Los respaldos actuales escriben todas sus claves aunque estén vacías (`backup/audit-backup-export.service.ts:50`), así que «no está» significa «ese respaldo no lo conocía». Esto protege la EQR actual frente a un ZIP viejo.

**Regla 3 · Cada modelo tiene una política:**

| Política | Al restaurar encima | Modelos |
|---|---|---|
| `REEMPLAZAR` | Se borra y se crea desde el respaldo | La mayoría, incluida la EQR |
| `UNIR` | Nunca se pierde lo actual; se agrega lo que falte | `auditRestoreLog`, `auditReopening`, `pbcPortalEvent` |
| `CONSERVAR` | No se toca; solo se crea si no existe | `auditPlanItem`, `signatureRequest`, `signatureEvent`, `signatureAttachment` |

**Regla 4 · Lo que cae en cascada se repone.** Antes de borrar se leen las filas que caerían por cascada y no se reemplazan: eventos del portal y enlaces de **otros** encargos hacia este. Después se vuelven a crear si su fila padre existe. Esas filas también van en la copia previa.

**Regla 5 · Una referencia externa se busca antes de descartarla.** Si apunta a algo fuera del respaldo (plan anual, fuente de datos, papel u hallazgo de otro encargo), se consulta si existe **en la misma organización**. Si existe, se conserva. Hoy se pierde o se omite la fila. El filtro de organización es obligatorio.

**Firmas.** La cadena de eventos y el sello están atados al id de la solicitud (`signatures/signature-crypto.util.ts:71-72` y `signature-event-chain.util.ts:67`). Por eso:

- Con ids conservados: se crean si no existen y siguen verificando, siempre que `ENCRYPTION_KEY` sea la misma.
- Como copia junto al original: **no** se crean solicitudes. Los PDF se guardan en `restored/<encargo>/firmas/…` y se avisa que las firmas válidas están en el original.
- Los secretos (`tokenHash`, `tokenEncrypted` y los del código) no salen en el ZIP. Al recrear, `tokenHash` recibe un valor al azar y una solicitud pendiente entra como revocada.

**Otros arreglos incluidos:** ordenar padres antes que hijos también en `workingPaper` y `finding` (hoy solo `auditFolder`, línea 180); en el texto libre, tomar **todas** las direcciones de archivo, cortar donde termina cada una y no fallar con `%`; al eliminar un encargo, borrar también `signed-papers/<encargo>`.

### 5.4 Decir qué contiene y qué falta

```ts
interface ContenidoRespaldo {
  completo: boolean;                                  // false si hay un solo faltante
  archivos: { incluidos: number; bytes: number };
  faltantes: { ruta: string; motivo: 'NO_EXISTE' | 'ERROR_DESCARGA'; usadoEn: string }[];
  ajenos: { ruta: string; usadoEn: string }[];        // apuntan a otro encargo: no se incluyen, pero se dice
  sinReferencia: string[];                            // están en las carpetas del encargo y nadie los menciona: SÍ se incluyen
  fuera: { modelo: string; motivo: string; filas: number }[];
  restaurableEnPantalla: boolean;                     // false si el ZIP pasa de 50 MB
}
```

- Va firmado en el manifiesto, y un `LEEME.txt` en la raíz lo explica en español. Ese texto es solo informativo.
- **Lista real de archivos:** lo que mencionan los datos **más** lo que hay en las carpetas del encargo. Para no hacer cientos de llamadas se consulta `storage.objects`, filtrando por las carpetas de los ids del encargo. Si la cuenta no tiene permiso, se usa el listado por carpetas y un error de listado **marca el respaldo como incompleto**.
- **Antes de descargar:** `GET /audits/:id/backup/contenido` (rol CAE, sin bajar archivos) y una ventana en lugar del aviso fijo: «142 papeles, 310 archivos, 12 entregas del cliente, 4 documentos firmados. Falta 1 archivo: …».
- **Si falta algo:** se puede descargar, pero el nombre termina en `_INCOMPLETO.zip` y la pantalla lo dice. No se usa «completo» como promesa general; se informa lo comprobado.
- **Cabecera:** solo `X-AuditMind-Faltantes: <número>`. El detalle va en el ZIP.
- **Copia previa a una restauración:** hoy sigue aunque falten archivos (`backup/audit-backup-restore.service.ts:449`). Con `ERROR_DESCARGA` se detiene sin tocar nada. Con `NO_EXISTE`, que ya faltaba antes, sigue y avisa.

**Tamaño.** Bajar no tiene tope y subir admite 50 MB. No se sube el límite: el ZIP se procesa en memoria y PM2 reinicia la API al pasar de 1 GB. Los grandes se restauran con el script de R6. Armar el ZIP en segundo plano queda fuera de este punto.

### 5.5 Pasos

Sin cambio de esquema ni SQL.

| # | Qué y dónde | Pruebas y cómo se sabe que quedó | Modelo |
|---|---|---|---|
| C1 | `audit-backup-registro.ts`, `storage-families.ts` y `audit-backup-completitud.spec.ts` | Con la lista de hoy la prueba **falla y nombra los 11 modelos**. Agregar un modelo falso a una copia de los metadatos la hace fallar | Sonnet |
| C2 | Exportar: modelos nuevos, familias de archivos, direcciones en texto, secretos de firma fuera | Encargo con PDF firmado, solicitud de firma, EQR y reapertura: todo aparece. Texto con `%` no falla. El ZIP no contiene `tokenHash` | Sonnet |
| C3 | Restaurar: reglas 1 a 5 y firmas | Con Postgres real: (a) encima con ZIP v2, contenido idéntico; (b) encima con **ZIP v1**, la EQR, las reaperturas, la bitácora y la línea del Plan Anual siguen; (c) recuperar un encargo borrado, la firma verifica; (d) copia junto al original, ninguna fila apunta al original; (e) enlaces desde otro encargo siguen | **Opus** |
| C4 | `ContenidoRespaldo`, ruta `/contenido`, `LEEME.txt`, cabecera corta y copia previa estricta | Archivo inexistente → `completo: false` y nombre `_INCOMPLETO`. Otra organización recibe 403. Cabecera de menos de 200 bytes con 500 faltantes | Sonnet |
| C5 | Pantalla: ventana de contenido en lugar del aviso fijo | Prueba del componente con completo, incompleto y mayor de 50 MB | Sonnet |
| C6 | `audit-delete.service.ts` borra `signed-papers/<encargo>`; actualizar `docs/backup-restauracion-encargos.md` | Prueba de prefijos borrados | Haiku |

**Cuidado en C2 y C3:** `AUDIT_SCOPED_MODELS` también decide qué se borra en `eliminarDatosExistentes`, que usa «eliminar encargo completo». Las políticas `UNIR` y `CONSERVAR` aplican **solo** al restaurar encima. C2 y C3 deben subir en el mismo despliegue: exportar tablas nuevas sin las reglas de C3 produce la pérdida de la EQR descrita en §0.

La prueba de C3 compara **contenido**, no solo cantidades: la verificación original comparó conteos.

---

## 6. Riesgos y decisiones del dueño

### Riesgos

| Riesgo | Cómo se reduce |
|---|---|
| Se pierde la clave del respaldo: todas las copias quedan inservibles | Dos lugares fuera del servidor y ensayo anual con la clave guardada |
| El candado del destino estorba a `restic` | Ensayo R1 en un bucket vacío antes de usarlo |
| El volcado consume la salida gratuita de Supabase | Sin `rag_chunks` a diario; medir tamaños antes (§7) |
| La primera restauración muestra errores por los esquemas propios de Supabase | R5 la hace Opus; hasta que apruebe, **no decir que hay respaldo recuperable** |
| La candidata usa la base real | Sin tareas programadas, 2 conexiones y comprobaciones que solo leen |
| `pm2 save` guarda un mal estado de otro proyecto | Comparar antes y después; no guardar si cambió |
| Conservar ids choca con filas huérfanas | Revisión previa de ids ocupados; si hay, se usan nuevos |
| Restaurar sigue sin ser una sola transacción (OPS-02) | Fuera de estos cuatro puntos. Siguen la copia previa y el candado por encargo |
| Los respaldos conservan datos de clientes eliminados | Retención definida y escrita; ver D5 |

### Decisiones

| # | Pregunta | Recomendación |
|---|---|---|
| D1 | ¿Dónde se guardan las copias? Implica abrir una cuenta y poner una tarjeta | **Cloudflare R2**, en una cuenta distinta de Supabase y Hostinger. Con pocos GB puede costar $0 |
| D2 | ¿Además se pasa a Supabase Pro (cerca de $25 al mes, según la nota del repositorio; confirmar)? | **Sí, cuando haya clientes que pagan.** Agrega recuperación rápida de la base; no sustituye la copia externa |
| D3 | ¿Cuánto se conserva? | 35 días completos, 3 meses semanal, 18 meses mensual y 7 años anual. Confirmar los 7 años con el abogado |
| D4 | ¿Vigilante externo que avise si el servidor se apaga? Requiere otra cuenta | **Sí.** Es lo único que avisa cuando el servidor no puede |
| D5 | Cliente eliminado: ¿se acepta que siga en las copias hasta que venzan? Datos fuera del país: ¿lo permiten los contratos? | Aceptarlo y escribirlo en la política. Agregar el destino a la lista de proveedores de `docs/privacidad-firma-pendientes-abogado.md` |
| D6 | ¿Se acepta el espejo sin cifrar en un servidor compartido con otros proyectos? | Aceptarlo por ahora, con permiso 700. A mediano plazo, un usuario del sistema solo para Nova-AudiTech |
| D7 | ¿Se usa el despliegue nuevo para subir las tandas 1 y 2? | **Sí.** La versión actual queda intacta para volver |
| D8 | ¿Se autoriza el cambio único en nginx, como root? | **Sí, después** del primer despliegue bueno. Sin él hay segundos de corte, no minutos |
| D9 | ¿Se adelanta la tabla de SQL aplicados? Cambia el esquema | **Sí**, pero sin frenar 2.2 por ella |
| D10 | ¿Hasta cuándo se aceptan respaldos viejos, sin archivos verificados? | Sin fecha límite, con aviso y casilla. Son la única copia de esos encargos |
| D11 | Al eliminar un encargo hoy se borra también su línea del Plan Anual. ¿Se conserva, solo desvinculada? | **Conservarla.** El plan aprobado no debería cambiar por eliminar el encargo. Hasta decidirlo, no se toca |

---

## 7. Por verificar en el servidor y en la base

Todos son de solo lectura. Ninguno imprime claves. Se entra como root; PM2 siempre con `su - deploy`.

| Dato | Comando |
|---|---|
| ¿El proceso de la API tiene `AUDIT_BACKUP_SECRET`? (1 = sí) **Antes de subir la tanda 2** | `P=$(su - deploy -c "pm2 pid auditmind-api"); tr '\0' '\n' < /proc/$P/environ \| grep -c '^AUDIT_BACKUP_SECRET=.'` |
| ¿Está en el `.env`? | `grep -c '^AUDIT_BACKUP_SECRET=.' /home/deploy/auditmind/.env` |
| Modo, carpeta y script de cada proceso | `su - deploy -c "pm2 describe auditmind-web" \| grep -E 'exec mode\|exec cwd\|script path'` |
| Puertos libres (no debe salir nada) | `ss -ltn \| grep -E ':(3018\|4013\|8013\|55439) '` |
| Espacio y memoria | `df -h /home; free -g` |
| Tamaño de una versión | `du -sh /home/deploy/auditmind/node_modules /home/deploy/auditmind/apps/web/.next /home/deploy/auditmind/apps/ai-service/venv` |
| ¿`deploy` usa Docker? | `su - deploy -c "docker ps --format '{{.Names}}'"` |
| Tareas programadas existentes | `su - deploy -c "crontab -l"` |
| Zona horaria. Las horas de la API suponen UTC (`findings-overdue.scheduler.ts:18`) | `timedatectl` |
| Archivos sin versionar que la app pueda necesitar | `su - deploy -c "cd /home/deploy/auditmind && git status --short --ignored" \| grep -v node_modules` |
| Otros `.env` (solo nombres) | `find /home/deploy/auditmind -maxdepth 3 -name '.env*' -not -path '*/node_modules/*'` |
| nginx real de este dominio | `nginx -T 2>/dev/null \| grep -n -A45 'server_name auditoria.ianovatechsystems.com'` |
| Versión activa | `su - deploy -c "cd /home/deploy/auditmind && git log -1 --format='%h %cd'"` |

En la base, desde el editor SQL de Supabase:

```sql
-- Tamaño total y de las tablas más grandes
SELECT pg_size_pretty(pg_database_size(current_database()));
SELECT relname, pg_size_pretty(pg_total_relation_size(relid)) FROM pg_statio_user_tables ORDER BY pg_total_relation_size(relid) DESC LIMIT 10;
-- Archivos: cantidad y peso
SELECT count(*), pg_size_pretty(sum((metadata->>'size')::bigint)) FROM storage.objects WHERE bucket_id = 'audit-files';
-- Extensiones y en qué esquema están (para la prueba de restauración)
SELECT e.extname, e.extversion, n.nspname FROM pg_extension e JOIN pg_namespace n ON n.oid = e.extnamespace;
-- ¿El usuario de la aplicación puede leer la lista de archivos? (cambiar el nombre si no es «postgres»)
SELECT has_schema_privilege('postgres', 'storage', 'USAGE'), has_table_privilege('postgres', 'storage.objects', 'SELECT');
```

El plan y la salida de datos del mes se ven en el panel de Supabase → Organization → Usage y Billing.

---

## 8. Qué se comprobó y qué no

**Comprobado leyendo el código o con scripts cortos, sin base ni red:** las referencias `archivo:línea`; los modelos fuera del respaldo; las rutas `signed-papers`, el texto con `%` y el tamaño de la cabecera, estos tres con una copia de la función; que el cliente Prisma 5.22 generado trae tablas y enumeraciones, lo que necesita el freno A.

**Consultado en documentación oficial el 2027-01-01:** candado y precios de Cloudflare R2, copias de Supabase, `forget` de `restic` y `proxy_next_upstream` de nginx.

**No comprobado:**

- Nada del servidor ni de la base: plan, tamaños, procesos, nginx y permisos.
- Que PM2 conserve la ruta del enlace al reiniciar. Se ensaya en V4 con un proceso de prueba.
- Que `restic` y el candado convivan con el reparto de prefijos propuesto.
- Que el volcado de `public` y `auth` se restaure en un Postgres normal. Nunca se ha hecho.
- Los tiempos de recuperación y el espacio por versión.
- Los efectos descritos de restaurar encima salen de leer el código y el esquema; no se ejecutaron.
