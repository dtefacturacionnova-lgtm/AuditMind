# Requerimientos de información al cliente — propuesta

> Estado: **PROPUESTA. La fase 0 (archivos reales en el portal PBC) está CONSTRUIDA y revisada el 2026-11-30, pendiente de aplicar su SQL (`infrastructure/db-migrations/2026-11-pbc-archivos.sql`) y de desplegar; el resto no se ha construido.** Fecha: 2026-11-30. Redactada sobre el código real de PBC, Confirmaciones y Firma por enlace (rutas citadas en cada hallazgo).
> Alcance: pedir información y documentos al cliente durante el encargo, por un canal seguro, con todo registrado en el sistema y en el expediente.
> Quién decide: el socio o gerente de auditoría (alcance y orden de fases, §9). La parte técnica de seguridad (§6) conviene que la revise un modelo fuerte antes de construir.

---

## 1. Resumen

**Qué tenemos.** Nova-AudiTech ya tiene dos canales con el cliente que funcionan:

- **Portal PBC** (`/portal`): el equipo crea una solicitud, el cliente entra con un enlace y un código de 6 dígitos al correo, conversa y entrega.
- **Confirmaciones externas + firma por enlace** (`/firmar`): el confirmante verifica su correo, lee el documento, adjunta soportes y firma; el sistema deja constancia sellada.

**Qué falta para decir «pedimos información al cliente y todo queda documentado».** La revisión del código encontró cinco brechas, la primera de ellas crítica:

| # | Brecha | Gravedad |
|---|---|---|
| G1 | **El portal PBC no sube archivos.** Guarda solo el *nombre* (o una URL escrita a mano) de lo que el cliente «adjunta». El equipo ve el nombre en «Archivos recibidos», pero el archivo nunca llegó al sistema. | **Crítica** |
| G2 | **Nadie avisa a nadie.** Crear una solicitud o escribir en ella no manda correo al cliente; que el cliente escriba o entregue no avisa al equipo. Todo depende de copiar y pegar el enlace y de abrir la pantalla para ver si hay novedades. | Alta |
| G3 | **Una solicitud es un solo pedido.** No hay lista de requerimientos con varios ítems, estado por ítem, plantillas por tipo de auditoría ni importación desde Excel. | Alta |
| G4 | **No hay constancia ni bitácora firme.** Los mensajes y entregas no llevan huella ni cadena; no hay «leído por» ni documento de cierre sellado. La firma sí lo tiene. | Media |
| G5 | **Dos mundos separados.** El cliente recibe un enlace por cada solicitud PBC y otro por cada confirmación o firma, sin una vista única de lo que le falta. Un solo correo por solicitud, sin contactos alternos. | Media |

**La propuesta**, en una línea: convertir PBC en un módulo de **Requerimientos de información** con paquetes de ítems, subida real de archivos con antivirus y huella, avisos y recordatorios automáticos, bitácora encadenada y constancia sellada, reutilizando casi todo lo que ya construimos para la firma.

**Recomendación de orden:** F0 (archivos reales) **ya, aparte del resto**: es un defecto de lo que hoy está en producción, no una función nueva. Luego F1 (avisos), F2 (paquetes) y F3 (bitácora y constancia). F4 y F5 son opcionales (§9).

---

## 2. Lo que ya existe (verificado en el código)

