# INFORME — MOD11 · Acciones de la orden de trabajo y su bandeja · v1.0

**Fecha:** 2027-01-01 · **Autor:** AI-EM-ARCH
**Spec:** [2027-01-01-mod11-acciones-ordenes-ux](../specs/2027-01-01-mod11-acciones-ordenes-ux.md) (aprobada por el usuario) · **Plan:** [2027-01-01-mod11-acciones-ordenes](../plans/2027-01-01-mod11-acciones-ordenes.md)
**Veredicto:** entrega A (solo portal) construida y verificada en local con la API simulada. Sin commit: faltan el commit, la corrida de CI y G6.5. La entrega B (API) no ha empezado.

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

CA-1 a CA-11 y CA-13 cumplen; CA-11, salvo con siete filtros activos (§3). CA-12 es parcial por la deuda del menú (§3).

## 3. Deuda y límites

| Tipo                  | Detalle                                                                                                                                                                                                                                                                                    |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Componente compartido | Con «Más acciones» abierto, Escape cierra también la consola (`packages/ui/src/lib/layer-stack.ts`). Hoy no es alcanzable: la API nunca ofrece dos acciones secundarias. **Condición previa de «Anular orden»**. La prueba «deuda: Escape…» afirma lo que pasa hoy y fallará al corregirlo |
| Límite de la API      | El motivo de bloqueo y el de reasignación se guardan, pero no se pueden leer en la orden; el diálogo lo dice. Llega con B4                                                                                                                                                                 |
| Menor                 | En el celular, con siete filtros activos los chips sacan la primera tarjeta de la pantalla                                                                                                                                                                                                 |
| Menor, previo         | «Aprovisionamiento certificado» muestra dos veces «Estado no disponible»; una anulada conserva sus requisitos como «Pendiente»                                                                                                                                                             |

## 4. Entrega B

Los cambios de la API que esperaba ya están en git (`14e53705`). Empieza con el visto bueno del usuario y tras acordar el turno en `apps/api/src/modules/tasks` con la sesión de tareas. Contrato en la spec §6 (B1 a B10):

- **Anular orden:** hoy anular no toca la visita y la agenda ya no puede cancelarla después. Ambas cosas irán en una transacción (D3).
- **Devolver a programación** (D1): exige enmendar ADR-068 decisión 11, el PRD y el HLD de MOD11.
- **Supervisión sobre Bloqueada** (D4), cola «Atrasadas» (D5), orden por cola y motivos legibles.
- **Estados sin validar:** `assign`, `block`, `unblock` y `start` aceptan por llamada directa estados que la pantalla no ofrece.

Los datos de clientes en la auditoría de órdenes se corrigieron aparte: [INFORME-MOD11-GATE-CIERRE-RESULTADO](INFORME-MOD11-GATE-CIERRE-RESULTADO-v1.0.md). Ese arreglo (`14e53705`) debe instalarse antes o junto con esta entrega.

## 5. Pendiente

1. Commit, cuando lo pida el usuario. El filtro del caso usa `use-task-case.ts`, de la [bandeja de tareas](INFORME-MOD11-BANDEJA-TAREAS-v1.0.md): ese trabajo va antes o junto. Comparten además `api-client.ts`, `r41-shards.json` y specs E2E: se recomienda un solo commit.
2. Corrida de CI y G6.5.
3. Entrega B, con plan propio.

**No verificado:** nada se probó contra la API real ni con lector de pantalla. En particular, si tras una acción la orden queda un momento pendiente de sincronizar, los botones desaparecen hasta actualizar (el aviso trae «Actualizar detalle»). Los E2E `*-live` se ajustaron por el cambio de textos, pero no se ejecutaron. **Riesgo:** esos textos pueden dar un rojo en la primera corrida de R4.1.
