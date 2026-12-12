# Verificación de afirmaciones «Por verificar» de Nova-AudiTech contra el código

Tarea T1 de la ola 1 (2026-12-12). Fuente de las afirmaciones: brief de NovaTech `docs/producto-kit/briefs/nova-auditech.md`, sección 3 (A1 a A88).
Código revisado: rama `claude/mejoras-ola1-auditech-42525a`, cortada de `fix/coso-defectos` (`d2d8ab1`), por delante de `origin/main` `4764640`.
**No se editó el brief: todo lo de abajo es una propuesta para que Juan decida.** Ninguna fila pasa a «Sí» por este documento; lo decide Juan.

Método: lectura del código y de las pruebas, con las rutas y líneas indicadas (se contrastó una muestra de ellas a mano). Se corrieron las pruebas que se nombran como «corrida»;
las demás se leyeron pero no se ejecutaron. Lo que depende del servidor de producción, de un auditor revisor, del abogado o de un recorrido en vivo queda en «Falta».
Los números de línea son de esta rama y pueden moverse.

## Resumen

| ID | Propuesta | Una línea |
|---|---|---|
| A5 | Por verificar | El catálogo cita 21 NIA en los nombres de los papeles; el código no comprueba que el contenido las cumpla. Falta un auditor revisor |
| A8 | **No decirla** (Por verificar) | Hay filtro por organización en el API, pero el aprendizaje cruzado toma hallazgos de otros clientes de la misma firma |
| A9 | Sí (con «estima») | Presupuesto contra real y margen con pruebas; es una estimación |
| A10 | Por verificar | Flujo completo en código y con pruebas; falta el abogado, el interruptor en el VPS y un recorrido en vivo |
| A16 | Por verificar | Es una lista de verificación calificada a mano, sin prueba propia del servicio |
| A17 | Por verificar | Ninguna fila «Sí» la respalda hoy; hay candidatas (ver abajo) |
| A23 | Por verificar | El compose de Stirling sigue en `:latest`; la versión fija está en una rama sin fusionar |
| A25 | Por verificar | Sin analítica ni fuentes de terceros en el código; el navegador sí contacta a Supabase; cabeceras del VPS sin verificar |
| A26 | Por verificar | La transcripción corre local; el texto y las fotos salen a IA externa |
| A40 | Por verificar | La evidencia del brief apunta al módulo equivocado; vigencia por documento no existe |
| A73 | Por verificar → Sí con ajuste | Se probó el lector con .xlsx, .xls, .ods y CSV; **se corrigió Debe/Haber**; falta verlo en vivo |
| A74 | Por verificar → Sí con ajuste | Reglas por rango, con pruebas; hay rangos sin cubrir |
| A75 | Por verificar | Código claro, sin prueba |
| A76 | Por verificar | Mecanismo real pero con cobertura parcial; sin prueba |
| A77 | Por verificar | Semáforo con botón manual; sin prueba |
| A78 | Por verificar | Con tres salvedades de redacción y un caso engañoso |
| A79 | Por verificar → Sí con redacción reducida | Bien cubierto por pruebas de reglas; la frase promete más que el código |
| A80 | Por verificar | Sin pruebas del flujo |
| A81 | **Sí (provisional)** | Tope de 300, plantillas y carga desde Excel con pruebas |
| A82 | Por verificar | Código y pruebas coinciden; hay que confirmar el interruptor en el VPS y probar un envío |
| A83 | **Sí (provisional)** | Rechazar con motivo y volver a entregar, con pruebas |

Pruebas corridas el 2026-12-12 sobre esta rama: 12 suites del API (497 pruebas pasan, 6 omitidas por necesitar Postgres), 33 de la lectura de balanza (web) y 27 de muestreo (servicio de IA). Ver el cierre del informe.

---

## Las once afirmaciones nuevas (A73 a A83)

