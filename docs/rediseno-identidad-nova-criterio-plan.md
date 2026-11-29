# Rediseño y aplicación de identidad de marca Nova Criterio — plan de trabajo

**Origen del diseño:** canvas de Claude Design «Nova Criterio» — https://claude.ai/artifact/XN57ZNCpbPeaExgqn4Dq4m (lámina S1 = tres direcciones, S2 = paleta/contraste/tipo, S3 = componentes, P1–P6 = pantallas, R1 = informe PDF, L7 = logo final).
**Dirección elegida (2026-11-27, por el usuario):** **«Cuaderno contable»** — tabla con reglas finas, cifras tabulares, esquinas de 2 px, total con doble raya.
**Relación con el renombre de texto:** el nombre «Nova Criterio» ya está en `main` (merge `92e24e1`, sin desplegar; ver `docs/consolidacion-ramas-2026-11-27.md`). Este plan es la fase pendiente de esa rama: **color, logo y rediseño visual**.

## Reglas del plan
- Cada fase se puede desplegar sola y deja la aplicación usable. Mientras una pantalla no se migra, sigue con la paleta actual (azul `primary`); la antigua no se retira hasta la fase 4.
- Las pantallas se migran de a una, con la prueba de que lo no migrado no cambia.
- **Modelo por tarea** (regla global): el diseño ya está hecho y escrito en el canvas, así que se ejecuta con **Sonnet**; Haiku para pruebas y documentación sobre patrones existentes; Opus solo si aparece un fallo raro o una decisión de arquitectura de navegación.
- Nada se despliega sin aprobación del usuario. Ver «Decisiones abiertas».
- **REGLA DURA (usuario, 2026-11-28): el rediseño es solo visual. No se cambian, quitan, renombran ni reordenan las opciones existentes de las interfaces; tampoco su lógica (permisos por rol, módulos del plan con candado, modalidad Interna/Externa, avisos de fase, formularios, validaciones y textos de ayuda).** Lo que cambia es el aspecto y el lugar donde se muestra cada opción. Cada fase debe poder demostrarlo: la fase 1 lo hace con un registro congelado de las 48 opciones del menú contra el que las pruebas comparan, y con el acceso restilizado sin tocar su lógica.

## Valores de marca (resumen; fuente en código `apps/web/src/lib/brand/tokens.ts`)
| | Oscuro (base del diseño) | Claro |
|---|---|---|
| Fondo / panel / línea | `#0B2A30` / `#103842` / `#1E4A55` | `#F6F3EC` / `#FFFFFF` / `#D8D2C2` |
| Texto / secundario | `#E9E4D6` / `#93AAAD` | `#0B0E14` / `#5A5F66` |
| Acento (ocre) | `#B8934A` | `#8A6A1F` |
| Éxito / advertencia / error | `#3FB68B` / `#F0702A` / `#E5484D` (solo ícono) | `#1F7A58` / `#B24A12` / `#B8292E` |

Tipografías: **Space Grotesk** (títulos y nombre de la marca), **Inter** (cuerpo), **JetBrains Mono** (cifras y referencias, siempre tabulares), **Playfair Display** cursiva (solo el eslogan del logo).
Eslogan: «Inteligencia con criterio. Auditoría con confianza.» · firma «por NovaTech».

## Fases

### Fase 0 — Cimientos de la marca · **HECHA (2026-11-27), sin commit** · Sonnet
Sin cambio visible: nada consume todavía lo que se agrega.
- Valores de marca en un solo sitio (`lib/brand/tokens.ts`) con la función de contraste WCAG.
- Variables CSS `--nc-*` en `globals.css` para claro, oscuro y oscuro-según-el-sistema (`data-theme` en `<html>`; sin atributo, el del sistema).
- Tailwind: colores `nc-*`, familias `font-nc-display|nc-mono|nc-tagline` y `rounded-nc`. **No** se redefine `primary`, `font-sans` ni `font-mono` (las usan decenas de pantallas).
- `layout.tsx`: Space Grotesk, JetBrains Mono y Playfair Display como variables CSS con `preload: false`; el cuerpo sigue en Inter.
- Componente `NovaCriterioLogo` (`symbol`, `wordmark`, `lockup`; tono de marca o de una tinta) y `NovaTechIsotype`.
- **Pruebas** (`tokens.spec.ts`, 45): las cifras de contraste del diseño son ciertas; TypeScript, CSS y Tailwind dicen lo mismo; Tailwind no pisa lo existente; geometría del logo.
- **Verificación:** el CSS compilado de toda la aplicación antes y después solo **añade** líneas (0 quitadas); barrido de 22 mutaciones sin sobrevivientes.

