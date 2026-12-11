# INFORME-MOD05-CRM-FIX-COPIA-PLAN-ALTA-v1.0

**Versión:** 1.0
**Fecha:** 2026-12-11
**Identificador:** AI-EM-ARCH (modo Orquestador + ejecución delegada)
**Módulo:** MOD05 — CRM (contratos), con efecto en Billing
**Tipo:** Fix de seguridad (riesgo 299 del contrato `docs/specs/2026-12-08-lenguaje-visual-unico-ds-contrato.md`)

---

## 1. Contexto y causa

En el alta de contrato, el API guardaba `plan_snapshot_json` tal como llegaba del cliente (`@IsObject`, sin validar), y facturación cobra de esa copia. El portal enviaba siempre la tarifa RESIDENTIAL, así que un contrato PYME podía quedar con tarifa residencial, y cualquiera con `crm.contracts.manage` podía fijar el precio llamando al API. Una copia con precio no numérico hacía lanzar `RangeError` al generar la factura.

## 2. Decisión

Corrección separada de la ola visual, pedida por el usuario el 2026-12-11 con revisión de sec-eng. El servidor arma la copia y el cliente solo confirma el precio:

- **Alta** (`POST /crm/contracts` y `POST /crm/subscribers/:id/contracts`): ya no acepta `planSnapshotJson` (400). El servidor arma la copia con `createSnapshot` dentro de la transacción y con el segmento `dto.customerSegment ?? subscriber.customerSegment`. `expectedMonthlyPrice` es obligatorio. Errores: 409 `PLAN_PRICE_CHANGED`; 422 `PLAN_PRICE_REQUIRED` (sin tarifa o precio ≤ 0), `PLAN_UNAVAILABLE` y `CUSTOMER_SEGMENT_REQUIRED` (sin segmento: falla cerrado en vez de tomar RESIDENTIAL).
- **PATCH**: tampoco acepta `planSnapshotJson`, porque el arreglo era eludible por ahí en borrador.
- **Auditoría**: el alta registra el segmento pedido, el efectivo y `monthlyPrice`; el PATCH registra el segmento anterior y el nuevo.
- **Tarifa para el portal**: `GET /crm/subscribers/:id/contracts/plan-price` bajo `crm.contracts.manage`, con la misma resolución que el alta. Se creó para no tocar la matriz de permisos: el rol Soporte puede crear contratos pero no tiene `commercial.prices.read`, y sin esto habría perdido el alta.
- **Facturación**: el precio de la copia se valida como decimal estricto; un texto no numérico, negativo, con espacios o en hexadecimal queda en `SIN_PRECIO` sin lanzar. "0" sigue cobrando $0, como antes.
- **Portal**: muestra y confirma la tarifa del segmento del suscriptor y maneja los errores sin perder el formulario.
- **Guarda** `crm-privacy-marks-tx.arch.spec.ts`: exige el manager de la transacción en todo `createSnapshot`.

**Requiere ADR:** No · **Requiere CTO:** No.

## 3. Revisiones

| Revisión                     | Veredicto                                                                                                                                                                                                                  |
| ---------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| sec-eng (diff)               | Aprobado con observaciones. L-1, L-2, I-1 y la auditoría de M-1 quedaron corregidos                                                                                                                                        |
| sec-eng (endpoint de tarifa) | GO. B-1 (prueba entre tenants) quedó cubierto                                                                                                                                                                              |
| test-change-reviewer         | Sin aserciones debilitadas para ocultar fallos. Seed E2E sin tarifas y alta sin segmento quedaron corregidos                                                                                                               |
| contract-drift-reviewer      | H1 (regresión de permisos de Soporte) corregido con el endpoint de tarifa; H2, H4 y H6 corregidos; H3 aceptado (el DTO convierte `"80000"` a número, y como solo se compara con la tarifa vigente no permite fijar precio) |
| boundary-reviewer            | Sin violaciones. La guarda de transacción quedó ampliada                                                                                                                                                                   |

## 4. Evidencia de gates