### A73. Balanza desde Excel o CSV, y la pantalla muestra si cuadra
- **Qué hace el código:** la pantalla real es el importador del papel PT-FIN-B00 (`TrialBalancePanel.tsx:301` acepta `.csv .txt .tsv .xlsx .xls .ods`; lee la primera hoja con la librería `xlsx`). Montado en `SmartPaperSections.tsx`. Cuadra si la suma neta de los saldos actuales es menor a $1.
- **Dos pantallas:** la pestaña «Balance» del encargo (`TrialBalanceTab.tsx:393`, montada en `audits/[id]/page.tsx`) acepta solo `.csv` y `.txt`. No decir «Excel» si se muestra esa pestaña.
- **Corrección hecha:** el lector no entendía columnas **Debe y Haber** (tomaba Debe como saldo actual y Haber como anterior, sin avisar). Ahora, si hay Debe y Haber y no hay saldo actual, el saldo es Debe − Haber. Commit `f21da3e`.
- **Pruebas (nuevas, corridas):** `apps/web/src/lib/trial-balance-parse.spec.ts` genera archivos .xlsx, .xls y .ods con la misma librería, los lee igual que la pantalla y comprueba cuentas, saldos y cuadre; también CSV con separadores distintos, negativos entre paréntesis y filas descartadas con motivo.
- **Cuidado:** «Confirmar balance» **no bloquea** si no cuadra (`:276-281`). No decir «impide guardar».
- **Falta:** subir un `.xlsx` real en la pantalla y ver el mensaje de cuadre. Frase sugerida: «te muestra si cuadra antes de confirmar».

### A74. Clasificación por rangos, que el auditor revisa
- **Qué hace el código:** `autoMap` asigna sub-sumaria por rango de cuenta (`apps/web/src/lib/trial-balance-parse.ts`, rangos `SV_RANGES`). Botón «Auto-asignar rangos SV» (`TrialBalancePanel.tsx:585`), selector por cuenta (`:665`) y aviso de cuentas sin asignar. **No es IA.**
- **Huecos:** quedan «sin asignar» los códigos 1000-1099, 2000-2099 y desde 8000. La opción B-04b existe en el selector pero ningún rango la asigna.
- **Pruebas (nuevas, corridas):** `trial-balance-parse.spec.ts` (16 rangos, los códigos sin asignar y los cuatro primeros dígitos).
- **Falta:** revisar los rangos contra el catálogo de cuentas de una firma real.

### A75. «Propagar a Cédulas» llega a B-01..B-06 con saldos anteriores
- **Qué hace el código:** `propagateTrialBalance` (`paper-sections.service.ts:778-876`) solo corre desde PT-FIN-B00 y suma `saldo_actual`, `saldo_anterior` y `saldo_anterior2` por sub-sumaria, escribiéndolos en la S1 de PT-FIN-B01 a B06 (`:816-826`, `:861-865`).
- **Matices:** si una cédula no existe en el encargo se salta sin error (el mensaje dice «N de M»). La variación en $ y % **no** la calcula esta función: sale de la consolidación aparte (`paper-consolidation.service.ts:304-313`, que usa solo el saldo anterior) y de `LeadScheduleMasterView.tsx`.
- **Pruebas:** ninguna. **Falta:** propagar en vivo y ver S1 y las tablas de una cédula.

### A76. Si cambia una fuente, los papeles dependientes quedan «desactualizados»
- **Qué hace el código:** al guardar una sección, `onSectionUpdated` (`paper-graph.service.ts:33-102`) marca `isStale`, `staleSince` y `staleReason` en las secciones destino de cada vínculo; no toca papeles APROBADOS (`:53`). El auditor reconfirma guardando o con «Confirmar vigencia».
- **Cobertura parcial:** los vínculos de la plantilla financiera son B-00 S4 → B-01..B-06 S1, B-00 S1 → B-07 S1 y A-06 S3 → B-00 S6 (`audit-templates.service.ts:2229-2239`). Importar una balanza nueva (S1) marca solo B-07; las cédulas B-01..B-06 se marcan al guardar el clasificador (S4). Propagar o consolidar limpia la marca.
- **Pruebas:** ninguna de `onSectionUpdated`. **Falta:** cambiar la balanza en vivo y ver qué cédulas se marcan. A48, A50 y A54 cubren el papel consolidador y el grafo.

