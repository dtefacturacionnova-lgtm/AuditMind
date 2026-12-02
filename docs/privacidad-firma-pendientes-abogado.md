# Aviso de privacidad de la firma por enlace — puntos para el abogado

Fecha: 2026-12-02 · Aviso vigente: **v3** (`apps/api/src/signatures/legal-texts.ts`) · Rama de trabajo: `fix/aviso-firmante` (sin desplegar).

**Para qué sirve este archivo.** El aviso que ve quien firma por enlace (debajo de la casilla de consentimiento, página `/firmar`) se reescribió en la v3 para que **solo afirme lo que el sistema hace**. Las frases que dependen de decisiones legales **no se rellenaron**: se dejaron fuera del texto y están listadas aquí como `[REVISAR ABOGADO]`. Este archivo es la lista para llevarle al abogado, con los hechos técnicos en que se apoya cada punto.

Esta es una **firma electrónica simple con evidencia, no certificada**. El aviso lo dice así.

---

## A. Puntos que debe decidir el abogado `[REVISAR ABOGADO]`

| # | Punto | Qué hay hoy en el texto v3 | Lo que se necesita |
|---|---|---|---|
| 1 | **Responsable y encargado del tratamiento** | Solo dice «{Organización} te envió este documento… y usa Nova-AudiTech para gestionar la firma». No usa los términos «responsable» ni «encargado». | Quién es el responsable (¿la organización cliente?) y quién el encargado (¿Nova-AudiTech?), y si el aviso debe nombrarlos así, con razón social y datos de contacto. |
| 2 | **Finalidad y base legal** | «Dejar constancia de tu firma como evidencia del trabajo de auditoría». | Redacción de la finalidad y la base legal que corresponda. |
| 3 | **Plazo de conservación y eliminación** | **No se dice nada.** Las versiones v1 y v2 prometían «el plazo de conservación de {Organización}», pero ese plazo no existe. | Definir un plazo (o criterio) de conservación y un procedimiento de eliminación. Hoy **no hay ninguno** (ver §B.3). Cuando se defina, hay que implementarlo en el sistema **antes** de prometerlo en el aviso. |
| 4 | **Acceso del personal de la plataforma** | «El equipo de {Organización} que gestiona este documento puede consultarlos». No dice «solo» ni excluye a nadie. | Si el aviso debe mencionar que el personal de Nova-AudiTech con acceso técnico a la base de datos (soporte, operación, administradores de plataforma) también puede acceder, y con qué condiciones. |
| 5 | **Proveedores, país de alojamiento y transferencias internacionales** | «Resend» y «DigiCert o Sectigo» por su nombre; los demás como «servicios de base de datos y servidores de la plataforma». | Lista final de proveedores a nombrar (Resend, Supabase —base de datos y almacenamiento—, el servidor VPS, la autoridad de sello de tiempo), su país, y si se requiere cláusula de transferencia internacional. La región exacta de Supabase solo se infirió del host de la base; hay que confirmarla en el panel. |
| 6 | **Canal y plazo para ejercer derechos; qué derechos aplican** | «Para consultar o corregir tus datos, o plantear una solicitud sobre ellos, escribe a {Organización} respondiendo al correo de invitación». No promete borrado ni plazo de respuesta. | Canal oficial (hoy es el correo personal de quien envió el documento, no un buzón de la organización), plazo de respuesta, y qué derechos corresponden según la ley aplicable en El Salvador. Se quitó «conforme a la legislación aplicable» porque era una referencia genérica que no se puede respaldar. |
| 7 | **Firmas ya hechas bajo v1 y v2** | Las v1 y v2 prometían un plazo de conservación inexistente. **Resuelto en los hechos (2026-12-02):** en toda la base hay solo **2 solicitudes de firma**, ambas firmadas y selladas, de la organización de pruebas «Empresa Demo S.A.» (2026-10-19 y 2026-11-30, antes de poner en marcha la v2; por fecha, bajo el aviso v1), y el responsable confirmó que ningún proyecto es real. No hay firmantes externos reales a quienes avisar. | Nada que rectificar por ahora. Si en el futuro hay firmantes reales, la v3 ya registra qué aviso vieron (§B.1). |
| 8 | **Sello de tiempo: qué se dice y cómo viaja** | «…recibe únicamente una huella digital del PDF firmado —un valor calculado a partir del documento—, no el documento ni su nombre». Verificado en el código de Stirling 2.14.3. Desde 2026-12-02 la primera autoridad (Sectigo) se consulta por HTTPS; DigiCert, de respaldo, solo ofrece HTTP. | Si basta describirlo así o debe precisarse; el aspecto técnico está en §B.2 y §D. |
| 9 | **Retención de la hoja de evidencia, IP y navegador** | Se dice que se guardan, sin plazo. | Si la IP y el navegador deben tener un plazo distinto al del resto de la evidencia. |
| 10 | **Verificación de que el aviso se muestre y se «acepte»** | Se muestra como texto informativo bajo la casilla de consentimiento; **no hay una casilla propia de aceptación del aviso** (la casilla acepta la declaración de consentimiento). | Si basta informar o se necesita aceptación/constancia propia del aviso. |

