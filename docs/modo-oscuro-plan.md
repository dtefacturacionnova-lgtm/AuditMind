# Plan del modo oscuro de Nova Criterio

**Estado:** aprobado (2026-11-29). Fases 0 y 1 HECHAS (sección 4 bis); el interruptor y el selector todavía no existen, así que producción sigue en claro. Fuente del diseño: Manual de marca 1.0 (`docs/brand/`) y `docs/guia-de-marca-nova-criterio.md`. El manual pide «modo claro y modo oscuro en toda pantalla».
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

## 4 bis. Resultado de las fases 0 y 1 (2026-11-29, Opus)

**Fase 0, auditoría.** Herramienta: `apps/web/scripts/dark-contrast-audit.js` (se pega en la consola con la app local; fuerza el oscuro sin guardar nada y apaga las transiciones, que con el panel oculto dejaban colores a medio cambiar). Se midieron 13 pantallas: dashboard, auditorías (lista y detalle), hallazgos, riesgos, planes, comité, informe, horas, cartera, universo, QAIP y portal.

Causas de raíz encontradas (casi todos los fallos venían de seis):
1. **Texto tenue** `text-gray-400`/`slate-400` (y `gray-300`): 3.3:1 sobre el panel. Era el fallo más frecuente (hasta 40 por pantalla).
2. **Texto de color** `text-red-600`, `text-blue-600`, `text-amber-500`…: el rojo de la marca da 3.2:1 sobre el panel y el ocre 4.4:1.
3. **Texto blanco sobre rellenos** (`bg-nc-accent`/`bg-blue-600` con `text-white`): el «blanco» del puente es el panel oscuro → 4.4:1 sobre el ocre.
4. **Campos de formulario**: texto negro (los campos no heredan el color) o fondo blanco del navegador.
5. **Texto sin color propio** (celdas, párrafos): negro sobre el petróleo (1.7:1).
6. **Fondos suaves** al 8 %: casi iguales entre colores; y `bg-gray-200` con texto tenue (4.0:1).

**Fase 1, correcciones (solo con el tema oscuro; el claro no cambia y una prueba lo vigila).**
- Tokens (`lib/brand/tokens.ts`): fondos suaves en oscuro al 16/24/36 % (`NC_TINT_ALPHA_DARK`); nuevas tintas `accentText`, `successText`, `warningText`, `dangerText` que en oscuro mezclan el color con el texto principal lo justo para pasar 4.6:1 sobre el fondo, el panel y sus fondos suaves (en claro son el color tal cual).
- Reglas del oscuro generadas en `nc-bridge.css` (`darkOverrides` en `palette-bridge.ts`, para el oscuro elegido y el del sistema): `color-scheme: dark`; color del texto y fondo en `body`; campos con fondo del panel y color heredado (con especificidad cero, así las clases siguen mandando); placeholder y `text-gray/slate-300/400` → texto secundario; `bg-gray-200` → hover; `text-{color}-400…800` → la tinta de texto de su color; texto blanco u oscuro sobre rellenos de color → tinta `#0B0E14`.
- Pruebas: `dark-mode.spec.ts` (contraste real de cada combinación, todas las paletas cubiertas, el CSS del repositorio es el generado, el claro sin cambios).
- **Resultado medido:** auditorías 78 → 0 fallos; QAIP 45 → 0; comité 21 → 0; horas 13 → 0 (49 campos ilegibles → 0); informe 49 → 9.

**Lo que queda para las fases 2 y 3 (Sonnet), ya ubicado:**
- Informe de auditoría: párrafos con color `#1e293b` en estilo en línea (8) y un bloque con fondo blanco en línea.
- Tarjeta del dashboard: textos `text-blue-100/200` sobre el relleno ocre (tono claro usado como texto «inverso»: en oscuro el tono 100 es oscuro). Pasar a `text-nc-on-accent`.
- Universo: clases armadas con texto (`bg-sky-100 text-sky-700`) que Tailwind no genera: el texto sale negro también en claro (error de las dos versiones).
- Variantes `hover:text-*`: en oscuro conservan el color base (la regla cubre la clase sin `hover:`). Aceptable; revisar si molesta.
- Fuera del alcance del oscuro, pero visto: en claro `text-gray-400` da ~3.3:1 sobre blanco.

## 5. Riesgos

- **Cola larga de pantallas** (cientos): por eso la fase 0 mide en vez de adivinar y el interruptor permite salir en claro aunque quede algo sin revisar.
- **Parpadeo del primer pintado** si el script previo falla: mitigado con cookie y prueba.
- **Gráficos y lienzos** que no leen CSS: es donde más cuesta, de ahí la fase 3 aparte.
- Cambios que toquen la lógica: ninguno previsto; todo es de clases, variables y componentes de presentación.

## 6. Estimación

Tres a cuatro sesiones de trabajo: fase 0 y 1 en la primera, fases 2 y 3 en la segunda, fase 4 y 5 en la tercera, y la 6 al cierre. No requiere SQL.
