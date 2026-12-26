# INFORME — MOD12 Rediseño UI/UX de Inventario

**Versión:** 1.0 · **Fecha:** 2026-12-24 · **Estado:** En curso; bloque construido con G6 GO (§2), en commits locales sin publicar; cierre del módulo NO GO (§5) · **Emitido por:** AI-EM-ARCH
**Definición:** [contrato visual](../specs/2026-12-08-lenguaje-visual-unico-ds-contrato.md) §3.21 y lámina `docs/prototipo/prototipo_lenguaje_visual_unico.html` (`#inventario`)

## 1. Entregado

| Bloque                      | Alcance                                                                                                                                                                                                         |
| --------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Correcciones urgentes       | Totales de Compras y Salidas calculados en la API (`GET /purchasing/requests/summary`, `GET /inventory/issues/summary`), sección activa visible en el submenú, foco al crear y volver                           |
| API de existencias          | `GET /inventory/stock-overview`, `/stock-overview/:itemId/breakdown`, `/custody/summary` y `stockIndicators` en `/inventory/dashboard`. Sin migraciones                                                         |
| Vista general y Existencias | Lista por producto con nivel, desglose, custodia de técnicos, traslado con acta desde la fila; Kardex y Reposición como pestañas; filtros, orden y página en la URL. Pieza nueva `StockLevelBar` en `@iwana/ui` |

**Disponible** ([ADR-055](../adrs/ADR-055-Reservas-Efectivas-Disponible-Comprometido.md), enmienda 1.1, decisión del dueño del 2026-12-24): lo que está en sitio del cliente, cuarentena, reparación, desecho o consumo interno, y lo dañado en cualquier ubicación, ya no cuenta. Existencias, el filtro «bajo mínimo» del Catálogo, Reposición y las alertas usan la misma definición, y la pantalla lo muestra aparte como «no disponible». Los traslados siguen validando el saldo de cada ubicación; el diálogo admite ahora reparación y cuarentena como origen, y permite elegir la condición.

**Reintento de un traslado:** la misma clave con los mismos datos devuelve el movimiento registrado, sin moverlo ni avisar otra vez; con otros datos responde 409. Antes daba error si el primer intento había vaciado el origen, y respondía éxito aunque los datos hubieran cambiado. Seis de las ocho pruebas nuevas con PostgreSQL fallaban antes del cambio.

**Reintento al crear una salida:** `POST /inventory/issues` acepta `idempotencyKey`. Los mismos datos devuelven la salida existente, sin otra reserva ni aviso; con otros datos responde 409. El portal envía una clave por formulario y bloquea el botón mientras crea. Sin clave, la API crea una salida por petición, como antes. Seis de las nueve pruebas nuevas con PostgreSQL fallaban antes del cambio.

**Devoluciones:** sin clave del cliente, el servidor derivaba una con solo origen, destino y producto. Una segunda devolución legítima respondía éxito sin mover nada, y cerraba el comodato abierto en ese momento. Ahora cada petición sin clave es una devolución nueva; con clave se compara y responde la existente o 409; el comodato solo se cierra con un movimiento nuevo; y un equipo que ya figura devuelto en ese lugar responde 400. El portal envía una clave por intento.

**Ventas y consumo interno:** la clave derivada hacía que una segunda operación con la misma referencia, producto y cantidad respondiera éxito sin descontar nada. Reciben el mismo tratamiento que las devoluciones; el portal envía una clave por intento de venta.

**Devolución según el producto:** el material por cantidad entra siempre en el destino; antes, «En tránsito» lo descontaba del origen sin sumarlo en ningún sitio. Un producto con serial o activo fijo exige el serial y su estado de llegada, y rechaza el serial de otro producto. Recibir un equipo que estaba en tránsito solo suma en el destino; antes descontaba el origen por segunda vez. El formulario muestra los campos según el producto elegido.

