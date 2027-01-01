# INFORME — MOD11 · Acciones de la orden de trabajo y su bandeja · v1.0

**Fecha:** 2027-01-01 · **Autor:** AI-EM-ARCH
**Spec:** [2027-01-01-mod11-acciones-ordenes-ux](../specs/2027-01-01-mod11-acciones-ordenes-ux.md) (aprobada por el usuario) · **Plan:** [2027-01-01-mod11-acciones-ordenes](../plans/2027-01-01-mod11-acciones-ordenes.md)
**Veredicto:** entregas A (portal) y B (API y pantallas, [plan](../plans/2027-01-01-mod11-acciones-ordenes-b.md)) construidas y verificadas en local. La A está en git desde `592c0f49`; la B, en `4f150acd`, junto con el paso 2 de tareas. Publicadas en `main`; G6.5 GO el 2027-01-01: corrida de CI [53208787222](https://github.com/Sleybc/iWana-neXt/actions/runs/53208787222) sobre `1b743f1c`, 23 de 23 jobs en verde. Instalada en el estable el 2027-01-01 (`c2877cfc` → `1b743f1c`, migración 256, unos 5 s sin servicio). CA-11 92/93: falla C7 porque Docker no puede leer entero el log de nginx (bytes nulos); con `--tail` no aparece ninguna IP de Docker. Faltan publicar e instalar la migración 257, que va en el commit que añade esta línea, y recorrer las acciones con sesión.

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

1. Push e instalación en el estable de la migración 257, cuando los pida el usuario. Por decisión suya (2027-01-01), la nota de bloqueo se borra con el motivo y el autor a los 24 meses del cierre. Integración 2/2, unitarios de migraciones 47/47 y mutación en rojo sin el cambio. Conviene instalarla con la 256: si la 257 se revierte y la purga corre, las notas de las órdenes que venzan entonces se quedan, porque la purga no vuelve sobre lo ya anonimizado. Si ese borrado lo debe aprobar una persona es una decisión aparte, para los tres datos.
2. Recorrer en el estable anular, devolver a programación, bloqueo y desbloqueo con nota.

**Deuda menor:** sin conexión, «Anular orden» y «Devolver a programación» no deshabilitan el botón, aunque no envían y lo explican (`ConfirmDialog` no lo permite); se aparta de la spec §1. El motivo interno de `follow-ups` sigue siendo texto libre para llamadas directas a la API. El control de sincronización lee tablas de la agenda sin puerto, desde antes.

**No verificado:** el navegador contra la API real, lector de pantalla y los E2E `*-live`. En local no corrieron las pruebas que piden un Redis de pruebas o la base compartida: nueve del worker, `network-execution-event.postgres`, cinco casos de `inventory-execution-rejection-projection`, `billing-installation-breakdown` y las que se omiten por su propia guarda. El CI prepara esos servicios. **Riesgo:** un rojo en la primera corrida por esas pruebas o por los textos que cambiaron en los `*-live`. Las órdenes anuladas antes de esta entrega con la visita abierta no se reparan solas; no había botón para anular, así que se esperan pocas o ninguna.