### Fase 1 — Acceso y marco de la aplicación · Sonnet (revisión Opus del marco)
**Estado (2026-11-28): fase 1 en `main` (`64fc23d`, sin deploy). Fase 1b (páginas públicas y de acceso, favicon) CONSTRUIDA, SIN COMMIT NI DEPLOY.** Pendiente de ambas: verificación visual con sesión real y con enlaces reales. Detalle abajo.

**Fase 1b — qué cambió (solo aspecto):**
- **Firma y verificación** (`/firmar`, `/verificar`): marco (`PublicShell`), pantalla de error (`PublicError`) y las piezas compartidas (`signature/ui.tsx`: tarjeta, avisos por tono, indicador de pasos, botones, campos, pantalla de estado) con la identidad nueva; y los pasos interiores (código, documento, firma, verificación, visor de PDF), solo con equivalencias de clases.
- **Portal del auditado** (`/portal`): encabezado y pie con el logo, la pantalla del código y la página interior (solo equivalencias de clases).
- **Acceso:** el «papel rayado» pasó a una pieza compartida (`components/brand/LedgerPage.tsx`, con las clases de campo y botón) que usan el acceso, **crear contraseña** (`/auth/set-password`) y verificar acceso (`/auth/callback`).
- **Favicon** (`app/icon.svg`): el símbolo del logo, con modo claro y oscuro del navegador. Los títulos de pestaña ya decían «Nova Criterio».
- **Colores:** equivalencias fijas de la paleta anterior (azul, gris, verde, rojo, ámbar) a los tokens `nc-*`; esquinas de 2 px y sin sombras. Los textos sobre el acento usan `text-nc-on-accent` (sirve en claro y en oscuro).

**Cómo se garantizó que no cambió la lógica:**
- Las 9 piezas interiores (firma, verificación, portal) se pasaron con un script que **solo toca clases de Tailwind** y, después, compara contra la versión anterior quitando las clases de estilo: el resto del código (lógica, textos, atributos) es idéntico. La prueba se validó con controles negativos (detecta un cambio de texto, de condición, de llamada o de atributo).
- Huella (sha256) de la lógica de **crear contraseña** y de **verificar acceso**, además de la del acceso; textos presentes; marcas de `noindex` y `no-referrer` de firma, verificación y portal intactas.
- Una prueba exige que **no quede ningún color de la paleta anterior** en esas 15 superficies (con control de que la expresión sí los reconoce) y otra que el favicon sea el dibujo del logo.
- 80 pruebas en `components/layout`, web 888 verdes, mutaciones (16) detectadas tras corregir un hueco.

**No se tocó (queda para después):**
- **Precios** (`/precios`): la página está apagada (404); se restiliza al encenderla.
- **Pasos interiores sin verlos renderizados con un enlace real:** `DocumentStep`, `SignFlow`, `VerifyDocument`, `PdfViewer` y la página interior del portal (se vieron las piezas compartidas con datos de ejemplo, no estos flujos). Hace falta abrir un enlace de firma y uno del portal reales para dar la revisión visual por hecha.
- Razón social del pie del acceso (decisión pendiente).
**Decisión del usuario (2026-11-28): navegación = barra superior (opción B).** Comparación en https://claude.ai/artifact/FsUwV2q2LdQvfJysSgoV6U.
- **Menú de datos único** (`components/layout/nav-config.ts`): el árbol de opciones y su filtro (modalidad, rol, SUPER_ADMIN, plan) pasan de `Sidebar.tsx` a un módulo compartido SIN cambiar una línea de su contenido. **Registro congelado** (`__fixtures__/nav-golden.json`, generado desde la barra lateral de `main` antes del cambio): 10 grupos y 48 opciones con su ruta, rol mínimo, modalidad, fase y texto de ayuda; la prueba exige que el menú actual sea idéntico.
- **Barra superior** (`TopNav`): una pestaña por grupo con menú desplegable; los grupos con una sola opción visible son enlace directo; «Administración» (14 opciones) y los datos de la sesión (organización, rol, correo, cerrar sesión) pasan al menú del usuario. Mismo filtro, mismos candados del plan, mismas insignias de fase y mismos textos de ayuda que la barra lateral. En pantallas menores a 1280 px, botón de menú con todos los grupos.
- **Nombres de pestaña acortados** solo en la barra («Planificación», «Ejecución», «Horas», «Riesgos»); el nombre completo se conserva en el menú, en la ayuda y en la lógica del plan. Horas se abre en dos columnas **en el mismo orden de siempre, sin títulos de sección nuevos**.
- **Marco:** las 19 pantallas que usan `h-screen` se ajustan con una regla de CSS acotada al marco (alto − barra), sin editar esas pantallas.
- **Tema:** la fase 1 deja el tema fijo en CLARO (`data-theme="light"`): el contenido de las pantallas aún usa la paleta anterior y un tema oscuro solo en el marco se vería roto. El selector claro/oscuro/sistema se activa al terminar la fase 2.
- **Acceso (P1):** nuevo aspecto del logo, campos y botones; **sin tocar** los tres modos (contraseña, enlace mágico, recuperar), sus validaciones, mensajes ni el flujo.
- Fuente Space Grotesk con `preload` (la usa el logo en cada pantalla). Título de pestaña y favicon con la marca.
- **No se construye el buscador `Ctrl K` del diseño:** hoy no existe ninguna búsqueda global y pintarlo sería un botón falso. Queda como funcionalidad nueva para decidir aparte.
- Páginas públicas que ve el cliente del despacho (`/firmar`, `/verificar`, portal PBC): fase 1b.
- La barra lateral (`Sidebar.tsx`) queda en el repositorio sin usarse hasta la fase 4, para poder volver atrás con un solo cambio en `dashboard/layout.tsx`.

