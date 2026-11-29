# Fuentes de Nova Criterio (alojadas en el repositorio)

Se sirven con `next/font/local` desde `src/app/layout.tsx`. **No** se descargan de Google Fonts en el build: eso fallaba de forma intermitente y dejaba la web caída (ver la lección #50 de la memoria del proyecto y `docs/guia-de-marca-nova-criterio.md`).

| Archivo | Familia | Ejes | Uso |
|---|---|---|---|
| `Inter-latin-variable.woff2` | Inter | peso 100–900 | cuerpo de toda la aplicación |
| `SpaceGrotesk-latin-variable.woff2` | Space Grotesk | peso 300–700 | títulos y nombre de la marca |
| `JetBrainsMono-latin-variable.woff2` | JetBrains Mono | peso 100–800 | cifras y referencias (tabulares) |
| `PlayfairDisplay-Italic-latin-variable.woff2` | Playfair Display cursiva | peso 400–900 | solo el eslogan del acceso |

- **Subconjunto:** `latin` de Google Fonts (U+0000–00FF, comillas y rayas tipográficas, puntos suspensivos, €, ™…): cubre el español completo (á é í ó ú ñ ü ¿ ¡). Flechas como → o ↩ salen en la fuente del sistema, igual que antes.
- **Licencia:** SIL Open Font License 1.1 (Inter, Space Grotesk, JetBrains Mono, Playfair Display). Permite alojarlas y redistribuirlas con la aplicación.
- **Origen:** archivos `.woff2` descargados de `fonts.gstatic.com` el 2026-11-29 (Inter v20, Space Grotesk v22, JetBrains Mono v24, Playfair Display v40).
- **Para actualizar una fuente:** pedir el CSS de Google Fonts (`https://fonts.googleapis.com/css2?family=…`), bajar el bloque marcado `/* latin */` y reemplazar el archivo con el mismo nombre. No cambiar los nombres: los usan `layout.tsx` y sus pruebas.