**Serial obligatorio:** venta, consumo interno, traslado y baja exigen el serial de los productos SERIALIZED y FIXED_ASSET y rechazan el de otro producto. En la baja se comprueba al solicitarla y al aprobarla. Excepción: sin serial se admite hasta la parte del saldo de esa ubicación que no tiene equipo registrado, porque es la única salida para esas existencias. Una solicitud pendiente que no cumpla no se aprueba y se puede rechazar.

**Ubicación y lote del equipo:** venta, consumo interno, baja y devolución rechazan un equipo que no figura en la ubicación indicada (la recepción desde tránsito no lo comprueba). Sin `lotId`, usan el lote del equipo y, si allí no hay saldo, el saldo sin lote; antes, un equipo recibido por compra no se podía vender, consumir, devolver ni dar de baja. El traslado sigue la misma regla. Una baja solo con el equipo toma su producto, también en solicitudes antiguas.

**Material comprado sin serial:** la compra lo guarda bajo un lote, y venta, devolución, consumo, baja y traslado solo miraban el saldo sin lote: fallaban siempre. Sin `lotId`, ahora se reparte por vencimiento, con el saldo sin lote al final, una línea por lote y sin tocar lo reservado. Devolución y traslado conservan el lote en el destino. Trasladar suma los lotes al ofrecer productos y orígenes. Una venta repartida emite un evento `AssetSold` por lote.

**Correcciones tras la revisión independiente y el recorrido real:**

- Un equipo reservado en una salida abierta no se vende, consume, traslada ni da de baja aparte; el despacho comprueba que siga en el origen y disponible. Antes se podían descontar dos unidades.
- Un equipo en comodato no se traslada: se devuelve. Antes quedaba el comodato abierto.
- La orden de trabajo usa el saldo sin lote de la custodia si el del lote del equipo no alcanza.
- Bajas: una clave ya usada devuelve la solicitud existente o 409, y el portal envía una por intento. Antes, un reintento creaba dos solicitudes, y una clave repetida aprobaba sin descontar. Quien aprueba ve producto, serial y bodega.
- Dos operaciones simultáneas sobre el mismo equipo se atienden una tras otra; los cinco movimientos rechazan más de dos decimales; un traslado sin clave es siempre nuevo.
- «Ver en kardex» de un equipo incluye los movimientos registrados escribiendo el serial. El buscador de equipos (`/inventory/assets/search`) respondía 500.
- «Cargar más» suma filas en Activos, Salidas, Conteos, Solicitudes de compra e historial de bajas. Entrar directo a Activos, Comodatos, Conteos o Compras muestra los nombres.
- Las listas por fecha ya no omiten filas del mismo milisegundo (`common/pagination`, corregido en otra sesión; también Comercial, Impuestos y Auditoría).
- Editar una salida con `idempotencyKey` responde 400; antes se ignoraba.

**Decisiones del dueño del 2026-12-24 (aplicadas):**

- Un equipo «Disponible» o «Disponible reacondicionado» se da de baja por cualquier motivo, con aprobación de otra persona. Lo que no se admite se rechaza al solicitar. Pérdida y robo funcionan también desde «En pruebas» y «En reparación». La baja descuenta del saldo donde está el equipo; con varias condiciones, el motivo «daño» toma primero lo dañado.
- Los equipos «En pruebas» no cuentan como disponibles ([ADR-055](../adrs/ADR-055-Reservas-Efectivas-Disponible-Comprometido.md), enmienda 1.2) en Existencias, Catálogo, Reposición, alertas y Salidas.

**Terminar pruebas y reparación** (autorizado por el dueño, 2026-12-24): `POST /inventory/assets/:id/finish-testing` y `/finish-repair`, con `inventory.stock.manage` y sin migración.

