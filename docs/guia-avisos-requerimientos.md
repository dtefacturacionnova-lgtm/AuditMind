# Guía de uso: avisos y recordatorios de las solicitudes PBC

Para consultar cuando haya que pedir información a un cliente por el portal, o cuando alguien pregunte «¿por qué me llegó (o no me llegó) este correo?». Tiene tres partes:

- **Parte A. Para el equipo del despacho:** qué avisos salen, a quién, cuándo, y qué hacer en cada caso.
- **Parte B. Para el auditado (el cliente):** una página corta que se puede copiar y mandar a quien tenga dudas.
- **Parte C. Para quien administra el sistema:** cómo se encienden y apagan los correos al cliente y qué revisar.

El diseño completo está en [requerimientos-informacion-cliente-propuesta.md](requerimientos-informacion-cliente-propuesta.md) (§4.4 y §12). Esta guía describe lo que se ve y se hace en pantalla. Si la pantalla cambia, esta guía debe cambiar con ella.

---

## Parte A. Para el equipo del despacho

### 1. Qué hacen los avisos

Antes, el portal no avisaba nada: quien creaba una solicitud tenía que copiar el enlace y mandarlo, y nadie se enteraba de que el cliente había respondido hasta entrar a revisar. Ahora:

- **Usted se entera** (campana y correo) cuando el cliente escribe o envía su respuesta.
- **El cliente se entera** (correo) cuando usted le responde o rechaza su entrega, y recibe recordatorios antes y después de la fecha límite.
- **Las solicitudes vencidas cambian solas** a «Vencida».

**Ningún correo lleva el contenido** del mensaje ni los nombres de los archivos. Solo dicen que hay novedad y llevan al portal (al cliente) o al panel (a usted). Para ver el detalle, el cliente siempre debe entrar al portal y escribir el código de verificación que llega a su correo.

### 2. Qué avisos salen, a quién y cuándo

| Qué pasó | Quién recibe el aviso | Por dónde | Detalles |
|---|---|---|---|
| El cliente escribe un mensaje | Quien creó la solicitud y el auditor líder de la auditoría | Campana y correo | El correo sale una vez cada 10 minutos por solicitud. La campana muestra todos los mensajes |
| El cliente envía su respuesta formal | Los mismos | Campana y correo | Igual que arriba |
| Usted le escribe un mensaje | El cliente | Correo «Tienes una respuesta» | Máximo uno cada 10 minutos por solicitud. No sale si la solicitud ya está aceptada |
| Usted rechaza la solicitud | El cliente | Correo «Tu entrega necesita ajustes» | Sale siempre, aunque le haya escrito minutos antes |
| Usted acepta la solicitud | Nadie | — | Aceptar no genera correo |
| Faltan 7, 3 o 0 días para la fecha límite, o pasaron 3 días | El cliente | Correo de recordatorio | Solo de 8:00 a 16:59 hora de El Salvador (ver la sección 5) |
| La solicitud pasa a «Vencida» | Nadie | — | Es un cambio de estado; usted lo ve en el listado |
| Alguien intenta adivinar el código y el enlace se bloquea | Quien creó la solicitud | Correo | Esto ya existía antes |

**Quién es «el auditor líder»:** el que está designado como auditor líder en la auditoría. Si la auditoría no tiene líder, el aviso le llega solo a quien creó la solicitud. Si el líder es la misma persona que la creó, recibe un solo aviso.

### 3. Al crear una solicitud: las dos casillas

En **Nueva solicitud** (en la página de solicitudes PBC o en la pestaña de la auditoría), debajo de la fecha límite hay dos casillas:

1. **Enviar ahora al auditado el correo con el enlace del portal** (viene desmarcada).
   - Marcada: al crear la solicitud sale un correo al cliente con el enlace y la explicación de que le pediremos un código de verificación.
   - Desmarcada: usted copia el enlace desde el listado (el ícono de copiar) y se lo manda por donde prefiera.
   - Si el correo no pudo salir, una ventana lo dice: **«La solicitud se creó, pero el correo no salió»**. La solicitud existe; copie el enlace y envíelo por otro medio.
   - Hay un tope de **50 invitaciones por organización cada 24 horas**. Es una protección: el formulario no debe servir para mandar correos masivos desde el dominio de la plataforma. Pasado el tope, la solicitud se crea igual y el aviso de arriba aparece.

