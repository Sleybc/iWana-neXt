---
description: "Use when writing or updating integration or HTTP tests for NestJS modules, tenant isolation, controller contracts, or request-level behavior. Covers transactional assertions, realistic test wiring, and boundary validation."
applyTo: "apps/api/src/**/*.integration.spec.ts,apps/worker/src/**/*.integration.spec.ts,packages/*/src/**/*.integration.spec.ts,apps/api/src/**/*.http.spec.ts,apps/api/src/**/*isolation.spec.ts,apps/api/src/**/*self.spec.ts,apps/api/src/**/*settings.spec.ts"
---

# Integration Testing Instructions

Referencia maestra: `AGENTS.md`.

Reglas comunes a toda prueba de integración (`apps/api`, `apps/worker`, `packages/*`):

- No reemplazar toda la cadena por mocks si el objetivo es validar integración o contratos del modulo: la persistencia, las colas o las migraciones bajo prueba son reales.
- Para pruebas multi-tenant, afirmar explícitamente el schema o boundary esperado y cubrir negativos cross-tenant.
- Cubrir happy path y regresiones de boundary.

Solo para pruebas HTTP de `apps/api` (`*.http.spec.ts` y las que levantan la aplicación Nest); no aplican a procesadores del worker ni a pruebas de migraciones:

- Priorizar contrato HTTP, middleware y wiring realista entre controller, guards, services y persistencia.
- Verificar auth, tenancy y errores esperados a nivel request/response, no solo comportamiento interno del servicio.
- Cubrir errores de autorizacion y de validacion.
- Mantener nombres de casos y asserts alineados al contrato publico y a OpenAPI si aplica.