- «Funciona» deja el equipo «Disponible reacondicionado» y listo para otro cliente. «Enviar a reparación» exige decir qué falla. «Terminar reparación» lo devuelve a disponible. No mueven existencias.
- El historial guarda estado, nota, fecha y autor; la ficha no muestra el autor de ningún evento. Al quedar disponible se borran el cliente y el contrato anteriores.
- 409 si el estado ya cambió, hay una baja pendiente o un comodato activo. Una baja y un cierre simultáneos no quedan los dos.
- «En reparación» tampoco cuenta como disponible. La baja de un reacondicionado descuenta primero el saldo nuevo.
- Las acciones están en la ficha y en la fila de Activos, que estrena el filtro «Estado».
- `RadioCardGroup` y `CheckboxCard` (`@iwana/ui`): en modo oscuro lo marcado y lo no marcado se veían invertidos. Corregido y revisado en los componentes aislados, no dentro del diálogo.

**Instalación en una empresa nueva** (MOD11, autorizado por el dueño): la plantilla de instalación exige la categoría `CPE` y nadie la creaba, así que el técnico no podía registrar el equipo ni veía por qué.

- La migración tenant 245 crea «Equipos de cliente» en toda empresa que no la tenga, también en el alta; si existe, no la toca. Es reversible mientras no tenga productos. Los productos de otras categorías no se mueven.
- Su código no se puede cambiar (409); nombre, descripción, orden y estado sí.
- El panel del técnico muestra siempre carga, error con «Reintentar» o qué falta y a quién pedirlo.

**Despliegue:** la migración 245 se aplica con `pnpm db:migrate:all`, junto con la 244. La migración tenant 244 (`stock_issues`: dos columnas opcionales y un índice único parcial, reversible) se aplica **antes** de arrancar la API nueva; sin ella falla la creación de salidas. No está aplicada en desarrollo ni en el estable. API, worker y portal se publican juntos: un worker anterior crea empresas sin la 244, y con la API anterior, Trasladar ofrecería material que el servidor rechaza.

## 2. Evidencia

Conteos informados por los roles que construyeron cada bloque. Los E2E usan respuestas simuladas.

| Prueba                                       | Antes de cada bloque                                             | Después                      |
| -------------------------------------------- | ---------------------------------------------------------------- | ---------------------------- |
| API, inventario                              | 85 suites, 875 pruebas                                           | 89 suites, 928               |
| API, integración con PostgreSQL (inventario) | 7 suites, 23                                                     | 283 y 13 omitidas            |
| Base de datos, unitarias                     | Sin medir                                                        | 95 suites, 498               |
| Migración 244 (aplicar, revertir, aplicar)   | No existía                                                       | 1                            |
| API, control de acceso y arquitectura        | 37 suites, 563 (antes de la regla del disponible)                | 37 suites, 563               |
| Portal, inventario y arquitectura            | 101 suites, 892 y 1 omitida (antes de las correcciones visuales) | 109 suites, 1008 y 1 omitida |
| `@iwana/ui`                                  | 111 suites, 1526                                                 | 112 suites, 1534             |
| E2E `portal-inventory-`                      | 94                                                               | 136                          |

**Recorrido con pantalla, API y worker reales** (`e2e/tests/mod12-inventario-live.spec.ts`, entorno efímero, datos sintéticos): compra, salida, instalación por orden de trabajo, devolución, traslado, venta, baja, reservas, simultáneas y aislamiento entre dos empresas dieron las cifras esperadas en pantalla y base. La cuarta corrida pasó los 31 pasos, incluidas las dos decisiones del dueño, los equipos dañados y la entrada directa a Conteos, Comodatos y Compras.

La quinta añadió nueve pasos (32 a 40): el mismo equipo devuelto por un cliente, probado e instalado a otro; reparación y venta; dos personas a la vez; baja pendiente; permisos reales (403 para auditor y técnico); 390 px y modo oscuro. Las dos últimas ejecuciones pasaron completas. El paso 34 falló en 2 de 5 por una espera de red de 20 s al volver a Salidas; la causa no se encontró.

La sexta creó una empresa por el alta real: el técnico registró el equipo sin crear la categoría a mano. También aplicó la 245 sobre esquemas en 244 y repitió los pasos 2 a 40; todo en verde. El fallo del paso 34 no se reprodujo en dos corridas ni en 54 navegaciones de sondeo; la prueba registra ahora las peticiones si vuelve a ocurrir.