**Cómo se garantizó que no cambió nada (pruebas, 72 en `components/layout`):**
- El menú es **idéntico** al registro congelado (10 grupos, 48 opciones, mismos permisos, fases y ayudas, mismo orden).
- Para **36 combinaciones de rol y modalidad** (9 roles × 4), la barra superior alcanza exactamente el mismo conjunto de rutas que la lateral, sin repetir ninguna y en el mismo orden (Administración pasa al final).
- La regla del plan (oculta / con candado / normal) es **una sola función pura** (`navState`) que usan los cuatro lugares de la barra y que se probó contra la regla de la lateral.
- La lógica del **acceso** tiene una huella (sha256) del código anterior: estado, aviso de enlace vencido y los tres envíos son byte a byte los de antes; los textos de todos los modos siguen presentes.
- Barrido de mutaciones de estas protecciones (menú, filtro, barra, plan, acceso, marco): todos detectados tras cerrar dos huecos hallados.
- CSS compilado de toda la aplicación antes y después: solo desaparecen 2 reglas, ambas de los enlaces del acceso anterior.

**Desviaciones deliberadas (mínimas, a confirmar):**
- Un grupo sin ninguna opción visible (p. ej. «Cartera» para un Auditor, que la barra lateral mostraba como un grupo vacío) **no se pinta** en la barra superior: no ofrece nada que hacer.
- «Horas» se parte en dos columnas en el orden de siempre, **sin** los títulos de sección que mostraba la maqueta («Mi trabajo» / «Gestión de la firma»).
- Se descartó el buscador `Ctrl K` (no existe hoy).
- Sin sesión, el menú de usuario (con Administración y «Cerrar sesión») no se pudo ver renderizado; su código reutiliza el mismo filtro y las mismas reglas.

### Fase 2 — Componentes y pantallas de trabajo · Sonnet (pruebas de lógica: Haiku)
**Estado (2026-11-28): fase 2a «puente de paleta» CONSTRUIDA, SIN COMMIT NI DEPLOY.** Cambia el aspecto de TODAS las pantallas del dashboard sin tocar su código; la 2a ya está en `main` (`19a998c`).

**Fase 2b (2026-11-28): CONSTRUIDA, SIN COMMIT NI DEPLOY. Solo visual, sin cambiar opciones ni lógica.** (1) `font-mono` → JetBrains Mono con cifras tabulares vía el puente (`bridgeMono()`). (2) Fila de total con doble raya (`.nc-total` en `globals.css`) en 5 pantallas: proyectos, hojas de horas, cédula de cuenta, cédula maestra y balanza de comprobación. (3) Etiquetas del diseño: `StatusTag`/`FindingStatusTag`/`RiskTag`/`RiskBars` (`components/brand/NcTags.tsx`, tonos en `lib/brand/status-visual.ts`) en la lista de auditorías (estado y riesgo) y en hallazgos (severidad y estado); los textos y las abreviaturas siguen idénticos. Trampa corregida: `status-visual.ts` está fuera de las carpetas que escanea Tailwind → se agregó a `content` (sin eso las barras salían sin color); hay prueba. NO se convirtió la lista de auditorías de tarjetas a tabla (cambio estructural). Verificación: tsc limpio, lint 0 errores, 42 suites / 945 pruebas, y render real de las etiquetas y la doble raya en una página temporal (ya borrada). Falta: revisión con sesión real y el resto de pantallas con su componente propio.

