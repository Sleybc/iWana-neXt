# INFORME — MOD11 · Acciones de la orden de trabajo y su bandeja · v1.0

**Fecha:** 2027-01-01 · **Autor:** AI-EM-ARCH
**Spec:** [2027-01-01-mod11-acciones-ordenes-ux](../specs/2027-01-01-mod11-acciones-ordenes-ux.md) (aprobada por el usuario) · **Plan:** [2027-01-01-mod11-acciones-ordenes](../plans/2027-01-01-mod11-acciones-ordenes.md)
**Veredicto:** entregas A (portal) y B (API y pantallas, [plan](../plans/2027-01-01-mod11-acciones-ordenes-b.md)) construidas y verificadas en local. La A está en git desde `592c0f49`; la B, en `4f150acd`, junto con el paso 2 de tareas. Publicadas en `main`; G6.5 GO el 2027-01-01: corrida de CI [53208787222](https://github.com/Sleybc/iWana-neXt/actions/runs/53208787222) sobre `1b743f1c`, 23 de 23 jobs en verde. Instalada en el estable el 2027-01-01 (`c2877cfc` → `1b743f1c`, migración 256, unos 5 s sin servicio). CA-11 93/93 tras recrear nginx, cuyo log estaba dañado (primera corrida, 92/93). Faltan publicar e instalar la migración 257, que va en el commit que añade esta línea, y recorrer las acciones con sesión.

---

## 1. Qué cambió

| Antes                                                                                          | Después                                                                                                                                  |
| ---------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| Asignar, reasignar, bloquear y desbloquear existían en la API sin botón                        | Cada una con su botón y su diálogo, solo si llega en `allowedActions`                                                                    |
| «Desbloqueo no disponible» en una orden bloqueada                                              | «Desbloquear orden» para quien la ejecuta; supervisión lee quién puede hacerlo                                                           |
| Si la orden cambiaba mientras se trabajaba, no había forma de retomarlo                        | El diálogo conserva lo escrito, relee la orden y permite confirmar otra vez                                                              |
| «Compromiso» repetía tipo, estado y resultado                                                  | «Siguiente paso»: solo la ayuda y las acciones que tocan                                                                                 |
| Dos etiquetas («Ejecutada Ejecutada»); una anulada se leía «Cancelada»                         | Una sola etiqueta en tabla, tarjeta y consola, con «Anulada»                                                                             |
| Filtros cortados en escritorio; en el celular, la primera orden quedaba a 1075 px              | Número, Estado y Asignado a en la fila, el resto en «Más filtros», y un chip por filtro. Primera tarjeta completa a 375×812 (439–694 px) |
| «Limpiar filtros» dejaba los que llegan por enlace; la API recibía 20 aunque la URL pidiera 50 | Los quita todos y conserva la cola; el tamaño de página de la URL manda                                                                  |
| «Asignado a» exigía `users.read`                                                               | Sin él usa la lista de personas de la agenda (`wfm.planning.read`)                                                                       |
| «Orden de ejecución», «OT» y «orden de trabajo» mezclados                                      | «Orden de trabajo» (D6)                                                                                                                  |

Primera fila a 1440×900: de 498 a 426 px.

## 2. Evidencia

| Gate                                                | Resultado                                                                                                                   |
| --------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| Suites de órdenes                                   | 42 suites, 959 pruebas, 0 omitidas. Línea base: 40 y 887                                                                    |
| `src/components/operations`, arquitectura y guardas | 90 suites, 1432 pruebas, sin caché. Incluye las de la sesión de tareas y las de `api-client`                                |
| Agenda (`src/components/scheduling`), que las reúsa | 39 suites, 740 pruebas                                                                                                      |
| Lint y typecheck de `@iwana/portal`                 | 0 errores (30 avisos, ninguno en órdenes) y correcto                                                                        |
| E2E de órdenes, `playwright.portal.config.ts`       | 107 de 107 (52 nuevas), 0 omitidas                                                                                          |
| Accesibilidad (axe, claro y oscuro)                 | 24 de 24 superficies sin hallazgos; 320 px y controles de 44 px, 11 de 11                                                   |
| Manifiesto `e2e/r41-shards.json`                    | 93 specs y 1317 aprobadas; `node --test` 87 de 87                                                                           |
| Revisión de seguridad (`sec-eng`)                   | GO. Dos defectos bajos, corregidos: motivo limitado a los 255 caracteres que guarda el servidor, y texto propio para el 403 |
| Expectativas cambiadas (`test-change-reviewer`)     | Ninguna regresión oculta; los dos huecos de cobertura quedaron cubiertos                                                    |

CA-1 a CA-11 y CA-13 cumplen. CA-11 se acotó en la spec: con siete filtros activos la primera tarjeta queda más abajo (§3). CA-12 quedó completo en la B, al corregir Escape en los menús.

## 3. Deuda y límites

| Tipo             | Detalle                                                                                                                        |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| Límite de la API | El motivo de reasignación se guarda, pero no se puede leer en la orden; el diálogo lo dice                                     |
| Menor            | En el celular, con siete filtros activos los chips sacan la primera tarjeta de la pantalla                                     |
| Menor, previo    | «Aprovisionamiento certificado» muestra dos veces «Estado no disponible»; una anulada conserva sus requisitos como «Pendiente» |

## 4. Entrega B

| Antes                                                                                                            | Después                                                                                                       |
| ---------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| Anular no tocaba la visita, y la agenda ya no podía cancelarla                                                   | «Anular orden» cancela la visita abierta en la misma transacción y su solicitud vuelve a quedar por programar |
| `CREATE_FOLLOW_UP` se ofrecía donde daba 409                                                                     | «Devolver a programación», solo en «Ejecutada con observaciones» y una sola vez                               |
| Solo quien ejecuta podía desbloquear; la nota se descartaba                                                      | Supervisión desbloquea con nota o reasigna sin perder el bloqueo; la orden muestra «Último bloqueo»           |
| La pantalla ofrecía acciones que la API rechazaba por sede, y la API aceptaba estados que la pantalla no ofrecía | La misma regla de sede y de estado en `allowedActions` y en cada comando                                      |
| Sin forma de ver lo vencido                                                                                      | Cola «Atrasadas» y orden propio en cada cola                                                                  |
| Escape con «Más acciones» abierto cerraba también la consola                                                     | Cierra solo el menú, en todos los menús de web y portal                                                       |

Contratos: órdenes v1.10, listado v1.2, OpenAPI 1.7.0 y migraciones tenant 256 (columna `note`) y 257 (la nota vence con el motivo), reversibles.

| Gate                                                                | Resultado                                                                                                                                                                                            |
| ------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| API: `tasks`, `wfm` y `architecture`, sin caché                     | 106 suites, 2190 pruebas, 0 omitidas. Línea base: 100 y 1953. Incluye las de la sesión de tareas                                                                                                     |
| `audit`, `access-control`, `network`, `privacy`, `crm` y worker     | 24/344, 37/593, 25/383, 44/303, 137/2387 y 33/382, en verde                                                                                                                                          |
| Integración PostgreSQL                                              | Acciones de la consola 32, colas 24, migración 256 `up` → `down` → `up`; las de órdenes, agenda, supresión, red, inventario, soporte y clientes, en verde salvo las omitidas (§5, «No verificado»)   |
| Portal: operaciones, agenda, arquitectura y `api-client`, sin caché | 126 suites, 2241 pruebas                                                                                                                                                                             |
| `@iwana/ui`                                                         | 120 suites, 1761 pruebas                                                                                                                                                                             |
| E2E con la API simulada                                             | 156 de 156 (órdenes, campo y paginador) y 219 de 219 en las pantallas con menús. Acciones de la orden: de 52 a 101. Manifiesto: 93 specs y 1366                                                      |
| Accesibilidad                                                       | axe sin hallazgos en claro y oscuro; 320 px y controles de 44 px                                                                                                                                     |
| Lint y typecheck                                                    | 0 errores en los paquetes tocados                                                                                                                                                                    |
| `sec-eng`, `boundary-reviewer` y `contract-drift-reviewer`          | GO. Corregido: rastro de a quién se asignó, nombre en vez de correo, sede al asignar, visita vencida que un aviso tardío reactivaba, falsas discrepancias de sincronización y errores sin documentar |
| `test-change-reviewer`                                              | Sin regresiones ocultas; una aserción vacía y dos huecos, corregidos                                                                                                                                 |

CA-14, CA-15 y CA-16 cumplen. «Atrasadas» recorre la tabla entera: 6,9 ms con 50 000 órdenes; si crece mucho, índice parcial por fin de ventana.

## 5. Pendiente

1. Push e instalación en el estable de la migración 257, cuando los pida el usuario. Por decisión suya (2027-01-01), la nota de bloqueo se borra con el motivo y el autor a los 24 meses del cierre. Integración 2/2, unitarios de migraciones 47/47 y mutación en rojo sin el cambio. Conviene instalarla con la 256: si la 257 se revierte y la purga corre, las notas de las órdenes que venzan entonces se quedan, porque la purga no vuelve sobre lo ya anonimizado. Decisión del usuario (2027-01-01): el borrado de los tres datos sigue automático y el plazo se podrá ampliar cuando haga falta. La ampliación, orden por orden, está en §6.
2. Recorrer en el estable anular, devolver a programación, bloqueo y desbloqueo con nota.

**Deuda menor:** sin conexión, «Anular orden» y «Devolver a programación» no deshabilitan el botón, aunque no envían y lo explican (`ConfirmDialog` no lo permite); se aparta de la spec §1. El motivo interno de `follow-ups` sigue siendo texto libre para llamadas directas a la API. El control de sincronización lee tablas de la agenda sin puerto, desde antes.

**No verificado:** el navegador contra la API real, lector de pantalla y los E2E `*-live`. En local no corrieron las pruebas que piden un Redis de pruebas o la base compartida: nueve del worker, `network-execution-event.postgres`, cinco casos de `inventory-execution-rejection-projection`, `billing-installation-breakdown` y las que se omiten por su propia guarda. El CI prepara esos servicios. **Riesgo:** un rojo en la primera corrida por esas pruebas o por los textos que cambiaron en los `*-live`. Las órdenes anuladas antes de esta entrega con la visita abierta no se reparan solas; no había botón para anular, así que se esperan pocas o ninguna.

## 6. Ampliar el plazo del historial

[Spec](../specs/2027-01-01-mod11-ampliar-plazo-historial-orden.md) (G0 del usuario, 2027-01-01) · [Plan](../plans/2027-01-01-mod11-ampliar-plazo-historial-orden.md). Construida y verificada en local; va en el commit que añade esta línea, sin push ni instalación.

Quien supervisa la sede amplía 6 o 12 meses el plazo de 24, con motivo de lista cerrada y un tope de 48 en total. El detalle muestra la fecha y el filtro «Historial por vencer», lo que vence en 30 días. Contratos: órdenes v1.11, listado v1.3, OpenAPI 1.8.0 y migración tenant 258, reversible.

| Criterio de la spec | Prueba                                                                                                                                          |
| ------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| 1, 2, 3, 5, 6 y 7   | PostgreSQL real: `258_extend_execution_order_retention.integration.spec.ts` y `execution-orders.history-retention.postgres.integration.spec.ts` |
| 4                   | Las mismas, permiso por HTTP y navegador                                                                                                        |
| 8                   | `portal-operations-ampliar-plazo-ot.spec.ts`: teclado, 375 px y axe en claro y oscuro                                                           |

| Gate                                                                                 | Resultado                                                                                                                                                                     |
| ------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `@iwana/shared`, `@iwana/db` y purga del worker                                      | 90 suites y 1192 pruebas, 97 y 504, 1 y 8                                                                                                                                     |
| API: `tasks`, `wfm`, `architecture`, `access-control`, `audit`, `tenant` y `privacy` | 235 suites, 3957 pruebas. Las tres primeras: 106 y 2250; línea base, 106 y 2210                                                                                               |
| Portal: operaciones, agenda, arquitectura y `api-client`                             | 126 suites, 2287 pruebas. Las de órdenes: 42 y 1014; línea base, 42 y 983                                                                                                     |
| Lint y typecheck de los cuatro paquetes                                              | 0 errores                                                                                                                                                                     |
| Integración PostgreSQL                                                               | `tasks`, 235 en verde y 14 omitidas por su propia guarda; migraciones 257 y 258, 11. Carreras con dos conexiones; tres controles quitados a propósito ponen su prueba en rojo |
| E2E con la API simulada                                                              | 54 de 54, repetidas tres veces sin intermitencias, y 217 de 217 de órdenes y tareas. Manifiesto: 94 specs y 1445                                                              |
| `sec-eng`, antes y después del código                                                | GO. Corregido: un técnico con alcance limitado recibía anuladas sin responsable en el filtro                                                                                  |
| `boundary-reviewer`, `contract-drift-reviewer`                                       | Sin hallazgos que bloqueen                                                                                                                                                    |
| `test-change-reviewer`                                                               | Ninguna aserción aflojada; un hueco en las anuladas, cubierto en el navegador                                                                                                 |
| Defectos hallados en el navegador                                                    | Dos, corregidos: año cortado a 375 px y foco perdido al quitar el filtro                                                                                                      |

**Al instalar:** la migración 258 va antes que la API, y la API antes que el portal. Sin la 258 fallan las lecturas de órdenes. Lleva `NOT NULL` y `CHECK`, así que exige G6.5 antes de la ola siguiente (ADR-107). Su `down()` se niega si hay órdenes ampliadas, salvo con la variable de reversión destructiva.

**Atajo:** el filtro recorre todas las órdenes terminadas: 3,3 s medidos con 50 000 y unos 0,3 s estimados con 5000. Prefiltrar por `closed_at` al pasar de 10 000.

**Deuda y límites**

- El tope de 48 meses no tiene fuente legal; lo valida un abogado, junto con los 24.
- La supresión del titular no alcanza las órdenes ligadas a la persona solo por un ticket o una tarea (previo). En ellas la nota puede durar hasta 48 meses.
- El motivo de anulación se guarda también en las notas de cierre de la orden, que no vencen (previo). La pantalla solo habla del historial.
- La purga trata 500 asientos por empresa y noche (previo): con atraso, el borrado llega después de la fecha mostrada.
- Nada marca como entregados los registros de `execution_order_audit_intents`, así que no se purgan (previo).
- Menores: el listado filtrado no muestra la fecha de vencimiento y «Ver todas» pierde el foco (previo).

**No verificado:** el navegador contra la API real, el proceso completo del worker (sí su SQL con su rol), lector de pantalla y axe a 375 px.

## 7. Alineación visual con la identidad iWana

[Spec §11](../specs/2027-01-01-mod11-acciones-ordenes-ux.md), V1 a V12. La pidió el usuario el 2027-01-02. Solo portal y `@iwana/ui`: no cambian API, permisos, acciones ni parámetros de URL. En el mismo commit que §6, sin push ni instalación; comparte archivos con §6, así que se publican juntas.

Tareas ya cumplía el contrato visual. Órdenes de trabajo copia ahora su composición en listado, filtros y detalle. La revisión en navegador añadió: consola de 1378 a 1284 px (tope 1300), textos y botones cortados a 320 y 375 px, un aviso repetido y el formulario «Reservar dirección IP», que ya desbordaba en móvil.

| Comprobación                                                                      | Resultado                                                                                                                                            |
| --------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| Jest del portal: operaciones, Soporte, búsqueda, red, agenda y arquitectura       | 143 suites, 3205 pruebas, 0 omitidas                                                                                                                 |
| Jest de `@iwana/ui` completo                                                      | 120 suites, 1767 pruebas. Línea base `gray` de `OperationalSidePeek`: de 7 a 5                                                                       |
| E2E con la API simulada: operaciones, tareas, campo y red                         | 320 de 320; tras el cambio de color, 281 de 281 de operaciones y tareas. Incluye axe claro y oscuro, teclado, 375 y 320 px                           |
| E2E de paneles laterales en otros módulos (muestra), antes de los últimos remates | 550 en verde. Las dos en rojo de «Reservar dirección IP» quedaron corregidas. `portal-billing-flow` no corre sin API real (1 fallo y 7 sin ejecutar) |
| Typecheck y lint de portal y ui                                                   | 0 errores                                                                                                                                            |

**Decidido por el usuario (2027-01-02):** «En progreso» es ámbar en Tareas y en Órdenes (spec §5.2 y §11).

**Por decidir (usuario)**

`portal-typography.css` anula `font-mono` en todo el portal: los números, horas y códigos que el contrato pide en mono salen en Exo 2. Corregirlo cambia todas las pantallas.

**Deuda y límites**

- `DatePicker` no admite ayuda propia por campo: «Filtra por la fecha de inicio planificada» describe el grupo.
- Con el formulario de cierre y el aprovisionamiento abiertos, el técnico ve 1704 px a 1440 (2327 a 375). El tope de 1300 se fijó para el perfil de administración.
- En «Cargar más», el lector de pantalla puede anunciar el conteo dos veces.

**No verificado:** la API real en navegador, lector de pantalla, los E2E `*-live` (solo se revisaron sus selectores) y `pnpm prepush`.
