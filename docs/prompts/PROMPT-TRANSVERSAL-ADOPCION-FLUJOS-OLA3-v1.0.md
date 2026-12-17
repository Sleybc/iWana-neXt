# PROMPT — Adopción de flujos, ola 3: Comercial

**Versión:** 1.0 · **Fecha:** 2026-12-16 · **Emitido por:** AI-EM-ARCH · **Plan:** [`2026-12-16-adopcion-de-flujos.md`](../plans/2026-12-16-adopcion-de-flujos.md) (aprobado)

Rige `AGENTS.md`. Cada agente lee antes las skills de su fila del dispatch. Las olas 2, 3 y 4 avanzan a la vez en la misma carpeta.

## Reglas para todos

- Sin commit, push, stash, reset, clean, ramas ni migraciones: si una migración hace falta, parar y avisar. No tocar los cambios ajenos de `apps/api/src/modules/crm` (`attributions/tests/attributions.service.spec.ts` y dos DTO de `expedientes`).
- Cada agente escribe solo sus archivos propios. Si necesita otro, lo pide en el retorno. **Archivos comunes con dueño único:**

| Archivo                                  | Dueño                                                                           |
| ---------------------------------------- | ------------------------------------------------------------------------------- |
| `apps/portal/src/lib/api-client.ts`      | 2A; cuando 2A termina, 3C. La ola 4 no lo toca                                  |
| `packages/shared/src/index.ts`           | 2A. 3B escribe en `packages/shared/src/commercial/`, que tiene su propio índice |
| `packages/ui/src/index.ts`               | 4B                                                                              |
| Contrato del design system               | `ds-owner` (3A y 4A, un solo agente)                                            |
| `e2e/` y `e2e/r41-shards.json`           | `sr-qa`, un solo agente para las tres olas                                      |
| `ui-reuse.exceptions.json` del portal    | 2B                                                                              |
| `ui-reuse.baseline.json`, informe y plan | Orquestador, al cerrar cada ola                                                 |

- Todo comando de pruebas, typecheck, lint, build o E2E corre con `flock <cerrojo> <comando>` (la ruta la da el despacho), para que nunca haya dos a la vez, y con `--maxWorkers=2` como máximo. Solo los archivos afectados. Los builds de Next van fuera de `apps/*/.next`.
- Contrato congelado: si un valor no compila o rompe AA, se responde `[BLOQUEO]` y no se improvisa.
- Un bugfix deja una prueba que falla sin él. Un texto ya probado se cambia con su prueba.
- Retorno, de 25 líneas como máximo: archivos tocados, comandos con conteo real, criterios cubiertos, lo omitido y lo no verificado.

## Alcance

Contrato §3.40, pantallas 1 a 3, panel, diálogos, permisos y estados. Quedan fuera los formularios de creación, la permanencia y los segmentos.

## Decisiones de la definición

- **Conteo:** `activeContractsCount` en las filas de plan de `GET /commercial/catalog` y `GET /commercial/catalog/:id` (ausente en productos y servicios; `null` si la lectura falla, sin tumbar el listado). Cuenta contratos `ACTIVE` sin borrar de la empresa. `commercial` define el puerto y un módulo fino de CRM lo implementa sin importar `CommercialModule`. Una consulta agrupada por página. Antes de mostrar el aviso o «Desactivar», la pantalla relee el plan.
- **Desactivar** usa `PATCH` con `isActive: false` en planes, productos y servicios. El portal deja de llamar a `DELETE` en ellos; la ruta de la API no cambia en esta ola.
- **Combos y promociones inactivos:** hoy la API solo lista los activos (`bundle.service.ts:68`, `promotion.service.ts:50`), y «Activar» no tendría desde dónde. El listado gana un filtro de estado (activos, inactivos, todos); sin él, la respuesta es la de hoy.
- **Desactivar un combo no le escribe fecha de fin** (`bundle.service.ts:234`): al activarlo volvería como «Vencida». Los que ya la tienen no se corrigen.
- **Por vencer** se decide con el mismo instante que la API (`validTo` dentro de 7 días); «Vence en N días» cuenta días civiles de la empresa.
- **P1, texto:** los contratos activos conservan su precio pactado y solo cambia con un cambio de plan. Facturación lee el precio de la copia guardada en el contrato (`billing-contract-read.adapter.ts:69`).
- **Contratos existentes con plan inactivo:** la reactivación, la activación de un borrador, el cambio de punto de servicio y las velocidades leen el plan aunque esté inactivo; antes respondían 422 o las perdían. Un contrato nuevo y un cambio hacia ese plan se siguen rechazando. Decisión del dueño, 2026-12-16 (transmitida por la sesión principal): un borrador creado antes de desactivar su plan puede activarse con el precio pactado («Sí, permitirlo»). Decisión del dueño, 2026-12-16 (misma vía): también si su plan se eliminó («Sí, también»); eliminar un plan lo deja borrado e inactivo a la vez.
- **Entrada:** `/dashboard/commercial` sin `tab` abre el tablero; sin `tab` y con filtros o página del listado, Planes. Los enlaces con `tab` no cambian.
- **IVA:** «General», «Exento», «Excluido», sin cifra. En Reglas solo se quita la cifra de los textos de ayuda; los nombres que guardó la empresa no se tocan.