**Por qué un puente y no pantalla por pantalla.** Hay ~206 archivos y ~14.000 usos de colores de Tailwind (`gray` 6.343, `blue` 1.631, `red` 1.248, `amber` 875, `emerald` 745…) más ~450 colores hexadecimales sueltos. Reescribirlos a mano, sin poder verlos con sesión, era enorme y arriesgado. En su lugar:
- Los nombres de color que ya usan las pantallas (`gray`, `slate`, `blue`, `emerald`, `green`, `red`, `rose`, `amber`, `yellow`, `orange`, `white` y `primary`) resuelven, **solo dentro del marco del dashboard** (`.nc-bridge` / `.nc-shell`), a los colores de la marca. Fuera del marco valen lo de siempre: cada color trae como valor por defecto el original de Tailwind (`rgb(var(--lg-gray-50, 249 250 251) / <alpha>)`).
- Los radios pasan a 2 px y las sombras se aplanan (lo que flota —menús, diálogos— conserva una sombra suave). Los títulos `h1`/`h2` usan Space Grotesk y las tablas, cifras tabulares.
- Código: `lib/brand/palette-bridge.ts` (equivalencias y generadores) → `app/nc-bridge.css` (**generado**, no se edita: `UPDATE_NC_BRIDGE=1 npx jest palette-bridge`) → `tailwind.config.ts`. El contenedor `<div className="nc-bridge contents">` está en `dashboard/layout.tsx` y **quitarle esa clase devuelve todas las pantallas a su aspecto anterior** (rollback de un cambio).
- Equivalencias: neutros → fondo / hover / línea / texto de apoyo / texto; azul → acento ocre; verde, rojo y ámbar/naranja → éxito, error y advertencia, con sus fondos suaves y una «tinta» más oscura para el texto fuerte sobre fondo suave; blanco → panel.
- Los ~450 hexadecimales sueltos (azul marino) se convirtieron en las clases con un script que **solo toca clases** y demuestra que el resto del código de cada archivo es idéntico (67 archivos, 441 clases, 0 diferencias de lógica). `Sidebar.tsx` se dejó intacto a propósito (si se vuelve a la barra lateral conserva su azul marino).
- Los colores `nc-*` de Tailwind ahora admiten opacidad (`bg-nc-accent/10`).

**Cómo se verificó (solo aspecto, nada cambia fuera del dashboard):**
- Comparación del CSS compilado antes y después: de 510 reglas del puente, **505 resuelven exactamente igual** con los valores por defecto; las otras 5 solo cambian una variable interna de sombras de color (`--tw-shadow-colored`), que ninguna pantalla usa (0 sombras con color en el código).
- Pruebas de las equivalencias, del CSS generado (debe coincidir con el generador), de que las paletas categóricas y el negro no se tocan, de que el ámbito lo define el marco y no la raíz, y de que no reaparezcan hexadecimales sueltos.
- Legibilidad de las parejas heredadas (`text-gray-500` sobre `bg-white`, `text-blue-700` sobre `bg-blue-50`, `text-white` sobre `bg-blue-600`…): **todas ≥ 4,5:1 en el tema claro**.
- Se vieron renderizados el mismo marcado «antes y después» lado a lado y tres pantallas reales (auditorías, riesgos y hallazgos) sin sesión (estados vacío y de carga).

**Pendiente antes de activar el tema oscuro (el selector claro/oscuro/sistema):**
1. Las paletas categóricas (violeta, índigo, púrpura, cielo, cian, verde azulado, rosa, fucsia, lima ≈ 1.200 usos) no pasan por el puente: en oscuro saltan. Decidir con ejemplos reales si se funden con el acento o se conservan.
2. Los campos sin fondo explícito quedan blancos en oscuro (falta una regla base para formularios con `color-scheme`).
3. En oscuro los fondos suaves de aviso casi no se distinguen entre colores (subir su opacidad en ese tema).
4. Cinco parejas heredadas quedan entre 3 y 4,5:1 en oscuro (enlace azul sobre blanco, texto azul sobre azul suave tono 100, texto blanco sobre azul, rojo y ámbar).
5. Colores escritos en línea (`style={{…}}`, ~127) y colores de gráficos (recharts) no pasan por el puente.