| Pieza | Dónde | Qué da hoy | Se reutiliza para |
|---|---|---|---|
| Solicitud PBC y conversación | `apps/api/src/pbc/pbc.service.ts`, modelos `PbcRequest`, `PbcMessage` | Crear, listar por auditoría, mensajes del equipo, aceptar o rechazar, enlace regenerable | Base de los ítems |
| Acceso del cliente: enlace + código por correo | `pbc-portal.service.ts`, `docs/portal-pbc-codigo-por-correo.md` | Token en el fragmento (no viaja a logs), código HMAC de 6 dígitos, 5 intentos, bloqueo por hora, sesión de 30 min, bitácora simple de accesos | Se conserva tal cual; se amplía a contactos (F4) |
| Subida segura de archivos | `signatures/signature-attachments.service.ts`, `clamav.service.ts` | Tipo real por bytes, tope de megapíxeles, antivirus ClamAV, bucket privado `audit-files`, huella SHA-256, límites 5 archivos / 10 MB | **F0**: misma tubería para el portal PBC |
| Bitácora encadenada | `signatures/signature-event-chain.util.ts`, `signature-events.service.ts` | Cada evento enlaza con el hash del anterior: un cambio posterior se nota | **F3** |
| Sellado de evidencia | `signature-sealing.service.ts`, `organization-seal.service.ts` | PDF final con hoja de evidencia, sello de la organización y sello de tiempo RFC 3161 | **F3**: constancia de entrega |
| Recordatorios y vencimientos programados | `signatures/signature-scheduler.ts` | Crons por hora para vencer, recordar y purgar | **F1** |
| Correo transaccional con la marca | `email/email.service.ts` | Envío con plantilla Nova-AudiTech | **F1** |
| Notificaciones en la app | modelo `Notification` | Campana por usuario, `entityType`/`entityId` | **F1** |
| Vínculo con el papel de trabajo | modelo `PbcPaperLink` | Una solicitud puede cerrar un papel o una fila de matriz | **F3**: archivar en el expediente |
| Aislamiento por organización | `assertInOrg`, RLS, URLs firmadas por interceptor | Regla del 2026-10-18 | Todo lo nuevo debe cumplirla |

---

## 3. Hallazgos de la revisión, con evidencia

**G1 — Los archivos del portal no se suben (crítico).**
`apps/web/src/app/portal/page.tsx`, función `handleLocalFile`, guarda `file.name` en un arreglo de textos y no llama a ningún endpoint de subida. `SubmitPortalDto.fileUrls` y `AddPortalMessageDto.attachmentUrls` (`pbc/dto/create-pbc-request.dto.ts`) son `string[]` de hasta 500 caracteres, descritos como «file names or URLs». No hay ruta de subida en `pbc-portal.controller.ts`. Efectos:

- El cliente cree que entregó; el equipo recibe un nombre de archivo sin contenido.
- Lo que el cliente escribe como «URL» llega al equipo como texto libre: quien lo abra va a un sitio que eligió un tercero (riesgo de enlace malicioso). El DTO solo impide direcciones internas del almacenamiento.
- La evidencia de auditoría (NIA 500) no está en el sistema: la entrega real ocurre por fuera (correo, WhatsApp), que es justo lo que este módulo debe evitar.

La firma sí lo resolvió: el confirmante sube soportes y salen «aceptados» tras el antivirus (visto en la prueba real del 2026-11-30).

**G2 — Sin avisos.** `PbcService.create` y `addAuditorMessage` no envían correo; `PbcPortalService.addMessage` y `submit` no notifican al equipo. El único correo del portal es el código y el aviso de bloqueo. El vencimiento depende de `markOverdue`, un endpoint manual (`pbc.controller.ts`), sin tarea programada.

**G3 — Un pedido por solicitud.** El modelo `PbcRequest` tiene un título, una descripción y una fecha. Un cliente al que se le piden 40 documentos recibe 40 enlaces o una sola descripción larga sin estado por documento.

**G4 — Sin constancia firme.** `PbcMessage` no tiene huella ni encadenamiento; los eventos del portal (`PbcPortalEvent`) registran solo accesos. No hay «leído por», ni documento sellado de lo entregado y cuándo.

**G5 — Dos mundos.** PBC y Confirmaciones tienen módulos, portales y enlaces distintos. `requestedToEmail` es un solo correo por solicitud.

