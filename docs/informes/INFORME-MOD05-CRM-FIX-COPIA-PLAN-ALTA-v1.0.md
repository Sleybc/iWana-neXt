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

| Revisión | Veredicto |
| --- | --- |
| sec-eng (diff) | Aprobado con observaciones. L-1, L-2, I-1 y la auditoría de M-1 quedaron corregidos |
| sec-eng (endpoint de tarifa) | GO. B-1 (prueba entre tenants) quedó cubierto |
| test-change-reviewer | Sin aserciones debilitadas para ocultar fallos. Seed E2E sin tarifas y alta sin segmento quedaron corregidos |
| contract-drift-reviewer | H1 (regresión de permisos de Soporte) corregido con el endpoint de tarifa; H2, H4 y H6 corregidos; H3 aceptado (el DTO convierte `"80000"` a número, y como solo se compara con la tarifa vigente no permite fijar precio) |
| boundary-reviewer | Sin violaciones. La guarda de transacción quedó ampliada |

## 4. Evidencia de gates

| Gate | Estado | Evidencia |
| --- | --- | --- |
| G6 — calidad | **GO** | Ver §5 |
| G6.5 | Pendiente | Al publicar el tren |

## 5. Gate del commit

Caso C de ADR-107 D6: había cambios ajenos en `packages/ui` y en el portal, así que el gate corrió con stash `--keep-index` sobre el índice de 45 archivos. El pop fue limpio, sin archivos parcialmente en el índice.

| Paquete | Lint | Typecheck | Tests (Turbo `--force`) |
| --- | --- | --- | --- |
| `@iwana/shared` | limpio | OK | 74/74 suites · 991 pasan |
| `@iwana/api` | 0 errores, 6 avisos previos | OK | 748/748 suites · 10 917 pasan · 11 omitidas |
| `@iwana/portal` | 0 errores, 42 avisos previos | OK | 499/499 suites · 6 127 pasan · 1 omitida |

Integración CRM y Billing con Postgres: 48 suites y 421 tests pasan; 5 suites (42 tests) omitidas por entorno (Redis o tenant real), ninguna tocada por el arreglo. Documentos: `audit:adr-citations` BLOQUEANTE: 0, `audit:doc-locations` sin hallazgos. `pnpm install --frozen-lockfile` OK.

## 6. Pendientes y deuda

- **M-1 (producto):** quien crea el contrato puede elegir un segmento distinto al del titular, y con él otra tarifa; el endpoint de tarifa permite consultar la vigente de cualquier segmento. Falta decidir si se permite, con qué permiso, y si el PATCH de `customerSegment` debe recalcular la copia.
- **M-2 (facturación o producto):** los contratos creados antes de este arreglo conservan la copia que armó el cliente. Falta medirlos por tenant y decidir su corrección.
- **H5 (producto):** el alta rechaza un plan con precio 0 y el cambio de plan lo acepta.
- El cambio de plan sigue dependiendo de `commercial.prices.read` (anterior a este arreglo): Soporte no puede cambiar de plan desde el portal. Necesita un endpoint de tarifa equivalente.
- E2E modificados (10 specs y el seed) no se ejecutaron en local; los corre el CI del tren.
- En la integración, el stub de `getPlanById` no distingue tenant: un plan de otro tenant responde `PLAN_PRICE_REQUIRED` en el arnés; con el adaptador real sería `PLAN_UNAVAILABLE`. En ambos casos sin revelar existencia.