**Lo que el texto v3 NO hace, a propósito:** no promete plazo de conservación ni de eliminación, ni «solo los consulta su equipo», ni confidencialidad absoluta, ni que los datos no se compartan con terceros, ni un proceso de borrado.

---

## B. Hechos técnicos en que se apoya el aviso (verificados)

### B.1 Qué versión del aviso vio cada firmante
- El **consentimiento** sí guarda versión y texto literal por firma (`consentVersion`, `consentText` en `SignatureRequest`).
- El **aviso de privacidad no se guardaba por firmante** hasta la v2: no hay registro de qué versión vio cada uno. Solo se puede **inferir por fecha**: v1 hasta 2026-11-30; v2 desde entonces hasta la puesta en marcha de la v3.
- Desde la **v3** la versión se anota en el detalle del evento `SIGNED` de la bitácora encadenada (`privacyVersion`) de las **firmas nuevas**. Las anteriores no se tocan: agregar el campo a un evento viejo rompe su cadena de verificación (probado).
- La función de firma está encendida desde 2026-11-30. **Conteo de solo lectura (2026-12-02):** 2 solicitudes en total (ninguna pendiente, rechazada ni vencida), ambas firmadas y selladas con sello de DigiCert, de «Empresa Demo S.A.», con consentimiento v1. El responsable confirmó que son pruebas, no firmantes reales. Los PDF de prueba descargados para verificar los sellos se borraron del servidor al terminar.

### B.2 Qué recibe cada tercero
| Tercero | Qué recibe | Fuente |
|---|---|---|
| **Resend** (correo transaccional) | El correo del firmante y el contenido de los mensajes: invitación (organización, tipo y título del documento, nombre de quien envía, vencimiento, enlace con el token), código de verificación, constancia de firma. | `email.service.ts` |
| **Autoridad de sello de tiempo** (Sectigo primero por HTTPS desde 2026-12-02; DigiCert de respaldo por HTTP) | Solo una **huella SHA-256** del PDF ya sellado por la organización (que incluye la hoja de evidencia), un número aleatorio y la petición de certificado. **No** recibe el PDF ni su nombre de archivo. Ve la dirección IP del servidor, no la del firmante. | `signature-sealing.service.ts` (`timestamp()`, líneas ~22 y ~61), `pdf-tools.service.ts` (`timestampPdf`), código de Stirling-PDF `TimestampController.java` en la versión instalada |
| **Stirling-PDF** | Recibe el PDF completo (fusionar, sellar, sello de tiempo), pero corre **en el mismo servidor** (Docker, solo accesible desde `127.0.0.1:8090`); no es un tercero. | Verificado en el servidor, solo lectura |
| **Supabase / VPS** | Base de datos y almacenamiento (documentos, adjuntos, firmas, bitácora) y servidores de la aplicación. | Configuración del proyecto |

**Versión de Stirling comprobada (2026-12-02, solo lectura en el servidor):** `2.14.3` (`VERSION_TAG` del contenedor y `appVersion` de su configuración). La imagen es `ghcr.io/stirling-tools/stirling-pdf:latest` creada el 2026-10-19: al volver a descargar `latest` la versión puede cambiar. Se leyó `TimestampController.java` de la etiqueta `v2.14.3`: el digest SHA-256 se calcula sobre el contenido que entrega PDFBox para firmar, se arma una petición RFC 3161 (con nonce y `certReq`), y se envía por POST con `Content-Type: application/timestamp-query`. El nombre del archivo solo se usa localmente para nombrar la respuesta. El registro de Stirling en el servidor muestra sellos obtenidos de DigiCert.

**Frase del sello de tiempo en el aviso v3 (redacción final, aprobada por el responsable el 2026-12-02):**

> …un servicio de sello de tiempo (DigiCert o Sectigo) recibe únicamente una huella digital del PDF firmado —un valor calculado a partir del documento—, no el documento ni su nombre.

**Telemetría de Stirling.** Antes del 2026-12-02, `enableAnalytics`, `enablePosthog` y `enableScarf` estaban en `null` (sin decidir); en los registros del contenedor no aparecía actividad de PostHog ni Scarf, y Stirling no se expone a ningún navegador (solo `127.0.0.1`). No se leyó el código que decide qué ocurre con `null`, así que no se podía afirmar que estuviera apagada. **Desde 2026-12-02 las tres están en `false`** (ver §D.2); lo que pudo haber enviado antes de ese cambio no se pudo determinar.

### B.3 Conservación: qué existe de verdad
- **No hay política de retención ni eliminación de la evidencia de firma.** Las solicitudes, la bitácora y los PDF sellados no se borran nunca.
- `retentionUntil` (7 años) solo se calcula al **cerrar un papel de trabajo** (`working-papers.service.ts`, ~línea 853) y se muestra en pantalla; ningún proceso borra nada con él ni las firmas lo usan.
- Se borra solo: el código de verificación (al usarlo o vencer), las sesiones vencidas (cada día) y los adjuntos no enviados (al cerrarse la solicitud) — `signature-scheduler.ts`, `signature-public.service.ts`.
- Se borran en cascada las solicitudes de firma si se elimina el encargo o la organización. **No se verificó** que los archivos de Storage se borren con ellas.
- Lo único con plazo: el firmante puede **descargar** su copia 30 días (`SIGNED_DOWNLOAD_DAYS`). No borra nada.