El orquestador revisó Vista general y Existencias en pantalla a 1440 px claro y oscuro, y a 1024, 768 y 390 px en claro. También Movimientos: devolución de material, de equipo y con 409, venta de equipo, y Bajas con y sin equipo, a 1440 px claro y oscuro y a 390 px.

**Verificación para los commits (2026-12-25):** los cambios de este bloque se separaron de los de otras sesiones y se probaron en una copia aparte, solo sobre `HEAD` 3d2e645c. Typecheck 8 de 8 y lint sin errores.

| Prueba en la copia                                                                                     | Resultado                                             |
| ------------------------------------------------------------------------------------------------------ | ----------------------------------------------------- |
| `@iwana/shared`                                                                                        | 82 suites, 1080                                       |
| `@iwana/db`, unitarias                                                                                 | 95 suites, 498                                        |
| `@iwana/ui`                                                                                            | 112 suites, 1534                                      |
| Portal, completo                                                                                       | 567 de 569 suites; 7543 pasan, 2 fallan y 1 omitida   |
| API, completo                                                                                          | 789 de 790 suites; 12077 pasan, 1 falla y 11 omitidas |
| API, integración (Inventario, paginación, Comercial, Impuestos, Auditoría, Red, Búsqueda y manifiesto) | 35 suites; 529 pasan, 2 fallan y 18 omitidas          |
| Migraciones 244 y 245                                                                                  | 8                                                     |
| E2E `portal-inventory-` y consola de OT R3                                                             | 143 de 143                                            |

Los fallos que quedan se repiten en 3d2e645c sin este bloque: `log-error-safety` por `party-titular-access.service.ts:218`; `network-execution-event.wiring` (2, SQLSTATE 42501 en la base local); `privacy-channel-capture`, y `jest-context-mocks-stable` por `ConsentsPanel.spec.tsx`. Los dos últimos tienen corrección sin commit en otra sesión. Hay que resolverlos antes de publicar.

## 3. Diferencias con §3.21

Pendientes de veredicto de `ds-owner`.

- La fila muestra «N disponibles · M comprometidas · K no disponibles»: sin esas cifras no se entiende «Bajo mínimo».
- El nivel «Sin existencia» pasa a «Sin disponible»: puede haber unidades instaladas y ninguna para usar.
- Se conserva «Valor estimado de inventario» (ADR-059).
- Al trasladar desde una fila el producto queda fijo. En móvil, las acciones están en «Más acciones».
- No se construyeron «Registrar ingreso», «Exportar», la insignia de 20 días ni la selección en bloque.
- La ficha ya no muestra lote ni condición. Los costos no aparecen en lo nuevo: falta un permiso propio.

## 4. Pendiente

**Decide el dueño:** (1) cómo dar de baja material sin serial recibido como dañado: hoy falla o descuenta lo nuevo; (2) si Salidas puede entregar equipos dañados: hoy los cuenta como disponibles y los despacha al elegir la condición «Dañado» (comprobado); (3) «Sin control de inventario» no se aplica en ninguna regla; esos productos salen en Existencias y en las sugerencias de compra.

**Técnico, sin corregir**