**No verificado (a revisar al construir):** límites de tamaño de carga en nginx del VPS para archivos de hasta 10 MB; consumo de almacenamiento por organización frente a los planes (`docs/suscripciones-y-planes-propuesta.md`); cuánto del ClamAV actual aguanta carga mayor.

---

## 4. Propuesta funcional

### 4.1 Conceptos

```
Requerimiento (paquete)  ─ una auditoría, un cliente, una fecha de entrega general, un enlace de acceso
   └─ Ítem                ─ un pedido concreto: título, descripción, prioridad, fecha límite, estado
        ├─ Entregas       ─ archivos subidos por el cliente (huella, antivirus, quién y cuándo)
        ├─ Hilo           ─ preguntas y respuestas de ese ítem (leído por)
        └─ Revisión       ─ aceptado / rechazado con motivo, por quién, cuándo
   └─ Bitácora            ─ cadena de eventos del paquete (encadenada)
   └─ Constancia          ─ PDF sellado: qué se pidió, qué se entregó, cuándo y con qué huella
```

Compatibilidad: una solicitud PBC actual **es un ítem dentro de un paquete de uno**. Nada de lo existente se pierde y los enlaces entregados siguen funcionando.

### 4.2 Lo que ve el equipo auditor

- **Crear un paquete** desde la auditoría: elegir una **plantilla** por tipo de auditoría (financiera, fiscal, PLD, interna) o importar un Excel (título, descripción, fecha, prioridad por fila) o ir agregando ítems.
- **Tablero del paquete:** ítems con estado (pendiente, entregado, en revisión, aceptado, rechazado, vencido), avance en %, qué vence esta semana y qué está atrasado.
- **Revisar cada entrega:** ver o descargar el archivo (URL firmada), aceptar o rechazar con motivo; el rechazo vuelve al cliente como ítem pendiente.
- **Hilo por ítem** y un hilo general. Aviso en la campana y por correo cuando el cliente responde o entrega.
- **«Archivar en el expediente»:** la entrega aceptada se vincula como evidencia a un papel de trabajo (con `PbcPaperLink`, ya existe) y la constancia queda en el expediente.
- **Vista «Todo lo pendiente del cliente»** (F4): PBC, confirmaciones y firmas de un mismo cliente en una sola pantalla.

### 4.3 Lo que ve el cliente

- **Un solo enlace por paquete** y un código por correo (igual que hoy).
- **Lista de lo que se le pide**, con casillas de estado, fecha límite por ítem y botón «Subir archivo» en cada uno. Arrastrar y soltar; varios archivos.
- Cada archivo muestra su estado: «Revisando seguridad», «Recibido», «Aceptado», «Rechazado: motivo».
- **Conversación** por ítem, con la fecha y quién escribió.
- Un botón **«Terminé este paquete»** que avisa al equipo y genera la **constancia de entrega** descargable.
- Aviso claro de que el canal es privado y de qué se guarda (IP, fecha, huella), igual que en la firma.

### 4.4 Avisos y recordatorios (F1)

| Evento | Quién recibe | Canal |
|---|---|---|
| Paquete creado / ítem nuevo | Cliente | Correo con el enlace (el equipo decide si se envía) |
| El equipo responde o rechaza | Cliente | Correo (sin contenido sensible, solo «tienes una respuesta») |
| El cliente escribe o entrega | Equipo (quien creó el paquete y el gerente) | Campana + correo |
| 7, 3 y 0 días antes del vencimiento, y 3 días después | Cliente; el equipo ve el atraso | Correo; cuando venza, el ítem pasa solo a «vencido» |
| Acceso bloqueado por códigos incorrectos (ya existe) | Quien creó el paquete | Correo |

Los textos de los correos no llevan el contenido del mensaje ni nombres de archivos: solo avisan que hay novedad y llevan al portal.

---

## 5. Cómo queda «todo documentado»

