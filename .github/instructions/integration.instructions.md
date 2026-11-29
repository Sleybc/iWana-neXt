---
description: "Use when writing or updating integration or HTTP tests for NestJS modules, tenant isolation, controller contracts, or request-level behavior. Covers transactional assertions, realistic test wiring, and boundary validation."
applyTo: "apps/api/src/**/*.integration.spec.ts,apps/worker/src/**/*.integration.spec.ts,packages/*/src/**/*.integration.spec.ts,apps/api/src/**/*.http.spec.ts,apps/api/src/**/*isolation.spec.ts,apps/api/src/**/*self.spec.ts,apps/api/src/**/*settings.spec.ts"
---

# Integration Testing Instructions

Referencia maestra: `AGENTS.md`.

Reglas comunes a toda prueba de integración (`apps/api`, `apps/worker`, `packages/*`):

- Lo que la prueba verifica es real; lo que queda fuera de ese comportamiento puede simularse. Si verifica persistencia, migraciones o colas, ejercita la dependencia real correspondiente (PostgreSQL, Redis/BullMQ). Si verifica un contrato HTTP o un flujo entre componentes en proceso, son reales el controller, los pipes y el wiring bajo prueba, y pueden simularse los colaboradores externos (servicios de otros modulos, `@iwana/db`, guards).
- No reemplazar toda la cadena por mocks: una prueba que simula tambien lo que dice verificar no es de integracion.
- Para pruebas multi-tenant, afirmar explícitamente el schema o boundary esperado y cubrir negativos cross-tenant.
- Cubrir happy path y regresiones de boundary.

Solo para pruebas HTTP de `apps/api` (`*.http.spec.ts`, `*.http.integration.spec.ts` y las que levantan la aplicación Nest); no aplican a procesadores del worker ni a pruebas de migraciones:

- Mantener reales el controller y cada pieza de la cadena HTTP cuyo efecto afirma el caso: el pipe si afirma una validacion, el guard (o un doble que conserve su decision) si afirma un 401/403, el servicio o la persistencia si afirma su resultado. Lo que el caso no afirma puede simularse.
- Verificar auth, tenancy y errores esperados a nivel request/response, no solo comportamiento interno del servicio.
- Cubrir errores de autorizacion y de validacion.
- Mantener nombres de casos y asserts alineados al contrato publico y a OpenAPI si aplica.