- **Pérdida «En tránsito»:** no se puede registrar, porque la baja exige ubicación.
- **Órdenes de trabajo:** aceptan un producto con serial sin indicarlo (baja la custodia y el equipo sigue asignado al técnico) y, al parecer, el serial de otro producto. Visto en el código. Corregirlo exige revisar cómo ve el rechazo quien cierra la orden (MOD11).
- **Existencias en condición distinta de «nuevo»:** salen por traslado y, si son equipos, por baja. Venta, consumo y devolución descuentan el saldo nuevo: un equipo recibido como reacondicionado no se puede vender (comprobado).
- **Existencias con serial sin equipo registrado, o con el equipo en otro sitio:** no hay operación para regularizarlas. La baja y el reingreso registran un costo que no ocurrió.
- Bajas completadas sin descuento por una clave repetida: pudieron quedar en datos anteriores. No se han buscado.
- Bajas pendientes: la tabla carga solo las primeras 50.
- Bajas: recargar la página tras perder la respuesta podría duplicar la solicitud, porque la clave vive en memoria. No probado.
- Crear una salida no bloquea el equipo: si coincide con una venta, puede quedar abierta y el despacho la rechaza. Ajustes, conteos y devoluciones no miran las reservas.
- Bajas: los equipos sin ubicación («En tránsito») no se pueden dar de baja.
- Movimientos: el error sale debajo de los dos formularios y puede quedar fuera de la vista. Al recibir un equipo en tránsito se sigue pidiendo la bodega de origen, que ya no se usa.
- Concurrencia: equipos con serial, órdenes de trabajo, salidas y recepciones bloquean los saldos en el orden de sus líneas y pueden interbloquearse con el reparto por lotes. Dos movimientos simultáneos podrían calcular el mismo número y uno fallaría. Visto en el código.
- Ficha de un equipo: un traslado mostraría cantidad «0», porque suma la salida y la entrada. Ficha de un producto: repite «Costo unitario» por cada lote.
- Despacho de salida: dos envíos simultáneos pueden chocar. Compra de mostrador: el bloqueo no incluye la empresa y no compara los datos.
- Un reacondicionado que va a un técnico y vuelve sin instalarse queda «Disponible» y pierde la marca. Visto en el código.
- La categoría «Equipos de cliente» se puede desactivar: ya no admite productos nuevos. Efecto en la instalación sin probar.
- Reservar al crear una salida baja el disponible sin emitir la alerta de stock bajo, y al despachar ya no se detecta el cruce. Visto en el código, no probado.
- Kardex pierde el filtro por equipo tras la primera carga.
- Reposición no excluye servicios.
- Compras: el selector de una línea manual de la orden solo ofrece los 6 productos de la vista previa.
- Falta un índice `(tenant_id, inventory_item_id)` en `serialized_assets`.
- `/inventory/dashboard` devuelve el valor de inventario a quien solo tiene lectura de existencias.
- «Por recibir», en Compras, solo abre la solicitud si está en la página cargada.

**Devoluciones perdidas en el estable:** la auditoría guarda la respuesta de cada registro. Por empresa, dentro de su schema y sin ejecutar todavía (con `'SALE'` sirve para ventas):

```sql
SELECT a.created_at AS intento_en, m.movement_number, m.created_at AS movimiento_en,
       i.sku, l.location_id AS origen, -l.quantity AS cantidad_del_original
  FROM audit_logs a
  JOIN stock_movements m ON m.id = (a.new_value->'movement'->>'id')::uuid
  JOIN stock_movement_lines l ON l.movement_id = m.id AND l.quantity < 0
  JOIN inventory_items i ON i.id = l.item_id
 WHERE a.entity_type = 'Inventory' AND a.action = 'CREATE'
   AND a.new_value->>'created' = 'false'
   AND a.new_value->'movement'->>'origin' = 'RETURN'
 ORDER BY a.created_at;
```

Horas o días entre intento y movimiento indican una operación perdida; segundos, un doble envío. La cantidad que se quiso devolver no quedó guardada.

Devoluciones que descuadraron saldo o equipo, también sin ejecutar:

```sql
SELECT m.movement_number, m.created_at, i.sku, i.tracking_mode, l.location_id AS origen,
       -l.quantity AS cantidad, e.from_status,
       CASE WHEN e.from_status = 'IN_TRANSIT' THEN 'equipo descontado dos veces'
            WHEN i.tracking_mode IN ('SERIALIZED', 'FIXED_ASSET') THEN 'equipo devuelto sin serial'
            ELSE 'material sin destino' END AS caso
  FROM stock_movements m
  JOIN stock_movement_lines l ON l.movement_id = m.id AND l.quantity < 0
  JOIN inventory_items i ON i.id = l.item_id
  LEFT JOIN asset_lifecycle_events e ON e.stock_movement_id = m.id
 WHERE m.origin = 'RETURN' AND m.origin_context = 'inventory.return'
   AND (e.from_status = 'IN_TRANSIT'
        OR (e.id IS NULL AND i.tracking_mode IN ('SERIALIZED', 'FIXED_ASSET'))
        OR (e.id IS NULL AND NOT EXISTS (SELECT 1 FROM stock_movement_lines d
                                          WHERE d.movement_id = m.id AND d.quantity > 0)))
 ORDER BY m.created_at;
```