### A77. Semáforo por cuenta según materialidad
- **Qué hace el código:** `AccountSemaforo` (`TrialBalancePanel.tsx:735-794`): rojo si el saldo absoluto supera la materialidad global, amarillo si alcanza la de ejecución, verde si no, con texto de enfoque. Las materialidades salen de PT-A4 S3 y S4 (`paper-sections.service.ts:2802-2822`).
- **Matices:** se calcula con un botón manual y se guarda en S6; sin materialidad calculada el botón no aparece; no se recalcula solo.
- **Pruebas:** ninguna. **Falta:** verlo con una materialidad ya calculada.

### A78. Análisis horizontal con tres períodos
- **Qué hace el código:** `propagateFinancialAnalysis` (`paper-sections.service.ts:892-961`): columnas de saldo actual, anterior y año −2, variaciones en $ y %, y tendencia con umbral de ±1 % (`:920-927`). La tabla va por código de cuenta; el gráfico «Mayores variaciones» (`AnalyticsCharts.tsx:132-143`) ordena por porcentaje y muestra las 12 mayores.
- **Salvedades de redacción:** la tendencia sale solo de actual contra anterior, no de los tres períodos; el gráfico ordena por porcentaje, no por dólares.
- **Caso engañoso:** si el saldo anterior es 0 y el actual no, el % da «N/A» y la tendencia queda «→ Estable». Con la convención de signos (créditos en negativo), un pasivo que crece aparece como «Decreciente».
- **Pruebas:** ninguna. **Falta:** corrida en vivo con una cuenta nueva y un pasivo. Propuesta de cambio de código (Sonnet, S): marcar «Nueva» cuando el anterior es 0 y normalizar el signo por grupo.

### A79. Puente interina → final
- **Qué hace el código:** `buildBridge` (`apps/api/src/audits/visits/visit-rules.ts:295-357`) compara por cuenta, en centavos. En cuentas de balance alerta si el movimiento supera la materialidad de ejecución; en cuentas de resultados proyecta el final esperado como interina × factor de anualización y alerta si el desvío supera la ME y además el 20 % (`:200`). Leyenda «Referencia, no conclusión» en `VisitsBridge.tsx:79`.
- **La frase promete más:** el puente usa solo interina y final (`audit-visits.service.ts:299-300`), no las tres visitas; el «resultado final esperado» es una proyección lineal de las cuentas de resultados; las cuentas de balance no tienen esperado; solo aplica a EXTERNAL_FINANCIAL, FINANCIAL y EXTERNAL (`visit-workflow.ts:12`); un balance que no cuadra avisa pero no bloquea.
- **Pruebas:** `visit-rules.spec.ts` (bloque `buildBridge`, **corrida**), `visits-regression.spec.ts` y la de integración `audit-visits.service.integration.spec.ts:374`, que necesita Postgres (omitida en local).
- **Redacción que sí se sostiene:** «compara las balanzas interina y final por cuenta, proyecta el resultado esperado de las cuentas de resultados y alerta los desvíos; es una referencia, no una conclusión».

### A80. Cédula de diferencias, propuesta de opinión y libro de AJE
- **Qué hace el código:** `propagateDiferencias` (`paper-sections.service.ts:1129-1340`) reúne las diferencias de PT-FIN-C-SUST y las proyecciones de PT-NIA530, PT-NIA570, PT-NIA550 y PT-FIN-C-NORM, las compara con la materialidad global y la de ejecución y deja un semáforo con opinión sugerida. `propagateAjustes` (`:974-1112`) arma el libro de AJE en B-09 con asientos «Propuesto».
- **Matices:** el semáforo compara con la materialidad global (MG) y la de ejecución (UAE), no con la ME; suma las diferencias con signo; sin MG en A-06 no calcula S2 ni S3 (`:1276-1283`).
- **Pruebas:** ninguna del flujo. Lo que alimenta la proyección de NIA 530 sí tiene prueba nueva (`mus-evaluation.spec.ts`).
- **Falta:** corrida en vivo con diferencias y materialidad. La opinión la decide el auditor.

