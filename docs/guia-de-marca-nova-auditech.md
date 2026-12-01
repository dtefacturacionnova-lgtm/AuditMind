# Guía de marca Nova-AudiTech — para quien programa o diseña en el proyecto

Fuente de verdad: **Manual de marca 1.0** (29 nov. 2026), copia en `docs/brand/Manual-de-marca-Nova-AudiTech.pdf` (y `docs/brand/LEEME.md`, que explica los archivos). Esta guía lo traduce al código. Dirección visual: **«Cuaderno contable»** (tabla con reglas finas, cifras tabulares, esquinas de 2 px, total con doble raya). Origen: canvas de Claude Design https://claude.ai/artifact/XN57ZNCpbPeaExgqn4Dq4m. Plan de la primera etapa: `docs/rediseno-identidad-nova-auditech-plan.md`.

**Regla de oro:** la identidad es solo visual. Nunca se cambian, quitan, renombran ni reordenan las opciones de una pantalla ni su lógica (permisos, candados del plan, formularios, validaciones, textos de ayuda).

**Dos marcas que no se mezclan:** *Nova-AudiTech* (el producto: ocre) y *NovaTech* (la empresa: coral #FF5A36, solo para la empresa). **Dentro de Nova-AudiTech el coral está prohibido.**

## 1. Colores

La fuente única es `apps/web/src/lib/brand/tokens.ts`. En la API, `apps/api/src/common/brand/brand.ts` repite la paleta clara y una prueba comprueba que son idénticas.

| Uso | Claro (papel y correo) | Oscuro |
|---|---|---|
| Fondo | `#F6F3EC` | `#0B2A30` |
| Panel (tarjetas) | `#FFFFFF` | `#103842` |
| Línea | `#D8D2C2` | `#1E4A55` |
| Línea fuerte | `#C9C3B2` | `#2C5E6B` |
| Texto | `#0B0E14` | `#E9E4D6` |
| Texto secundario | `#5A5F66` | `#93AAAD` |
| **Acento (ocre)** | `#8A6A1F` | `#B8934A` |

- **El ocre es el único acento y se usa como máximo dos veces por pantalla** (normalmente el botón principal y un elemento activo). No decora.
- Todo texto cumple un contraste mínimo de 4.5:1.
- El **tema oscuro todavía no está activo** (la aplicación va fija en claro): faltan las paletas de categorías, los campos de formulario y 5 parejas de contraste. Los tokens oscuros ya están definidos; no lo actives sin revisarlo (ver plan, decisión 2).

### Semáforo (riesgo y estado) — una sola escala

Fuente: `apps/web/src/lib/brand/semaforo.ts` (web) y `brand.ts` (API; una prueba comprueba que coinciden). **Rojo, naranja, amarillo, verde y gris son solo para riesgo y estado, nunca decoran** (ni categorías, ni tipos, ni series de un gráfico que no sea riesgo).

| Color | Significa |
|---|---|
| Rojo `#E5484D` | Riesgo crítico, error, fraude, incumplimiento |
| Naranja `#F0702A` | Riesgo alto, alerta, anomalía, plazo por vencer |
| Amarillo `#F2C200` | Riesgo medio, precaución, en revisión |
| Verde `#3FB68B` | Riesgo bajo, conforme, subsanado |
| Gris `#8A9496` | Sin evaluar, cerrado, no aplica |

- **Orden fijo:** rojo, naranja, amarillo, verde, gris. El ocre y el coral no son semáforo.
- **Riesgo en cuatro niveles:** Crítico (4 barras), Alto (3), Medio (2), Bajo (1). Etiqueta con **relleno del color, ícono de barras y texto en tinta oscura `#0B0E14`**, esquinas de 3 px, **sin píldora**. Componente único: `RiskTag` (`components/brand/NcTags.tsx`); estados: `StatusTag` y `FindingStatusTag`. En el PDF: clases `.badge-critical/-high/-medium/-low` (con barras) y `.sem-*` (estados) de `pdf.service.ts`.
- **El color nunca va solo** (siempre texto, y barras en el riesgo) y **el amarillo nunca es texto** (no existe clase `text-sem-*`; una prueba lo vigila).
- Estados: vencido = rojo; riesgo aceptado = naranja; en revisión = amarillo; aprobado = verde; cerrado y cancelado = gris; borrador, planificación y en progreso = etiqueta neutra.
- `Mínimo` e `Informativo` cuentan como Bajo; lo que no se reconoce es «sin evaluar» (gris). La traducción de claves del producto a niveles es `riskLevelFromKey`.
- **Mapa de calor 5 × 5** (`RiskHeatmap`): puntaje = probabilidad × impacto; Bajo 1–4, Medio 5–9, Alto 10–16, Crítico 20–25. Como el riesgo residual puede dar 17–19, **Alto cubre 10–19** (decisión del proyecto, `HEAT_CUTS`). Los tableros y las estadísticas del registro de riesgos usan estos mismos cortes (`riskLevelFromScore`).
- En escala de grises, cada nivel se distingue por el texto y el número de barras.

## 2. Tipografía

| Rol | Fuente | Cuándo |
|---|---|---|
| Títulos y nombre de la marca | **Space Grotesk** 500/600 | `h1`, `h2`, encabezados de sección |
| Cuerpo | **Inter** 400/500/600 | texto corrido, formularios, tablas |
| Cifras y referencias | **JetBrains Mono** 400/600, siempre tabular | montos, códigos, fechas en columna (`font-mono` ya lo resuelve dentro del dashboard) |
| Eslogan | **Playfair Display** cursiva 400 | solo el eslogan del logo (viene dentro del SVG) |

Escala (clases de Tailwind): título de pantalla `text-nc-title` 24/30; bloque `text-nc-block` 16/22; cuerpo `text-nc-body` o `text-sm` 13.5/20; etiquetas `text-nc-label` o `text-xs` 12/16; pies y avisos `text-nc-foot` 10.5/16.

**Las fuentes viven en el repositorio** (`apps/web/src/app/fonts/`, archivos `.woff2` variables del subconjunto latin, licencia OFL; detalle en `fonts/LEEME.md`) y se sirven con `next/font/local`. **No uses `next/font/google`:** descargaba las fuentes en cada `next build` y, de forma intermitente, dejaba el despliegue a medias y la web caída (lección #50). Una prueba impide volver a importarlo.

## 3. Cómo construir una pantalla nueva

1. **Dentro del dashboard no hace falta nada especial:** el marco (`dashboard/layout.tsx`) aplica el «puente de paleta». Los nombres de color de Tailwind (`gray`, `blue`, `red`, `emerald`, `amber`, `white`…) ya resuelven a los colores de la marca, los radios son de 2 px y las sombras son planas. Fuera del marco valen los de Tailwind de siempre.
2. **Para algo nuevo, usa los tokens directamente:** `bg-nc-panel`, `text-nc-muted`, `border-nc-line`, `bg-nc-accent`, `text-nc-on-accent`, `rounded-nc`, `font-nc-mono`.
3. **Tablas:** encabezado con regla, filas con línea fina, cifras a la derecha. En la fila de total, la clase **`nc-total`** (regla arriba y doble raya abajo).
4. **Riesgo y estado:** siempre el semáforo (sección 1). Nunca inventes un color de riesgo ni uses píldoras.
5. **Una página pública fuera del dashboard** (precios, firma, portal): envuélvela en `nc-bridge` o usa los tokens `nc-*`.
6. **No uses** colores en hexadecimal sueltos en el código de las pantallas (una prueba lo vigila) ni la paleta `primary` (retirada en la fase 4).
7. **Un gráfico (recharts) o un estilo en línea** no pasa por Tailwind: toma los valores de `tokens.ts` (`NC_LIGHT`/`NC_DARK`) o del semáforo (`SEMAFORO`).
8. **Si agregas una clase de color en un archivo fuera de `src/app`, `src/components` o `src/pages`** (por ejemplo en `lib/`), agrégalo al `content` de `tailwind.config.ts`; si no, Tailwind no genera la clase y sale sin color (caso real: `status-visual.ts`; hoy también `semaforo.ts`).
9. **Sin** degradados, brillos, sombras difusas, píldoras ni emojis. Líneas de 1 px, radios de 2 a 4 px. Todo estado lleva ícono y texto. Cifras alineadas por el punto decimal, negativos entre paréntesis ($4,320.00), formato $197,840.65 y fechas «31 de dic. de 2025». Español con tuteo.

## 4. Logo oficial

Archivos en `apps/web/public/brand/` (tal como se entregaron; no se retocan ni se recolorean; **no uses filtros de CSS**). Componente: `components/brand/NovaAudiTechLogo.tsx`; la elección del archivo y los mínimos, en `lib/brand/logo-files.ts`.

| Pieza | Cuándo | Mínimo |
|---|---|---|
| `lockup-*.svg` (símbolo con panel de auditoría, nombre y eslogan escalonado) | Acceso, portada de informes, pantallas de error | 320 px de ancho |
| `simbolo-*.svg` (símbolo completo) | Cuando no cabe el nombre | 56 px de alto |
| `horizontal-*.svg` (^ y nombre) | Barras superiores y firmas de correo | 120 px de ancho |
| `chevron-*.svg` (el ^ solo) | Menos de 56 px de alto, favicon, avatares | 16 px de alto |

- Si el tamaño no alcanza el mínimo, el componente baja solo a la pieza siguiente más simple (lockup → símbolo → ^); nunca reduce.
- **Versión según el fondo:** `claro`, `oscuro`, `una-tinta-negro`, `una-tinta-blanco`. Por defecto el componente elige claro u oscuro según el tema. La versión `color` (con degradado) es **solo para web pública y presentaciones**, nunca dentro de la app ni de los informes (una prueba lo vigila).
- **Logo a todo color (excepción acotada, decisión del usuario 2026-11-30):** en Acceso (inicio de sesión y definir contraseña) y en el menú del usuario el logo va a todo color en el tema claro y con su versión oscura en el oscuro (`ink="color-auto"`). Como el ^ y el nombre de la versión `color` son de color hueso, en el tema claro **van sobre su fondo petróleo `#0A2630`** (manual p. 5): una placa (`.nc-logo-plate`, Acceso) o una banda (`.nc-logo-band`, menú). Una prueba (`logo-color-auto.spec.ts`) impide extender el degradado a otras pantallas.
- Si el logo cambia: copiar los SVG y PNG a `public/brand`, correr `node scripts/generate-derived-brand-assets.mjs` (en `apps/web`: Open Graph, íconos y el PNG de correo) y `node scripts/generate-brand-assets.mjs` (en `apps/api`: la copia embebida para el PDF). La barra superior usa el horizontal a 20 px de alto (el archivo nuevo mide 1631 × 170).
- **El logo no lleva «Sistema de auditoría» ni «por NovaTech»** y el eslogan no se recompone con CSS: viene dentro del SVG.
- Favicon: `public/favicon.svg`, `favicon.ico`, `apple-touch-icon-180.png`, `brand/favicon-*.png` e `icono-512.png` (oficiales). El ícono de 192 px, el **maskable** (el ^ del favicon dentro de la zona segura), la imagen Open Graph (`og/nova-auditech-1200x630.png`) y el PNG del correo (`brand/email/horizontal-claro-email.png`) se generan desde los oficiales con `node scripts/generate-derived-brand-assets.mjs` (desde `apps/web`).
- Open Graph: la dirección pública sale de `NEXT_PUBLIC_APP_URL` (por omisión `https://auditoria.ianovatechsystems.com`).
- **Pendiente de la marca:** el vector original del logo y del isotipo de NovaTech (los SVG actuales están dibujados a partir de la imagen oficial; si se consiguen los originales, sustituyen a estos archivos).

## 5. Aviso de derechos y firma de NovaTech

La firma de NovaTech **no va junto al logo**: va como aviso de derechos con el isotipo NT en una tinta delante (hueso o carbón; nunca coral). Componente web: `CopyrightNotice` (`lib/brand/copyright.ts` tiene los textos); API: `copyrightText` en `brand.ts`.

- **Completa** — «© AÑO NovaTech Intelligent Systems, S.A. de C.V. · Nova-AudiTech es una marca de NovaTech · Todos los derechos reservados»: acceso, barra de pie de cada pantalla (desde 1280 px), portada y última página del informe.
- **Corta** — «© AÑO NovaTech Intelligent Systems, S.A. de C.V. · Todos los derechos reservados»: vista compacta (menos de 1280 px) y pie de cada página del informe.
- El año sale siempre de la fecha actual. **No se usa ®** (no consta registro de marca). Tamaño: 10.5 px en pantalla y 10 px en informe.
- El isotipo NT es el oficial (aro con la N): a 10 px se parece a un símbolo circular, pero es el isotipo, no un ®.

## 6. Correos y PDF

- **Correos de la API** (`email.service.ts`) y **PDF** (`pdf.service.ts` → `renderBrandedLayout`): papel hueso, tarjeta blanca, cabecera con doble raya, botón ocre de 2 px, cifras tabulares. Los colores salen de `common/brand/brand.ts`. El correo lleva el logo horizontal oficial en PNG (los correos no admiten SVG), servido por la web.
- **PDF de informe** (`cover: true`: informe de auditoría, análisis CAATs y control interno): **portada** con el lockup oficial, título, fecha y aviso completo; **pie de cada página** con el aviso corto y el isotipo; **aviso completo al final** del último cuerpo. Las etiquetas de riesgo usan el semáforo con barras (se distinguen en escala de grises por el texto y las barras).
- Los archivos del logo viajan **incrustados** en `common/brand/brand-assets.ts` (la API no puede leer los archivos de la web en producción); una prueba comprueba que son copia exacta de los de la web.
- **Correos de Supabase Auth:** plantillas en `docs/plantillas-correo-supabase-nova-criterio.md`; se pegan a mano en el panel de Supabase.
- **Papel: carta u oficio, nunca A4** (decisión del usuario, 2026-11-30: en Latinoamérica se imprime en carta u oficio). **Carta** = 8.5 × 11 in (por defecto); **oficio** = 8.5 × 13 in (no el Legal de 8.5 × 14). La persona elige en el menú del usuario («Papel de los informes: Carta / Oficio»; se guarda en su navegador, `lib/paper.ts`) y la web manda `?papel=oficio` a los PDF que arma la API (informe y hallazgo, papel de trabajo, reporte de control interno, CAATs; `apps/api/src/pdf/paper.ts`) y usa el mismo tamaño en las hojas que se imprimen desde el navegador (informe de auditoría e índice de papeles). La portada se ajusta al alto del papel. El PDF que se guarda al firmar un papel y las hojas de firma salen siempre en carta (documentos congelados; los ya sellados conservan el A4 con que se firmaron). Una prueba impide volver a escribir `A4`. Las fuentes de la marca no están instaladas en el Chromium del servidor: el PDF usa la alternativa del sistema.

## 6 bis. Tema claro / oscuro

- **Interruptor:** `NEXT_PUBLIC_DARK_MODE=true` (variable de build, ver `.env.example`). Apagado, no hay selector y `<html>` queda en `data-theme="light"`; apagarlo revierte sin tocar código.
- **Elección:** Claro, Oscuro o Según el sistema, en el menú del usuario (sección «Apariencia»). Se guarda en el navegador (`localStorage`, clave `nc-theme`); quien nunca eligió ve el claro. «Según el sistema» quita el atributo `data-theme` y mandan las reglas `prefers-color-scheme`.
- **Sin parpadeo:** un script en `<head>` (`themeInitScript`, `lib/theme.ts`) fija el tema antes del primer pintado; el color de la barra del navegador (`theme-color`) sigue al tema.
- **Para pantallas nuevas:** usar tokens (`bg-nc-*`, `text-nc-*`, `var(--nc-*)` en gráficos); nada de hexadecimales (la prueba `colores-sueltos.spec.ts` los vigila). Lo que imita papel o se imprime va dentro de `.nc-paper` (siempre claro).

## 7. Qué vigilan las pruebas

Web: `tokens.spec.ts` (paleta, contraste WCAG, escala), `palette-bridge.spec.ts`, `shell.spec.ts` (marco, acceso sin cambios de lógica, `nc-total`, etiquetas, sin `primary`, fuentes locales), `logo-files.spec.ts` (archivos, mínimos, sin versión color, sin filtros), `copyright.spec.ts`, `semaforo.spec.ts`, `status-visual.spec.ts`, `semaforo-uso.spec.ts` (sin los colores de riesgo anteriores), `icons.spec.ts`. API: `brand.spec.ts` y `brand-semaforo.spec.ts` (igualdad con la web, semáforo en el PDF, portada, aviso, logo del correo). Si cambias un color, cambia `tokens.ts` y regenera el CSS: `UPDATE_NC_BRIDGE=1 npx jest palette-bridge`.

## 8. Pendiente (decisiones del usuario)

Vector original del logo y del isotipo de NovaTech · registro de la marca (para poder usar ®) · **fuentes en el servidor** (el PDF usa la alternativa del sistema porque Space Grotesk/Inter no están instaladas en el Chromium del VPS) · barrido del ocre (máx. dos por pantalla) y de las píldoras en las pantallas que no son de referencia.

### Decididas el 2026-12-01
- **Corte del mapa de calor: se mantiene Alto 10–19** (la guía decía 10–16): cubre los riesgos residuales que no salen de multiplicar; con puntajes enteros de 1 a 5 no hay diferencia (Bajo 1–4, Medio 5–9, Alto 10–19, Crítico 20–25).
- **Sin descriptores junto al nombre:** el encabezado y el pie del PDF, el pie de los correos y la cabecera de precios dicen solo «Nova-AudiTech» (antes «· Plataforma de Auditoría Inteligente» / «Intelligence Platform»). Una prueba lo vigila. La descripción de los metadatos («Plataforma de auditoría inteligente») es otra cosa y se conserva. **Las cuatro plantillas de Supabase Auth (`docs/plantillas-correo-supabase-nova-criterio.md`, ya pegadas en el panel) todavía llevan el descriptor en su pie:** se dejaron como están a pedido del usuario.
