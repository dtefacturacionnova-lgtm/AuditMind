# Ficha del asistente virtual de Nova-AudiTech

Ficha para marketing, verificada contra el código de esta rama (`claude/mejoras-ola1-auditech-42525a`, a partir de `d2d8ab1`) el 2026-12-12.
Cada dato lleva su archivo; lo que no se pudo comprobar está marcado. **Léela completa antes de escribir un texto de campaña:** el asistente
tiene dos caras distintas y solo una de ellas lee datos reales del encargo.

## Resumen en una línea

Nova-AudiTech incluye un **chat con 14 perfiles de IA** (le preguntas en tus palabras y responde en lenguaje natural) y **botones de ayuda dentro
del papel de trabajo** que sí leen los datos de tu encargo y proponen un texto que el auditor acepta, edita o descarta.
**El chat no consulta los datos de tu encargo.** Solo los botones lo hacen.

## 1. Qué hace hoy (comprobado)

### El chat (pantalla «Asistente IA», y los paneles dentro de la auditoría y del papel)
- Respuesta en lenguaje natural a lo que escribes, con el historial de la conversación abierta. `apps/api/src/ai/ai.controller.ts` (`POST /ai/chat`) → `apps/ai-service/app/routers/agents.py` (`/agents/chat`).
- 14 perfiles, cada uno con su propio texto de sistema: MINERVA (coordinación), SCRIPTORIUM (programas de trabajo), ARGUS (controles internos), HERMES (forense financiero), CICERO (informes), SOCRATES (entrevistas), CASSANDRA (riesgos), VULCANO (TI), SENADO (cumplimiento), ATLAS (ESG), FENIX (seguimiento de recomendaciones), FISCUS (tributario), SHERLOCK (anomalías) y MINERVA QAIP (calidad). `apps/web/src/app/dashboard/ai/page.tsx:9-122`, `apps/ai-service/app/services/agent_prompts.py`. **Son perfiles de redacción del mismo modelo de lenguaje, no módulos separados.**
- Ocho de los perfiles de la pantalla (MINERVA, SCRIPTORIUM, ARGUS, CICERO, FISCUS, MINERVA QAIP, VULCANO y CASSANDRA) buscan además en las bases de normativa del sistema y citan fragmentos: el tipo de encargo decide la base (fiscal → `FISCAL_SV`, AML → `AML_SV`, interna → `IIA_STANDARDS_2024`, gubernamental → `NAIG_CCR_SV`, auditoría externa financiera → `CVPCPA_SV`). `agents.py:15-18, 20-30`.
- Modelos: OpenRouter como vía principal, con respaldo a Gemini y luego a Claude. `apps/ai-service/app/services/llm_router.py:96-97`. Qué modelo concreto responde lo define el servidor y puede cambiar; **la pantalla ya no nombra «Gemini Flash»** (corregido en esta rama).
- Acceso según el plan de la organización (`entitlements.service.ts:112-124`) y rol AUDITOR o superior (`@Roles(UserRole.AUDITOR)`, agregado en esta rama; prueba en `apps/api/src/ai/ai.chat.spec.ts`).

### Los botones del papel de trabajo (leen datos reales del encargo)
| Botón | Qué lee | Qué entrega | Dónde |
|---|---|---|---|
| Sugerir contenido de una sección | Las demás secciones del papel, título, alcance y tipo del encargo, y normativa de la base que corresponde al tipo de encargo | Un texto (o filas de una matriz) como **sugerencia**; no cambia la sección hasta que el auditor la acepta | `working-papers/paper-sections.service.ts:269-400` |
| Mejorar redacción / Borrador del desarrollo de un procedimiento | Una ficha del papel y del encargo armada **en el servidor** (no lo que mande el navegador) y normativa del marco | Texto propuesto; si el papel no tiene contexto suficiente **no llama a la IA** y dice qué falta | `working-papers/paper-ai-assist.service.ts`, `paper-ai-context.ts` |
| Sugerir procedimientos | Papel y encargo, la biblioteca curada del papel con los ajustes de la organización, y los hallazgos de hasta 5 encargos anteriores **de la misma entidad auditada**; si la entidad no tiene historial, usa hallazgos de otros encargos **del mismo tipo de la organización**, que pueden ser de otros clientes de la firma | Lista de procedimientos propuestos con su justificación, marcados como de biblioteca o de IA | `working-papers/cross-audit-learning.service.ts:108-160` |
| Evaluación COSO asistida | Los datos del encargo que arma el API para el servicio de IA (`POST /coso-assess`) | Una propuesta de evaluación; el puntaje ponderado lo calcula el sistema y el auditor revisa antes de aplicar | `committee/coso-score.util.ts`, `CosoAssessmentPanel.tsx`, `ai-service/app/routers/scriptorium.py` (verificado solo hasta el nombre de la ruta) |
| Análisis multi-año (ATLAS) | De 2 a 6 encargos de la organización con sus hallazgos | Indicadores de recurrencia entre años; la decisión es del auditor | `ai/ai.controller.ts:332-415`, `ai-service/app/routers/agents.py` |