2. **Avisar al auditado por correo de respuestas y vencimientos** (viene marcada).
   - Marcada: el cliente recibe los correos de respuesta, rechazo y recordatorios descritos en la sección 2.
   - Desmarcada: no recibe ninguno de esos tres; usted sigue recibiendo los suyos.
   - Si debajo de la casilla aparece un recuadro amarillo que dice **«Estos avisos automáticos están apagados en el servidor»**, los correos al cliente están desactivados en este momento (ver la Parte C). La casilla se guarda, pero hoy no sale ningún correo.

**Esta elección no se puede cambiar después desde la pantalla.** Si necesita cambiarla en una solicitud ya creada, pídaselo a quien administra el sistema (Parte C).

**Las solicitudes creadas antes del 1 de diciembre de 2026** tienen estos avisos **apagados** a propósito, para que nadie reciba de golpe recordatorios de algo que se pidió antes de que existieran. Siguen funcionando igual que antes: usted manda el enlace y revisa.

### 4. Los estados de una solicitud

| Estado | Qué significa | Qué puede hacer el cliente |
|---|---|---|
| **Pendiente** | Se pidió y el cliente todavía no envía su respuesta | Escribir, subir archivos y enviar la respuesta formal |
| **Enviada** | El cliente envió su respuesta formal; espera su revisión | Seguir escribiendo si necesita agregar información |
| **Aceptada** | Usted la aceptó | Nada: queda cerrada |
| **Rechazada** | Usted la rechazó; **sigue abierta para que corrija** | Ver el motivo, escribir, subir archivos y volver a enviar |
| **Vencida** | Pasó la fecha límite y el cliente nunca envió su respuesta | Lo mismo que en Pendiente: puede responder aunque esté vencida |

**Vencida** la asigna el sistema sola, cada hora, a las solicitudes **Pendientes** cuyo día límite ya terminó. El día límite cuenta completo en hora de El Salvador: una solicitud con fecha de hoy sigue Pendiente hasta mañana. Una solicitud **Enviada** nunca pasa sola a Vencida: está esperando su revisión, no la del cliente.

### 5. Los recordatorios al cliente

El calendario es el mismo para todas las solicitudes:

| Cuándo | Qué dice el correo |
|---|---|
| 7 días antes de la fecha límite | «…vence en 7 días» |
| 3 días antes | «…vence en 3 días» |
| El día de la fecha límite | «…vence hoy» |
| 3 días después | «…venció hace 3 días» (el asunto dice «Solicitud vencida») |

Reglas que conviene conocer:

- **Solo salen de 8:00 a 16:59 hora de El Salvador.** Si la etapa cambia de madrugada, el correo espera a la mañana.
- **No salen en las primeras 24 horas** de creada la solicitud: usted acaba de mandar el enlace.
- **Nunca salen** si el cliente ya envió su respuesta (Enviada), si la solicitud está Aceptada, o si el enlace ya no sirve (vencido o bloqueado). Un recordatorio con un enlace muerto confunde más que no avisar. En ese caso, use **Regenerar enlace** (ver la sección 7).
- **Cada etapa sale una sola vez.** Si el servicio estuvo caído un par de días, al volver manda solo el que corresponde hoy, no los atrasados uno tras otro.
- **Una solicitud Rechazada también recibe recordatorios,** con su misma fecha límite.
- Si el correo falla (por ejemplo, el servicio de correo está caído), el sistema reintenta hasta 3 veces por etapa y luego da ese recordatorio por perdido. No insiste cada hora.

### 6. Rechazar una solicitud reabre el trabajo del cliente

1. En el detalle de una solicitud **Enviada**, pulse **Rechazar**. Aparece un recuadro: escriba el motivo (**es obligatorio**) y pulse **Confirmar rechazo**.
2. El cliente recibe el correo **«Tu entrega necesita ajustes»**. Entra al portal, ve el motivo en un recuadro rojo («Tu respuesta no fue aceptada — se requiere corrección»), corrige y adjunta lo que falte.
3. Cuando pulsa **Enviar respuesta formal**, la solicitud vuelve a **Enviada** y usted recibe el aviso para revisarla de nuevo.
4. Puede aceptarla o volver a rechazarla; el ciclo se repite hasta aceptar.

**El rechazo no da una fecha límite nueva.** Si el cliente necesita más plazo, avíseselo por la conversación. Una solicitud rechazada después de su fecha recibe los recordatorios que le queden según el calendario, que pueden ser ninguno.