### A81. Solicitudes por paquete e ítems, plantillas y carga masiva desde Excel (300 ítems)
- **Qué hace el código:** tope de 300 ítems por paquete (`pbc-limits.ts:33`, aplicado en `pbc-items.service.ts:221`, `pbc.service.ts:123` y `pbc-templates.service.ts:125`); vista previa de importación que no guarda y luego alta con origen `IMPORT`; plantillas; exportación y formato vacío descargable.
- **Matices:** la carga acepta solo `.xlsx` (2 MB, 500 filas, con antivirus); los `.xls` antiguos se rechazan. Los 300 cuentan ítems manuales, de plantilla e importados.
- **Pruebas:** `pbc-items.service.spec.ts`, `pbc.service.spec.ts`, `pbc-templates.service.spec.ts`, `pbc-excel.util.spec.ts` (501 filas rechazadas y 300 de ida y vuelta) y `pbc-excel.service.spec.ts`; `pbc-items.service.spec.ts` **corrida**.
- **Propuesta: Sí (provisional)** con «Excel (.xlsx), hasta 300 ítems por paquete». Para mostrarlo en un video falta el recorrido en vivo (importar y entrar como cliente).

### A82. Avisos por correo y recordatorios
- **Qué hace el código:** `PBC_CLIENT_NOTICES_ENABLED` solo vale con el texto `true` (`pbc-notifier.service.ts:89-91`); sin la variable queda apagado, y `ecosystem.config.cjs:107` la pasa vacía por defecto. Además cada paquete tiene su interruptor `clientNoticesEnabled` (`schema.prisma:2386`, `true` por defecto) y los dos deben estar encendidos (`pbc-notifier.service.ts:203,242`). Las solicitudes anteriores a F1 los tienen apagados.
- **Avisos y recordatorios:** correo de «tienes una respuesta» y de rechazo; aceptar no manda correo; enfriamiento de 10 minutos por paquete. Los recordatorios son **por paquete**, no por ítem, se calculan sobre la fecha límite más próxima de lo pendiente, salen de 8:00 a 16:59 hora de El Salvador, no se mandan si el auditado pulsó «Terminé» ni a paquetes con menos de 1 día. Etapas: 4 a 7 días antes, 1 a 3 días antes, el día y los dos siguientes, y 3 o más días después.
- **Pruebas (corridas):** `pbc-reminders.scheduler.spec.ts`, `pbc-reminders.util.spec.ts` y `pbc-notifier.service.spec.ts`; integración `pbc-notices.integration.spec.ts` (necesita Postgres).
- **Falta (Juan):** confirmar en el VPS que el interruptor está encendido y probar un envío real. Hasta entonces, no mostrar ni prometer recordatorios.

### A83. El auditor acepta o pide ajustes con motivo, y el cliente corrige y vuelve a entregar
- **Qué hace el código:** solo se puede rechazar un ítem entregado y exige motivo de 1 a 2000 caracteres (`pbc-items.util.ts:33-46,70-71`); pasa a `REJECTED`, sube la ronda, apaga el «Terminé» y envía correo si los avisos están encendidos (`pbc-items.service.ts:432-515`). El portal deja volver a entregar un ítem rechazado (`pbc-items.util.ts:41,90`; `pbc-portal.service.ts:381-433`). Botón «Pedir ajustes» (`ItemPanel.tsx:198`). «No aplica» existe, con motivo obligatorio.
- **Pruebas (corridas):** `pbc-items.service.spec.ts`, `pbc-items.util.spec.ts` y `pbc-portal.items.service.spec.ts` («un requerimiento RECHAZADO se vuelve a entregar…»).
- **Propuesta: Sí (provisional).** Falta el recorrido en vivo para mostrarlo.

---

## Las diez afirmaciones anteriores

