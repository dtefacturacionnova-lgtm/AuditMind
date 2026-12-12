# Asistente virtual: propuestas que esperan decisión de Juan

Complementa `docs/asistente-virtual.md`. **Nada de esto está construido.** Cada punto toca la base de datos, un proveedor o el alcance comercial, por eso quedan como propuesta y no como código.
Modelo sugerido para ejecutar cada uno, según la regla de planes de trabajo: el diseño ya está aquí; la implementación puede hacerla Sonnet salvo donde se indica.

## P1. Guardar el historial del chat en el servidor (Sonnet, M; requiere SQL)
**Hoy:** el historial vive solo en el navegador (`dashboard/ai/page.tsx`, estado `messages`) y no queda registro de quién preguntó qué.
**Propuesta:** tabla `AssistantConversation` (id, organizationId, userId, agentType, auditId opcional, createdAt) y `AssistantMessage` (conversationId, role, content, model, createdAt),
con clave foránea compuesta a la organización, RLS activo sin permisos para `anon`/`authenticated`, y SQL manual con su `.REVERSA.sql` en `infrastructure/db-migrations/`.
`POST /ai/chat` guardaría el mensaje y la respuesta; `GET /ai/conversations` listaría solo las del usuario y la organización.
**Decisiones de Juan:** (1) plazo de conservación de las conversaciones (hoy no hay política); (2) si el administrador de la organización puede verlas; (3) aviso al usuario de que se guardan.
Sin esas tres respuestas no se debe construir: guardar conversaciones crea una obligación de retención y acceso que el abogado debe revisar (`docs/privacidad-firma-pendientes-abogado.md`).

## P2. Darle herramientas de lectura al chat (Opus/Fable diseño → Sonnet; puerta de visto bueno)
**Hoy:** el chat no consulta datos del encargo (afirmación A88 = «No»). Para poder decir «busca en tus datos y responde con la fuente» el chat necesita herramientas.
**Diseño mínimo propuesto:** el modelo recibe herramientas de **solo lectura** que el API ejecuta con la sesión del usuario (nunca con una cuenta de servicio):
`buscar_hallazgos(auditId, texto)`, `resumen_encargo(auditId)`, `listar_papeles(auditId)`, `leer_papel(paperId)`, `buscar_en_expediente(auditId, texto)`.
Reglas: cada herramienta pasa por `assertInOrg` y por `visibleAuditWhere(user)`; el resultado cita el papel o hallazgo de origen (código y título) para que el auditor lo abra;
ninguna herramienta escribe; el tope de caracteres por respuesta es fijo; el chat debe negarse si la herramienta no devuelve nada en vez de inventar.
**Pruebas obligatorias antes de afirmarlo:** aislamiento entre organizaciones (una consulta con el id de un encargo de otra organización devuelve 403 y no llama a la IA), modo investigación, y un banco de preguntas con respuesta esperada.
**Decisión de Juan:** esto manda más datos del encargo a proveedores externos que hoy; cambia lo que se debe decir sobre privacidad (A7, A20 a A26).

## P3. Garantía de no retención también en los respaldos (Sonnet, S; decisión de proveedor)
**Hoy:** a OpenRouter se le pide `data_collection: deny`; los respaldos a Gemini y Claude no llevan una garantía equivalente y se activan ante cualquier fallo.
**Opciones:** (a) quitar el respaldo para funciones con datos del cliente; (b) usar solo proveedores con un acuerdo de no retención firmado; (c) dejar como está y decirlo en la política de privacidad.
La decisión es contractual (acuerdos de tratamiento de datos) y la toma Juan con el abogado.

## P4. Medir la calidad con un banco de preguntas (Haiku para armarlo, Sonnet para el arnés)
Armar 40 a 60 preguntas con respuesta esperada y fuente (normativa en las bases RAG y datos de una organización de demostración) y un script que las corra contra el chat y los botones y reporte la tasa de acierto con la salida guardada.
Hasta que exista, la ficha dice «calidad no medida» y no se debe publicar ningún porcentaje. Referencia de método: `scripts/banco-asistente.ts` de Nova Tributo.

## P5. Rol y plan del chat
Esta rama exige rol AUDITOR o superior en `POST /ai/chat`. Si Juan quiere que el rol de solo lectura o el auditado también puedan consultar el chat, hay que decidir qué ven: hoy el chat no lee datos, pero con P2 sí.

## P6. Aprendizaje cruzado entre clientes de la misma firma (decisión de producto)
`cross-audit-learning.service.ts:108-160`: si la entidad auditada no tiene historial, toma hallazgos de otros encargos del mismo tipo de la organización, que pueden ser de otros clientes de la firma.
**Opciones:** (a) quitar el respaldo y sugerir solo desde la biblioteca curada (cambio de 10 líneas); (b) dejarlo con un interruptor por organización, apagado de fábrica; (c) dejarlo y documentarlo para el cliente.
**Hasta decidir, A8 («cada firma ve solo sus datos») no puede pasar a «Sí».**
