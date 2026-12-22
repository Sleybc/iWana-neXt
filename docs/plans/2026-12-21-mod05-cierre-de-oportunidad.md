# Plan — MOD05 Cierre de oportunidad coherente

**Versión:** 1.0 · **Fecha:** 2026-12-21 · **Última actualización:** 2026-12-22 · **Estado:** Aprobado por el dueño el 2026-12-21 («Aprobar y lanzar»), con las recomendaciones P1 a P5 · **Emitido por:** AI-EM-ARCH (modo Orquestador)
**Definición:** [spec de cierre de oportunidad](../specs/2026-12-21-mod05-cierre-de-oportunidad.md). Citada como R (requisito), CA (criterio), H (hecho) y P (pregunta).
**Antecedente:** `82e1f29c`, ya en el estable: rechazo previo por datos fiscales en el cierre manual y aviso con enlaces al suscriptor.

## Objetivo

Que ninguna oportunidad quede en «Cliente activo» con su suscriptor sin activar, que el prospecto y sus pendientes se puedan alcanzar, y que una instalación que no se logra se refleje en la oportunidad.

## Olas

Cada ola cierra con commits locales y despliegue al estable; el push sale por tren (ADR-107). No hay launcher: despacha esta misma sesión (ADR-107 D8).

| Ola | Entrega | Requisitos | Orden | Condición de arranque |
| --- | --- | --- | --- | --- |
| **1 Cierre sin medias** | El cierre automático no cierra con pendientes, reintenta al completar datos y el manual es excepción | R1, R2, R3, R5 y el acceso al prospecto de R4 | Primera | P1, P2 y P5 resueltas |
| **2 Prospectos visibles** | Bandeja «Por activar» y pendiente comercial en la bandeja de aprovisionamiento | Resto de R4 | Tras la 1 | — |
| **3 Instalación no lograda** | La etapa sigue a la visita; descarte ordenado | R6 | Tras la 1 | P3 y P4 resueltas; factibilidad 3F |

2 y 3 no comparten archivos de producción salvo `expediente.service.ts` (ola 3); van en serie entre sí.

### Ola 1, detalle

- **1U (antes de 1B):** flujo y textos de la tarjeta del suscriptor en la oportunidad, del aviso informativo y del diálogo de cierre excepcional. Entrega una enmienda a la spec, §5.
- **1A:** el listener de MOD13 evalúa las guardas antes de transicionar (H7); reintento de la etapa 2 al guardar datos fiscales o de contacto, con actualización del estado comercial (H8); resolución del fallo pendiente al activarse el suscriptor (H10); permiso nuevo y motivo obligatorio en el cierre manual. Sin migración salvo que el permiso la exija en el catálogo.
- **1B:** tarjeta del suscriptor desde «Listo para instalación» (H3); aviso informativo cuando la causa vive en el suscriptor; «Cliente activo» solo con el permiso y con motivo.
- **Criterios:** CA1 a CA4 y CA9.
- **Pruebas que cambian de expectativa:** `service-provisioning-activation.listener.spec.ts`, su `no-regression` y `network-execution-event.postgres.integration.spec.ts`, que hoy afirman el cierre con bloqueo fiscal; `ExpedienteConversionBanner.spec.tsx` y `page.spec.tsx` del detalle.

### Ola 2, detalle

- **2A:** alcance «Por activar» separado de `LISTED_SUBSCRIBER_SCOPE_SQL`, que no cambia (H2, ADR-114); su conteo en `queue-counts`; causa del pendiente comercial en la fila de la bandeja de aprovisionamiento (H9).
- **2B:** chip «Por activar» en Suscriptores y columna o etiqueta de causa en la bandeja.
- **Criterios:** CA5, CA6.

### Ola 3, detalle

