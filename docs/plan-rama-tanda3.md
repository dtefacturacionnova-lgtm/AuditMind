# Plan de arreglos para seguir en la rama `fix/tanda3`

Escrito el 1 de enero de 2027. Sirve para continuar desde otra sesión (por ejemplo, desde el celular) sin la conversación original.

## Reglas de esta rama

1. **Se trabaja en `fix/tanda3`.** No se fusiona a `main`, no se abre despliegue y no se corre ningún flujo de despliegue: eso lo ordena el dueño cuando vuelva.
2. **Nada que toque la base.** Ni `schema.prisma`, ni SQL, ni conexión a Supabase. Si un punto lo necesita, se deja anotado y se sigue con otro.
3. **El repositorio es público.** No escribir claves, direcciones del servidor, datos de clientes ni fallas de seguridad sin corregir, tampoco en mensajes de commit. Si aparece una, se informa al dueño en la conversación.
4. **Un commit por punto**, en español, diciendo qué cambia para el auditor. Los commits intermedios llevan `[skip ci]` en el mensaje; el último de cada jornada no, para que corra el CI una sola vez.
5. Textos de pantalla en español de El Salvador. Nunca «cumple las NIA», «certificado» ni «sin errores». La IA propone y el auditor decide.
6. No quitar ni cambiar opciones de menú. Todo cálculo nuevo lleva una prueba con el resultado hecho a mano.
7. Al terminar un punto, marcarlo aquí con su commit. Lo que no se pudo probar se dice.

Comprobar antes de cada commit (con variables ficticias; ninguna prueba necesita claves reales):

```bash
npm ci
export DATABASE_URL=postgresql://x:x@127.0.0.1:9/x DIRECT_URL=postgresql://x:x@127.0.0.1:9/x
(cd apps/api && npx prisma generate && npx tsc --noEmit && npx jest <ruta>)
(cd apps/web && npx tsc --noEmit && npx next lint && npx jest <ruta>)
(cd apps/ai-service && pip install -r requirements-test.txt -c constraints.txt && \
  GEMINI_API_KEY=x ANTHROPIC_API_KEY=x SUPABASE_URL=http://127.0.0.1:9 SUPABASE_SERVICE_ROLE_KEY=x ALLOW_NO_INTERNAL_KEY=true \
  python -m unittest discover -s tests -t .)
```

Las pruebas de la API que usan Postgres (puerto 54329) las corre el CI.

## Ya hecho en la rama (falta desplegar)

Tanda 3, puntos 3.6, 3.7, 3.9 a 3.22 y los casos de referencia. En 3.11, 3.14 y 3.20 quedan detalles menores. Además, partes relacionadas, pitufeo y licitaciones ya terminan con 100,000 filas.

## Puntos por hacer, en orden

Abreviaturas: `WEB` = `apps/web/src`, `API` = `apps/api/src`, `IA` = `apps/ai-service/app`.

| Orden | Punto | Modelo | Tamaño | Estado |
|---|---|---|---|---|
| 1 | Analizar el archivo completo, no 5,000 filas (3.2) | Opus | L | Hecho (`7679259`) |
| 2 | No perder lo escrito en papeles, horas, propuesta y carta (4.2) | Opus diseña, Sonnet aplica | M | Hecho (`b8602fa`) |
| 3 | Avisar cuando una acción falla (4.1) | Opus diseña, Sonnet aplica | M | Hecho (`538bc30`) |
| 4 | Mostrar el texto restaurado (4.4) | Sonnet | S | Hecho (`b8602fa`) |
| 5 | Reconsolidar respeta lo redactado por el auditor (5.3) | Sonnet | M | Hecho (`293b3f9`) |
| 6 | La IA recibe los riesgos reales y dice cuántos usó (5.4 y 5.5) | Sonnet | M | Hecho (`942ae7a`) |
| 7 | «Sugerir programa» se revisa antes de crear (5.7) | Sonnet | M | Hecho (`942ae7a`) |
| 8 | Atrasos, acciones vencidas y materialidad correctos (6.6, 6.7 y 6.9) | Sonnet | S | Hecho (`5a3f18b`) |
| 9 | Rentabilidad: horas sin costear y costo sin honorario (6.20) | Sonnet | S | Hecho (`283f96b`) |
| 10 | Errores de carga y mensajes en español; contadores reales (4.6, 4.7 y 4.10) | Haiku y Sonnet | S | Hecho (`eb3df86`) |
| 11 | «Restaurar plantillas» pregunta y guarda copia (5.1) | Sonnet | S | Hecho (`a994566`) |
| 12 | Recordatorios PBC por fecha, enlace vigente y plazo de firma (7.1, 7.2 y 7.13) | Opus y Sonnet | M | Hecho (`cfbecc0`) |
| 13 | Excel completo de excepciones (3.3) | Sonnet | M | Hecho (`a1bdf33`) |

