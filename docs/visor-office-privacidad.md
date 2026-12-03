# Vista previa de Word, Excel y PowerPoint en los papeles de trabajo

Fecha: 2026-12-03 · Rama: `fix/visor-office-aviso` · Pantalla: papel de trabajo con archivo (`/dashboard/working-papers/[id]`).

## Qué había y qué cambia

Antes, el botón «Ver en Office Online» entregaba a Microsoft un enlace firmado de **2 horas** al archivo del cliente y Microsoft descargaba el documento completo. En producción ya existía un cuadro de confirmación (commit `89b00db`), pero el visor estaba siempre disponible y el enlace duraba 2 horas.

Ahora hay dos formas de ver un Word, Excel o PowerPoint, y la de Microsoft **está apagada por defecto**:

| | Vista previa convertida en el servidor | Visor de Microsoft (Office Online) |
|---|---|---|
| Disponibilidad | Siempre | Solo con `OFFICE_ONLINE_VIEWER_ENABLED=true` en el servidor |
| Qué pasa con el archivo | Se descarga del almacenamiento a la API, Stirling-PDF (LibreOffice, en el mismo servidor) lo convierte a PDF y se entrega al navegador. El PDF vive en memoria durante la petición: **no se guarda** | Microsoft recibe un enlace de descarga de **15 minutos** y baja el documento completo |
| Confirmación | No hace falta (nada sale a terceros) | Cuadro previo con «Abrir con Microsoft», «Descargar» y «Cancelar» |
| Límites | 25 MB, 60 s, 2 conversiones a la vez | Los de Microsoft |

PDF, imágenes, audio y video no cambian: no pasan por ningún visor externo ni por la conversión.

## El interruptor `OFFICE_ONLINE_VIEWER_ENABLED`

- **Decisión del responsable (2026-12-03): el visor de Microsoft queda APAGADO en producción.** La variable **no está definida en `ecosystem.config.cjs`** a propósito, y solo se documenta en `.env.example`. Como el API corre desde `apps/api` y no lee el `.env` de la raíz (cada variable se pasa por `ecosystem.config.cjs`), poner la variable en el `.env` del servidor **no la enciende**: es una segunda barrera.
- Solo el valor `true` lo enciende. Ausente, vacío o cualquier otra cosa = apagado.
- **Para encenderlo en el futuro** (decisión explícita): agregar `OFFICE_ONLINE_VIEWER_ENABLED: e.OFFICE_ONLINE_VIEWER_ENABLED || ''` al bloque del API en `ecosystem.config.cjs`, poner `OFFICE_ONLINE_VIEWER_ENABLED=true` en `/home/deploy/auditmind/.env` y recargar (`pm2 reload ecosystem.config.cjs --only auditmind-api --update-env`). No hace falta recompilar el web.
- Apagado: el botón «Ver con Microsoft» no aparece, el servidor responde 403 a `POST /working-papers/:id/office-viewer-url` sin firmar nada, y la pantalla no contiene ninguna dirección de Microsoft ni hace ninguna petición hacia allá (se comprobó en el navegador: 0 referencias y 0 peticiones).
- La pantalla ya no sabe armar la URL de Microsoft: la arma el servidor y la pantalla solo acepta una dirección `https://view.officeapps.live.com/` antes de ponerla en un iframe.

## El cuadro de confirmación

Aparece al pulsar «Ver con Microsoft» (solo con el interruptor encendido). Describe lo que ocurre, sin promesas de privacidad:

> **Esta vista previa la procesa Microsoft.** Para mostrar este archivo se enviará una copia temporal a Microsoft: Nova-AudiTech le entrega un enlace de descarga que vale 15 minutos y Microsoft descarga el documento completo para dibujarlo. Si el documento contiene información confidencial del cliente, descárgalo y ábrelo en tu equipo (el archivo pasa del almacenamiento de Nova-AudiTech a tu equipo), o usa la vista previa convertida en el servidor, que no se envía a Microsoft.

Corrige la versión anterior, que decía que «Abrir documento» no enviaba el archivo «a ningún tercero»: el archivo sale del almacenamiento (Supabase) hacia el equipo de la persona.

La casilla «No volver a preguntar mientras esta pestaña esté abierta» (desmarcada por defecto) guarda la elección en `sessionStorage`: solo esa pestaña, desaparece al cerrarla, nunca en `localStorage`.

## Vida del enlace que recibe Microsoft: 15 minutos (probado)

El servidor firma el archivo **en el momento de abrir el visor** (ya confirmado), con 15 minutos de vida, en lugar de entregar el enlace de 2 horas que ya viaja en la respuesta del papel. Pruebas del 2026-12-03 con archivos ficticios (generados para la prueba y borrados del almacenamiento al terminar), abriendo cada enlace en `view.officeapps.live.com`:

| Archivo | Vida del enlace | Resultado |
|---|---|---|
| Word 4,8 MB (346 páginas) | 150 s | Carga completo. **Con el enlace ya vencido**, saltar a la página 341 funcionó |
| Excel 7,2 MB (100 000 filas, 2 hojas) | 150 s | Carga. **Ya vencido**, cambiar de hoja y saltar a la última fila funcionó |
| Excel 23,75 MB (330 000 filas) | 300 s | Carga completo (≈ 45 s) |
| PowerPoint 20,7 MB (15 diapositivas) | 300 s | Carga (≈ 45 s). **Ya vencido**, avanzar de la 3 a la 11 funcionó |
| Word 18,7 MB (349 páginas) | 900 s (el valor real) | Carga completo (≈ 1 min) |