- **3F (factibilidad, sin código):** cómo llega a CRM la señal de MOD11 de visita agendada, cancelada o no realizada (H11) sin acceso cruzado a tablas, y si el contrato en borrador puede anularse sin efecto en facturación. Entrega la opción elegida y su costo; si exige cola o migración nueva, vuelve a AI-EM-ARCH antes de 3A.
- **3A:** la API mueve la etapa según la señal (H5); rechazo del descarte con visita vigente leyendo por el puerto de WFM (H14); anulación del contrato en borrador al descartar (H12).
- **3B:** el portal deja de disparar la transición al agendar; el detalle muestra la causa de la visita no realizada.
- **Adenda de AI-EM-ARCH (2026-12-22, Protocolo §3bis regla 1; cola y cambio en `@iwana/shared` aprobados por el dueño):**
  - **Contrato operativo MOD11 v1.9**, fuente `packages/shared/src/contracts/operations/execution-orders.ts`. Aditivo, solo eventos: MOD11 produce por outbox `VisitScheduledV1` (`eventId` de agenda, `windowStartAt`, `windowEndAt`) al crear la OT con cita y al enlazar una existente, y `VisitWindowChangedV1` (más `executionOrderId`) al reagendar. Sin PII. HTTP sin cambio; el ETag pasa de prefijo `1.8` a `1.9` e `If-Match` sigue siendo el número de versión. Dueño de los tipos: enmienda 2026-12-22 de ADR-068.
  - **Cola nueva `crm-installation-visit-events`**, contrato `packages/shared/src/contracts/crm/installation-visit-event.contract.ts` (audiencia `crm-installation-visit`, firma con `INTERNAL_QUEUE_SIGNING_KEY`): solo OT de instalación de origen CRM.
  - **Tracks afectados:** SR-BACKEND (MOD05, MOD11, worker) y SR-QA. FE-PLATFORM solo consume `installationVisitNotice`.
  - **3B cambia:** el portal conserva su llamada al agendar como segundo disparador (cubre un aviso perdido y la visita sin orden de origen CRM); la API la acepta solo si hay visita vigente. El portal muestra la causa.
- **Criterios:** CA7, CA8, CA9.

## Dispatch de agentes y skills

Skills comprobadas en disco el 2026-12-21. Abreviaturas: **BE** = `nestjs-expert`, `testing-patterns`, `openapi-spec-generation`; **FE** = `frontend-dev-guidelines`, `system-vocabulary-review`, `testing-patterns`.

| Bloque | Subagente | Skills obligatorias | Apoyo (condición) | Gate ejecutable |
| --- | --- | --- | --- | --- |
| 1U Flujo y textos | `prod-ux` | `system-vocabulary-review`, `docs-architect` | `design:ux-copy (solo Claude Code)` para el diálogo de motivo | — |
| 1A Cierre, reintento y permiso | `sr-backend` | BE, `auth-implementation-patterns` | `backend-security-coder` para el permiso; `iwana-tenant-migration` solo si el catálogo de permisos pide migración | Jest de `modules/crm` y de `modules/network`; integración con Postgres de los specs citados |
| 1B Detalle de la oportunidad | `fe-platform` | FE | `wcag-audit-patterns` para el diálogo y el aviso | Jest de `crm/expedientes` del portal |
| 2A Bandeja y causa | `sr-backend` | BE, `postgresql` | — | Jest de `modules/crm/subscribers` y `modules/network` |
| 2B Chip y bandeja | `fe-platform` | FE | `core-components` si falta una primitive | Jest de `crm/subscribers` y `network` del portal |
| 3F Factibilidad de la señal | `sr-backend` | `nestjs-expert`, `bullmq-specialist` | `iwana-queue-inspect` para ver las colas reales | — |
| 3A Etapa por señal y descarte | `sr-backend` | BE, `bullmq-specialist` | `iwana-tenant-migration` si 3F la exige | Jest de `modules/crm`; integración con Postgres |
| 3B Portal sin transición propia | `fe-platform` | FE | `e2e-testing-patterns` si un E2E de Programación afirma la transición | Jest de `scheduling` y `crm/expedientes` del portal |

**Cierre común de cada ola**, en este orden:

| Bloque | Subagente | Skills obligatorias | Condición |
| --- | --- | --- | --- |
| Pruebas y E2E | `sr-qa` | `testing-patterns`, `e2e-testing-patterns` | Siempre; trazabilidad CA ↔ prueba |
| Pruebas modificadas | `test-change-reviewer` | — (su perfil) | Olas 1 y 3: cambian expectativas existentes |
| Contratos compartidos | `contract-drift-reviewer` | — (su perfil) | Olas 1 y 2: campos nuevos en el detalle y en la bandeja |
| Límites y tenancy | `boundary-reviewer` | — (su perfil) | Todas: CRM lee de WFM y de red por puerto |
| Seguridad | `sec-eng` | `security-auditor` | Ola 1: permiso nuevo y cierre excepcional |
| Gates y conteos | `gate-verifier` | `iwana-test-evidence` | Siempre: un `prepush` por tren |

**Modelo y esfuerzo** (informe de roles §19): los del frontmatter. Excepciones: `sr-backend` en 1A y 3A con Opus `high` (idempotencia del reintento y orden de eventos); `fe-platform` en 1B en `high` (permisos y recuperación de errores).

## Línea base de pruebas

