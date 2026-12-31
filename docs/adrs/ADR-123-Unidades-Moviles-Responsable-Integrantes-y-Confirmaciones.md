# ADR-123: La unidad móvil es la bodega móvil de un responsable, con integrantes y confirmaciones propias

**Versión:** 0.3
**Estado:** Aprobado (dueño, 2026-12-30)
**Fecha:** 2026-12-31
**Autor:** AI-EM-ARCH
**Revisión:** AI-SEC-ENG, 2026-12-30: GO condicionado. B-1 a B-8 y las condiciones para G6 están incorporadas aquí y en el plan §4
**Módulos:** MOD12 (dueño), Usuarios (puerto de lectura), Accesos (dos claves nuevas), portal
**Enmienda:** la decisión del CTO del 2026-10-09 ([plan de deuda G7 §3](../plans/2026-10-09-mod11-mod12-deuda-g7.md)), que dejó las cuadrillas como capacidad futura
**Origen:** [definición aprobada](../specs/2026-12-30-mod12-unidades-moviles-design.md) (R1–R17) y su maqueta

## Contexto

El dueño entrega material a cuadrillas con un responsable y auxiliares, y todos responden. Hoy:

- `stock_locations.responsible_ref_id` guarda una sola persona, y un índice único le permite una sola bodega móvil activa.
- El consumo y el reverso de una orden solo aceptan `MOBILE_TECHNICIAN` (`stock-ledger.service.ts:1868` y `:2358`, `inventory-execution-request.processor.ts:495`). Lo entregado a `MOBILE_CREW` no se puede consumir.
- El reverso compara el responsable **actual** de la bodega con quien consumió (`stock-ledger.service.ts:1869`): si cambia el responsable, un reverso legítimo se rechaza.
- `PATCH` de una bodega permite cambiar el responsable sin revisar nada (`stock-location.service.ts:269`).
- No queda registro de quién recibió ni de quién respondía en una fecha.

## Decisión

**D1. Un solo tipo de bodega.** Una unidad móvil es una `stock_locations` de tipo `MOBILE_TECHNICIAN`. Es cuadrilla si tiene auxiliares; no cambia de tipo cuando alguien entra o sale. `MOBILE_CREW` y `CREW_CUSTODY` no admiten altas nuevas; se conservan los valores para leer lo histórico. La migración se detiene si encuentra una `MOBILE_CREW` activa: no la convierte sola.

**D2. MOD12 es dueño de los integrantes.** `responsible_ref_id` sigue siendo el responsable vigente, así el contrato con MOD11 no cambia. Los integrantes viven en una tabla de vigencias. Una restricción de base de datos garantiza una sola vigencia abierta por persona y un solo responsable abierto por unidad. Las dos fuentes se escriben en la misma transacción y solo desde el servicio de unidades; el `PATCH` de bodegas deja de aceptar `responsibleRefId` y cambios de estado en bodegas móviles. Una unidad se cierra desde su servicio, vacía y sin vigencias abiertas.

**D3. Confirmaciones ligadas al movimiento.** Todo movimiento que entrega material a una unidad (traslado, despacho de una salida, recepción de compra y compra de mostrador) crea, en su misma transacción, una confirmación por integrante. El reverso las crea solo si el equipo de personas cambió desde el consumo. Una devolución de cliente no puede tener como destino una unidad. El retiro en sitio, los ajustes positivos y los sobrantes de conteo no se confirman: se muestran como «sin entrega confirmada» en «Mi unidad». La confirmación no mueve existencias ni bloquea consumos.

**D4. Relevo y apoyo son procesos distintos.** El relevo cambia integrantes y exige contar lo que hay. El apoyo es una participación temporal, con confirmación ligera al empezar y al terminar. Ambos empiezan en la fecha del servidor: la API no recibe esa fecha. El apoyo guarda la lista que se confirmó al empezar y al terminar; si cambió desde que la persona la vio, debe revisarla otra vez. El faltante de un relevo descuenta lo movido entre el conteo y el cierre.

**D5. Reverso tras un relevo.** El reverso acepta a quien era responsable de esa bodega cuando se consumió, según las vigencias, o a quien registró ese consumo si es anterior a ellas. El equipo vuelve a la bodega con el responsable **actual**.

**D6. La baja congela a quienes respondían.** Al solicitarla se guarda una copia con identificador, papel, si apoyaba, si había confirmado y si estaba fuera. No se recalcula después. Guarda identificadores, no nombres. El servidor rechaza una fecha futura o en la que el Kardex no ubica lo perdido en la unidad. Si ese día hubo relevo y no hay hora, guarda ambos equipos, la elección y quién la hizo.

**D7. Identidad por puerto.** Inventario define `UnitPeoplePort`; Usuarios aporta el adaptador en un módulo propio, como `AssuranceAssigneeNamesModule`, pero sin ocultar a inactivos o borrados: su historial sigue siendo legible. Entrega identificador, nombre, categoría y si está activo; nunca correo ni teléfono. La categoría valida la regla de negocio R1 (Técnico o Contratista). No autoriza nada: la autoridad sigue siendo el permiso (ADR-120).

**D8. Dos claves nuevas.**