1. **Archivos reales en el almacenamiento privado**, con huella SHA-256 y resultado del antivirus guardados junto al registro.
2. **Bitácora encadenada** de todo lo que pasa en el paquete (código enviado, ingreso, archivo subido, mensaje, aceptado, rechazado, vencido), con IP, navegador y hora. Se reutiliza la cadena de la firma: cualquier alteración posterior se nota.
3. **Constancia de entrega sellada** (misma tubería de sellado de la firma): lista de ítems, archivos con su huella, quién y cuándo, y estado final. Sello de la organización y sello de tiempo de un tercero.
4. **Conversación exportable** como PDF a un papel de trabajo del expediente.
5. **Retención:** los archivos y la bitácora siguen el plazo de conservación del encargo; nada se borra mientras el encargo esté abierto. Política de conservación por definir (§9).

Base normativa que sustenta esto (a validar con el criterio profesional del despacho, no es asesoría legal): NIA 230 (documentación de auditoría), NIA 500 (la información de la entidad usada como evidencia debe ser fiable y su procedencia documentada), NIA 505 (confirmaciones, ya cubierta), NIA 580 (declaraciones escritas de la dirección: pedirlas por este canal es un uso natural) y NIGC 1 (confidencialidad y seguridad de la información del cliente). Las exigencias de protección de datos personales aplicables a cada cliente quedan para su validación.

---

## 6. Diseño técnico y seguridad

### 6.1 Modelo de datos (solo «expandir», SQL directo, nunca `prisma db push`)

| Tabla | Para qué | Notas |
|---|---|---|
| `info_request_packages` | El paquete: auditoría, organización, cliente, fecha, estado, token y código (se mueve aquí la lógica de `PbcRequest`) | Los enlaces existentes siguen sirviendo: cada `PbcRequest` previo se asocia a un paquete de uno |
| `info_request_items` | Ítems | En la primera versión **es `pbc_requests`** con columnas nuevas (`packageId`, `priority`, `position`); no se renombra nada |
| `info_request_files` | Entregas | `storagePath`, `sha256`, `bytes`, `detectedType`, `scan` (`PENDING/CLEAN/INFECTED`), `uploadedBy`, `reviewedBy` |
| `info_request_events` | Bitácora encadenada | Mismo esquema que `signature_events` (hash previo, hash propio) |
| `info_request_contacts` | Contactos del cliente (F4) | Cada uno con su código; rol (principal, delegado, observador) |

Cada tabla nueva con **RLS activo y `REVOKE ALL` de `anon`/`authenticated`**, como se acordó el 2026-10-18. El SQL se aplica **antes** del código.

### 6.2 Amenazas y respuestas

| Amenaza | Respuesta |
|---|---|
| Archivo malicioso subido por el cliente | Tipo real por bytes, lista blanca (PDF, imágenes, Office y CSV en esta fase, a confirmar), antivirus antes de aceptar, límites de tamaño y de cantidad, nombre de archivo saneado, nunca se sirve desde el mismo dominio como HTML |
| Enlace de descarga abierto por un tercero | URL firmada de vida corta, solo para el equipo autenticado de la organización dueña; el cliente descarga solo lo suyo, con su sesión |
| Enlace del portal reenviado o reabierto desde el historial | Ya resuelto con el código por correo y la sesión de 30 minutos; se amplía a contactos (F4) |
| Exfiltración entre organizaciones | Ruta de almacenamiento con prefijo de organización y auditoría, `assertInOrg` en cada lectura, pruebas de aislamiento (las 461 rutas ya revisadas fijan el estándar) |
| Texto del cliente con código o enlaces (XSS, phishing) | Siempre se pinta como texto, sin HTML; los enlaces escritos por el cliente se muestran como texto y no son clicables |
| Alteración de lo ya entregado | Bitácora encadenada y constancia sellada; los mensajes no se editan ni se borran, se agregan correcciones |
| Cuenta del cliente tomada | El código llega al correo registrado; bloqueo y alertas ya existentes; revocar el enlace corta el acceso al instante |
| Abuso (correos en bucle, cargas masivas) | Los topes por solicitud, por organización y por IP de hoy; tope de almacenamiento por plan |