Usa el tipo de control actual del producto. Un equipo devuelto sin serial «En tránsito» tampoco llegó a ningún destino. Antes de corregir saldos, comprobar si un conteo o ajuste posterior ya compensó la diferencia.

Equipos registrados de más en una ubicación, sin ejecutar. **Revisarlos antes de desplegar:** la regla de ubicación los rechazará desde la bodega donde estén físicamente. Lista todos los del grupo, porque no se sabe cuál sobra.

```sql
SELECT i.sku, l.code AS ubicacion, e.registrados, coalesce(b.existencias, 0) AS existencias,
       a.serial_number, a.current_status
  FROM (SELECT inventory_item_id, current_location_id, count(*) AS registrados
          FROM serialized_assets WHERE current_location_id IS NOT NULL GROUP BY 1, 2) e
  LEFT JOIN (SELECT item_id, location_id, sum(quantity_on_hand) AS existencias
               FROM stock_balances GROUP BY 1, 2) b
    ON b.item_id = e.inventory_item_id AND b.location_id = e.current_location_id
  JOIN serialized_assets a ON a.inventory_item_id = e.inventory_item_id
   AND a.current_location_id = e.current_location_id
  JOIN inventory_items i ON i.id = e.inventory_item_id
  JOIN stock_locations l ON l.id = e.current_location_id
 WHERE e.registrados > coalesce(b.existencias, 0)
 ORDER BY i.sku, l.code, a.serial_number;
```

**Atajos:** un reintento no detecta un cambio que afecte solo al destino de un retiro «En tránsito», al origen de una recepción desde tránsito o al motivo de un consumo con notas, porque no se guardan. El reintento de un traslado no compara la condición, porque el Kardex no la guarda; compararla exige una migración. «Trasladar de vuelta» ofrece hasta 100 productos por técnico; si se supera, usar un buscador acotado al origen.

**Siguiente:** Compras (§3.39) y una lámina para Salidas, Movimientos, Bajas y Activos.

No verificado: consumo interno y compra de mostrador con la API real, lector de pantalla y pantalla táctil.

## 5. Auditoría de cierre (2026-12-25)

Ocho revisores independientes leyeron el módulo completo sin modificarlo ni ejecutar pruebas. **Resultado: NO GO para cerrar MOD12.** «Leído» indica que AI-EM-ARCH confirmó la causa en el código; «Reportado», que solo consta en el informe del revisor. Ningún escenario se ha reproducido en ejecución: cada corrección empieza por una prueba que lo reproduzca.

**Código sobrescrito:** los merges de ADR-120 y el rediseño no pisaron nada. El commit `9ea24f99` (2026-07-27) cambió listas por buscadores y perdió tres reglas: A5, B2 y B13.

### Bloque A — Existencias (API)

