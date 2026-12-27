# INFORME — MOD12 Rediseño UI/UX de Inventario

**Versión:** 1.0 · **Fecha:** 2026-12-26 · **Estado:** módulo cerrado: G6 GO y G6.5 GO (§2), con los límites de §4; publicado en v0.2.0 (`dc9d1449`) y desplegado en el estable el 2026-12-27 con `3f5ed1a3` · **Emitido por:** AI-EM-ARCH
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
- 409 si el estado ya cambió, hay una baja pendiente o un comodato activo. Una baja y un cierre simultáneos no quedan los dos. Excepción: si «funciona» y «necesita reparación» coinciden, el equipo queda en reparación y el historial guarda los dos pasos, porque un equipo disponible que falla también va a reparación.
- «En reparación» tampoco cuenta como disponible. La baja de un reacondicionado descuenta primero el saldo nuevo.
- Las acciones están en la ficha y en la fila de Activos, que estrena el filtro «Estado».
- `RadioCardGroup` y `CheckboxCard` (`@iwana/ui`): en modo oscuro lo marcado y lo no marcado se veían invertidos. Corregido y revisado en los componentes aislados, no dentro del diálogo.

**Instalación en una empresa nueva** (MOD11, autorizado por el dueño): la plantilla de instalación exige la categoría `CPE` y nadie la creaba, así que el técnico no podía registrar el equipo ni veía por qué.

- La migración tenant 245 crea «Equipos de cliente» en toda empresa que no la tenga, también en el alta; si existe, no la toca. Es reversible mientras no tenga productos. Los productos de otras categorías no se mueven.
- Su código no se puede cambiar ni la categoría desactivar (409); nombre, descripción y orden sí. Una que ya esté inactiva se puede reactivar.
- El panel del técnico muestra siempre carga, error con «Reintentar» o qué falta y a quién pedirlo.

**Despliegue:** en §5, «Instalación». Aplicado en el estable el 2026-12-27 (`3f5ed1a3`, migraciones 244 a 252); las consultas de §4 dieron 0 casos, sobre un inventario sin saldos ni movimientos. En desarrollo no está aplicado.

## 2. Evidencia

### Cierre del módulo (2026-12-26)

Verificado en una copia aparte: `75c4f89f` más los cambios de Inventario y de Agenda, sin caché de Turbo. Cero fallos.

| Prueba                                                     | Resultado                                                                              |
| ---------------------------------------------------------- | -------------------------------------------------------------------------------------- |
| Typecheck, lint y build de todo el repo                    | 8 de 8, 8 de 8 y 7 de 7                                                                |
| API, unitarias                                             | 803 suites; 12403 pasan y 11 omitidas                                                  |
| Portal, unitarias                                          | 583 suites; 8075 pasan y 1 omitida                                                     |
| `@iwana/ui`, web, worker, base de datos y `@iwana/shared`  | 1609, 549, 379, 498 y 1123                                                             |
| API, integración con PostgreSQL de los módulos tocados     | 85 de 87 suites; 1271 pasan y 6 omitidas; 5 de ellas, corridas aparte con Redis, pasan |
| Migraciones 244 a 251 (aplicar, revertir, aplicar) y orden | 19 de 19 y 6 de 6                                                                      |
| `test:tooling`                                             | 412 pasan y 2 omitidas                                                                 |
| Cobertura de `inventory/services`                          | 83,05 % de líneas y 64,26 % de ramas                                                   |

Repetido sobre `061a936f` (Configuración) con los mismos cambios: typecheck y build completos; lint, sin errores, de portal, `@iwana/ui` y `@iwana/shared`; portal 590 suites, 8176 pasan y 1 omitida; `@iwana/ui` 1615; `@iwana/shared` 1123; API, solo configuración y arquitectura, 33.

Migraciones 243 → 251 sobre una base con datos: saldos, Kardex y costos idénticos.

**Reservas de cobertura:** siete servicios siguen bajo 80 % de líneas; el menor es `stock-ledger`, con 58,5 % en unitarias. La medida no suma las pruebas de integración.

**Recorrido real:** el archivo tiene 66 pasos. La última corrida completa pasó 64 de 65; falló el 59 por un defecto del producto, ya corregido. Después pasaron los 11 pasos afectados (2, 3, 4, 44, 46, 50 y 57 a 61). La versión final no se ha corrido de una sola vez.

