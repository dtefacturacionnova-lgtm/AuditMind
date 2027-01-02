# Tanda 4 · Facilidad de uso (rama `fix/tanda4`)

Escrito el 1 de enero de 2027. Parte de `fix/tanda3`. No cambia el esquema de la base ni necesita SQL. Falta la revisión visual, fusionar y desplegar, que ordena el dueño.

| Punto | Qué cambia para el auditor | Estado |
|---|---|---|
| 4.3 | Las migas y los enlaces internos ya no recargan toda la página | Hecho |
| 4.5 | El lápiz para editar una sección se ve siempre, también en tableta | Hecho |
| 4.8 | Si la sesión vence, al entrar de nuevo vuelve a la pantalla donde estaba | Hecho |
| 4.9 | Todos los puestos llegan al tablero al entrar | Hecho |
| 4.11 | Mis horas guardadas dicen a qué encargo se cargaron; cada casilla se anuncia con encargo y fecha | Hecho |
| 4.12 | Quitar entidades, procesos, unidades, tareas, procedimientos, notas de contexto y datos de competencias pide confirmación y dice qué se pierde | Hecho |
| 4.13 | La lista de auditorías no parpadea al buscar; si un filtro no da resultados, lo dice y ofrece quitarlo | Hecho |
| 4.14 | Lo que es de otro puesto sale con candado y dice quién puede. Una sola tabla (`lib/permissions.ts`), comparada por prueba con los permisos del servidor | Hecho |
| 4.15 | Puestos, severidades y escalamientos en español; «Respaldo», «Copiar al año siguiente», «Mapa de evidencia», «Calidad de la redacción», «Revisión de calidad» | Hecho |
| 4.16 | Un error en una pantalla no quita el menú | Hecho |
| 4.17 | Los filtros de auditorías y papeles quedan en la dirección: se conservan al volver y se pueden compartir. Filtro nuevo «Solo los míos»; papeles, también por encargo | Hecho |
| 4.18 | Quien revisa ve cuántos papeles le faltan y pasa al siguiente sin volver a la lista | Hecho |
| 4.19 | Las tarjetas del tablero y los vencimientos llevan a su lista; ESG y BCP dicen «En preparación» | Hecho |

Los puntos 4.1, 4.2, 4.4, 4.6, 4.7 y 4.10 se hicieron en la tanda 3.

## Decisiones tomadas, reversibles

- **Opciones de otro puesto:** se quedan en el menú con candado en vez de ocultarse, porque la regla es no quitar opciones.
- **ESG y BCP:** siguen en el menú, con una página que dice que están en preparación.
- **Nombres de las pestañas** «Grafo» y «Grafo de Evidencia» en la auditoría: ahora «Mapa de papeles» y «Mapa de evidencia»; en el papel, «Papeles vinculados».

## Lo que no cubre

- No se vio en pantalla: falta la revisión visual.
- `findings` y `pbc` conservan su propio manejo de filtros en la dirección.
- Las pruebas que usan Postgres y las compilaciones de producción las corre el CI.

Para seguir: revisión visual y ajustes de texto, Sonnet; cualquier cambio en permisos, Opus.