### A5. Papeles de trabajo según la estructura de las NIA
El catálogo `paper-catalogue.ts` tiene 63 papeles y cita las NIA 210, 220, 240, 250, 260, 265, 300, 315, 320, 505, 520, 530, 540, 550, 560, 570, 580, 610, 620, 700 y 701; `audit-templates.service.ts` las menciona unas 127 veces. El nombre del papel cita la norma, pero el código no comprueba que el contenido cumpla cada requisito (`paper-library.spec.ts:23-55` valida calidad formal, no cumplimiento).
**Por verificar.** Falta que un auditor revisor externo contraste papel por papel con cada NIA (pendiente ya anotado: A5).

### A8. «Cada firma ve solo sus datos»
44 apariciones de `assertInOrg`/`assertAllInOrg` en 13 archivos (`common/utils/tenant.util.ts:23-45`), y el patrón dominante es `findFirst({ id, organizationId })` (cerca de 1400 menciones de `organizationId`). `tenant.util.ts:4-14` reconoce que Prisma salta el RLS, así que la única barrera es el código de cada servicio, sin un guard global. En la muestra revisada no apareció un acceso por id abierto; los catálogos globales (`billing/plans`, `qaip/standards`, `watchlists`) lo son a propósito. Detalle menor: `qaip/assessments.service.ts:28` responde 403 y no 404, lo que confirma que el registro existe.
**Hallazgo que bloquea la frase:** `cross-audit-learning.service.ts:133-143`, si la entidad no tiene historial, toma auditorías del mismo tipo sin filtrar por cliente (otros clientes de la misma firma) y sus hallazgos (título y condición) entran al prompt (`:300-306`). No cruza entre firmas, pero rompe la confidencialidad entre clientes de una firma. La prueba `cross-audit-learning.paper-context.spec.ts:179-196` solo cubre rechazar otra organización.
**No decirla.** Falta decidir el aprendizaje cruzado (propuesta P6 en `docs/asistente-virtual-propuestas.md`) y una revisión de seguridad completa con una batería de pruebas entre firmas.

### A9. Presupuesto contra real y rentabilidad por encargo
`audits.service.ts:1124-1189` cruza horas presupuestadas y reales y calcula costo con el perfil de costo o el costo congelado del mes cerrado; el costo solo lo ve CAE o superior. `portfolio/profitability.service.ts:89-103` calcula el margen contra el honorario de Cobranza o de la propuesta y no inventa $0 si falta el dato. Es estimación: hay horas provisionales de meses sin cerrar y el cierre de horas viene apagado (`timesheet/hours-close.util.ts:53`).
Pruebas: `audits-budget-report.spec.ts`, `profitability.service.spec.ts` (costo congelado, margen, aislamiento), `frozen-rates.spec.ts`, `hours-close.*.spec.ts`.
**Propuesta: Sí**, con «estima», igual que A32. Falta verlo en vivo con el cierre apagado.

### A10. Firma electrónica por enlace
Enlace con token guardado como SHA-256 (`signature-public.service.ts:70`), código de 6 dígitos por correo guardado como HMAC (`:174`), consentimiento y aviso de privacidad v3 (`legal-texts.ts`), verificación de la huella del PDF antes de firmar (`:342`), evento `SIGNED` con `privacyVersion` (`:383`), bitácora encadenada (`signature-event-chain.util.ts:42-98`) y sellado con hoja de evidencia, sello de la organización (certificado autofirmado, `organization-seal.service.ts:19`) y sello de tiempo (`signature-sealing.service.ts:78-182`).
Interruptor: `signature-policy.service.ts:24-26`, apagado salvo `SIGNATURES_PUBLIC_ENABLED=true`; `ecosystem.config.cjs:102` lo toma del `.env` del VPS, así que **el código no dice si hoy está encendido**.
Pruebas: cadena de eventos (17 casos), código de verificación (20), firma (unos 20), sellado (17) y textos legales.
**Por verificar.** Falta: revisión del abogado (`docs/privacidad-firma-pendientes-abogado.md`), recorrido completo en vivo y confirmar el interruptor. Es firma simple, no certificada.