## Criterios de aceptación

1. Planes, productos, servicios, combos y promociones se desactivan con confirmación y se activan sin ella. «Eliminar» e «irreversible» desaparecen.
2. La vigencia se deriva de las fechas en la zona de la empresa con una sola función, y los umbrales salen de una constante compartida por API y portal: 7 días, 80 % o 2 usos. La cifra de «Ofertas en riesgo» coincide con la lista.
3. El historial de precios aparece solo con `commercial.prices.read`; sin la clave no se pide.
4. Al cambiar el precio de un plan con contratos activos, el aviso dice cuántos son y que conservan el precio pactado (P1). El conteo viene del servidor. Si falla, el aviso lo dice y no inventa un cero.
5. Tablero con la plantilla de §3.33 y cuatro tarjetas; sin `commercial.offers.read`, la tercera es «Inactivos». `CommercialAlertsStrip` desaparece sin perder los motivos de la cola.
6. Segundo eje de chips «Sin concepto fiscal» en productos y servicios.
7. Vaciar «Vigencia hasta» de un combo lo deja sin vencimiento.
8. Ningún texto escribe una tarifa de IVA.
9. Un plan inactivo no se puede elegir en un contrato nuevo, y sus contratos activos siguen facturando igual.
10. Los combos y promociones inactivos se pueden listar y activar. Un combo sin vencimiento que se desactiva y se activa sigue «Sin vencimiento».
11. En combos y promociones, una fecha obligatoria en `null` responde 400; nunca se guarda 1970.
12. El conteo no incluye contratos de otra empresa, borrados ni en otro estado. Prueba integrada contra PostgreSQL.
13. Quien tiene `commercial.prices.read` sin permiso de edición puede abrir el panel en solo lectura y ver el historial. El historial muestra solo el segmento que maneja el portal, con un único «Vigente».
14. Sin `commercial.offers.read`, el tablero no nombra ninguna oferta.
15. E2E: desactivar y activar un plan; cambiar el precio con contratos activos; tablero con y sin ofertas.

## Bloques

| Bloque               | Encargo                                                                                                                                                                                                                                                                                                                                                                                                                   | Archivos propios                                                                                                                        |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| **3A** `ds-owner`    | Receta de `toggleFilters` e insignia de vigencia; enmendar §3.40 con P1 y con los umbrales reales (riesgos 285 y 288)                                                                                                                                                                                                                                                                                                     | Contrato                                                                                                                                |
| **3B** `sr-backend`  | Conteo de contratos activos por plan, en un módulo de lectura de CRM con puerto, sin ciclo con `commercial` (patrón `contract-pending-signature-read.module.ts`) y sin leer tablas ajenas; constantes en `packages/shared/src/commercial`; CA 7 (`bundle.dto.ts:133`, `bundle.service.ts:222`); lo que falte en la API para CA 1 a 5. Las fechas civiles siguen la zona de la empresa. CA 9 a 12 en servidor, con OpenAPI | `apps/api/src/modules/commercial`, el módulo de lectura nuevo en `crm/contracts`, `packages/shared/src/commercial`                      |
| **3C** `fe-platform` | CA 1 a 8, 10, 13 y 14 en pantalla                                                                                                                                                                                                                                                                                                                                                                                         | `components/commercial/`, `components/settings/rules/`, `packages/ui` (`ListToolbar` y `Money`, aditivo), `api-client.ts` después de 2A |

Orden: (3A ∥ 3B) → 3C → E2E → `regulatory-reviewer` para CA 8 → «Cierre común» del plan.

## Archivos que toca la ola

- **API:** `modules/commercial/` (`dto/bundle.dto.ts`, `dto/promotion.dto.ts`, `dto/commercial-offer-list-query.dto.ts`, `services/{bundle,promotion,catalog}.service.ts`, `utils/commercial-offer-filters.ts`, `controllers/`, `ports/` con el puerto nuevo, `commercial.module.ts` y sus specs); `modules/crm/contracts/` (módulo y adaptador de lectura nuevos, con su spec integrada).
- **Compartido:** `packages/shared/src/commercial/` (umbrales de ofertas).
- **UI:** `packages/ui/src/components/ListToolbar.tsx` y su spec.
- **Portal:** `components/commercial/` (listados, formularios, tablero, vigencia, navegación y specs), textos de ayuda de `TaxCatalogManager.tsx` y `TaxApplicationRulesManager.tsx`, y la sección comercial de `lib/api-client.ts`.
- **E2E:** `portal-commercial-*.spec.ts`; `portal-tax-simulator.spec.ts` y `portal-company-time-zone.spec.ts` si un texto cambia.
- **Documentos:** este encargo y el contrato del design system. El plan y el informe los edita la sesión de la ola 4.