### 6.3 Decisiones que merecen revisión de un modelo fuerte antes de construir

1. **Mover el código por correo y la sesión del portal del ítem al paquete** sin romper los enlaces ya entregados ni los contadores de bloqueo (transacciones y `SELECT … FOR UPDATE` actuales).
2. **Cadena de hash por paquete con subidas concurrentes** (varios archivos a la vez): orden estable de los eventos.
3. **Aislamiento en el almacenamiento** de los archivos de clientes distintos de la misma organización y de organizaciones distintas.
4. **Retención y borrado** del lado legal: qué se puede purgar y cuándo.

---

## 7. Fases, tamaño y modelo recomendado

El tamaño es relativo (S ≈ 2–3 días de trabajo, M ≈ una semana, L ≈ dos semanas); es una estimación mía, no una medición.

| Fase | Qué entrega | Tamaño | Modelo |
|---|---|---|---|
| **F0 · Archivos reales** | Endpoint de subida del portal con antivirus, tipo real, huella y almacenamiento privado; botón de subir de verdad; descarga por URL firmada para el equipo; se retira el «pega una URL» | M | Diseño: ya está (reutiliza `signature-attachments`). Construir: **Sonnet**. Revisión de seguridad: **Opus** |
| **F1 · Avisos** | Correos al cliente y al equipo, campana, recordatorios escalonados, vencido automático | S–M | **Sonnet** (sigue `signature-scheduler`) |
| **F2 · Paquetes e ítems** | Lista con estados por ítem, plantillas por tipo de auditoría, importar/exportar Excel, avance en %, vista del cliente con casillas | L | Diseño detallado y migración: **Opus**. Construcción: **Sonnet** |
| **F3 · Bitácora y constancia** | Cadena de eventos, constancia sellada, conversación exportable al expediente, vínculo con papeles | M | Diseño: **Opus**. Construcción: **Sonnet** sobre `signature-event-chain` y `signature-sealing` |
| **F4 · Contactos y vista única** | Varios contactos por cliente con roles; pantalla «Todo lo pendiente» que une PBC, confirmaciones y firmas | M | **Sonnet** sobre el diseño de F2 |
| **F5 · Inteligencia (opcional)** | MINERVA propone la lista de requerimientos desde riesgos y materialidad; resume respuestas; marca ítems incompletos; cruza lo entregado con el balance (motores CAATs) | L | Diseño: **Opus/Fable**. Construcción: **Sonnet** |
| Pruebas, guía de uso y ayuda contextual de cada fase | | S por fase | **Haiku/Sonnet** |

**Dependencias:** F0 no depende de nada. F1 no depende de F2. F3 y F4 requieren F2.

---

## 8. Cómo sabremos que funciona

- Un archivo entregado por el cliente **existe** en el almacenamiento, con huella, y el equipo lo descarga (hoy no ocurre).
- Ninguna entrega ni mensaje del cliente pasa sin que el equipo reciba aviso en menos de un minuto.
- El 100 % de los ítems vencidos cambia de estado sin intervención humana.
- Al cerrar un paquete, la constancia sellada se genera y verifica en `/verificar`.
- Pruebas de aislamiento: un usuario de otra organización recibe 404 en cada ruta nueva; un cliente solo ve su paquete.
- Cobertura de pruebas sobre la lógica nueva, con pruebas contra Postgres real en transacción deshecha para las que tocan contadores y bloqueos (como en la firma).

---

## 9. Decisiones que necesito del despacho