### B.4 A quién escribir
- El **correo de invitación** y el **recordatorio** llevan `Reply-To` hacia el correo de quien envió el documento (`signature-requests.service.ts` y `signature-scheduler.ts`). Por eso el aviso dice «respondiendo al correo de invitación».
- El correo con el **código de verificación** y la constancia de firma **no** llevan `Reply-To`: por eso el aviso nombra el de invitación y no «el correo» en general.
- Es el correo de una **persona** del equipo, no un buzón de la organización; el abogado puede preferir un canal oficial (punto 6).

---

## C. Cómo quedó el texto (v3)

Hay dos versiones antiguas conservadas tal cual en `legal-texts.ts` como registro (`PRIVACY_NOTICE_V1`, `PRIVACY_NOTICE_V2`) para poder reconstruir lo que vieron las firmas hechas con ellas. **No se editan.** Cualquier cambio futuro del aviso crea una versión nueva (v4…).

---

## D. Pendientes técnicos (no son del abogado, pero afectan lo que se puede decir)

1. **HTTPS para el sello de tiempo — APLICADO en el servidor el 2026-12-02** (autorizado por el responsable). Se probó con una petición de prueba (un dato sin significado) desde un equipo externo y desde el servidor:
   - **DigiCert no ofrece HTTPS** en `timestamp.digicert.com`: el puerto 443 no responde desde los dos sitios. Solo funciona por `http://`.
   - **Sectigo sí acepta HTTPS** (`https://timestamp.sectigo.com`, respuesta «Granted»).
   - Stirling solo acepta las direcciones de su lista (presets `http://…`, `defaultTsaUrl` y `customTsaUrls`).
   - **Cambios hechos:** (a) en `infrastructure/stirling-pdf/data/configs/settings.yml` del servidor, `customTsaUrls: ['https://timestamp.sectigo.com']`; (b) en el `.env` del servidor, `SIGNATURE_TSA_URLS=https://timestamp.sectigo.com,http://timestamp.digicert.com`; (c) reinicio del contenedor de Stirling y recarga solo de `auditmind-api`.
   - **Verificado después:** a través de Stirling, `https://timestamp.sectigo.com`, `http://timestamp.digicert.com` y `http://timestamp.sectigo.com` devuelven un PDF sellado; `https://timestamp.digicert.com` y una URL ajena se rechazan (lista cerrada). La API quedó en línea con la variable cargada y la web responde 200.
   - **Respaldo y reversa:** `settings.yml.bak-antes-tsa-20261202-224607` (en la misma carpeta de Stirling) y `.env.bak-antes-tsa-https-<fecha>` (en la raíz del despliegue, modo 600). Para revertir: restaurar esos archivos, `docker restart auditmind-stirling-pdf` y recargar `auditmind-api` con `--update-env`.
   - **Verificación de los sellos (2026-12-02, solo lectura):** se extrajo el sello de tiempo de los 2 PDF ya emitidos (DigiCert, 2026-10-19 y 2026-11-30) y de dos PDF de prueba nuevos (Sectigo por HTTPS y DigiCert por HTTP) y se comprobó cada uno con `openssl ts -verify` contra el almacén de certificados del sistema, sobre los bytes que cubre el sello. **Los 4 resultaron `Verification: OK`.** Un control negativo (un byte alterado) falló con «message imprint mismatch», así que la prueba sí detecta alteraciones. Esto confirma los sellos emitidos hasta hoy; no cambia que Stirling, al emitirlos, no valida por sí mismo la cadena del sello (no se vio ese código), por lo que conviene repetir esta verificación de vez en cuando o al cambiar de autoridad.
   - **Limitación:** DigiCert, como respaldo, sigue por HTTP plano; por ahí solo viaja la huella y la hora de la solicitud. Un atacante en la ruta no podría entregar un sello válido sin que esta verificación posterior lo detecte.
   - El valor por defecto del código (`DEFAULT_TSA_URLS`, ambos por HTTP) **no se cambió**: en una instalación nueva Stirling rechazaría la URL `https://` hasta configurar `customTsaUrls`, y el código pasaría a la siguiente autoridad.
2. **Telemetría de Stirling — APLICADO en el servidor el 2026-12-02:** `enableAnalytics`, `enablePosthog` y `enableScarf` en `false` en el mismo `settings.yml` (misma copia de respaldo). Verificado en lo que responde su API local tras el reinicio (`appVersion 2.14.3`, las tres en `false`). El archivo vive en un volumen: sobrevive a recrear el contenedor.
3. **Plazo de conservación:** cuando el abogado lo defina, implementarlo (purga programada, qué se borra y qué no, y qué pasa con los archivos de Storage) antes de mencionarlo en el aviso.
4. **Correo del código de verificación sin `Reply-To`:** si se quiere un canal único para derechos, definirlo (ver punto 6).
