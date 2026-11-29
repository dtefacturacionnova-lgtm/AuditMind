# Guía de uso — Visitas de la auditoría financiera externa

Para auditores y gerentes. Sirve para llevar los **saldos de las tres visitas** del encargo (planificación, interina y final), compararlos y revisar qué cambió entre la interina y la final.

**Dónde está:** en el papel **B-00 «Importación Trial Balance y Cédula Madre»**, pestaña **Visitas** (la última de la barra). Solo aparece en auditorías financieras externas. **Si no activas las visitas, B-00 funciona exactamente como siempre**: nada cambia en tus análisis.

## 1. Activar las visitas (Gerente)

1. Abre B-00 → pestaña **Visitas** → **Activar visitas**.
2. Confirma las tres fechas de corte. Te propone 31/03, 30/09 y 31/12 del año; edítalas si tu ejercicio es otro. Deben ir en orden (planificación < interina < final).
3. Se crean **siempre las tres** visitas, una de cada tipo. No se puede activar dos veces.

## 2. Cargar el balance de cada visita (Auditor o más)

1. En la tarjeta de la visita, **Cargar balance** y elige el Excel/CSV (columnas Cuenta, Descripción, Saldo). Es el mismo lector que usas en S1.
2. Revisa la **vista previa**: cuentas leídas, totales, si el balance **cuadra** y cuántas filas se omitieron. **Solo se guarda al confirmar.**
3. Un balance que **no cuadra** (aunque sea por un centavo) o que repite códigos se carga igual, pero con aviso. Corrígelo y vuelve a cargar si hace falta.
4. **Cargar otra vez no borra lo anterior:** la carga más reciente es la vigente y la anterior queda como historia.
5. Si la visita está **cerrada**, solo un Gerente carga correcciones.

## 3. Estados de la visita (Gerente)

Planificada → **En curso** → **Cerrada**. Se puede **reabrir** una cerrada. Mientras no esté cerrada puedes cambiar su fecha de corte (respetando el orden entre visitas). Al cerrar queda registrado quién y cuándo.

## 4. Usar una visita como base de los análisis (Gerente)

B-00 calcula sus análisis (S3 a S14) desde la columna **saldo actual de S1**. «Usar como base de análisis» **copia el balance de esa visita a esa columna**, con confirmación.

- Solo una visita puede ser la base. Si no eliges, la pantalla te **sugiere** la final (o la última cargada).
- **No se tocan** los saldos anteriores (año anterior y el previo) ni las descripciones que ya escribiste.
- Una cuenta que está en S1 pero **no viene en la visita** queda en **cero, no se borra** (puede tener histórico y una baja es algo que debes ver).
- Las cuentas nuevas se agregan al final con histórico en cero.
- **No recalcula solo.** Después de copiar, en la clasificación (S2) usa **Sync desde balance**, **Guardar Clasificación** y **Propagar a Cédulas**, los mismos botones de siempre. Hasta que lo hagas, el bloque **«Base de los análisis»** muestra el aviso *«Los análisis se calcularon con otra base»*.
- No funciona si el papel está bloqueado.

## 5. Comparar visitas

Elige dos visitas que tengan balance. Verás cuentas **nuevas, desaparecidas, que pasaron a cero**, con **cambio** y sin cambio, con variación en $ y %. Se muestran hasta 300 filas (la pantalla lo avisa). Las cuentas se emparejan **por código**.

## 6. Puente interina → final (referencia, no conclusión)

Disponible cuando la interina y la final tienen balance.

- **Cuentas de balance:** alerta si el **movimiento** entre la interina y la final supera la **materialidad de ejecución**.
- **Cuentas de resultados:** se compara la final contra lo **esperado** (saldo de la interina proyectado a todo el ejercicio). Alerta si se aparta más que la materialidad **y** más que el porcentaje elegido (10, 20, 30 o 50 %; por defecto 20 %).
- Una cuenta que existe en una sola visita se lista aparte y alerta si su saldo supera la materialidad.
- **De dónde sale la materialidad:** la del papel **A-06 · PT-A4 (S4)** si es un número mayor que cero; si no, la del encargo. **Si no hay ninguna, el puente se calcula completo pero sin alertas por monto** y la pantalla lo dice.
- **Ejercicio:** el del encargo (inicio y fin). Si falta, se asume el año calendario de la interina (la pantalla lo indica). Si el corte de la interina cae fuera del ejercicio, no se proyecta y los resultados se comparan por movimiento.
- El puente **orienta tu juicio; no concluye nada**.

### Convertir alertas en pasos del programa

1. Marca las cuentas con alerta que quieras trabajar y acepta.
2. Se crea (una sola vez) el procedimiento **«RF-NIA330 — Período restante»** y **un paso por cuenta**, de tipo *período restante* (ROLLFORWARD), en borrador y con la conclusión pendiente. Elige la cuadrícula de procedimientos de pruebas sustantivas donde quieres verlos.
3. En «población» queda el saldo de la interina, el de la final y el movimiento.
4. **Nada se crea solo.** Una cuenta que ya tiene paso en el encargo **no se repite**. Si dos personas aceptan a la vez, no se duplica.

## 7. Permisos y reglas de seguridad

| Acción | Quién |
|---|---|
| Ver visitas, comparar, ver el puente | Auditor o más (el rol «solo lectura» no las ve) |
| Cargar balance | Auditor o más (en visita cerrada, Gerente) |
| Aceptar pasos del puente | Auditor o más |
| Activar, cambiar estado o fecha, usar como base | Gerente |

Todo queda dentro de tu organización. En un encargo en **modo investigación** solo ve y cambia quien está en el equipo (o CAE o más). Las visitas no se pueden borrar desde la pantalla; si algún día se eliminara una, sus balances se conservan (quedan sin visita, como cargas sueltas).

## 8. Preguntas frecuentes

- **¿Pierdo mis análisis actuales de B-00?** No. S1 a S14 siguen igual; las visitas solo dicen de dónde sale el saldo actual, y solo cuando tú lo pides.
- **¿Por qué «Usar como base» no actualiza mis cédulas?** A propósito: tú decides cuándo recalcular (sección 4).
- **¿Puedo tener solo dos visitas?** No: siempre son las tres, pero puedes dejar sin balance las que no uses.
- **El puente no marca ninguna alerta.** Revisa si el encargo tiene materialidad de ejecución (la del papel PT-A4 o la del encargo).
- **¿Se respaldan las visitas?** Sí: el respaldo del encargo incluye las visitas y a qué visita pertenece cada balance.

## 9. Notas técnicas (para el equipo)

- Diseño completo: `docs/visitas-auditoria-financiera-propuesta.md` (§8.9 pestaña, §8.10 puente).
- Pruebas de regresión del paso 5: `apps/api/src/audits/visits/visits-regression.spec.ts` (un encargo sin visitas no escribe nada y el importador de siempre guarda los mismos campos, sin `visitId` ni `asOfDate`) y `apps/web/src/lib/visits/paper-tabs.spec.ts` (la pestaña solo aparece en B-00, con visitas admitidas; el resto de pestañas no cambia).
- El listado de balances del encargo y el barrido de Benford leen **todos** los balances del encargo, incluidos los ligados a una visita.