- **Microsoft no vuelve a pedir el archivo** después de cargarlo: lo descarga una vez y sirve las páginas desde su copia. Por eso no hace falta bajar el valor de 15 minutos «hasta el mínimo que funcione»: no hubo ningún fallo. Lo que sí necesita es que el enlace siga vivo mientras descarga; los archivos más grandes tardaron alrededor de un minuto.
- Un enlace vencido (probado con uno de 60 s) devuelve HTTP 400 de Supabase.
- **No se probó** un enlace por debajo de ~2,5 minutos con archivos grandes; 15 minutos deja un margen amplio sobre el minuto que tardaron los más pesados.
- Si la persona deja el visor abierto más de 15 minutos y recarga el iframe, Microsoft ya no puede volver a bajarlo: se oculta y se vuelve a abrir (se pide un enlace nuevo).
- No hay un límite de tamaño de Microsoft a la vista dentro de lo probado (hasta 23,75 MB).

## Vista previa convertida en el servidor: topes

Medido contra el Stirling-PDF real del servidor (2026-12-03, archivos ficticios):

| Archivo | Tiempo |
|---|---|
| Word 0,04 MB | 1,4 s |
| Word 4,8 MB (346 páginas) | 22,7 s |
| PowerPoint 20,7 MB | 39,6 s |
| Excel 7,2 MB (100 000 filas) | **más de 60 s → se corta** (504 con «Descarga el archivo») |

- **Tamaño:** 25 MB (`PREVIEW_MAX_BYTES`). Se comprueba el tamaño declarado antes de descargar y el real después. El peso no es el único factor: un Excel de muchas filas tarda más que un PowerPoint de más megas.
- **Tiempo:** 60 s (`PREVIEW_TIMEOUT_MS`).
- **Simultáneas:** 2 (`PREVIEW_MAX_CONCURRENT`); la tercera recibe 429 «Hay otras vistas previas en proceso».
- **Stirling no cancela lo que se pasa del tiempo:** tras el corte, LibreOffice siguió convirtiendo (CPU del contenedor al máximo unos 40 s más) y convierte de a una a la vez. Por eso, tras un tiempo agotado el cupo se conserva **60 s más** (`PREVIEW_TIMEOUT_COOLDOWN_MS`), para no apilar conversiones nuevas detrás de una que sigue corriendo en el servidor compartido.
- **No se guarda nada:** el servicio no escribe en disco ni en el almacenamiento (hay una prueba que lo impide). Lo que deja Stirling en su carpeta temporal lo gestiona él.
- **Puede verse distinto del original** (LibreOffice, no Office); la pantalla lo dice.

### Cuando la conversión falla

El aviso distingue la causa por el estado HTTP y **siempre ofrece «Descargar»**:

| Causa | Estado | Título del aviso | Botones |
|---|---|---|---|
| Servidor ocupado (ya hay 2 conversiones, o una pasada de tiempo ocupa el cupo) | 429 | «El servidor está ocupado con otras vistas previas» + «Inténtalo de nuevo en unos segundos» | **Reintentar** y **Descargar** |
| Tiempo máximo superado (60 s) | 504 | «La conversión superó el tiempo máximo» + «Descarga el archivo para verlo en tu equipo» | **Descargar** (sin «Reintentar»: volvería a pasarse y dejaría otro cupo ocupado) |
| Archivo de más de 25 MB | 413 | «El archivo es demasiado grande para la vista previa» | **Descargar** |
| Stirling caído o con error | 502 / 503 | «La vista previa no está disponible ahora» | **Descargar** |

## Acceso (misma regla que la pantalla del papel)

Los tres endpoints (`GET :id/file-viewer`, `POST :id/office-viewer-url`, `GET :id/preview-pdf`) usan el `findOne` del papel: 404 si no existe, 403 si es de **otra organización**, y modo investigación (solo equipo, CAE, ADMIN y SUPER_ADMIN). Además exigen que el archivo esté en la carpeta del **mismo encargo** del papel y sea de Word, Excel o PowerPoint por su extensión. La persona externa del portal del auditado no tiene acceso a esta pantalla.

## Archivos

- API: `working-papers/paper-file-viewer.service.ts`, `.controller.ts`, módulo de papeles, `PdfToolsService.convertOfficeToPdf`.
- Web: `components/working-papers/OfficeFilePreview.tsx`, `lib/office-viewer.ts`, `api-client.getBlob`, página del papel.
- Servidor: `ecosystem.config.cjs` (pasa la variable) y `.env.example`.

## Pendiente de decidir

- Encender o no el visor de Microsoft en producción (hoy apagado por defecto). Encenderlo es decisión del responsable y conviene decirlo en la política de privacidad: Microsoft recibe el documento completo mediante un enlace de 15 minutos.
- Si la vista previa convertida debe aceptar archivos de más de 25 MB o más de 60 s (hoy se manda a descargar).