### A16. Autoevaluación de calidad con las Normas Globales 2024
`qaip/qaip-standards-seed.ts:20-126` siembra 8 estándares (12.1a/b, 8.4, 12.2, 12.3a/b/c, 8.3) y los componentes de las NIGC 1 y 2. `assessments.service.ts:52-145` arranca la autoevaluación por período, el auditor califica cada ítem en verde, amarillo o rojo con evidencia y notas, y la decisión exige todo calificado y toma la peor calificación. Es una lista de verificación calificada a mano; el tablero de desempeño calcula horas de capacitación y cobertura de certificaciones. No hay prueba propia de `assessments.service`.
**Por verificar.** Falta un revisor que contraste los códigos y textos con la norma, y una prueba del servicio. No decir «cumple» ni «certificado».

### A17. «Resultados Verificables» (eslogan)
Ninguna fila «Sí» la respalda hoy. Candidatas con código detrás, de mayor a menor solidez:
1. Bitácora encadenada de la firma (A51): con pruebas.
2. Verificador público del PDF sellado (`signature-public.sign.spec.ts:272-345`): con pruebas.
3. Cita textual de la IA comparada literalmente con la fuente; si no coincide queda `validadaCita:false` y no se puede aceptar ni promover (`field-evidence.service.ts:670-683`): sin prueba propia.
4. Huella SHA-256 al subir la evidencia de campo (`field-evidence.service.ts:171-185`): sin prueba propia.
5. Referencias entre papeles y grafo (`PaperReference`, `paper-graph.service.ts:33-65`): solo pruebas de acceso.
6. Ficha de riesgo que correlaciona por nombre de área (`risk-trace.service.ts:259`): sin pruebas de lógica.
**Por verificar.** Para que el eslogan tenga respaldo hacen falta pruebas de 3, 4 y 5 (tarea Sonnet, S cada una) y que Juan confirme A51.

### A23. El sello de tiempo solo envía una huella
El repositorio solo muestra que el PDF va a Stirling local (`pdf-tools.service.ts:201-208`, `127.0.0.1:8090`); qué manda Stirling a la autoridad está en su código, no aquí. Lista cerrada de autoridades y protección contra SSRF en `pdf-tools/tsa-url.util.ts:17-60`; el sellado prueba DigiCert y luego Sectigo (`signature-sealing.service.ts:61-70`) y **ambas van por HTTP por defecto** (`:22`); Sectigo por HTTPS depende de `SIGNATURE_TSA_URLS` en el servidor.
**`infrastructure/stirling-pdf/docker-compose.yml:22` sigue en `:latest`**; la versión fija 2.14.3 está solo en la rama `chore/stirling-version-fija`, sin fusionar.
**Por verificar.** Falta fusionar el compose fijo, recrear el contenedor en el VPS y que el abogado acepte la redacción.

### A25. Sin analítica de terceros; fuentes desde el propio dominio
Las fuentes son locales con `next/font/local` (`apps/web/src/app/layout.tsx:2-15`); no hay scripts ni dependencias de analítica. Cabeceras: `apps/web/next.config.js:50-58` solo en `/firmar`, `/verificar` y `/portal`; el API usa `helmet()` (`main.ts:27`); `deploy/nginx…conf` no tiene `add_header`, así que las cabeceras reales del VPS no se pueden verificar desde el repo.
**Matices:** el navegador sí contacta a Supabase (inicio de sesión y archivos con URL firmada) y a `avatars.githubusercontent.com` (`next.config.js:39`); la frase debe decir «analítica y fuentes», no «ningún tercero».
**Corrección al brief:** el enlace firmado del visor de Office dura **15 minutos** (`paper-file-viewer.service.ts:25`), no 2 horas. El visor está apagado salvo `OFFICE_ONLINE_VIEWER_ENABLED=true` (`:75-77`); `ecosystem.config.cjs` no reenvía esa variable, hay que confirmar cómo llega al proceso.
**Por verificar.** Falta inspeccionar las cabeceras en vivo (`curl -I` al VPS) y probar el visor con un archivo de Office ficticio.