- `inventory.own_unit.confirm` abre solo `/inventory/my-unit`. La unidad y la persona salen del token: ninguna ruta acepta el identificador de otra persona, y lo ajeno y lo inexistente responden el mismo 404. No concede `inventory.stock.read`. Va en las plantillas de Técnico y Contratista, y en la de Administrador, que lleva todas; como no confirma por nadie, su «Mi unidad» sale vacía si no integra ninguna.
- `inventory.mobile_units.manage` crea unidades, cambia integrantes, lleva relevos y apoyos, y ve integrantes, historial, ausencias y confirmaciones. Va en las plantillas de Administrador y Compras y almacén. No se usa `inventory.stock.manage` porque las plantillas de NOC y Soporte también la tienen. Entregar material sigue con `inventory.stock.manage`.

Con `inventory.stock.read`, que también tienen Técnico y Auditor, se ve la unidad, su responsable y su contenido (ADR-067). Los integrantes de una baja exigen `inventory.mobile_units.manage` o `inventory.stock.adjust`.

**D9. Vehículo.** Es un equipo con serial, ubicado en la unidad, al que apunta `vehicle_asset_id`. No se crea una categoría fija de producto.

**D10. La evidencia no se reescribe.** La confirmación tiene un estado actual y un historial de eventos de solo inserción: quién, qué, nota y hora del servidor, en la misma transacción. Un trigger impide modificarlo o borrarlo, como en la migración 075; la única excepción es vaciar una nota por supresión de datos. Una vigencia solo se puede cerrar.

**D11. Nadie es juez y parte.** No resuelve una diferencia, no cierra con motivo ni anula quien es parte de ese hecho. No aprueba ni rechaza una baja quien está entre los integrantes guardados, ni quien abrió o cerró el relevo que la originó. El solicitante de un faltante es quien abrió el relevo. ADR-060 sigue vigente. Ampliado por el dueño el 2026-12-31: ningún integrante ni apoyo vigente ajusta existencias, cierra conteos ni registra ventas, traslados o devoluciones que saquen algo de su unidad (403). Nadie registra consumo interno desde una unidad: el material vuelve antes a una bodega. El consumo de una orden de trabajo no cambia. En cualquier unidad, un ajuste manual que descuenta solo admite el motivo «Corrección»; lo perdido o dañado va por Bajas, y un conteo con menos de lo registrado de un producto no se cierra hasta tramitar su baja o corregirlo.

**D12. Un solo orden de bloqueo.** El bloqueo de las unidades entra en `lockMovementTargetsWithManager`, antes que los saldos y ordenado por `id`, y al principio de `lockPurchaseEntryWithManager`, antes que los costos. La ola 2 comprueba que todos los movimientos pasen por ahí. Relevos y apoyos bloquean primero la unidad y después a la persona. Las vigencias usan `clock_timestamp()` tras obtener el bloqueo.

## Consecuencias

**A favor**

- El procesador, el contrato de colas firmadas y el resumen de custodia no cambian de forma. El ledger cambia en cuatro puntos: el bloqueo, las confirmaciones, el reverso y los destinos no admitidos.
- Se cumple el control de ADR-068 (tipo, responsable, integrantes y vigencia) sin activar la asignación de órdenes a cuadrillas.

**Costos**

- Seis tablas nuevas por tenant y dos claves de acceso.
- En una empresa pequeña puede faltar un aprobador que no sea parte: hará falta otro Administrador.
- Una bodega móvil ya no se reasigna desde Bodegas: hay que hacer un relevo.

**Riesgos aceptados**

- **Consumo en vuelo.** Si el responsable cambia antes de procesar un consumo suyo, se rechaza con el motivo existente `CUSTODY_INSUFFICIENT` y vuelve a la orden. El relevo avisa de reasignar sus órdenes; MOD12 no consulta MOD11 para bloquearlo.
- **Orden asignada a un auxiliar.** Sigue sin custodia propia, como hoy. R10 deja la orden a nombre del responsable.
- **Usuario desactivado.** Sigue como integrante hasta el relevo y se muestra «Usuario inactivo». Desactivar un usuario no cierra su responsabilidad. No se le entrega material a una unidad cuyo responsable está inactivo.
- **Cambio de categoría.** Quien deja de ser Técnico sigue como integrante hasta el relevo, igual que el usuario desactivado, y D11 le aplica con sus permisos nuevos.
- **Qué prueba la confirmación.** Prueba que se usó la cuenta de la persona, no que estuviera presente. Un Administrador puede reiniciar una clave y entrar por ella; el reinicio queda en auditoría. Su valor laboral requiere asesoría jurídica.
- **Conservación.** No se borra nada solo. El plazo para datos de empleados sigue sin fuente verificada (ADR-094, H12).

## Alternativas descartadas

- **Activar `MOBILE_CREW`.** Obliga a cambiar consumo, reverso, seriales y resumen, y a mover el material de bodega cada vez que entra el primer auxiliar.
- **Guardar los integrantes en Usuarios o en Programación.** La vigencia decide quién responde por existencias; partirla entre módulos rompe la transacción del relevo.
- **Deducir quién respondía al consultar la baja.** Una corrección posterior cambiaría la historia.
- **Bloquear el consumo hasta que todos confirmen.** El dueño lo descartó: frena instalaciones.

## Referencias

ADR-048 (regla 5) · ADR-050 · ADR-055 · ADR-060 · ADR-067 · ADR-068 · ADR-120 · PRD MOD12 · [plan de ejecución](../plans/2026-12-30-mod12-unidades-moviles.md)