| Id  | Grav. | Falla                                                                                                                                          | Corrección                                                               | Estado                              |
| --- | ----- | ---------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------ | ----------------------------------- |
| A1  | P0    | Cerrar o guardar un conteo envía 0 en las líneas sin contar y el cierre las ajusta a cero                                                      | Enviar solo lo contado, no precargar lo esperado y avisar cuántas faltan | Leído                               |
| A2  | P1    | Despachar sin serial, editar y cancelar una salida no bloquean su fila: la reserva puede liberarse dos veces                                   | Bloqueo de la fila en las tres acciones                                  | Leído                               |
| A3  | P1    | `POST /inventory/movements/execution-order` permite marcar «Perdido» sin la aprobación de una baja                                             | Retirar la ruta; enmendar el PRD que la declara                          | Leído                               |
| A4  | P1    | El reverso de una OT sin saldo no se rechaza con motivo de negocio                                                                             | Rechazo con motivo y su fila en la matriz MOD11↔MOD12                    | Leído; efecto en la cola, reportado |
| A5  | P1    | El ajuste manual admite activos fijos y descuadra el equipo                                                                                    | `SERIALIZED_TRACKING_MODES`, también en el reverso                       | Leído                               |
| A6  | P1    | La OT solo consume material `NEW`: rechaza el reacondicionado entregado al técnico                                                             | Asignar entre condiciones utilizables y conservar la condición           | Leído                               |
| A7  | P1    | «Hasta» del Kardex excluye el día elegido                                                                                                      | Límites de día en la zona de la empresa                                  | Leído                               |
| A8  | P2    | Un conteo admite dos veces el mismo producto, lote y condición                                                                                 | Rechazar la repetida                                                     | Leído                               |
| A9  | P2    | Salidas admite más de dos decimales; un equipo consumido sigue en las alertas de vida útil; una baja antigua sin producto no muestra su nombre | Validación, lista única de estados finales y producto tomado del equipo  | Reportado                           |
| A10 | P2    | La 244 agrega dos columnas de texto sin clasificar en el manifiesto de supresión: rojo seguro en CI                                            | Clasificarlas como excluidas y subir el contador a 855                   | Corregido el 2026-12-25             |

### Bloque B — Pantallas de existencias

| Id  | Grav. | Falla                                                                                    | Estado                       |
| --- | ----- | ---------------------------------------------------------------------------------------- | ---------------------------- |
| B1  | P1    | Rechazar una baja envía `rejectionNotes`; la API espera `notes`                          | Leído                        |
| B2  | P1    | «Ajustar» desde la fila deja vacío el producto que se va a ajustar                       | Leído                        |
| B3  | P1    | El detalle de un producto conserva la página del anterior                                | Leído                        |
| B4  | P1    | Al volver a una sección, los campos se ven vacíos y conservan su valor                   | Reportado                    |
| B5  | P1    | Siete listas no descartan respuestas viejas                                              | Reportado                    |
| B6  | P1    | El conteo no muestra lote ni condición y sus tarjetas cuentan solo lo cargado            | Reportado                    |
| B7  | P2    | Acciones visibles sin permiso, en existencias y compras                                  | Reportado por tres revisores |
| B8  | P2    | Errores de una acción aparecen en otra sección; un ajuste repetido se anuncia como nuevo | Reportado                    |
| B9  | P2    | La ficha perdió el desglose por lote y condición que exige RF-08: reponerlo              | Reportado                    |
| B13 | P2    | Salidas ofrece ubicaciones que la API rechaza                                            | Reportado                    |

### Bloque C — Compras (API)

| Id  | Grav. | Falla                                                                                                                                                                                     | Estado                            |
| --- | ----- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------- |
| C1  | P0    | Recibir una orden no la bloquea ni tiene clave de reintento: puede ingresar dos veces                                                                                                     | Leído                             |
| C2  | P1    | La reposición pide en unidad base y la orden lee unidad de compra                                                                                                                         | Leído                             |
| C3  | P1    | Lo pendiente de compra se cuenta mal en órdenes parciales y sin aprobar                                                                                                                   | Reportado                         |
| C4  | P1    | 2,30 pedido y 2,00 recibido: rechaza los 0,30 restantes                                                                                                                                   | Leído                             |
| C5  | P1    | Solicitud repartida entre dos proveedores: la primera orden cierra la solicitud                                                                                                           | Leído                             |
| C6  | P1    | Una orden con entrega incompleta definitiva no se puede cerrar                                                                                                                            | Leído                             |
| C7  | P1    | Se cancela una solicitud con una orden viva                                                                                                                                               | Leído                             |
| C8  | P1    | La orden no exige el producto aprobado en la línea                                                                                                                                        | Leído                             |
| C9  | P1    | La compra de mostrador acepta un proveedor bloqueado o inexistente                                                                                                                        | Leído                             |
| C10 | P1    | La búsqueda de proveedores usa solo las primeras coincidencias                                                                                                                            | Leído; tope de 20, reportado      |
| C11 | P1    | Se puede borrar un producto que está en una solicitud                                                                                                                                     | Leído                             |
| C12 | P1    | Faltantes y dañados al recibir no se guardan (RF-CMP-10)                                                                                                                                  | Reportado                         |
| C13 | P1    | «Monto estimado» suma las ofertas de todos los proveedores                                                                                                                                | Reportado por dos revisores       |
| C14 | P2    | Cotizar o readjudicar fuera de estado; más de dos decimales; números repetidos; id inválido termina en 500; cambio de unidad base con saldo; consultas a Parties dentro de la transacción | Reportado                         |
| C15 | P2    | El contacto del proveedor queda en auditoría y la ficha muestra terceros que no son proveedores                                                                                           | Reportado; origen del dato, leído |