## 2. Qué datos del usuario consulta y cómo se aísla entre clientes

**El chat** envía al servicio de IA: tu mensaje, el historial de esa conversación, el título y el tipo de la auditoría y el nombre de la
organización que arma el navegador, y la normativa recuperada de las bases. **No lee papeles, hallazgos, horas ni archivos del encargo.**
(Los paneles mandan más campos, como el número de papeles y hallazgos, pero el servicio de IA solo usa título, tipo y organización:
`agent_prompts.py:324-351`. Los textos de los paneles que decían «acceso al contexto completo» se corrigieron en esta rama.)
Desde esta rama el API envía además el identificador de la organización **tomado de la sesión, nunca del cuerpo de la petición**
(`ai.service.ts`, probado en `ai.chat.spec.ts`), de modo que la búsqueda incluya los documentos de la biblioteca de esa organización.

**Los botones** consultan la base de datos con estas barreras, todas verificadas en el código:
- El papel debe pertenecer a la organización del usuario, si no el API responde 403 (`paper-ai-assist.service.ts`, `paper-sections.service.ts:34-44`). Prueba de aislamiento: `paper-ai-assist.service.spec.ts` («rechaza un papel de otra organización»; además no llama a la IA ni a la búsqueda).
- Modo investigación: un encargo reservado solo se ve con el equipo asignado o con CAE/ADMIN (mismas pruebas).
- Análisis multi-año: la consulta filtra por la visibilidad del usuario y, si alguno de los encargos pedidos no le pertenece, rechaza todo (`ai.controller.ts:340-358`).
- **Excepción conocida (afirmación A8):** al sugerir procedimientos, si la entidad auditada no tiene historial, el sistema toma hallazgos de otros encargos del mismo tipo **dentro de la misma firma**, que pueden ser de otros clientes. No cruza entre firmas, pero afecta la confidencialidad entre clientes de una misma firma. Es una decisión de producto pendiente de Juan (ver `docs/asistente-virtual-propuestas.md`).
- Biblioteca y búsqueda en normativa: la búsqueda devuelve documentos globales y los de la propia organización, nunca los de otra (`apps/ai-service/app/services/rag_pipeline.py:292-297`).
- El servicio de IA solo acepta llamadas del API con una clave interna.

**Qué sale del sistema:** el contenido que se manda a la IA viaja a un proveedor externo (OpenRouter, y como respaldo Gemini o Anthropic) **sin anonimizar**.
Se le pide a OpenRouter que no guarde ni entrene con los datos, pero eso lo cumple el proveedor y no está verificado; el respaldo a Gemini no lleva esa petición.
La organización no puede apagar la IA ni elegir proveedor. Estas condiciones deben decirse con exactitud o no decirse (ver §5).

## 3. Qué NO hace

- **El chat no consulta tus datos.** No puede responder «¿cuántos hallazgos abiertos tiene mi encargo?» ni resumir tus papeles: no tiene herramientas ni consultas a la base de datos.
- **No actúa sin confirmación.** Ninguna función de IA escribe en el expediente por sí sola: las sugerencias de sección y los borradores quedan como propuesta hasta que el auditor las acepta (`paper-sections.service.ts:261-267`; `CosoAssessmentPanel.tsx`).
- **No guarda las conversaciones del chat en el servidor.** El historial vive en el navegador y se pierde al cerrar la pantalla; no hay registro de quién preguntó qué. (Propuesto, no hecho: `docs/asistente-virtual-propuestas.md`.)
- **Calidad no medida.** No hay un banco de preguntas ni una tasa de acierto del chat. Lo que sí hay son pruebas automáticas de las barreras (aislamiento, contexto mínimo, recorte de la ficha), no de qué tan buenas son las respuestas.
- **Si no sabe, no siempre lo dice.** Los botones de procedimientos sí se niegan cuando falta contexto; el chat y la sugerencia de sección no tienen esa regla comprobada.
- **No hay consentimiento previo por uso de IA** (solo las entrevistas lo piden) ni política de retención definida.
- **No es un experto certificado.** Los perfiles son textos de sistema distintos del mismo modelo.

## 4. Cinco conversaciones de ejemplo (datos ficticios)

> Son **ilustrativas**, escritas a mano para marketing con una empresa inventada («Comercial Ejemplo, S.A. de C.V.»). No son capturas de pantalla ni salidas medidas del
> sistema. Antes de usarlas en un video hay que grabarlas en una organización de demostración y reemplazar el texto por lo que responda el producto.

