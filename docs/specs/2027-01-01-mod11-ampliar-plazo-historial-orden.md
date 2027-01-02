# Spec — MOD11: ampliar el plazo del historial de una orden

**Versión:** 1.0 · **Fecha:** 2027-01-01
**Estado:** Aprobado · G0 del usuario el 2027-01-01
**Parte de:** [retención de la línea de tiempo](2026-09-14-mod11-retencion-linea-tiempo-design.md) · [dictamen B3](../informes/INFORME-MOD11-B3-FINALIDAD-RETENCION-v1.0.md) §3 · [acciones de órdenes](2027-01-01-mod11-acciones-ordenes-ux.md)

## 1. Decisión del usuario (2027-01-01)

A los 24 meses del cierre, el motivo, el autor y la nota de cada cambio de estado se siguen borrando solos. El plazo se puede ampliar **orden por orden** cuando haga falta. La orden, sus estados y sus fechas se conservan siempre.

## 2. Qué ve el usuario

- **Detalle de una orden cerrada o anulada:** «El historial conserva motivos, autores y notas hasta el 22 de diciembre de 2028.» Vencido: «El historial ya no conserva motivos, autores ni notas.»
- **«Ampliar plazo»**, en «Más acciones», abre un diálogo con dos campos obligatorios:
  - Tiempo: 6 o 12 meses. Solo aparecen los que caben bajo el tope, y se muestra la fecha que resulta.
  - Motivo, de lista cerrada: Reclamo en curso · Garantía · Revisión interna · Requerimiento de una autoridad.
- **Filtro «Historial por vencer»** en el listado de órdenes: vencen en los próximos 30 días, primero la más próxima. Incluye las anuladas, con su etiqueta, para quien ve todas las órdenes: su historial vence igual.

No hay aviso emergente. Toda orden cerrada vence a los 24 meses, así que el aviso estaría encendido casi siempre y se dejaría de leer. Por eso se propone el filtro.

## 3. Reglas

| #   | Regla                                                                                                                                                                  |
| --- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| R1  | Vencimiento = cierre + 24 meses + meses ampliados. El cierre se calcula como hoy (spec de retención §4) y una corrección no lo reinicia                                |
| R2  | Tope: 24 meses ampliados por orden, 48 en total desde el cierre. Es una **propuesta de producto sin fuente legal**: la debe validar un abogado                         |
| R3  | Solo en una orden terminada, con el plazo sin vencer, el historial sin borrar y antes del tope. Lo vencido no se amplía aunque el borrado de esa noche no haya corrido |
| R4  | La amplía quien supervisa órdenes con alcance en la sede, igual que «Anular orden»                                                                                     |
| R5  | La supresión pedida por el titular prevalece: borra la nota aunque el plazo esté ampliado                                                                              |
| R6  | Cada ampliación queda en auditoría: quién, cuándo, código del motivo y fechas anterior y nueva. Sin texto libre, que podría llevar datos personales                    |
| R7  | Si la ampliación y el borrado diario coinciden, gana el primero que bloquea la orden. Nunca se responde «ampliado» sobre un historial ya borrado                       |

## 4. Cambio técnico

- **Migración tenant 258:** columna `execution_orders.retention_extension_months` (`smallint`, 0 por defecto, entre 0 y 24) y la función de purga de la 257 con esos meses sumados. Reversible; al revertir se pierden las ampliaciones.
- **API:** acción `EXTEND_RETENTION` en `allowedActions`; `POST /tasks/execution-orders/:id/extend-retention` con `{ months: 6 | 12, reason }` y el control de versión e idempotencia de las demás acciones; el detalle publica la fecha de vencimiento y la máxima; el listado admite el filtro.
- **Errores propios:** tope superado e historial ya borrado.
- **Portal:** línea y acción en el detalle, diálogo sobre el patrón de `MigrationPostponePurgeDialog` y filtro en el listado.

## 5. Criterios de aceptación

1. Una orden ampliada 6 meses conserva los tres datos a los 25 meses del cierre y los pierde a los 30.
2. Las órdenes sin ampliar vencen igual que hoy. Única diferencia: un cierre del 29 de febrero vence un día antes, para que la fecha mostrada y la del borrado sean la misma.
3. No se puede pasar del tope, ni con dos ampliaciones simultáneas.
4. Sin supervisión, sin alcance en la sede, con la orden abierta o con el historial borrado, la acción no aparece y la API la rechaza.
5. Una solicitud de supresión borra la nota de una orden ampliada.
6. La auditoría registra la ampliación sin texto libre.
7. El filtro muestra solo lo que vence en 30 días, contando las ampliaciones.
8. Diálogo y filtro utilizables con teclado y a 375 px.

Los criterios 1 a 5 y 7 se prueban contra PostgreSQL real.

## 6. Fuera de alcance

Acortar o deshacer una ampliación, ampliar varias órdenes a la vez, cambiar el plazo general y recuperar lo ya borrado.

## 7. Decisiones

- **Del usuario, con el G0:** tope de 48 meses (R2), quién amplía (R4) y filtro en lugar de aviso (§2).
- **Del abogado:** si los 24 meses y el tope son adecuados. El dictamen B3 §3 ya dejó pendiente esa verificación.
- **Revisión previa al código:** `sec-eng`, 2027-01-01, GO con condiciones, recogidas en el [plan](../plans/2027-01-01-mod11-ampliar-plazo-historial-orden.md). Las anuladas del filtro y la precisión de R3 salen de ella.