La llena el bloque 1A antes de tocar código (skill `iwana-test-evidence` → «Línea base»), en serie y con `--maxWorkers=2`.

Sustituto por CI (skill `iwana-test-evidence`): jobs unitarios de la corrida [50855295628](https://github.com/Sleybc/iWana-neXt/actions/runs/50855295628) de `CI`, `success`, sobre `d19eb154` (último SHA de `main` publicado). `HEAD` local al iniciar la ola: `82e1f29c`, sin push; sus pruebas y las de `2822ef60` no están en estos conteos (por diff, `it` nuevos: +2 en `@iwana/api`, +4 en `@iwana/portal`, +9 en `@iwana/ui`).

| Paquete | Comando (job de CI) | Suites | Pruebas | Omitidas |
| --- | --- | --- | --- | --- |
| `@iwana/api` | Unit tests (api) | 772 | 11529 | 11 |
| `@iwana/portal` | Unit tests (portal), suite principal | 546 | 7043 | 1 |
| `@iwana/portal` | Unit tests (portal), zonas horarias (`jest.tz-runner.js`, dos zonas) | 119 ×2 | 2029 ×2 | 0 |
| `@iwana/shared` | Unit tests (resto) | 80 | 1057 | 0 |
| `@iwana/db` | Unit tests (resto) | 95 | 498 | 0 |

## Gates y documentos

- El encargo de cada bloque va en el mensaje de despacho, con sus siete elementos; no hay prompt por ola salvo que la ejecute otra sesión.
- Un informe por fase, `docs/informes/INFORME-MOD05-CIERRE-OPORTUNIDAD-v1.0.md`, que nace en la ola 1 e incluye `82e1f29c` como antecedente y la comparación antes → después por paquete.
- `docs-governance` y `pnpm release patch`, una vez al cierre.
- G6.5 antes de seguir solo si 1A o 3A agregan una migración con NOT NULL, CHECK o FK.

## Riesgos y lo no verificado

| # | Riesgo | Mitigación |
| --- | --- | --- |
| 1 | El reintento automático activa a un suscriptor dos veces o cierra una oportunidad ya descartada | Idempotencia y prueba de integración con dos guardados seguidos; no reintenta con la oportunidad en «Descartado» |
| 2 | La bandeja «Por activar» altera el cupo de uso por empresa | El alcance del listado no cambia; prueba que fija `countUsageSubscribers` |
| 3 | Mover la etapa desde la API duplica o pisa la transición que hoy hace el portal | 3A y 3B salen en el mismo commit; la transición es idempotente si la etapa ya es la destino |
| 4 | Ventas sin instalación física quedan sin salida | P1: cierre excepcional con permiso y motivo |
| 5 | La prueba de integración de red ajustada en `82e1f29c` no se ha ejecutado | Se ejecuta en el gate de la ola 1 o en el CI del primer tren |

No verificado: lo listado en la spec §9.

## Adenda de AI-EM-ARCH (2026-12-22) — Ola 4: deuda del cierre «No ejecutada»

Pedida por el CTO tras la prueba real ([informe](../informes/INFORME-MOD05-CIERRE-OPORTUNIDAD-v1.0.md) §3-quinquies y §4). Sin cambio de contrato de eventos ni migraciones.

| Bloque | Agente | Skills obligatorias | Alcance |
| --- | --- | --- | --- |
| 4A | `sr-backend` (opus, alto) | `nestjs-expert`, `backend-security-coder`, `testing-patterns` | H-1: `close()` valida la causa contra el catálogo de MOD09 por puerto tipado, exige la foto cuando la causa la pide y el estado que ofrece `allowedActions`; H-3; reconciliación de la orden no ejecutada; clave de evidencia en `@iwana/shared`. Analiza, sin implementar, cómo llevar la causa a la agenda |
| 4B | `fe-platform` | `frontend-dev-guidelines`, `system-vocabulary-review` | «Mover a pendientes» envía la intención; H-2, H-4; error de la foto en la sección de cierre; caso de prueba del técnico |
| 4C | `fe-platform` | `frontend-dev-guidelines` | El detalle de la oportunidad se relee al volver a la pestaña |
| 4D | `prod-ux` → `fe-platform` | `system-vocabulary-review`; apoyo `wcag-audit-patterns` | «Cancelar visita» desde Programación sobre `DELETE /wfm/events/:id`; depende de 4B |

4A, 4B y 4C van en paralelo (archivos disjuntos); 4D después de 4B. Cierre: `sec-eng`, `boundary-reviewer`, `test-change-reviewer`, `gate-verifier`.