### 7. Cuando algo no llega

| Qué ve | Qué revisar |
|---|---|
| El cliente dice que no le llegó el correo de la invitación | ¿La casilla estaba marcada? Mire si salió la ventana «el correo no salió». Pídale que revise spam. Si no aparece, copie el enlace y envíelo usted |
| El cliente dice que no recibe recordatorios | (1) ¿La solicitud es anterior al 1 de dic. de 2026 o se creó con la casilla desmarcada? (2) ¿Aparece el recuadro amarillo de «apagados en el servidor»? (3) ¿Ya envió su respuesta? (4) ¿Se creó hace menos de 24 horas? (5) ¿El enlace venció o se bloqueó? Use **Regenerar enlace** y mándele el nuevo |
| El cliente dice que el enlace «venció» o es «inválido» | Abra la solicitud, pulse **Regenerar enlace** y luego **Copiar enlace**. El anterior deja de funcionar al instante. Regenerar **no envía correo**: usted manda el enlace nuevo. Los recordatorios siguientes usan automáticamente el enlace vigente |
| Usted no recibe el aviso de que el cliente respondió | Revise la campana de arriba. El correo sale una vez cada 10 minutos por solicitud; los demás mensajes seguidos solo aparecen en la campana. Si usted no es quien creó la solicitud ni el auditor líder de la auditoría, no recibe el aviso |
| Una solicitud quedó «Vencida» y usted no la había marcado | Es normal: el sistema la marcó solo al terminar el día límite. El botón manual «marcar vencidas» usa exactamente el mismo criterio |

### 8. Lo que se guarda y lo que no

- Los correos **no incluyen** mensajes ni nombres de archivos. El contenido solo se ve dentro del portal, después del código de verificación.
- El enlace del portal viaja en el correo, en el fragmento después de `#`, y solo a la dirección del auditado registrada en la solicitud. Los avisos al equipo no llevan el enlace del cliente.
- Si el cliente reenvía el correo a alguien más, esa persona igual necesita el código, que solo llega a la dirección registrada.

---

## Parte B. Para el auditado (página para copiar y enviar)

> **Sobre los correos que le enviará su equipo auditor**
>
> Para pedirle información y recibirla de forma ordenada y segura, su equipo auditor usa un portal en línea. No necesita crear una cuenta.
>
> **Qué correos puede recibir**
> - **Una invitación** con el enlace al portal, cuando se le pide información.
> - **Un aviso de respuesta:** «Tienes una respuesta del equipo auditor». Entre al portal para leerla.
> - **Un aviso de ajustes:** «Tu entrega necesita ajustes». Entre al portal para ver qué falta, corrija y vuelva a enviar.
> - **Recordatorios** 7 días, 3 días y el mismo día antes de la fecha límite, y 3 días después si todavía no ha respondido.
>
> **Por seguridad, ningún correo trae el contenido.** Ni los mensajes ni los nombres de sus archivos viajan por correo. Para verlos tiene que abrir el portal.
>
> **Cómo entrar**
> 1. Abra el enlace del correo.
> 2. Pida el código de verificación: llegará a este mismo correo. Vence en 10 minutos.
> 3. Escriba el código. Verá su solicitud y podrá escribir al equipo, subir archivos y enviar su respuesta formal.
>
> **Si ya respondió,** ignore los recordatorios que lleguen por un cruce de mensajes.
>
> **Si el enlace no funciona,** dice que venció, o no le llega el código, escriba a su contacto del equipo auditor: le generarán un enlace nuevo. Nunca comparta el enlace con otras personas.
>
> **Si no esperaba este correo,** no lo abra y avise a su contacto: puede ser un error de dirección.

---

## Parte C. Para quien administra el sistema

### Interruptor de los correos al cliente

Los correos al **cliente** (respuestas, rechazos y recordatorios) son mensajes automáticos a un tercero externo, así que salen **apagados de fábrica**. Se encienden con la variable `PBC_CLIENT_NOTICES_ENABLED` en `/home/deploy/auditmind/.env` del servidor.

Para **encender**:

1. Poner `PBC_CLIENT_NOTICES_ENABLED=true` en `/home/deploy/auditmind/.env`.
2. Recargar la API para que lea la variable:

```bash
su - deploy -c "bash /home/deploy/auditmind/deploy/recargar.sh api"
```