### 1. Archivo completo (3.2)

**Problema.** `IA/routers/connectors.py` (`MAX_UPLOAD_ROWS`) entrega al navegador solo 5,000 filas y el navegador las devuelve para analizarlas. El resultado ya dice «RESULTADO PARCIAL» (`withCoverage` en `WEB/lib/caats-fields.ts`), pero el resto no se examina.

**Diseño.** El navegador sigue recibiendo 5,000 filas para revisar columnas. **Solo si el archivo viene recortado**, al ejecutar se manda el archivo mismo y el servidor lo lee entero. No se guarda en ningún lado. Los archivos pequeños siguen exactamente el camino de hoy.

- *Servicio de IA:* sacar de `parse_file` una función que reciba contenido, extensión, fila de encabezado y máximo de filas; `/connectors/parse` la usa igual que hoy. Ruta nueva `POST /analytics/{motor}/archivo` (multipart): `file`, `reference_file` opcional y `params` (el mismo cuerpo de hoy sin filas, más `header_row`, `reference_header_row` y, para Benford, `amount_column`). Arma el modelo de petición del motor y llama a su función **sin** volver a pedir turno: la ruta nueva ya lo tiene (`_en_turno`), y pedir dos se bloquea. Lista cerrada de motores: los tabulares; fuera DTE y sanciones.
- *Mismos valores que por el navegador:* fechas a texto ISO y números enteros sin «.0» (una cuenta `1101.0` debe quedar `1101`). Prueba obligatoria: el mismo archivo por los dos caminos da el mismo resultado en todos los motores.
- *Lectura de Excel:* hoy se abre tres veces. Leer las celdas una vez y reutilizarlas, sin cambiar los tipos que salen.
- *Máximo:* 100,000 filas; si hay más, `coverage` con el mismo aviso de resultado parcial. Medido en una PC con 100,000 filas: casi todos los motores bajo 20 s; licitaciones 40 s. La API corta a los 110 s: el mensaje debe sugerir guardar como CSV, que se lee mucho más rápido.
- *API:* `POST /ai/analytics/:type/archivo` con los mismos roles que `analytics/:type`, 50 MB por archivo y límite del campo `params`. Validar el motor contra la lista cerrada.
- *Web:* un solo ayudante usado por `app/dashboard/analytics/page.tsx`, `components/working-papers/CaatsAnalysisPanel.tsx` y `components/audits/CaatsAutoRunPanel.tsx`; `SecondaryDatasetUpload` debe entregar también el archivo. Cambiar «se usarán solo las primeras N» por «se muestran las primeras N; se analiza el archivo completo».
- *Sanciones* se queda con el resultado parcial y su aviso: comparar cada nombre tarda unos 0.3 s y pasaría del tiempo máximo. Necesita una cola de trabajos (otra tanda).

### 2. No perder lo escrito (4.2)

- Papel estándar: `WEB/app/dashboard/working-papers/[id]/page.tsx` usa `useLeaveWarning`, que no cubre los enlaces internos. Usar la cola que ya existe (`WEB/lib/save-queue.ts`), enviar lo pendiente al salir y dejar un aviso que cubra también la navegación interna. Cuidar que dos personas en el mismo papel no se pisen.
- Horas: `WEB/app/dashboard/timesheet/page.tsx`, cambiar de semana borra lo no guardado. Borrador por semana (ya existe `hasDraft`) y aviso al salir.
- Propuesta y carta: `WEB/components/portfolio/ProposalTab.tsx` y `EngagementLetterTab.tsx` se desmontan al cambiar de pestaña en la ficha del cliente.

### 3. Avisar cuando algo falla (4.1)

`WEB/lib/query-client.ts` no tiene manejo general de errores: muchas acciones fallan y la pantalla no cambia. Un manejador que avise cuando la pantalla no trate el error por su cuenta, sin avisos dobles. Revisar después comentarios del papel, equipo, expediente y procedimientos.

### 4. Texto restaurado (4.4)

En la misma página del papel, la bandera `initialized` no se reinicia: tras restaurar una versión se sigue viendo el texto anterior, y guardar pisa lo restaurado. Recargar el contenido si no hay cambios sin guardar; si los hay, avisar.

### 5. Reconsolidar (5.3)

El servicio de consolidación de `API/working-papers` protege los textos escritos por una persona solo en las cédulas sumarias. En PT-MEMO y PT-PROG los reemplaza sin preguntar, incluida la conclusión. Extender la misma protección: mostrar la propuesta al lado y que el auditor elija.

### 6. Riesgos reales para la IA (5.4 y 5.5)