1. **¿Se corrige F0 de inmediato?** Es un defecto de lo que ya está en producción: hoy el portal PBC no recibe archivos. Recomendación: sí, ya.
2. **Alcance de la primera entrega:** F0 + F1 (rápido, resuelve lo urgente) o F0 a F3 (módulo completo).
3. **Tipos de archivo permitidos:** PDF, imágenes, Excel, Word, CSV, ZIP. Cada tipo nuevo pide una revisión de seguridad (macros en Office, contenido de ZIP).
4. **Tamaño por archivo y por paquete:** hoy 10 MB por archivo y 30 MB en total en la firma. Los libros contables y balances suelen pasar de eso.
5. **Retención:** cuánto tiempo se conservan los archivos y la bitácora después de cerrar el encargo.
6. **¿Contactos múltiples del cliente?** Decide si F4 entra o queda para después.
7. **Plantillas de requerimientos:** necesito que el equipo me diga las listas estándar que ya usa por tipo de auditoría, para no inventarlas.
8. **¿Va dentro de un plan de pago?** Cuota de almacenamiento y de paquetes por plan, o ilimitado en esta etapa (`docs/suscripciones-y-planes-propuesta.md`).

---

## 10. Riesgos

| Riesgo | Mitigación |
|---|---|
| Almacenamiento y costo crecen con archivos contables grandes | Tope por plan; compresión y limpieza de entregas rechazadas; medir consumo desde F0 |
| El cliente sigue mandando por correo en vez de usar el portal | Avisos claros; que lo pedido nunca se acepte «por fuera» sin registrarlo; guía corta para el cliente |
| Migración de PBC al modelo de paquetes rompe enlaces vigentes | Solo «expandir»; cada solicitud actual pasa a paquete de uno; prueba contra una copia antes de producción |
| Un archivo malicioso pasa el antivirus | Lista blanca estricta, tipo por bytes, nunca se abre en el servidor, aislamiento del visor |
| Complejidad de la cadena de eventos con subidas simultáneas | Diseño revisado (§6.3, punto 2) y prueba de concurrencia |

---

## 11. Lo que NO propone esta versión

- No reemplaza la firma electrónica ni las confirmaciones; se conectan a la vista única en F4.
- No es una firma certificada ni cambia el alcance legal de la constancia (sigue siendo firma electrónica simple con evidencia).
- No cambia lo que ve el equipo del dashboard fuera de esta sección; solo agrega.
- No incluye mensajería en tiempo real (chat en vivo). El canal es asíncrono, como el correo con trazabilidad.

---

## 12. Fase F1 (avisos) — construida

Estado: construida, revisada por Opus (2026-12-01) con las correcciones aplicadas, y SQL probado en la base real dentro de una transacción deshecha. **No desplegada**: antes hay que aplicar `infrastructure/db-migrations/2026-12-pbc-avisos.sql`.

**Qué hace**

| Evento | Quién | Canal |
|---|---|---|
| El auditado escribe o entrega | Quien creó la solicitud y el auditor líder de la auditoría | Campana + correo (un correo por solicitud cada 10 min; la campana muestra todos) |
| El equipo responde | El auditado | Correo «Tienes una respuesta» (máximo uno cada 10 min por solicitud; ninguno si ya está aceptada) |
| El equipo rechaza | El auditado | Correo «Tu entrega necesita ajustes» (aceptar no genera aviso) |
| 7, 3 y 0 días antes de la fecha límite y 3 días después | El auditado | Recordatorio por correo, **solo de 8:00 a 16:59 hora de El Salvador** |
| Pendiente después de su fecha límite | — | Pasa sola a «Vencida» (cada hora) |
| Crear la solicitud | El auditado, **solo si el equipo marca «Enviar ahora»** | Invitación con el enlace (tope de 50 por organización cada 24 h) |

Ningún correo lleva el contenido del mensaje ni nombres de archivos; todos remiten al portal (donde el auditado aún debe poner su código) o al panel. Un correo que falla nunca rompe la acción que lo dispara.

**Decisiones que tomé y conviene que confirmes**