Para **apagar**: quitar la variable o ponerla en `false` y recargar igual. La variable viaja a la API por `ecosystem.config.cjs`; sin esa línea, el `.env` solo no basta.

**Qué depende del interruptor y qué no:**

| Función | ¿Depende del interruptor? |
|---|---|
| Correos de respuesta, rechazo y recordatorios al cliente | Sí |
| Campana y correo al equipo cuando el cliente escribe o envía | No |
| Paso automático a «Vencida» | No |
| Invitación al crear la solicitud (casilla marcada por el equipo) | No, pero tiene el tope de 50 por organización cada 24 horas |

### Antes de encender por primera vez

1. Confirmar que el despliegue con esta función ya está en el servidor y que `/login` responde 200.
2. Las solicitudes que existían al aplicar el SQL tienen `clientNoticesEnabled = false`. **Encender el interruptor no cambia eso:** solo las solicitudes nuevas (con la casilla marcada) recibirán correos.
3. Avisar al equipo de que las dos casillas del formulario ahora tienen efecto real.

Para activar los correos en **una solicitud ya existente** (con la aprobación de quien lleva la relación con el cliente), en la base de datos:

```sql
UPDATE pbc_requests SET "clientNoticesEnabled" = true WHERE id = 'ID_DE_LA_SOLICITUD';
```

Los recordatorios de las etapas ya pasadas no se envían de forma retroactiva: esa solicitud recibirá solo las etapas que le falten.

### Qué hace el sistema solo

| Tarea | Cuándo corre | Qué hace |
|---|---|---|
| `pbc-mark-overdue` | Minuto 10 de cada hora | Pasa a «Vencida» las solicitudes Pendientes cuyo día límite (hora de El Salvador) ya terminó |
| `pbc-reminders` | Minuto 25 de cada hora | Envía los recordatorios que toquen, solo entre las 8:00 y las 16:59 de El Salvador |
| `pbc-files-purge` | Minuto 40 de cada hora | Descarta los archivos que el cliente subió y nunca envió (más de 24 horas) |

Cada tarea tiene una guardia para no ejecutarse dos veces a la vez. Con una sola instancia de la API (como hoy en PM2), no hay riesgo de recordatorios duplicados.

**La primera vez que corre `pbc-mark-overdue` después del despliegue,** pasa a «Vencida» todas las solicitudes Pendientes cuya fecha ya terminó, en todas las organizaciones. Es el comportamiento pedido, pero **la reversa del SQL no lo deshace.**

### Qué mirar en los registros de la API

```bash
su deploy -c "pm2 logs auditmind-api --lines 100 --nostream"
```

| Mensaje | Qué significa |
|---|---|
| `Solicitudes PBC pasadas a vencidas: N` | La tarea automática marcó N solicitudes |
| `Recordatorio de la solicitud … no salió tras 3 intentos: se da por perdido` | El servicio de correo falló tres veces seguidas para esa etapa. Revisar `RESEND_API_KEY` y el estado de Resend |
| `Tope diario de invitaciones PBC alcanzado en la organización …` | Alguien intentó mandar más de 50 invitaciones en 24 horas |
| `No se pudo avisar al equipo / al auditado … ` | Un aviso falló; la acción original (responder, entregar) no se vio afectada |

### Cambios en la base de datos

El archivo `infrastructure/db-migrations/2026-12-pbc-avisos.sql` agrega seis columnas a `pbc_requests`: `clientNoticesEnabled`, `reminderStage`, `lastReminderAt`, `reminderFailures`, `lastClientNoticeAt` e `inviteSentAt`. Es solo «expandir» (el código anterior las ignora). La reversa es `2026-12-pbc-avisos.REVERSA.sql`, y se aplica **después** de volver al código anterior.

### Datos de referencia

| Concepto | Valor |
|---|---|
| Correos al equipo por solicitud | 1 cada 10 minutos (la campana muestra todos) |
| Respuestas al cliente por solicitud | 1 cada 10 minutos. El rechazo no se frena |
| Invitaciones por organización | 50 cada 24 horas |
| Reintentos de un recordatorio que falla | 3 por etapa |
| Horario de recordatorios | 8:00 a 16:59, hora de El Salvador |
| Antigüedad mínima de una solicitud para recibir recordatorios | 24 horas |
| Ventana de recordatorios | Entre 8 días antes y 60 días después de la fecha límite |