### CI tras publicar (2026-12-26 y 2026-12-27)

**G6.5: GO** el 2026-12-27 sobre `6b5d2656`, CI [52123688316](https://github.com/Sleybc/iWana-neXt/actions/runs/52123688316), en el segundo intento: el usuario ordenó repetir los dos trabajos fallidos. Integración de la API, 2448 pasan y 21 omitidas; R4.1, 1303 y 2 omitidas declaradas; E2E del portal, 1228 y 77 omitidas; unitarias, API 12408 y portal 8263. Ningún rojo fue un defecto de Inventario:

| Corrida                             | Rojo                                                                                                                                                    | Corrección                                                                        |
| ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------- |
| 52020890650 (`dc9d1449`)            | Dos pruebas de integración sin clave, un contrato sin compilar y un foco medido con traza; la parte 2 de R4.1 agotó su tiempo con 48 pruebas sin correr | `bc62c666`, `236a777e` y `9aeff9a2` (tres partes)                                 |
| 52095488217 (`9aeff9a2`)            | El control de B5 exigía 20 pruebas y ya hay 41; la agenda de corte se probaba con la fecha larga                                                        | `cc3c66a5` y `f7d6f782`                                                           |
| 52112707214 (`f7d6f782`)            | «Unit tests (portal)» cortado a los 15 min; foco tardío del calendario en `portal-wfm-scheduling:1485`                                                  | `4ffa93da` y `75d1f0d1`                                                           |
| 52123688316, intento 1 (`6b5d2656`) | Integración de la API cortada a los 12 min sin fallos; `portal-commercial-alerts-gate:1147` pulsaba antes de cargar                                     | Pasó al repetir; límites recalibrados y espera de la cifra, después de este verde |

### Construcción del bloque visual (2026-12-24 y 2026-12-25)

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

Los fallos que quedan se repiten en 3d2e645c sin este bloque: `log-error-safety` por `party-titular-access.service.ts:218`; `network-execution-event.wiring` (2, SQLSTATE 42501 en la base local); `privacy-channel-capture`, y `jest-context-mocks-stable` por `ConsentsPanel.spec.tsx`. En la verificación de cierre las unitarias ya pasan. `network-execution-event.wiring` no entró en ella: su fallo es de permisos de la base local.

## 3. Diferencias con §3.21

Aprobadas por `ds-owner` el 2026-12-26; el contrato 2.66 las recoge en §3.21.

- La fila muestra «N disponibles · M reservadas · K no disponibles»: sin esas cifras no se entiende «Bajo mínimo».
- El nivel «Sin existencia» pasa a «Sin disponible»: puede haber unidades instaladas y ninguna para usar.
- Se conserva «Valor estimado de inventario» (ADR-059).
- Al trasladar desde una fila el producto queda fijo. En móvil, las acciones están en «Más acciones».
- No se construyeron «Registrar ingreso», «Exportar», la insignia de 20 días ni la selección en bloque.
- La ficha del producto muestra lote y condición; los costos aparecen solo con `inventory.costs.read`.
- El traslado y la ficha del serial se abren en `Dialog lg`; el filtro de ubicación es un `Select` y las acciones de la fila van en un menú.
- Tampoco se construyeron el traslado en dos pasos con varias líneas y «Deshacer», ni «Costo unitario» en tabla, tarjeta y desglose.

## 4. Pendiente

**Por comprobar en los datos de cada empresa** (consultas al final de esta sección, sin ejecutar)

- Equipos con serial que no coinciden con las existencias: no hay operación para regularizarlos; la baja y el reingreso registran un costo que no ocurrió. Construirla solo si la consulta encuentra casos.
- Devoluciones y ventas que respondieron éxito sin mover nada, y bajas completadas sin descuento por una clave repetida.
- Órdenes de compra manuales anteriores: no están ligadas a su línea de solicitud y no cuentan en el tope; en esas solicitudes aún se puede pedir de más.

**Límites conocidos, sin corregir**

- Movimientos: recibir un equipo en tránsito pide la bodega de origen, que ya no se usa.
- Reservar al crear una salida baja el disponible sin emitir la alerta de stock bajo. Los servicios con control de inventario siguen en esas alertas.
- Compras: con monedas mixtas, el monto estimado suma sin convertir. «Por recibir» no incluye una solicitud ordenada en parte. Si se cancela una orden manual mientras vive otra adjudicada de la misma línea, esa cantidad no se puede volver a pedir. La compra de mostrador solo exige `inventory.stock.manage`. Solo se guarda la última persona que editó.
- Conteos: la fecha límite de la ronda no se aplica.
- Baja en tránsito de un equipo ya recibido: el mensaje dice «Resuélvela» y solo se puede rechazar.
- Kardex y salidas: los sitios de cliente se ven como «Sitio 8c2ca3ab» y las salidas sin número. Mostrar el nombre exige decidir sobre datos personales.
- El Kardex no muestra la condición de cada línea.
- Los eventos de inventario se emiten antes de confirmar la transacción.
- Falta un índice `(tenant_id, inventory_item_id)` en `serialized_assets`.
- La cola de consumo admite 2 decimales y el contrato no lo dice; hoy ningún productor manda más.
- `consumeTechnicianCustody` y `recordExecutionOrderMovement` no validan el serial, pero nadie los llama.
- OT cerrada con un consumo pendiente que luego se rechaza: sigue cerrada y queda «Conciliación divergente». Es la regla de ADR-068, punto 10.

**Fuera de Inventario:** en el PDF de factura, «Detalle» y los totales siguen sin formato ni alineación (Facturación). La agenda ignora aperturas especiales y eventualidades ([H-1](INFORME-R1-R41-PLATFORM-OPS-v1.0.md)).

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

**Atajos:** un reintento no detecta un cambio que afecte solo al destino de un retiro «En tránsito», al origen de una recepción desde tránsito o al motivo de un consumo con notas, porque no se guardan. «Trasladar de vuelta» ofrece hasta 100 productos por técnico; si se supera, usar un buscador acotado al origen.

**No verificado:** lector de pantalla y pantalla táctil.

## 5. Auditoría de cierre (2026-12-25)

Ocho revisores independientes leyeron el módulo completo. El contraste final del 2026-12-26, punto por punto contra el código, encontró corregidas todas las faltas de los bloques A a G; de C13 queda la suma de monedas mixtas (§4). Cada corrección se encargó con una prueba que fallara antes.

**Código sobrescrito:** los merges de ADR-120 y el rediseño no pisaron nada. El commit `9ea24f99` (2026-07-27) cambió listas por buscadores y perdió tres reglas: A5, B2 y B13.

### Bloque A — Existencias (API)

| Id  | Grav. | Falla                                                                                                                                          | Corrección                                                               |
| --- | ----- | ---------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------ |
| A1  | P0    | Cerrar o guardar un conteo envía 0 en las líneas sin contar y el cierre las ajusta a cero                                                      | Enviar solo lo contado, no precargar lo esperado y avisar cuántas faltan |
| A2  | P1    | Despachar sin serial, editar y cancelar una salida no bloquean su fila: la reserva puede liberarse dos veces                                   | Bloqueo de la fila en las tres acciones                                  |
| A3  | P1    | `POST /inventory/movements/execution-order` permite marcar «Perdido» sin la aprobación de una baja                                             | Retirar la ruta; enmendar el PRD que la declara                          |
| A4  | P1    | El reverso de una OT sin saldo no se rechaza con motivo de negocio                                                                             | Rechazo con motivo y su fila en la matriz MOD11↔MOD12                    |
| A5  | P1    | El ajuste manual admite activos fijos y descuadra el equipo                                                                                    | `SERIALIZED_TRACKING_MODES`, también en el reverso                       |
| A6  | P1    | La OT solo consume material `NEW`: rechaza el reacondicionado entregado al técnico                                                             | Asignar entre condiciones utilizables y conservar la condición           |
| A7  | P1    | «Hasta» del Kardex excluye el día elegido                                                                                                      | Límites de día en la zona de la empresa                                  |
| A8  | P2    | Un conteo admite dos veces el mismo producto, lote y condición                                                                                 | Rechazar la repetida                                                     |
| A9  | P2    | Salidas admite más de dos decimales; un equipo consumido sigue en las alertas de vida útil; una baja antigua sin producto no muestra su nombre | Validación, lista única de estados finales y producto tomado del equipo  |
| A10 | P2    | La 244 agrega dos columnas de texto sin clasificar en el manifiesto de supresión: rojo seguro en CI                                            | Clasificarlas como excluidas                                             |

### Bloque B — Pantallas de existencias

| Id  | Grav. | Falla                                                                                    |
| --- | ----- | ---------------------------------------------------------------------------------------- |
| B1  | P1    | Rechazar una baja envía `rejectionNotes`; la API espera `notes`                          |
| B2  | P1    | «Ajustar» desde la fila deja vacío el producto que se va a ajustar                       |
| B3  | P1    | El detalle de un producto conserva la página del anterior                                |
| B4  | P1    | Al volver a una sección, los campos se ven vacíos y conservan su valor                   |
| B5  | P1    | Siete listas no descartan respuestas viejas                                              |
| B6  | P1    | El conteo no muestra lote ni condición y sus tarjetas cuentan solo lo cargado            |
| B7  | P2    | Acciones visibles sin permiso, en existencias y compras                                  |
| B8  | P2    | Errores de una acción aparecen en otra sección; un ajuste repetido se anuncia como nuevo |
| B9  | P2    | La ficha perdió el desglose por lote y condición que exige RF-08: reponerlo              |
| B13 | P2    | Salidas ofrece ubicaciones que la API rechaza                                            |

### Bloque C — Compras (API)

| Id  | Grav. | Falla                                                                                                                                                                                     |
| --- | ----- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| C1  | P0    | Recibir una orden no la bloquea ni tiene clave de reintento: puede ingresar dos veces                                                                                                     |
| C2  | P1    | La reposición pide en unidad base y la orden lee unidad de compra                                                                                                                         |
| C3  | P1    | Lo pendiente de compra se cuenta mal en órdenes parciales y sin aprobar                                                                                                                   |
| C4  | P1    | 2,30 pedido y 2,00 recibido: rechaza los 0,30 restantes                                                                                                                                   |
| C5  | P1    | Solicitud repartida entre dos proveedores: la primera orden cierra la solicitud                                                                                                           |
| C6  | P1    | Una orden con entrega incompleta definitiva no se puede cerrar                                                                                                                            |
| C7  | P1    | Se cancela una solicitud con una orden viva                                                                                                                                               |
| C8  | P1    | La orden no exige el producto aprobado en la línea                                                                                                                                        |
| C9  | P1    | La compra de mostrador acepta un proveedor bloqueado o inexistente                                                                                                                        |
| C10 | P1    | La búsqueda de proveedores usa solo las primeras coincidencias                                                                                                                            |
| C11 | P1    | Se puede borrar un producto que está en una solicitud                                                                                                                                     |
| C12 | P1    | Faltantes y dañados al recibir no se guardan (RF-CMP-10)                                                                                                                                  |
| C13 | P1    | «Monto estimado» suma las ofertas de todos los proveedores                                                                                                                                |
| C14 | P2    | Cotizar o readjudicar fuera de estado; más de dos decimales; números repetidos; id inválido termina en 500; cambio de unidad base con saldo; consultas a Parties dentro de la transacción |
| C15 | P2    | El contacto del proveedor queda en auditoría y la ficha muestra terceros que no son proveedores                                                                                           |

### Bloque D — Pantallas de compras

| Id  | Grav. | Falla                                                                                                                                                                                                          |
| --- | ----- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| D1  | P1    | No se puede recibir una orden si una línea no llegó                                                                                                                                                            |
| D2  | P1    | Mostrador pide un serial por caja y la API uno por unidad                                                                                                                                                      |
| D3  | P1    | «Adjudicar y continuar» avanza aunque falle                                                                                                                                                                    |
| D4  | P1    | Cotización y orden manuales se pueden enviar dos veces                                                                                                                                                         |
| D5  | P1    | La comparación ignora la moneda                                                                                                                                                                                |
| D6  | P1    | En proyectos, «2,5» se adjudica como 2 y «1.000» como 1                                                                                                                                                        |
| D7  | P1    | Al recibir, lo escrito vuelve a lo pedido                                                                                                                                                                      |
| D8  | P1    | Una solicitud puede verse bajo la selección de otra                                                                                                                                                            |
| D9  | P1    | La adjudicación parcial no se ve ni se puede revocar                                                                                                                                                           |
| D10 | P2    | Una recepción guardada se muestra como fallida; se pierden borradores y mensajes; costo editable que siempre se rechaza; estado de recepción sin efecto; vista previa de impuestos con 1 centavo de diferencia |

### Bloque E — Dañados en Salidas

Decisión del dueño (2026-12-25), regla en [ADR-055](../adrs/ADR-055-Reservas-Efectivas-Disponible-Comprometido.md) punto 10. Construido con la migración 250 (condición por equipo), el envío a reparación desde «Disponible» y la recuperación de material sin serial. Una salida que ya reservó dañado no se despacha: editarla o cancelarla libera la reserva.

### Bloque F — Limpieza y pruebas

- Se borró el código sin uso y se unificaron las copias que divergían: seriales esperados, impuestos, estados finales y mensajes de error.
- Conteo, ajuste manual y compra de mostrador tienen pruebas con PostgreSQL.
- Se quitó la aserción vacía de «Por recibir» y la repone una prueba de integración; RF-WO-09 está al día.

### Bloque G — Costos y aprobación de compras

Decisiones del dueño (2026-12-25). Reglas en [PRD de existencias](../prds/PRD-MOD12-INVENTARIO-EXISTENCIAS-v1.0.md) y [PRD de compras](../prds/PRD-MOD12-COMPRAS-WORKSPACE-HIBRIDO-v1.0.md), adendas de esa fecha.

| Id  | Regla                                                                                                                                                           |
| --- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| G1  | Los costos se ven solo con `inventory.costs.read`, también (2026-12-26) en auditoría y en el desglose de la factura de instalación; el PDF no los muestra nunca |
| G2  | Quien solicita una compra no la aprueba; quien crea una orden pendiente de aprobación tampoco                                                                   |

### Encontrado por los recorridos y revisiones posteriores

| Falla                                                                                    | Corrección                                                                                                        |
| ---------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| Un consumo rechazado contaba como equipo instalado y dejaba la OT sin salida             | Rechazado o revertido no cuenta en requisitos, firma ni cierre no ejecutado                                       |
| La orden de compra manual no quedaba ligada a la solicitud: 3 pedidos, 6 ordenados       | Se liga a su línea y su tope es lo que falta (ADR-087, precisión del 2026-12-26)                                  |
| Un consumo de OT sin serial, o de un equipo reacondicionado, se aceptaba o rechazaba mal | El serial es obligatorio y se reparte entre condiciones utilizables                                               |
| Pérdida en tránsito sin forma de registrarse; bajas repetidas sin aviso                  | RF-WO-11 y RF-WO-12, migración 251                                                                                |
| Productos «sin control de inventario» en sugerencias de compra                           | Salen de Reposición y de los niveles; decisión del dueño                                                          |
| El motivo del consumo interno no llegaba al Kardex                                       | Se guarda y se muestra; los movimientos anteriores no se modifican                                                |
| Una OT se cerraba con material sin confirmar y sin aviso                                 | Aviso que no bloquea; decisión del dueño (2026-12-26)                                                             |
| Con la lectura de evidencias fallida, el cierre afirmaba que no había firma              | Conserva la última lista y ofrece reintentar                                                                      |
| Consultar la lista de evidencias gastaba el límite de subirlas (10 por minuto)           | La lista usa 120 por minuto; subir, consultar el estado y descargar siguen en 10. Decisión del dueño (2026-12-26) |

### Instalación

1. Ejecutar antes la consulta de equipos registrados de más (§4) y revisar los casos.
2. Detener API, worker y portal. La versión anterior no puede escribir entre la migración y el arranque: consumiría la cola sin las reglas de condición.
3. `pnpm db:migrate:all`: migraciones tenant 244 a 251. La 250 bloquea `serialized_assets` mientras rellena la condición.
4. Publicar API, worker y portal juntos.
5. Revisar los conteos que quedaron abiertos y guardados a medias, y las solicitudes en metros de productos que se compran por rollo.
6. Una empresa con un solo usuario de compras necesita otro para aprobar.
7. La 249 da `inventory.costs.read` al administrador y a todo perfil que ya tenga `inventory.purchasing.read`. Los demás dejan de ver costos: asignarlo a quien lo necesite.
8. Al reactivar una empresa suspendida, repetir `pnpm db:migrate:all`.

Revertir la 248 descarta el motivo de cierre, quién creó cada orden, los faltantes y dañados y la protección de reintentos; las órdenes pendientes vuelven a tener a su creador como aprobador. Revertir la 250 descarta la condición de los equipos; la 249 exige `IWANA_ALLOW_DESTRUCTIVE_TENANT_DOWN=true`; la 251 se detiene si hay una baja en tránsito sin última ubicación.