### Bloque D — Pantallas de compras

| Id  | Grav. | Falla                                                                                                                                                                                                          | Estado         |
| --- | ----- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------- |
| D1  | P1    | No se puede recibir una orden si una línea no llegó                                                                                                                                                            | Leído          |
| D2  | P1    | Mostrador pide un serial por caja y la API uno por unidad                                                                                                                                                      | Leído          |
| D3  | P1    | «Adjudicar y continuar» avanza aunque falle                                                                                                                                                                    | Leído          |
| D4  | P1    | Cotización y orden manuales se pueden enviar dos veces                                                                                                                                                         | Leído          |
| D5  | P1    | La comparación ignora la moneda                                                                                                                                                                                | Leído          |
| D6  | P1    | En proyectos, «2,5» se adjudica como 2 y «1.000» como 1                                                                                                                                                        | Leído          |
| D7  | P1    | Al recibir, lo escrito vuelve a lo pedido                                                                                                                                                                      | Leído en parte |
| D8  | P1    | Una solicitud puede verse bajo la selección de otra                                                                                                                                                            | Reportado      |
| D9  | P1    | La adjudicación parcial no se ve ni se puede revocar                                                                                                                                                           | Reportado      |
| D10 | P2    | Una recepción guardada se muestra como fallida; se pierden borradores y mensajes; costo editable que siempre se rechaza; estado de recepción sin efecto; vista previa de impuestos con 1 centavo de diferencia | Reportado      |

### Bloque E — Dañados en Salidas

Decisión del dueño (2026-12-25): Salidas deja de contar y de entregar unidades dañadas hasta que se reparen. El equipo no guarda su condición y desde «Disponible» no se llega a «En reparación», así que el bloque incluye:

1. Migración: condición en `serialized_assets`.
2. Excluir `DAMAGED` de disponible, selección, reserva y despacho, y del traslado con acta a técnico, cuadrilla o cliente.
3. Enviar a reparación un equipo dañado y dejarlo utilizable al terminar.
4. Recuperar material sin serial reparado con una sola acción.
5. Un borrador que ya reservó dañado no se despacha; editarlo o cancelarlo libera la reserva.

Siguen permitidos: baja, traslado a cuarentena o reparación, regreso a bodega, devolución, conteo y ajuste.

### Bloque F — Limpieza y pruebas

- Borrar el código sin uso y unificar las copias que ya divergen: seriales esperados, impuestos, estados finales y mensajes de error.
- Pruebas con PostgreSQL para conteo, ajuste manual y compra de mostrador, que no tienen.
- Quitar la aserción vacía de `InventoryClient.spec.tsx:1218`, reponer la de «Ocupación parcial» y actualizar RF-WO-09.
- Despliegue: repetir `pnpm db:migrate:all` al reactivar una empresa que estaba suspendida.

### Orden y decisiones

Orden: commits de lo ya construido (hecho) → A y B → E → C y D → F → recorrido real completo → GO.

Decisiones del dueño pendientes: si una misma persona puede solicitar, aprobar, ordenar y recibir una compra; quién ve costos (hoy, cualquiera con consulta de existencias, incluidos los técnicos).