- `API/working-papers/paper-ai-context.ts` convierte toda tabla en «[N elementos]», así que el programa «basado en el riesgo» nunca ve los riesgos. Enviar las filas con sus columnas clave (riesgo, área, nivel, respuesta) dentro del tope. Si no hay filas, decirlo en pantalla. Prueba: el texto enviado contiene la descripción del riesgo.
- La consolidación corta cada sección a 800 caracteres. Elegir filas por importancia y decir «se consideraron 8 de 30 riesgos».

### 7. Sugerir programa (5.7)

`API/audit-procedures/audit-procedures.service.ts` crea los procedimientos uno por uno al pulsar el botón: si uno falla queda a medias, y la numeración vuelve a empezar en P-01. Mostrar la propuesta con casillas, validar los valores y crear todo junto al aceptar, con numeración continua.

### 8. Atrasos, acciones y materialidad (6.6, 6.7 y 6.9)

- Un informe firmado el día límite sale con «1 día de atraso» (`API/committee/committee.service.ts`, `API/qaip/performance.service.ts`). Comparar por día en hora de El Salvador; ya existe `overdueCutoff`.
- Las acciones de hallazgos cerrados o con riesgo aceptado siguen contando como vencidas en Comité, tablero y QAIP. Una sola condición común.
- Completar una acción debe pedir qué se verificó; no aceptar acciones en hallazgos en borrador ni cerrados.
- Al cambiar el monto de un hallazgo, recalcular si es material (`autoCheckMateriality`) y avisar si cambió.

Si alguno necesita una columna nueva, se deja anotado y no se hace.

### 9. Rentabilidad (6.20)

`API/portfolio/profitability.service.ts` y la pantalla del Comité: el costo de encargos sin honorario y las horas de personas sin perfil de costo distorsionan el margen sin aviso. Mostrar aparte «costo sin honorario» y «N h sin costear; margen no confiable». Caso a mano: honorario 100,000 con costo 40,000, más un encargo sin honorario con costo 50,000. Utilidad 60,000 y, aparte, 50,000 sin honorario.

### 10. Carga, mensajes y contadores (4.6, 4.7 y 4.10)

- Si falla la carga, usar `LoadError` con «Reintentar» en tablero, expediente, horas, ficha de auditoría y de hallazgo.
- Traducir en un solo lugar (`WEB/lib/api-client.ts`): sin conexión, sesión vencida, sin permiso, datos inválidos y error del servidor. En la API, el mensaje de rol con el nombre del puesto en español.
- Los contadores de «Papeles de Trabajo» cuentan solo los 50 de la página: pedir los totales al servidor, con filtro de organización.

### 11. Restaurar plantillas (5.1)

El botón de administración reescribe las plantillas de sistema sin preguntar. Mostrar cuáles fueron modificadas, pedir confirmación y guardar antes una copia fechada. Revisar antes que «Duplicar» copie todo.

### 12. PBC y firma (7.1, 7.2 y 7.13)

- `API/pbc/pbc-items.util.ts` y `pbc-reminders.scheduler.ts`: un requerimiento atrasado deja al paquete en la última etapa y apaga los recordatorios de los demás. Calcular la etapa por fecha de vencimiento y mandar un solo correo por día. Los avisos al cliente siguen **apagados**: no encenderlos.
- Al mover una fecha, extender el enlace a 30 días después de la más lejana; mostrar «Enlace vigente hasta…». «Avisar al cliente» no debe decir «enviado» si el enlace venció o está bloqueado.
- `API/signatures/signature-requests.service.ts`: el plazo vence a la hora del envío. Debe vencer a las 23:59:59 del último día, hora de El Salvador.

### 13. Excel de excepciones (3.3)

Descargar todas las excepciones de un análisis, no solo las 10 de muestra: una hoja por prueba, con la fila del archivo original y columnas vacías para la respuesta del cliente y la conclusión del auditor. Prevenir fórmulas en los textos (celdas que empiezan con `=`, `+`, `-` o `@`).

## Lo que quedó fuera a propósito

- Recordatorios: un ajuste pedido tres días o más después de vencida la fecha, sin poner fecha nueva, no se recuerda.
- Excel de excepciones: las pruebas que agrupan registros (fraccionamiento, proveedores con la misma cuenta) listan el grupo, no cada registro. Sanciones y DTE no llevan número de fila.
- Nada de esta rama cambia el esquema de la base. Falta la revisión visual en un navegador.

## Espera decisión del dueño (no hacer)

- Error esperado sugerido en el muestreo: recomendado partir de cero o del error del año anterior, mostrando el efecto en la muestra.
- Umbrales puestos en la tanda 3: parecido de nombres 90 %, pago atípico más del doble de la mediana, «proveedor fugaz» con 90 días de archivo y 2 operaciones.
- Serie anual de los números de control de los DTE, con la fuente legal.
