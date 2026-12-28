# Colas BullMQ

Regla de fondo: ADR-105. Aquí, dónde corre el job, qué viaja en él y qué hay que registrar.

## Dónde corre

| El job… | Va en | Ejemplo |
| --- | --- | --- |
| Necesita servicios de dominio de más de un módulo, o la transacción tenant que esos servicios gestionan | `apps/api` | `modules/privacy/retention/retention-expiry.processor.ts` |
| Es infraestructura y no aplica reglas de dominio: purga, envío, PDF, muestreo, barrido | `apps/worker` | `processors/refresh-token-purge.processor.ts` |

Un consumidor en la API cumple además las seis condiciones de ADR-105 §2:

1. Payload solo con identificadores técnicos y versión, validado con Zod estricto. Nunca schema, slug, PII, HMAC ni secretos.
2. Resuelve el schema desde `public.tenants` por id, exige empresa activa y fija `SET LOCAL search_path` por transacción.
3. El job no elige el objeto: relee el estado y revalida las reglas. Quien escriba en Redis solo puede adelantar una corrida.
4. Idempotencia por un registro en PostgreSQL, no solo por `jobId`.
5. Concurrencia acotada y lotes pequeños: comparte proceso con las peticiones HTTP.
6. Errores saneados y apagado ordenado.

`retention-expiry.processor.ts` es el modelo de payload, empresa e idempotencia. No copies su
reencolado: el `jobId` lleva «:» y la cola no declara retención (pendiente al 2026-12-28).

## Cola nueva

1. **Nombre** en `packages/shared/src/constants/queue-names.ts`: kebab-case, sin entorno.
2. **Lista:** `WORKER_QUEUE_NAMES` o `PLATFORM_API_QUEUE_NAMES`. De ahí salen el registro en el worker, el muestreo del tablero y el nombre visible (`apps/web/src/lib/platform-ui-copy.ts`), que la compilación exige.
3. **Payload:** una sola declaración con su esquema en `packages/shared/src/contracts/`, exportada por `queue-payloads.ts`. Productor y consumidor importan la misma.
4. **Retención:** la familia que toque en `packages/shared/src/contracts/queue-retention.ts` (mantenimiento, negocio o puesta en marcha) y su edad máxima en `QUEUE_FAILED_MAX_AGE_SECONDS`. Un fallido retiene su payload en Redis.

## Productor

- Encola **después** del commit. Si perder el job deja un dato a medias, usa outbox.
- `jobId` determinista cuando el duplicado sobra: `cola-tenant-fecha`, **sin «:»**, que BullMQ rechaza al encolar. Un `queue.add` simulado no lo detecta. Un fallido retenido con ese id bloquea el reintento.
- `attempts` y backoff exponencial explícitos.
- `AsyncLocalStorage` no llega al consumidor: el tenant viaja en el payload.

## Consumidor

- `@SanitizeFailedReason()` sobre `process()`, siempre: sin él, BullMQ guarda el mensaje crudo en Redis.
- Valida el payload al entrar. Payload inválido, firma incorrecta o empresa que ya no está activa son fallos definitivos: `UnrecoverableError`. Lo transitorio se relanza y BullMQ reintenta.
- Tenant desde el registro, y luego `runInTenantSchema` y, si el servicio lo lee, `TenantContext.run`:
  - En la API, `resolveRegisteredTenant` (`tenant/ports/resolve-registered-tenant.ts`) comprueba estado, schema y slug.
  - En el worker, consulta `public.tenants` por id y comprueba estado, `deleted_at` e `isValidSchemaName`. Exige `ACTIVE`, salvo que el trabajo deba terminar con la empresa suspendida.
- Un nombre de job desconocido se registra con `warn` y se omite.
- El job puede correr dos veces: el efecto debe ser idempotente.
- **Apagado.** Con `SIGTERM`, `QueueWorkersShutdown` (`common/queue-workers-shutdown.ts`, en las dos apps) deja de tomar jobs y espera a los activos; un `WorkerHost` queda cubierto sin hacer nada. Si abres una conexión de cola propia, ciérrala en `onApplicationShutdown`: en `onModuleDestroy` el job aún la necesita. El job que pasa del margen (60 s en la API, 30 s en el worker) se corta y BullMQ lo repite una vez; un segundo corte lo deja fallido aunque queden `attempts`.

## Trabajo repetible y barrido de empresas

- En el worker: `registerMaintenanceRepeatable` (`common/maintenance-repeatable.ts`). No migres a `upsertJobScheduler`: el repetible heredado seguiría vivo y correría dos veces.
- En la API: `queue.add` con `repeat` y zona `America/Bogota` en `onApplicationBootstrap`, un job por empresa activa.
- Recorrido multiempresa: `runTenantSweep` (`apps/worker/src/common/tenant-sweep.ts`) aísla el fallo de cada empresa y lo nombra sin PII. Filtra `ACTIVE` y sin `deleted_at`, salvo que el motivo del otro filtro quede escrito junto a la consulta.

## Colas firmadas

Las colas de órdenes de trabajo hacia inventario, red, facturación de instalación y visitas de CRM, y el alta masiva de usuarios, llevan HMAC con `INTERNAL_QUEUE_SIGNING_KEY` y aceptan la clave anterior durante la rotación (`docs/runbooks/RUNBOOK-INTERNAL-QUEUE-SIGNING-KEY-ROTATION-v1.0.md`). Si el consumidor va a confiar en un dato del payload en vez de releerlo, necesita firma. Un motivo de rechazo nuevo entre MOD11 y MOD12 exige su prueba integrada: `iwana-matriz-motivos`.