| Gate              | Estado                 | Evidencia                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| ----------------- | ---------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| G6 — calidad      | **GO**                 | Ver §5                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| G6.5              | **NO-GO → corrección** | Push `77fb0d29..48eaf352` (incluye `4b5d3278`, `62111d62`, `48eaf352`). CI `48875816407`: failure solo en «E2E operativo R4.1 (parte 2/2)», 10 jobs más en success; E2E Web Admin Smoke `48875816309` success. Falla `portal-privacy-fase-1b-live.spec.ts:1014`: el seed con tarifas hace que el `PATCH` fiscal dispare el contrato automático del expediente y quedaban dos contratos abiertos; `reject` exige entonces `DEBER_CONTRACTUAL` (409). Regresión de la prueba, no del producto (e2e-triage). Corregido en la prueba, que reutiliza el contrato automático (`ec17c709`) |
| G6.5 (corrección) | **GO**                 | Push `48eaf352..ec17c709`. CI `48880424943` success en los 12 jobs, incluidos E2E portal, Integration y las dos partes de E2E operativo R4.1; E2E Web Admin Smoke `48880424994` success                                                                                                                                                                                                                                                                                                                                                                                             |

## 5. Gate del commit

Caso C de ADR-107 D6: había cambios ajenos en `packages/ui` y en el portal, así que el gate corrió con stash `--keep-index` sobre el índice de 45 archivos. El pop fue limpio, sin archivos parcialmente en el índice.

| Paquete         | Lint                         | Typecheck | Tests (Turbo `--force`)                     |
| --------------- | ---------------------------- | --------- | ------------------------------------------- |
| `@iwana/shared` | limpio                       | OK        | 74/74 suites · 991 pasan                    |
| `@iwana/api`    | 0 errores, 6 avisos previos  | OK        | 748/748 suites · 10 917 pasan · 11 omitidas |
| `@iwana/portal` | 0 errores, 42 avisos previos | OK        | 499/499 suites · 6 127 pasan · 1 omitida    |

Integración CRM y Billing con Postgres: 48 suites y 421 tests pasan; 5 suites (42 tests) omitidas por entorno (Redis o tenant real), ninguna tocada por el arreglo. Documentos: `audit:adr-citations` BLOQUEANTE: 0, `audit:doc-locations` sin hallazgos. `pnpm install --frozen-lockfile` OK.

## 6. Segunda entrega: decisiones del dueño (2026-12-11)

El commit `62111d62` dejó tres decisiones abiertas. El dueño las resolvió el 2026-12-11 y se aplican en una segunda entrega, que reemplaza lo que §2 dice del segmento y de la auditoría del PATCH.

| Decisión                       | Regla aplicada                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| ------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **M-1** — segmento             | El segmento del contrato es siempre el del titular. Alta, alta desde expediente, PATCH y el endpoint de tarifa del alta ya no aceptan `customerSegment` (400). El cambio de plan usa el del suscriptor y lo escribe en el contrato. Al editar el segmento del suscriptor, se propaga en la misma transacción a sus contratos DRAFT, ACTIVE y SUSPENDED, con auditoría `ContractSegmentSync` por contrato y **sin cambiar la copia ni el precio** (riesgo 285: un contrato activo solo cambia de precio con un cambio de plan). La importación UISP toma el segmento del suscriptor destino. Suscriptor sin segmento → 422 `CUSTOMER_SEGMENT_REQUIRED` (rama defensiva: la columna es NOT NULL) |
| **H5** — precio 0              | Se permiten planes de precio 0 para dar servicio de cortesía a los trabajadores de la empresa. El alta acepta `expectedMonthlyPrice` = 0 igual que el cambio de plan. El 0 solo puede venir de una tarifa del catálogo: el servidor exige igualdad con ella                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| **M-2** — contratos anteriores | Medir y reportar, sin cambiar cobros: `scripts/mod05-m2-plan-snapshot-drift-readonly.sql` (solo lectura, sin PII) lista por tenant los contratos cuya copia no coincide con la tarifa vigente en su `snapshotAt` para el segmento del titular. La base de desarrollo no tiene tenants: se validó con datos sintéticos y falta ejecutarla en una base con clientes                                                                                                                                                                                                                                                                                                                              |