**1. Chat con SCRIPTORIUM: un programa de trabajo desde una pregunta general** *(el chat responde en general; no lee el encargo)*
> Tú: Necesito un programa de trabajo para probar el ciclo de compras de una distribuidora mediana.
> SCRIPTORIUM: Propongo cinco bloques: aprobación de órdenes de compra, recepción de mercadería, registro de facturas de proveedores, pagos y conciliación de la cuenta por pagar. Para cada uno, un procedimiento de ejemplo… *(el auditor lo adapta y decide)*

**2. Chat con FISCUS: una consulta normativa con la fuente** *(usa la base `FISCAL_SV` cuando el encargo es fiscal)*
> Tú: ¿Cada cuánto se presenta la declaración de IVA y qué soporte debo pedir para el débito fiscal?
> FISCUS: Responde con el plazo y los soportes que encuentra en la base, y cita el fragmento de la norma. *(Verifica siempre con el texto vigente.)*

**3. Botón «Sugerir» en una sección del papel** *(lee las demás secciones y el alcance del encargo)*
> Papel «Conciliación del débito fiscal de IVA», sección «Objetivo» vacía. El auditor pulsa el botón.
> Sugerencia: «Conciliar el débito fiscal declarado en el ejercicio con el libro de ventas de Comercial Ejemplo, S.A. de C.V., e identificar diferencias.» → **Aceptar / Editar / Descartar.** El texto no se guarda hasta que el auditor decide.

**4. «Borrador del desarrollo» sin información suficiente** *(se niega en vez de inventar)*
> Procedimiento con título «Revisar» en un papel sin alcance ni secciones llenas.
> Respuesta: «Falta información para redactar un borrador útil: define el alcance del encargo o completa al menos una sección del papel.» *(no se llamó a la IA)*

**5. Análisis multi-año (ATLAS) sobre tres encargos** *(lee los hallazgos de los tres encargos de la organización)*
> El auditor elige las auditorías 2024, 2025 y 2026 de la misma entidad.
> Resultado: «El hallazgo sobre falta de conciliación bancaria mensual aparece en los tres años; el de segregación de funciones en caja, en dos.» → indicador para que el auditor decida.

## 5. Frases que se podrían afirmar

Solo con **A84 a A87** del brief y con las correcciones de esta ficha. Cuando Juan confirme, estas frases tienen respaldo en el código y en pruebas:

| Frase | Respaldo | Cuidado |
|---|---|---|
| «Un asistente de IA integrado: le preguntas en tus propias palabras y responde en lenguaje natural.» | `ai.controller.ts` `POST /ai/chat`; pantalla `dashboard/ai` | No decir «piensa» ni «entiende». Disponible según el plan |
| «Catorce perfiles de asistente por tema: planificación, controles, fiscal, forense, calidad y más.» | `agent_prompts.py`, `ai/page.tsx` | Son perfiles del mismo modelo, no «expertos» |
| «En el papel de trabajo, la IA propone un texto con el contexto de tu encargo; tú aceptas, editas o descartas.» | `paper-sections.service.ts`, `paper-ai-assist.service.ts` + pruebas | Es el botón del papel, no el chat |
| «Los botones del papel leen solo datos de tu organización.» | `paper-ai-assist.service.spec.ts` (aislamiento) | Aislamiento probado en estos botones; **no** decir «cada firma ve solo sus datos» en general (A8 sigue abierta) |
| «Detecta la recurrencia de hallazgos entre años.» | `ai.controller.ts:332-415` | Es un botón, un indicador; no «detecta fraude» |
| «Cuando falta información, el borrador de un procedimiento te lo dice en vez de inventar.» | `paper-ai-context.spec.ts` (`assessPaperContext`) | Solo el borrador de procedimientos; no el chat |

**No afirmar (hoy):** «busca en los datos de tu encargo y responde con la fuente» (A88: falso para el chat); «tus datos no salen de tu firma»; «no se entrena con tus datos»;
«anonimizamos»; «la organización puede apagar la IA»; «el asistente conoce todo tu expediente».

## 6. Cambios hechos en esta rama y pendientes

Hechos (commit `ad01911`): textos honestos de los paneles; etiqueta «Respuesta rápida / Análisis profundo» en lugar de «Gemini Flash»; aviso en la pantalla de que lo escrito sale a un proveedor externo;
la organización de la sesión viaja al servicio de IA; `POST /ai/chat` exige rol AUDITOR o superior.

Pendientes (diseño en `docs/asistente-virtual-propuestas.md`; requieren decisión de Juan porque tocan base de datos, proveedores o alcance comercial):
guardar el historial del chat en el servidor, darle herramientas de lectura al chat, garantía de no retención también en los respaldos, y medir calidad con un banco de preguntas.