**Hallazgo aparte (anterior a este trabajo):** la cabecera de página (`Header.tsx`) muestra un botón «Buscar… ⌘K» y un botón del asistente de IA que **no tienen ninguna acción**. Se dejaron como estaban; conviene decidir si se implementan o se quitan.
- Componentes base (lámina S3): botón principal/secundario/de texto, campo, etiqueta de estado con ícono, indicador de riesgo, marcas de auditoría (✓ cotejado, ^ sumado, A ajuste, F por confirmar), tabla de cuaderno con fila de 32 / 40 px y **total con doble raya**, cifras tabulares a la derecha.
- Estados vacío y error (P5).
- Migración por prioridad: **lista de auditorías** (P2/P6, incluida la densidad compacta a 1024 × 768) → **papel de trabajo C-1** (P3) → **hallazgos** (P4) → papeles de trabajo restantes → Cartera, Horas, Comité, Administración.

### Fase 3 — Informes, correos y archivos generados · Sonnet
**Estado (2026-11-28): CONSTRUIDA, SIN COMMIT NI DEPLOY. Solo visual.**
- **Valores de marca del servidor:** `apps/api/src/common/brand/brand.ts` (paleta CLARA repetida de la web; `brand.spec.ts` comprueba que son idénticos a `tokens.ts` y que las etiquetas pasan 4.5:1).
- **Correos de la API** (`email.service.ts`): papel hueso, tarjeta blanca con regla fina, cabecera con doble raya, botón ocre de 2 px, códigos de verificación en mono. Sin cambio de textos, destinatarios ni enlaces.
- **PDF** (`pdf.service.ts` → `renderBrandedLayout` y pie): cabecera de papel con doble raya, nombre de marca en ocre, tabla de cuaderno (regla bajo el encabezado, líneas finas, cifras tabulares, `tfoot` con doble raya), etiquetas de gravedad con la paleta de marca. Los 153 grises azulados de las plantillas (`pdf-templates`, `coso-pdf`, `nia530-pdf`, `field-evidence-pdf`, `caats-pdf`, `evidence-sheet`) pasaron a los neutros de marca; el azul marino se retiró de todos. **Quedan sin tocar los colores con significado** (ámbar/verde/rojo de alertas y tablas, morado/azul de categorías).
- **Iconos:** `scripts/generate-brand-icons.mjs` genera 16/32/48/192/512, maskable 512 y `apple-icon.png` 180 en `public/icons` y `src/app`; `app/manifest.ts` (PWA) y `metadata.icons` en el layout (declarar `icons` desactiva los archivos por convención, por eso `icon.svg` y `apple-icon.png` se listan a mano; hay prueba).
- **Correos de Supabase Auth:** no viven en el código; plantillas listas para pegar en `docs/plantillas-correo-supabase-nova-criterio.md` (la aplicación la hace el usuario en el panel).
- **Decisiones que NO se tomaron (a confirmar):** (1) **tamaño carta**: la lámina R1 es carta, pero 6 llamadas fijan `A4` explícitamente (incl. el sellado de firmas); cambiarlo altera la paginación de documentos firmados → se dejó A4. (2) **DOCX/XLSX**: la plataforma no genera reportes DOCX y el XLSX es el motor de plantillas de papeles (contenido del usuario), no hay encabezado de marca que cambiar. (3) **Logo de una tinta en PDF/correo**: un correo necesita una imagen alojada en una URL pública y el PDF una fuente/imagen embebida; hoy el nombre va como texto. (4) **Fuentes** Space Grotesk/JetBrains Mono: el Chromium del VPS no las tiene instaladas, así que el PDF usa la alternativa del sistema hasta instalarlas. (5) `primaryColor` por defecto de una organización nueva sigue en `#0F2D4A` (es dato de la organización, no estilo).
- Verificación: tsc limpio en API y web, lint web 0 errores, API 73 suites / 1276 pruebas (21 de base de datos omitidas, como siempre), web 43 / 954; manifiesto y los 4 iconos responden 200 en el servidor local y las etiquetas `<link>` salen en el HTML. El PDF final (paginado) solo se puede ver en el VPS, donde está Chromium; se revisó el HTML.
- Informe PDF tamaño carta (lámina R1), reportes DOCX/XLSX, encabezados y logo de una tinta.
- Plantillas de correo de la API y de Supabase Auth (remitente y pie).
- Iconos de aplicación y de la página (PWA/favicon) en todos los tamaños.

