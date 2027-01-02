# Tanda 5 · Papeles de trabajo e IA (rama `fix/tanda5`)

Escrito el 2 de enero de 2027. Parte de `fix/tanda4`. No cambia el esquema de la base ni necesita SQL. Falta subirla, la revisión visual, fusionar y desplegar, que ordena el dueño.

| Punto | Qué cambia para el auditor | Estado |
|---|---|---|
| 5.2 | Las secciones que dicen venir de otro papel se llenan de verdad, o tienen «Traer de la fuente» | Hecho |
| 5.6, 5.18 | Cada respuesta de la IA dice qué normativa consultó, o por qué no consultó ninguna. Una orden escrita dentro de un documento del cliente no dirige al asistente: se señala al auditor | Hecho |
| 5.8, 5.13, 5.14, 5.15 | Tablas con sus columnas y listas de opciones, 17 formatos más en el catálogo y «Usar como papel en blanco» en los que se abrían vacíos | Hecho |
| 5.9 | «Sin plantilla» deja el expediente vacío; se propone la plantilla del tipo de auditoría. Plantillas propias para Continuidad del Negocio y Sistemas de Información | Hecho |
| 5.10 | Cada carpeta de las plantillas trae un peso de avance | Hecho, falta su visto bueno |
| 5.11 | Una sola regla de «completo» para la barra, las pestañas y la revisión de calidad. El papel dice qué falta y a qué papeles alimenta | Hecho |
| 5.12 | La excepción tiene monto y pasa a diferencia o a hallazgo sin volver a escribirla. B-08 muestra las que no se han registrado y no las suma sola | Hecho |
| 5.16 | La Cédula de Seguimiento y la Comunicación de Hallazgos traen los hallazgos del módulo; las tasas y los vencidos se calculan | Hecho |
| 5.17 | «Sobrescribir todo» en una sumaria no revive ni pierde lo trasladado; avisa si la cédula de destino está firmada | Hecho |

Los puntos 5.1, 5.3, 5.4, 5.5 y 5.7 se hicieron en la tanda 3.

## Decisiones tomadas, reversibles

- **Pesos de avance:** son una propuesta que suma 100 en cada plantilla. Se ajustan en Plantillas.
- **Plantilla Externa antigua:** no se ofrece para encargos nuevos. No se borró y los encargos que la usan siguen igual.
- **Hallazgos en el seguimiento:** solo entran los aprobados. Los de riesgo aceptado se muestran así y no cuentan como cerrados.
- **Excepción sin efecto monetario:** se escribe en «Dónde quedó registrada» y deja de figurar como pendiente en B-08.
- **Hallazgo desde una excepción:** la actividad queda enlazada por el título del hallazgo.

## Lo que hay que saber antes de desplegar

- Las dos plantillas nuevas se agregan solas a cada organización. Los demás cambios de plantilla no llegan a las ya guardadas: hay que usar «Restaurar plantillas», que guarda una copia antes.
- Una excepción antigua sin referencia aparecerá como pendiente en B-08 la próxima vez que se consolide, y el semáforo no saldrá verde hasta registrarla.
- No se contó cuántos encargos usan la plantilla Externa antigua.

## Lo que no cubre

- No se vio en pantalla: falta la revisión visual.
- Las pruebas que usan Postgres las corre el CI: aquí no se corrieron. La web sí se compiló como en producción; la API pasó la revisión de tipos, no la compilación.
- No hay «No aplica, porque…» para tablas, ni «Sin diferencias» como respuesta. En las secciones de texto sí se acepta «No aplica».
- PT-A5 S1 y la Cédula de Diferencias general (PT-DIFS) no tienen «Traer de la fuente».
- El plazo de respuesta, la fecha de comunicación y la posición del área se escriben a mano: el módulo de Hallazgos no los guarda.

Para seguir: revisión visual y ajustes de texto, Sonnet; «No aplica» en tablas, Sonnet; guardar en Hallazgos la posición del área y el plazo (cambia el esquema), Opus.
