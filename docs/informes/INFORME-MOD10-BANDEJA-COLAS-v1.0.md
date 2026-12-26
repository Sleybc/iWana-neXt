# Informe de cierre — MOD10 Mesa de ayuda · Bandeja con colas de trabajo v1.0

**Fecha:** 2026-11-18 · **Spec:** [2026-11-18-mod10-bandeja-colas-de-trabajo-ux](../specs/2026-11-18-mod10-bandeja-colas-de-trabajo-ux.md) v1.0 (+D5) · **Plan:** [2026-11-18-mod10-bandeja-colas-de-trabajo](../plans/2026-11-18-mod10-bandeja-colas-de-trabajo.md)
**Estado:** G6 de ambos pasos · publicado en `2ba172cc` y `ea2853ff` · G6.5 ✅ 2026-11-18 (CI run 44356011807, intento 2)

## 1. Resultado

Bandeja de `/dashboard/assurance` con siete colas en SQL (Míos, Por vencer, Vencidos, Sin asignar, Espera del cliente, Visita técnica, Todos), búsqueda de servidor en la URL, nombre del cliente por fila con la regla de nulo del detalle, columna «Vence» en tiempo relativo, fila clicable, «Asignarme» y resumen plegado. Ningún indicador, filtro, enlace entrante ni acción se perdió (CA-1).

## 2. Decisiones tomadas durante la ejecución

| # | Decisión | Quién |
|---|---|---|
| — | «En progreso», «SLA vencidos» y el conteo de Abierto van al bloque F (columna «Se conserva» de B) | Orquestador, desde la spec |
| — | Formateador de tiempo relativo extraído a `apps/portal/src/lib/format-relative-time.ts` | Usuario |
| D5 | Vencidos incluye cerrados con plazo incumplido; coincide con «SLA vencidos» | Usuario |

## 3. Mediciones (navegador integrado, `localhost:3002`, rol administrador)

| | Antes | Paso 1 | Paso 2 |
|---|---|---|---|
| Primera fila a 1440×900 (px) | 1125 | 348 | 348 |
| Filas visibles a 1440×900 (meta ≥6) | 0 | 7 (77 px) | 7 (71 px, con nombre del cliente) |
| Scroll horizontal a 375 px | — | no | no |

## 4. Pruebas (sin caché, conteo real)

| Paquete | Línea base W0 | Cierre |
|---|---|---|
| Portal `components/assurance` | 17 suites / 424 | 20 / 542+ |
| Portal completo | — | 441 / 4930 (+1 omitida preexistente) |
| Shared | — | 56 / 786 |
| API unitaria | — | 8171 de 8172 (fallo ajeno, §6) |
| Integración assurance | — | 8 / 85 |

tsc y lint limpios en los tres paquetes; `audit-ui.mjs` P0–P2 en 0 (P3 preexistente); cobertura de los archivos tocados ≥ 80 % en líneas.

## 5. Revisores

`test-change-reviewer` (P1 y P2: cada ajuste trazado a la spec; los huecos que señaló se corrigieron), `boundary-reviewer` GO, `contract-drift-reviewer` GO, `sec-eng` GO (SEC-B4-01/02 bajos, 03/04 informativos), `gate-verifier` con los gates abiertos de §6.

## 6. Deudas y pendientes

1. **E2E ejecutadas 2026-11-18** en el 3002 del usuario: 52/52 tras añadir `exact: true` a dos selectores que el botón «Asignarme TK-…» volvía ambiguos (triage: prueba desalineada, sin regresión).
2. **`app.config.production-urls.spec.ts`:** falla por orden de suites (`MIGRATION_UISP_ALLOWED_PRIVATE_HOSTS` de `.env.development`); ajeno, viene de 46dd6d55. Dueño: sr-backend o plat-ops.
3. **SEC-B4-01:** la búsqueda por nombre puede omitir resultados sin aviso por encima de 500 suscriptores coincidentes.
4. **SEC-B4-03:** el `access_log` de Nginx registraría `search`; queda para G7 (ADR-095).
5. **R6:** la búsqueda recorre la tabla; unos 100 ms estimados con 200 000 tickets. Hoy sin índice.
6. ~~«Resueltos hoy» cuenta desde la medianoche del servidor, no la del tenant.~~ Resuelto el 2026-12-24: zona horaria de la empresa y sin importados.
7. Contraste y Tab real en oscuro, sin verificar en navegador.
8. El seed E2E `portal-network-provisioning-live.spec.ts:465-466` crea titulares con apellido técnico («Titular mvli5…»).
9. **`BillingPolicySettingsClient.spec.tsx`:** falló en el intento 1 del CI y pasó al relanzar sin cambios; intermitente, ajena a la bandeja y sin endurecer. Dueño: fe-platform.

Frente siguiente: consola de la orden de ejecución, con su propia spec.

## 7. Corrección: plazo de los casos reabiertos (2026-12-24)

**Defecto.** Un caso reabierto conserva `resolved_at`, y la regla de plazo exigía ese campo nulo también en casos activos. Con la primera respuesta ya dada, quedaba «en tiempo» aunque su plazo de solución estuviera en riesgo o vencido.

**Decisión del orquestador.** `resolved_at` no se limpia al reabrir: se ignora mientras el caso está activo. Mantiene [HLD-MOD02 v3.0 §8.4](../hlds/HLD-MOD02-DASHBOARD-EMPRESA-v3.0.md) (el campo se conserva y la serie cuenta la última resolución), no migra datos y corrige al leer los casos ya reabiertos. D5 no cambia.

**Cambios.** `SlaService.deriveBreachStatus`, `SLA_BREACH_CASE_SQL` y el orden por urgencia (`tickets.service.ts`) en la API; `getTicketDeadline` en el portal, que ocultaba el plazo del caso reabierto y ahora decide por estado.

| Prueba | Antes del arreglo | Después |
|---|---|---|
| Unitaria `sla.service.spec.ts` | 2 fallan (`OK` en vez de vencido y en riesgo) | 21 / 21 |
| Integración, `inbox-queues` (reapertura real con `transitionStatus`) | 3 fallan (colas, listado y tablero) | 31 / 31 |
| Integración, `ticket-list` (orden por urgencia) | 1 falla | 9 / 9 |
| API assurance, unitarias | — | 37 suites / 452 |
| API assurance, integración con Postgres | 14 suites / 147 | 14 / 152, 0 omitidas |
| Portal, modelo del ticket | 5 fallan | en verde |
| Portal, `assurance` y `crm/subscribers` | — | 88 suites / 1510 |

Typecheck y eslint de los archivos tocados, sin errores. Una aserción previa del portal pasó a declarar `status: RESOLVED`; su expectativa es la misma.

**Límites:**

- «Resueltos por día» sigue contando el caso reabierto en el día de su última resolución (§8.4).
- Una PQR reabierta después de su plazo legal aparece en Vencidos aunque la primera respuesta fuera oportuna. Esa respuesta sigue en `ticket_pqr_records`; medir el cumplimiento por `notified_at` es D-1 de la [spec PQR](../specs/2026-11-29-mod10-pqr-resolucion-registro.md) §3.3, sin implementar.
- El detalle muestra «Resuelto» con la fecha anterior en un caso reabierto. Es previo; decide `prod-ux`.
- La columna `sla_breach_status` guardada no se recalcula; listado, tablero y detalle derivan el estado al consultar.
- Sin E2E, revisión en navegador ni revisores independientes.
