# Plan del modo oscuro de Nova Criterio

**Estado:** propuesta para aprobar (2026-11-29). Fuente del diseño: Manual de marca 1.0 (`docs/brand/`) y `docs/guia-de-marca-nova-criterio.md`. El manual pide «modo claro y modo oscuro en toda pantalla».
**Regla de siempre:** solo presentación. No se cambian opciones, textos ni lógica. Cada fase termina con `tsc`, lint, jest y `next build` en verde, y con capturas.

## 1. Dónde estamos

Ya hecho:
- Tokens oscuros del manual en `lib/brand/tokens.ts` (`NC_DARK`) y variables `--nc-*` en `globals.css` (`data-theme="dark"` y según el sistema). Una prueba (`tokens.spec`) comprueba que TypeScript, CSS y Tailwind dicen lo mismo y las cifras de contraste del manual.
- El puente de paleta (`palette-bridge`) ya tiene bloque oscuro: los nombres de Tailwind (`gray`, `blue`, `red`…) resuelven a tokens dentro del dashboard.
- El logo y el aviso de derechos eligen su versión clara u oscura según el tema.
- El semáforo usa un solo valor en claro y en oscuro (manual p. 11).
- Se retiraron los ~740 usos de paletas decorativas (violeta, índigo, etc.) que no pasaban por el puente: el punto 1 del pendiente del plan anterior queda resuelto y solo se verifica.

Lo que impide activarlo (`<html data-theme="light">` fijo en `app/layout.tsx`):
1. **Campos de formulario** sin fondo explícito quedan blancos en oscuro (falta `color-scheme` y una regla base).
2. **Fondos suaves de aviso** (tonos 50/100) casi no se distinguen entre sí en oscuro.
3. **Cinco parejas heredadas** quedan entre 3 y 4.5:1 en oscuro (enlace azul sobre blanco, texto azul sobre azul suave tono 100, texto blanco sobre azul, rojo y ámbar).
4. **Colores sueltos fuera del puente:** `text-black`/`bg-black`, unos 20 archivos con hexadecimales en clases, ~67 estilos en línea y los gráficos (recharts, SVG) que no leen las variables.
5. **Componentes con lienzo propio:** visor y páginas de PDF, anotador de fotos, flujograma, modales con fondo, editor de matrices.
6. **No hay selector** ni persistencia, y el primer pintado parpadearía (claro → oscuro) sin un script previo.
7. El **error rojo en oscuro** (`#E5484D`) da 3.9:1: solo se usa como ícono; el texto del error va en el color de texto (regla del diseño).

## 2. Decisiones que necesito de ti (con mi propuesta)

| # | Decisión | Propuesta |
|---|---|---|
| 1 | Tema inicial para quien nunca eligió | **Claro** en la primera salida (opt-in desde el menú); pasar a «según el sistema» cuando haya pasado una semana sin quejas |
| 2 | Páginas públicas (firma, verificación, portal del auditado, precios) | **Siguen el tema** como el resto; la firma sellada y los PDF no cambian |
| 3 | PDF y correos | **Siguen claros** (se imprimen; el manual los define con fondo blanco) |
| 4 | Dónde se guarda la preferencia | **Navegador** (`localStorage` + cookie para evitar el parpadeo); sin SQL. Guardarla por usuario en la base queda para después |
| 5 | Interruptor de seguridad | Variable `NEXT_PUBLIC_DARK_MODE`: apagada, el selector no aparece y todo es claro (como hoy). Apagarla revierte sin código |
| 6 | Dónde va el selector | Menú del usuario en la barra superior: Claro, Oscuro, Según el sistema |

## 3. Fases (con el modelo que conviene, según la regla de planes)

| Fase | Qué se hace | Modelo | Termina cuando |
|---|---|---|---|
| **0. Auditoría de contraste** | Script que fuerza `data-theme="dark"` en el navegador local, recorre los textos de ~15 pantallas y calcula el contraste real contra su fondo efectivo. Entrega un informe priorizado de fallos y de elementos que no resuelven a tokens | **Opus** (diagnóstico: acertar al primer intento es lo caro) | Informe con cada fallo ubicado por archivo y clase |
| **1. Base del tema** | `color-scheme` y regla base de formularios (campos, `select`, `textarea`, placeholder, barras de desplazamiento); subir la opacidad de los fondos suaves en oscuro; corregir las 5 parejas heredadas; `text-black`/`bg-black` | **Opus** diseña las reglas, **Sonnet** las aplica | Las pruebas de contraste del puente pasan en oscuro y los formularios de una pantalla real se ven bien |
| **2. Colores sueltos** | Pasar a tokens los hexadecimales de clases y estilos en línea; los gráficos leen `var(--nc-*)` (un gancho `useThemeColors`) y el semáforo conserva sus valores | **Sonnet** | `semaforo-uso.spec` y una prueba nueva sin hexadecimales de superficie en pantallas |
| **3. Lienzos propios** | Visor de PDF, anotador de fotos, flujograma, matrices, modales, tablas con regleta del papel, mapa de calor | **Sonnet** (revisa Opus las dudas) | Cada uno con captura en oscuro |
| **4. Selector y persistencia** | `ThemeProvider` (claro, oscuro, sistema), script en `<head>` antes de hidratar para evitar el parpadeo, selector en el menú de usuario, `color-scheme`/`theme-color`, quitar el `data-theme="light"` fijo detrás del interruptor | **Sonnet** | Cambiar de tema no recarga ni parpadea; la elección sobrevive a recargar |
| **5. Pruebas y revisión visual** | Pruebas (contraste de cada pareja de tokens, el selector, ningún `data-theme` fijo con el interruptor encendido) y revisión con capturas en claro y oscuro de las pantallas del manual: acceso, lista de auditorías, papel de trabajo C-1, hallazgos, vacío, error, vista de 1024 px y el informe | **Haiku** para las pruebas sobre patrones existentes; revisión mía | Capturas aprobadas por ti |
| **6. Activación y guía** | Documentar en la guía de marca, encender el interruptor, desplegar y verificar | **Haiku** (documentación); despliegue con tu OK | Sitio verificado en producción |

Orden de pantallas para la revisión (de mayor a menor uso): acceso, dashboard, lista de auditorías, detalle de auditoría y papeles de trabajo, hallazgos, riesgos, planes y comité, informe, horas y cobros, administración, páginas públicas.

## 4. Cómo se verifica

- **Contraste automático:** el script de la fase 0 se reutiliza al final; cada texto visible debe dar 4.5:1 o más (3:1 para íconos y texto grande), y el error en rojo solo como ícono.
- **Sin regresión en claro:** el tema claro no cambia: las pruebas de `palette-bridge` y `shell` deben seguir en verde, y las capturas en claro se comparan antes y después.
- **Escala de grises e impresión:** no cambian (el informe sigue claro).

## 5. Riesgos

- **Cola larga de pantallas** (cientos): por eso la fase 0 mide en vez de adivinar y el interruptor permite salir en claro aunque quede algo sin revisar.
- **Parpadeo del primer pintado** si el script previo falla: mitigado con cookie y prueba.
- **Gráficos y lienzos** que no leen CSS: es donde más cuesta, de ahí la fase 3 aparte.
- Cambios que toquen la lógica: ninguno previsto; todo es de clases, variables y componentes de presentación.

## 6. Estimación

Tres a cuatro sesiones de trabajo: fase 0 y 1 en la primera, fases 2 y 3 en la segunda, fase 4 y 5 en la tercera, y la 6 al cierre. No requiere SQL.