También en esta entrega: `GET /crm/contracts/:id/plan-price` bajo `crm.contracts.manage` y `@GuardBlockedTitular`, para que Soporte pueda cambiar de plan sin `commercial.prices.read`; el portal del cambio de plan lo usa y distingue 422 `PLAN_PRICE_REQUIRED`, `PLAN_UNAVAILABLE` y `CUSTOMER_SEGMENT_REQUIRED`. La auditoría de `changePlan` incluye el segmento. La guarda de transacción cubre `resolvePlanSnapshot` y `resolveCreationPlanSnapshot` y rechaza `this.dataSource.manager`.

| Revisión (segunda entrega) | Veredicto                                                                                                                                                                                                    |
| -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| sec-eng                    | Aprobado. M-1a (propagación del segmento) y B-1 a B-3 cerrados en la re-revisión. N-2 (importación: leer el segmento con `FOR SHARE` y fallar cerrado) y N-3 (orden del bloqueo) corregidos; N-1 queda en §7 |
| test-change-reviewer       | Sin aserciones debilitadas. El 404 tratado como «sin tarifa» en el cambio de plan quedó corregido                                                                                                            |
| regulatory-reviewer        | Ver deuda: factura de $0 sin fuente aprobada                                                                                                                                                                 |
| contract-drift-reviewer    | Un E2E (`portal-mod05-deuda-fiscal-live`) aún enviaba `customerSegment` en el alta; corregido (todos sus contratos son de titulares PYME, la tarifa no cambia)                                               |

**Gate del commit de la segunda entrega** (caso C, stash `--keep-index` sobre 49 archivos, pop limpio):

| Paquete         | Lint                         | Typecheck | Tests (Turbo `--force`)                     |
| --------------- | ---------------------------- | --------- | ------------------------------------------- |
| `@iwana/shared` | limpio                       | OK        | 74/74 suites · 994 pasan                    |
| `@iwana/api`    | 0 errores, 6 avisos previos  | OK        | 749/749 suites · 10 955 pasan · 11 omitidas |
| `@iwana/portal` | 0 errores, 42 avisos previos | OK        | 499/499 suites · 6 135 pasan · 1 omitida    |

Integración CRM, Billing y Migración con Postgres: 51 suites y 447 tests pasan; 7 suites (97 tests) omitidas por entorno. `audit:adr-citations` BLOQUEANTE: 0, `audit:doc-locations` sin hallazgos, `pnpm install --frozen-lockfile` OK.

## 7. Riesgos 297 y 298: instalación y PDF al precio pactado (2026-12-11)

Pedido del dueño el 2026-12-11, con revisión de sec-eng. Aplica la regla del riesgo 285: un contrato cobra y muestra el precio pactado en su copia del plan, y solo cambia con un cambio de plan.

| Riesgo                                 | Antes                                                                                   | Ahora                                                                                                                                                                                                              |
| -------------------------------------- | --------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **297** — instalación del primer cobro | Con `installation_fee` null, el primer cobro tomaba la instalación del catálogo del día | Toma la instalación pactada: la columna o, si es null, `plan_snapshot_json.installationFee`. Sin dato válido, `UNRESOLVED` sin línea de instalación. El alta toma columna y copia de una sola lectura del catálogo |
| **298** — PDF del contrato             | Se armaba con `createSnapshot` del catálogo del día                                     | Plan, velocidades, tarifa (`monthlyPrice ?? basePrice`) e instalación salen de la copia del contrato. Sin copia válida, 422 `CONTRACT_PLAN_SNAPSHOT_MISSING` sin encolar                                           |

Decisiones:

- **Instalación efectiva común** (`crm/contracts/utils/plan-installation-fee.util.ts`): la usan el primer cobro, la permanencia (antes también leía el catálogo del día, hallazgo M-1 de sec-eng) y el PDF. Conversión estricta (`^\d+(\.\d+)?$`, finito), igual que facturación.
- **Cambio de plan en un contrato activo** (AI-EM-ARCH): la instalación ya ocurrió; la copia nueva conserva la instalación pactada antes y nunca toma la del plan nuevo.
- **Migrados de UISP** (dueño): a un cliente migrado que ya estaba instalado no se le cobra instalación (`NOT_APPLICABLE`). La importación marca solo los contratos que no llegan en borrador, y la exención exige además `import_batch_id`. Un migrado que llega en borrador aún no estaba instalado: cobra la instalación de su copia y puede aceptar permanencia.
- **Portal:** los avisos del primer cobro describen la causa real («no tiene una instalación pactada», «no se cobra instalación en este servicio»).

