# Guía de marca Nova Criterio — para quien programa o diseña en el proyecto

Dirección: **«Cuaderno contable»** (tabla con reglas finas, cifras tabulares, esquinas de 2 px, total con doble raya). Origen: canvas de Claude Design https://claude.ai/artifact/XN57ZNCpbPeaExgqn4Dq4m. Plan y decisiones: `docs/rediseno-identidad-nova-criterio-plan.md`.

**Regla de oro:** el rediseño es solo visual. Nunca se cambian, quitan, renombran ni reordenan las opciones de una pantalla ni su lógica (permisos, candados del plan, formularios, validaciones, textos de ayuda).

## 1. Colores

La fuente única es `apps/web/src/lib/brand/tokens.ts`. En la API, `apps/api/src/common/brand/brand.ts` repite la paleta clara y una prueba comprueba que son idénticas.

| Uso | Claro (papel y correo) | Oscuro |
|---|---|---|
| Fondo | `#F6F3EC` | `#0B2A30` |
| Panel (tarjetas) | `#FFFFFF` | `#103842` |
| Línea | `#D8D2C2` | `#1E4A55` |
| Texto | `#0B0E14` | `#E9E4D6` |
| Texto secundario | `#5A5F66` | `#93AAAD` |
| **Acento (ocre)** | `#8A6A1F` | `#B8934A` |
| Éxito / advertencia / error | `#1F7A58` / `#B24A12` / `#B8292E` | `#3FB68B` / `#F0702A` / `#E5484D` |

- **El acento es uno solo y escaso:** botón principal, enlace, foco, marca. No decora.
- **El color de estado nunca va solo:** siempre con texto o ícono (daltonismo, impresión en blanco y negro).
- **El error en oscuro** (`#E5484D`) da 3.9:1: úsalo solo como ícono; el texto del error va en el color de texto.
- El **tema oscuro todavía no está activo** (la aplicación va fija en claro): faltan las paletas de categorías, los campos de formulario y 5 parejas de contraste. No lo actives sin revisarlo (ver plan, decisión 2).

## 2. Tipografía

| Rol | Fuente | Cuándo |
|---|---|---|
| Títulos y nombre de la marca | **Space Grotesk** 500/600 | `h1`, `h2`, encabezados de sección |
| Cuerpo | **Inter** | texto corrido, formularios, tablas |
| Cifras y referencias | **JetBrains Mono**, siempre tabular | montos, códigos, fechas en columna (`font-mono` ya lo resuelve dentro del dashboard) |
| Eslogan | **Playfair Display** cursiva | solo el eslogan del logo |

Eslogan: «Inteligencia con criterio. Auditoría con confianza.» · firma «por NovaTech».

**Las fuentes viven en el repositorio** (`apps/web/src/app/fonts/`, archivos `.woff2` variables del subconjunto latin, licencia OFL; detalle y cómo actualizarlas en `fonts/LEEME.md`) y se sirven con `next/font/local`. **No uses `next/font/google`:** descargaba las fuentes en cada `next build` y, de forma intermitente, dejaba el despliegue a medias y la web caída (lección #50). Una prueba impide volver a importarlo.

## 3. Cómo construir una pantalla nueva

1. **Dentro del dashboard no hace falta nada especial:** el marco (`dashboard/layout.tsx`) aplica el «puente de paleta». Los nombres de color de Tailwind (`gray`, `blue`, `red`, `emerald`, `amber`, `white`…) ya resuelven a los colores de la marca, los radios son de 2 px y las sombras son planas. Fuera del marco valen los de Tailwind de siempre.
2. **Para algo nuevo, usa los tokens directamente:** `bg-nc-panel`, `text-nc-muted`, `border-nc-line`, `bg-nc-accent`, `text-nc-on-accent`, `rounded-nc`, `font-nc-mono`.
3. **Tablas:** encabezado con regla, filas con línea fina, cifras a la derecha. En la fila de total, la clase **`nc-total`** (regla arriba y doble raya abajo).
4. **Estados y riesgo:** `StatusTag`, `FindingStatusTag`, `RiskTag` y `RiskBars` (`components/brand/NcTags.tsx`); el tono de cada estado vive en `lib/brand/status-visual.ts`. Etiqueta neutra con el ícono del color del estado; el riesgo son tres barras.
5. **Una página pública fuera del dashboard** (precios, firma, portal): envuélvela en `nc-bridge` o usa los tokens `nc-*`.
6. **No uses** colores en hexadecimal sueltos en el código de las pantallas (una prueba lo vigila) ni la paleta `primary` (retirada en la fase 4; otra prueba lo vigila).
7. **Un gráfico (recharts) o un estilo en línea** no pasa por Tailwind: toma los valores de `tokens.ts` (`NC_LIGHT`/`NC_DARK`).
8. **Si agregas una clase de color en un archivo fuera de `src/app`, `src/components` o `src/pages`** (por ejemplo en `lib/`), agrégalo al `content` de `tailwind.config.ts`; si no, Tailwind no genera la clase y sale sin color (caso real: `status-visual.ts`).

## 4. Logo

- Símbolo: chevron de total sobre doble raya. Componente `components/brand/NovaCriterioLogo.tsx`; favicon `app/icon.svg` (se adapta a claro/oscuro).
- **Versión de una tinta** (`tone="mono"`: las rayas pasan a la misma tinta, atenuadas) y **versión en color** (`tone="brand"`, por defecto: símbolo en tinta + doble raya en ocre): las dos existen en el código. Variantes: `symbol`, `wordmark`, `lockup`. *Criterio propuesto, por confirmar contra el canvas (lámina L7):* una tinta para impresión en blanco y negro, sellos y fondos de color; color para pantallas y papelería.
- No estirar, no girar y no cambiar los colores del símbolo.
- Los iconos de la aplicación (PWA, iOS, favicon PNG) se regeneran con `node scripts/generate-brand-icons.mjs` desde `apps/web`.

## 5. Correos y PDF

- **Correos de la API** (`email.service.ts`) y **PDF** (`pdf.service.ts` → `renderBrandedLayout`): papel hueso, tarjeta blanca, cabecera con doble raya, botón ocre de 2 px, cifras tabulares. Los colores salen de `common/brand/brand.ts`.
- **Correos de Supabase Auth:** plantillas en `docs/plantillas-correo-supabase-nova-criterio.md`; se pegan a mano en el panel de Supabase.
- Los PDF siguen en **A4** a propósito (las firmas selladas fijan ese tamaño). Las fuentes de la marca no están instaladas en el Chromium del servidor (las de `src/app/fonts` son del navegador, no del PDF): el PDF usa la alternativa del sistema.

## 6. Qué vigilan las pruebas

`tokens.spec.ts` (paleta, contraste WCAG), `palette-bridge.spec.ts` (CSS generado, valores originales fuera del marco, legibilidad), `shell.spec.ts` (marco, acceso sin cambios de lógica, `nc-total`, etiquetas, sin `primary`), `status-visual.spec.ts`, `icons.spec.ts` y, en la API, `brand.spec.ts`. Si cambias un color, cambia `tokens.ts` y regenera el CSS: `UPDATE_NC_BRIDGE=1 npx jest palette-bridge`.

## 7. Pendiente (decisiones del usuario)

Tema oscuro y su selector · razón social del pie del acceso · isotipo NovaTech definitivo · tamaño carta de los PDF · logo de una tinta en correo/PDF · fuentes en el servidor.