1. **Interruptor `PBC_CLIENT_NOTICES_ENABLED` (apagado de fábrica).** Los correos al auditado son mensajes automáticos a un tercero externo: se encienden a propósito, como la firma. La campana, el correo al equipo y el paso a «Vencida» no dependen de él. La pantalla de nueva solicitud avisa cuando está apagado.
2. **Las solicitudes que ya existen quedan con los avisos al auditado apagados** (`clientNoticesEnabled = false` en el SQL) y con la etapa de recordatorio adelantada. Las nuevas nacen activadas y el formulario permite desmarcarlo.
3. **«El gerente» = el auditor líder de la auditoría** (`leadAuditorId`): es el único responsable que el modelo guarda.
4. **Solo pasan solas a «Vencida» las pendientes**, y el botón manual `POST /pbc/admin/mark-overdue` ahora usa el mismo criterio (antes también marcaba las entregadas y por hora UTC; la revisión mostró que eso les habría mandado recordatorios a quienes ya entregaron).
5. **Los recordatorios solo salen si hay un enlace vigente**; nunca a quien ya entregó. Si el sistema estuvo caído, salta a la etapa de hoy en vez de mandar las atrasadas. No se recuerda una solicitud con menos de 24 horas. Si el correo falla, se reintenta hasta 3 veces por etapa y luego se da por perdido.
6. **La fecha límite se mide en días de El Salvador**, no en UTC.
7. **Decidido (2026-12-01, opción B): rechazar REABRE la solicitud.** El estado queda «Rechazada» (el equipo la sigue viendo así), pero el portal ya no la cierra: el auditado ve el motivo, puede escribir, subir archivos y volver a pulsar «Enviar respuesta formal», lo que la devuelve a «Enviada» para una nueva revisión. Solo la solicitud **aceptada** queda cerrada. El correo de rechazo no se frena aunque se haya enviado una respuesta minutos antes, y las solicitudes rechazadas entran en los recordatorios con su misma fecha límite (al rechazar no se repite hoy una etapa que ya pasó). **No se agregó una nueva fecha límite al rechazar**: si hace falta dar más plazo para corregir, es un cambio aparte (campo de fecha en el diálogo de rechazo).

**Antes de desplegar (notas de la revisión)**

- Aplicar el SQL **antes** del código y desplegar enseguida: una solicitud creada por el código viejo entre ambos pasos nace con los avisos encendidos.
- **En la primera corrida, la tarea automática pasa a «Vencida» todas las solicitudes pendientes cuya fecha ya terminó, en todas las organizaciones** (incluida Pérez Cortez). Es el comportamiento pedido, pero el SQL de reversa **no lo deshace**.
- Encender los correos: `PBC_CLIENT_NOTICES_ENABLED=true` en `/home/deploy/auditmind/.env` y `bash /home/deploy/auditmind/deploy/recargar.sh api`. Apagarlos: quitarlo o ponerlo en `false` y recargar.

**Conocido y aceptado**

- Si Resend acepta el correo pero la respuesta se pierde por la red, el recordatorio se reintenta y podría llegar repetido (máximo 3 veces). No verifiqué si el SDK de Resend admite clave de idempotencia.
- Los disparadores esperan la llamada a Resend antes de responder (suma la latencia del correo; no rompe la acción).
- `getStats` y el indicador de «vencida» de la web comparan con la hora UTC, no con el día de El Salvador (anterior a F1; no se tocó).

**Archivos:** `pbc/pbc-notifier.service.ts`, `pbc/pbc-reminders.scheduler.ts`, `pbc/pbc-reminders.util.ts`, tres plantillas nuevas en `email/email.service.ts`, `GET /pbc/notices-status`, `ecosystem.config.cjs`, formulario de `dashboard/pbc/page.tsx`, SQL con 6 columnas (`clientNoticesEnabled`, `reminderStage`, `lastReminderAt`, `reminderFailures`, `lastClientNoticeAt`, `inviteSentAt`).