| Revisión             | Veredicto                                                                                                                                        |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| sec-eng (dos rondas) | Aprobado. M-1, M-2, L-1, L-2 e I-1 a I-4 cerrados; N-1 (exención solo para migrados instalados) y N-2 (`import_batch_id`) corregidos             |
| test-change-reviewer | Sin aserciones debilitadas. El caso «plan heredado» y el fixture de cambio de plan con instalación 0, que escondían el caso, quedaron corregidos |

**Gate del commit** (caso C, stash `--keep-index` sobre 27 archivos, pop limpio): shared 74/74 suites · 994 pasan; API 749/749 suites · 10 991 pasan · 11 omitidas; portal 499/499 suites · 6 135 pasan · 1 omitida. Lint con 0 errores (6 y 42 avisos previos) y typecheck OK en los tres. Integración CRM, Billing y Migración con Postgres: 51 suites y 461 tests pasan; 7 suites (97 tests) omitidas por entorno. `audit:adr-citations` BLOQUEANTE: 0, `audit:doc-locations` sin hallazgos, `pnpm install --frozen-lockfile` OK. G6.5 al publicar el tren.

## 8. Pendientes y deuda

- **Datos ya importados (297):** contratos importados de UISP antes de este arreglo llevan la marca de importación aunque hayan llegado en borrador, y quedan exentos de instalación. No se escribió migración de datos (dev sin tenants); si existen en un tenant, hay que retirar la marca de los que llegaron en borrador.
- **Permanencia de un migrado ya instalado:** responde 409 `CONTRACT_INSTALLATION_FEE_REQUIRED` porque no hay instalación a la cual aplicar el descuento. Solo afecta a contratos en borrador; el mensaje no explica la causa.
- **IVA de la instalación:** `freezeInstallationVat` sigue leyendo del catálogo el tratamiento de IVA (no el precio) cuando falta. Si el tratamiento cambia entre el alta y el primer cobro, requiere verificación con fuente oficial.
- El PDF real no se renderizó; se probó el snapshot cifrado que alimenta al worker.

- **Factura de $0 por cortesía (CTO y contador):** hoy un plan a $0 genera un documento interno de $0, numerado, que nace pagado y lleva la leyenda «sin validez como factura electrónica DIAN». Ninguna fuente aprobada dice si un servicio gratuito a trabajadores exige factura electrónica ni qué IVA lleva; la consulta `INFORME-CONSULTA-CONTADOR-IVA-FACTURACION-v1.0.md` sigue sin respuesta. Debe resolverse antes de la Fase 02 DIAN. El plan de cortesía necesita su tratamiento de IVA configurado o queda en `SIN_TRATAMIENTO_IVA`.
- **N-1 (sec-eng, bajo):** quien edita el segmento del suscriptor (`crm.subscribers.create`) cambia también el segmento de sus contratos abiertos sin tener `crm.contracts.manage`. En la matriz por defecto no ocurre (SALES tiene ambos); solo con un rol personalizado. Queda auditado. Falta decidir si se documenta el efecto en la descripción del permiso o se exige `crm.contracts.manage` cuando hay contratos abiertos.
- **M-2:** ejecutar la consulta en una base con tenants y decidir la corrección con facturación.
- La importación UISP (B-3) no tiene prueba contra Postgres real.
- La propagación del segmento bloquea los contratos del titular y audita uno por uno dentro del PATCH; con muchos contratos por titular puede alargar la transacción.
- E2E modificados no se ejecutaron en local; los corre el CI del tren.
- En la integración, el stub de `getPlanById` no distingue tenant: un plan de otro tenant responde `PLAN_PRICE_REQUIRED` en el arnés; con el adaptador real sería `PLAN_UNAVAILABLE`. En ambos casos sin revelar existencia.