### Fase 4 — Cierre · Haiku (la limpieza de la paleta antigua: Sonnet)
**Estado (2026-11-29): HECHA y DESPLEGADA (`a2ea549`).** Las fases 0–4 y el renombre están en producción desde el 2026-11-29 (el primer intento de build falló en `next/font` y dejó la web en 500 unos minutos; se relanzó: ver lección #50). Falta la revisión visual con sesión real.
- **`primary` retirado:** la página de precios (`/precios`, apagada) pasó a los tokens `nc-*` y al puente (`nc-bridge`); se eliminó la paleta `primary` de `tailwind.config.ts` y del puente (`PRIMARY_MAP`, `bridgeColors()`/`bridgeCss()` sin argumentos); el CSS generado perdió 12 líneas. Una prueba (`shell.spec.ts`) impide volver a usar clases `*-primary` y otra comprueba que la paleta no existe.
- **Guía de marca:** `docs/guia-de-marca-nova-criterio.md` (colores, tipos, cómo construir una pantalla, logo, correos/PDF, qué vigilan las pruebas). Los criterios de uso de una tinta vs color están marcados «por confirmar contra el canvas».
- **NO retirado (a propósito):** `Sidebar.tsx` (barra lateral anterior, sin usar; conserva su azul marino `#0F2D4A` y es el plan de vuelta atrás; `shell.spec.ts` lo protege), los hex en línea de gráficos/estilos (~127) y los nombres de color de Tailwind del código de las pantallas: siguen funcionando por el puente, que es la forma definitiva de migrarlos sin tocar cada pantalla. Retirarlos uno por uno cambia cientos de archivos sin cambio visible.
- **Pruebas de contraste y regresión:** ya cubiertas por `tokens.spec`/`palette-bridge.spec` (WCAG, legibilidad, valores originales fuera del marco); no se agregaron nuevas más allá de las de `primary`.
- **Sigue pendiente (decisiones del usuario):** tema oscuro y selector, razón social del pie, isotipo definitivo, tamaño carta, logo de una tinta en correo/PDF, fuentes en el Chromium del VPS, borrar `Sidebar.tsx`.
- Retirar el azul `primary` y los estilos sueltos cuando ya no quede ninguna pantalla que los use.
- Pruebas de contraste y de regresión sobre las pantallas migradas.
- Guía de marca breve para el equipo (qué color, qué tipo, cuándo la versión de una tinta).

## Decisiones abiertas
| # | Decisión | Propuesta | Cuándo hace falta |
|---|---|---|---|
| 1 | ~~Navegación~~ | **RESUELTA (2026-11-28): barra superior (B)**, con grupos desplegables y Administración en el menú del usuario | — |
| 2 | **Tema por defecto:** el diseño parte del oscuro | Claro fijo durante la fase 1; luego seguir el del sistema con selector manual | Fin de la fase 2 |
| 3 | **Razón social del pie:** «NOVATECH INTELLIGENT SYSTEMS, S.A. de C.V.» | Confirmar que es la correcta antes de publicarla | Fase 1 |
| 4 | **Isotipo NovaTech:** las láminas N1/N2 son variantes; las pantallas usan la versión «círculo con N» | Confirmar cuál es la definitiva | Fase 1 |
| 5 | **Desplegar el renombre de texto antes o junto con la fase 1** | Junto, para no mostrar el nombre nuevo con el estilo viejo | Antes de desplegar `main` |
| 6 | Antes de ese despliegue: `EMAIL_FROM_NAME="Nova Criterio"` **entre comillas** en el `.env` del VPS | — | Despliegue |

## Riesgos y cosas a cuidar
- **Error rojo en oscuro** (`#E5484D`) da 3.9:1: solo como ícono; el texto del error va en color principal (regla del diseño, verificada por las pruebas).
- **Fuentes:** `next/font` las descarga en el `build`; el VPS ya lo hace con Inter, pero hay que verificarlo en el primer despliegue que las use.
- **Densidad:** el diseño asume fila de 32 px y cifra de 12 px para el uso diario; revisar legibilidad con los auditores antes de migrar las pantallas más usadas.
- **Verificación visual:** exige sesión y el entorno local comparte base con producción; se verifica con el usuario o con una cuenta de demostración.
