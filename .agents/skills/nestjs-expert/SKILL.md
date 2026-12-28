---
name: nestjs-expert
description: "Backend NestJS dentro del Modulith: módulos, puertos, servicios, controladores, transacciones por schema y colas BullMQ. Usar cuando se escribe código en apps/api o apps/worker, incluido un productor o un consumidor de colas. No usar para modelar datos (→ postgresql), guards y sesión (→ auth-implementation-patterns), contratos HTTP (→ openapi-spec-generation) ni inspeccionar colas (→ iwana-queue-inspect)."
---

# Backend NestJS de iWana neXt

Boundaries, tenancy, PII y gotchas: `AGENTS.md` → Architecture Rules y Critical Gotchas. Aquí
están las piezas del repo que los aplican.

**Punto de partida:** `apps/api/src/modules/organization/operator-contract-profile.{controller,service,openapi}.ts`
y su puerto en `ports/`. Es un corte vertical corto y completo: guards, contrato Zod, transacción
por schema, 409 por edición simultánea, auditoría, OpenAPI y lectura para otro módulo.

**Colas** (productor, consumidor, trabajo repetible o cola nueva): lee antes
`references/colas-bullmq.md`. Un job puede correr en la API o en el worker según ADR-105.

## Entre módulos

- Otro módulo nunca consulta tus tablas ni importa tus servicios internos. Le das un **puerto**: clase abstracta o `Symbol` en `ports/`, un adaptador en el módulo dueño y un `*-read.module.ts` que exporta solo el puerto (`inventory/ports/installed-equipment-read.*`).
- El puerto devuelve una proyección con lo que el consumidor necesita, no la entidad.
- Un evento avisa de algo que ya ocurrió. Si el fallo del listener debe llegar al emisor, usa `emitAsync` y `@OnEvent(..., { suppressErrors: false })`: por defecto Nest se traga el error.
- Un evento en memoria se pierde si el proceso cae. Si el efecto debe ocurrir sí o sí, va por outbox en la misma transacción y una cola.
- `forwardRef` señala un ciclo: extrae un puerto en vez de añadirlo.

## Transacciones y tenant

- En una petición, `TenantContext.getOrThrow()` da `schemaName`. Sin contexto lanza `TenantContextMissingError`, que un filtro global convierte en 400.
- Toda consulta tenant va dentro de `runInTenantSchema(dataSource, schemaName, async (qr) => …)` de `@iwana/db`, y usa `qr` o `qr.manager`. Un repositorio inyectado no lleva el schema del tenant.
- Una transacción es **un solo cliente**: nada de `Promise.all` sobre `qr`, `manager` o sus repositorios.
- Los efectos externos (correo, archivo, HTTP) van después del commit.
- Una entidad nueva se registra en `dataSourceOptions` o con `forFeature`; si no, falla en ejecución con `EntityMetadataNotFoundError`. El worker tiene su propia lista en `worker-entities.ts`.
- Una columna de texto nueva en un schema tenant se clasifica en `apps/api/src/cli/text-erasure-manifest.ts`, para que el borrado de datos personales la alcance. Si va cifrada con la clave PII, también en `PII_ENCRYPTED_TARGETS` (`cli/reencrypt-aes.pii.ts`) y en su participante de borrado.

## HTTP

- Entrada con esquema de `@iwana/shared`: `@Body(new ZodValidationPipe(Schema))`. Si el módulo ya usa clases de `class-validator`, sigue ese estilo.
- El pipe global rechaza propiedades sin decorador y convierte tipos: en una clase con `@Allow()`, un arreglo de objetos necesita `@Type(() => Elemento)` o el pipe deforma sus elementos.
- Escritura que un reintento puede duplicar: cabecera `Idempotency-Key` y registro en la misma transacción.
- Límite por ruta: `@Throttle({ global: { ttl, limit: resolveRouteRateLimit(n) } })`. Con otro nombre que no sea `global`, el límite no se aplica.
- La auditoría de POST, PUT, PATCH y DELETE es automática: `AuditInterceptor` guarda la **respuesta**, saneada por nombre de campo. `@AuditEntity('…')` da el nombre. Si la respuesta lleva un secreto o un dato personal que el patrón no reconoce, usa `@AuditOmitResponseFields()`, o `@SkipAudit()` con auditoría propia en el servicio.
- Errores en logs: `summarizeErrorForLog(error)` de `@iwana/db`, nunca el objeto ni su mensaje.

## Lo que rechazan las pruebas de arquitectura

Córrelas al terminar; cada una explica en su cabecera el fallo real que la motivó.

| Prueba (`apps/api/src/…`) | Rechaza |
| --- | --- |
| `architecture/single-client-promise-all.arch.spec.ts` | Consultas en paralelo sobre un cliente transaccional |
| `architecture/entity-registration.arch.spec.ts` | Entidad usada sin registrar |
| `common/log-error-safety.architecture.spec.ts` | Errores crudos en `error` y `warn` (no revisa `log` ni `debug`) y `process()` sin `@SanitizeFailedReason()` |
| `common/throttle-names.architecture.spec.ts` | `@Throttle` con un nombre que no existe |
| `common/dto-allow-array.architecture.spec.ts` | `@Allow()` sobre un arreglo de objetos sin `@Type` |
| `common/platform-api-queues.spec.ts` | Cola con `@Processor` fuera de la lista compartida |
| `modules/tenant/tests/postgres-integration-hermeticity.arch.spec.ts` | Spec de integración que copia o escribe en `tenant_iwana` |
| `modules/audit/audit-*.arch.spec.ts` | Entidad auditada sin nombre visible, `PUT` o `PATCH` sin cuerpo que no declara sus cambios, y texto libre en llamadas directas a `AuditService` |
| `modules/<módulo>/tests/*.arch.spec.ts` | Reglas propias del módulo: léelas antes de tocarlo |

## Al cerrar

- Contrato HTTP cambiado: OpenAPI en el mismo cambio (`openapi-spec-generation`).
- Pruebas: servicio (`*.service.spec.ts`), HTTP con Supertest (`*.http.spec.ts`) y contra PostgreSQL (`*.postgres.integration.spec.ts`) cuando hay SQL, bloqueo o tenant (`testing-patterns`).