### A26. La transcripción de audio se hace en nuestros servidores
Sí corre local: `whisper_service.py:19-33` usa faster-whisper en CPU; el audio llega por `/evidence/transcribe` (`routers/evidence.py:55-93`); la separación de hablantes (pyannote) también es local. **Sale a proveedores externos** por la cascada OpenRouter → Gemini → Claude (`llm_router.py:96-97`): el texto de la transcripción con extractos de otros papeles del encargo (`field-evidence.service.ts:793-843`), fotos completas y hasta 15 cuadros de video en base64 (`:644-666`) y, si falla Stirling, un PDF escaneado de hasta 15 MB a Gemini (`rag_pipeline.py:498-518`). El audio y el video originales no salen. Solo las entrevistas piden consentimiento (`:131-135`).
Pruebas: ninguna de transcripción ni de evidencia en `ai-service/tests`.
**Por verificar.** La frase es cierta si se limita al audio y se acompaña del aviso de que el análisis usa IA externa.

### A40. Bases de consulta de legislación y normas con IA
`apps/api/src/content-library` **no es el RAG**: es la biblioteca de procedimientos y preguntas COSO por organización. El RAG está en `ai-service/app/routers/rag.py` y las tablas `rag_documents` y `rag_chunks`. Bases listadas en `rag.py:335-348` (IIA_STANDARDS_2024, FISCAL_SV, AML_SV, CVPCPA_SV, NAIG_CCR_SV, entre otras) con el mapa por tipo de auditoría en `:353-375`. El contenido no está en el repo; no hay fecha de vigencia por documento (solo `revision`, `superseded_by`, `is_active`, `content_hash`), y la vigencia se escribe en el título como texto. `rag.py:346` aún describe `AML_SV` con «NRP-36 y Reglamento LCDA».
Aislamiento: los documentos de una organización solo se mezclan con los globales (`rag_pipeline.py:292-297`). Pruebas: `test_rag_policy.py` cubre la cascada de proveedores y el umbral, no la vigencia.
**Por verificar.** Corregir la evidencia del brief (apunta a `content-library`) y que el abogado o un contador revise la vigencia de cada ley. No decir «actualizada».

---

## Afirmaciones A84 a A88 (asistente) y los muestreos (A34, A71)

- **A84 a A87:** ver `docs/asistente-virtual.md`. Se confirmó en código: chat con 14 perfiles, botones del papel con datos reales y pruebas de aislamiento (`paper-ai-assist.service.spec.ts`, **corrida**).
  Cuidado con A86: «si no hay información suficiente lo dice» es cierto para el borrador de procedimientos (`assessPaperContext`), **no** para la sugerencia de sección ni para el chat.
- **A88 (No) se mantiene:** el chat no tiene herramientas ni lee datos del encargo.
- **A34 y A71 (muestreos básicos):**
  - Muestras: MUS `n = VL × FC / (ET − EE × FE)` con factores AICPA fijos (70 a 99 %); atributos por tabla AICPA con desviación esperada 0 y una aproximación proporcional cuando hay desviación esperada. El factor de expansión del MUS es un valor fijo de 1,6 para todo nivel de confianza (la tabla AICPA lo varía): es una simplificación, hay que decirla si se explica el método.
  - Selección MUS por suma acumulada con semilla (`sampling.py:204-239`): intervalo = total / n, arranque aleatorio reproducible, una marca por intervalo; las partidas ≥ intervalo salen siempre. Si una partida grande recibe varias marcas se selecciona una sola vez, así que la muestra puede tener menos de n partidas (con partidas ≥ intervalo).
  - Evaluación de resultados: error más probable, precisión básica, ampliación de precisión y **límite superior de error** (UEL), con factores de confiabilidad de Poisson calculados (`reliability-factor.ts`, `mus-evaluation.ts`).
  - **Pruebas nuevas:** `apps/ai-service/tests/test_sampling.py` (27, incluidas 300 semillas por propiedad) y `apps/api/src/working-papers/mus-evaluation.spec.ts` (19, con los factores AICPA 3,00/4,75/6,30/7,76 al 5 %, 2,31/3,89/5,33 al 10 % y 4,61/6,64 al 1 %). Antes de esta rama no había ninguna prueba de muestreo en el servicio de IA.
  - No se integró ningún método de muestreo avanzado (decisión de Juan del 2026-12-10).
