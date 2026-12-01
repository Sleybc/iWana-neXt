# Plan — Búsqueda global del portal

**Versión:** 1.0 · **Estado:** En revisión · **Fecha:** 2026-11-30

Spec: [2026-11-30-portal-busqueda-global-ux](../specs/2026-11-30-portal-busqueda-global-ux.md) · ADR: [ADR-119](../adrs/ADR-119-Busqueda-Global-del-Portal-sobre-PostgreSQL.md) (Aprobado) · HLD: [HLD-TRANSVERSAL-BUSQUEDA-GLOBAL](../hlds/HLD-TRANSVERSAL-BUSQUEDA-GLOBAL-v1.0.md) §13.

Alcance: capas 0 y 1 de la spec. Las capas 2 (recientes, prefijos) y 3 (página «ver todos») abren su propio plan cuando esta fase cierre.

## Gates de entrada

| Gate | Condición | Estado |
| --- | --- | --- |
| G-A | Menú lateral fase 1 commiteado: comparte `GlobalSearch.tsx`, `GlobalSearchOverlay.tsx` y `portal-nav.ts` | Cerrado (`b1f4f095`) |
| G-B | Spec aprobada por el CTO (capa 0 basta para la ola 1) | Cerrado (CTO, 2026-11-30, spec v1.1) |
| G-C | ADR-119 `Aprobado` con revisión de AI-SEC-ENG cerrada | Cerrado (CTO, 2026-11-30) |

## Bloques

| # | Bloque | Responsable | Depende de | Gate de salida |
| --- | --- | --- | --- | --- |
| **Ola 1 — capa 0, sin backend nuevo** | | | | |
| B0 | Línea base de pruebas de `@iwana/portal` | `fe-platform` | G-A, G-B | Conteo real anotado abajo |
| B1 | Capa 0 de la spec: CA-1 a CA-15 y CA-44 (§14) | `fe-platform` | B0 | CA de capa 0 cubiertos por pruebas |
| B2 | Revisión de las pruebas ajustadas de búsqueda | `test-change-reviewer` | B1 | Sin ajuste que oculte una regresión |
| B3 | Gates del portal y conteo contra la línea base | `gate-verifier` | B2 | Gates de merge en verde |
| **Ola 2 — capa 1, backend** | | | | |
| B4 | Contrato Zod en `@iwana/shared` (incluye 429), puerto `PortalSearchProvider`, tabla proveedor → roles y permiso, `POST /portal/search` (orquestador, clasificador de identificadores, presupuesto por grupo, auditoría D9, throttle), proveedores de `crm` (suscriptores, contratos, oportunidades) y `users`; OpenAPI | `sr-backend` | G-C | Pruebas de integración: permisos, Habeas Data, `exactMatch`, fallo parcial, sin PII en respuesta |
| B5 | Proveedores de `assurance` (ticket, CUN), `tasks` (orden de ejecución), `billing` (factura), `inventory` (serial, MAC) (IP fuera de la fase 1, ver ADR-119 §2); contrato v2 aditivo con los cuatro ítems nuevos; migraciones tenant de índice y `unaccent` si faltan | `sr-backend` | B4 (puerto congelado) | Una prueba de integración por proveedor y tipo de identificador |
| B6 | Revisión de boundaries y tenancy del diff de B4-B5 | `boundary-reviewer` | B5 | Sin violaciones |
| B7 | Revisión de deriva del contrato compartido | `contract-drift-reviewer` | B5 | Sin deriva |
| B8 | Revisión de seguridad del diff (enumeración por `exactMatch`, auditoría, throttle) | `sec-eng` | B5 | GO |
| B9 | Gates de `@iwana/api`, `@iwana/shared` y `@iwana/database` | `gate-verifier` | B6-B8 | Gates de merge en verde, migraciones reversibles |
| **Ola 3 — capa 1, portal** | | | | |
| B10 | Portal sobre el endpoint: un request por consulta, grupos degradados, salto con `exactMatch`, nuevos tipos de resultado | `fe-platform` | B9 | CA de capa 1 del portal cubiertos |
| B11 | E2E de búsqueda del portal (identificador exacto, homónimos, sin permiso, fallo parcial, teclado, móvil) | `sr-qa` | B10 | E2E verde en local |
| B12 | Gates finales y conteo contra la línea base | `gate-verifier` | B11 | Gates de merge en verde |

## Matriz de dispatch

| Bloque | Agente (modelo/esfuerzo) | Obligatorias | De apoyo (condición) | Descartadas y por qué |
| --- | --- | --- | --- | --- |
| B0-B1 | `fe-platform` (Sonnet high: combina permisos y recuperación de errores) | `frontend-dev-guidelines`, `wcag-audit-patterns`, `system-vocabulary-review`, `testing-patterns` | `tailwind-patterns` (contraste y foco); `frontend-security-coder` (si cambia el render del resaltado); `iwana-test-evidence` (B0) | `core-components`: `ShellSearchSheet` ya existe, no se crea primitive. `iwana-identity-ui-review`: sin patrón visual nuevo |
| B2 | `test-change-reviewer` (Sonnet high) | — (revisor de solo lectura, sin skill propia) | — | Todas: no escribe código |
| B3, B9, B12 | `gate-verifier` (Sonnet medium) | `iwana-test-evidence` | — | Skills de implementación: solo ejecuta gates |
| B4 | `sr-backend` (Opus high: aislamiento con proveedores en paralelo y `SET LOCAL`) | `nestjs-expert`, `backend-security-coder`, `openapi-spec-generation` | `typescript-expert` (tipado del puerto); `postgresql` (si cambia una consulta de suscriptores) | `bullmq-specialist`: no hay colas. `database-migration`: no toca el schema `public` |
| B5 | `sr-backend` (Sonnet high: varios consumidores del contrato) | `nestjs-expert`, `iwana-tenant-migration`, `postgresql` | `backend-security-coder` (normalización de identificadores) | `openapi-spec-generation`: el contrato quedó congelado en B4 |
| B6 | `boundary-reviewer` (Opus high) | — (revisor de solo lectura, sin skill propia) | `nestjs-expert` (si duda de un patrón de módulo) | Skills de implementación: no corrige |
| B7 | `contract-drift-reviewer` (Sonnet high) | — (revisor de solo lectura, sin skill propia) | `typescript-expert` (si la deriva es de tipos) | Skills de implementación: no corrige |
| B8 | `sec-eng` (Opus high) | `security-auditor` | — | `backend-security-coder`: sec-eng audita, no implementa |
| B10 | `fe-platform` (Sonnet medium) | `frontend-dev-guidelines`, `system-vocabulary-review`, `testing-patterns` | `wcag-audit-patterns` (si cambia la anatomía del listbox) | `core-components`: sin primitive nueva |
| B11 | `sr-qa` (Sonnet high) | `e2e-testing-patterns` | `wcag-audit-patterns` (axe en el overlay) | `testing-patterns`: cubierto en B4-B10 |

Restricción local: pruebas y gates en serie y con pocos workers. B4 y B5 son secuenciales (B5 consume el puerto). B6, B7 y B8 corren en paralelo (solo lectura).

## Línea base de pruebas

| Paquete | Suites | Tests | Skipped | Fuente |
| --- | --- | --- | --- | --- |
| `@iwana/portal` | 468 | 5460 (5459 pasan) | 1 | B0: `pnpm --filter @iwana/portal exec jest --maxWorkers=2` (sin Turbo ni caché), 2026-11-30 19:07, HEAD `b1f4f095`; 0 suites en rojo; 270 s |
| `@iwana/portal` | 472 | 5543 (5542 pasan) | 1 | B10 (línea base de la ola 3): `pnpm --filter @iwana/portal exec jest --maxWorkers=2` (sin Turbo ni caché), 2026-11-30, HEAD `ddbf2ba1`; 0 suites en rojo; 298 s |
| `@iwana/api` | 673 | 9297 (9286 pasan) | 11 | B4: `pnpm --filter @iwana/api exec jest --maxWorkers=2` (sin Turbo ni caché; excluye `*.postgres.integration.spec.ts`), 2026-11-30 20:02, HEAD `8389a461`; 0 suites en rojo; 253 s |
| `@iwana/shared` | 67 | 860 | 0 | B4: `pnpm --filter @iwana/shared exec jest --maxWorkers=2`, 2026-11-30 20:02, HEAD `8389a461`; 0 suites en rojo; 16 s |

## Lanzamiento

Ola 1 la ejecuta la sesión principal sin launcher (un solo ejecutor, ADR-107 D8). Ola 2 es multiagente. Su launcher, [PROMPT-TRANSVERSAL-BUSQUEDA-PORTAL-OLA2-LAUNCH-v1.0](../prompts/PROMPT-TRANSVERSAL-BUSQUEDA-PORTAL-OLA2-LAUNCH-v1.0.md), es la fuente y prevalece si diverge de este espejo. Su encargo: [PROMPT-TRANSVERSAL-BUSQUEDA-PORTAL-OLA2-v1.0](../prompts/PROMPT-TRANSVERSAL-BUSQUEDA-PORTAL-OLA2-v1.0.md).

> Actúa como `sr-backend`. Lee `AGENTS.md`, el plan `docs/plans/2026-11-30-portal-busqueda-global.md` y tu encargo `docs/prompts/PROMPT-TRANSVERSAL-BUSQUEDA-PORTAL-OLA2-v1.0.md` §B4.
> Antes de escribir código, lee `nestjs-expert`, `backend-security-coder` y `openapi-spec-generation`, y anota la línea base del plan.
> Consumes ADR-119 D1-D10 y §2.1. Si la ola 1 no cerró en G6, no empieces.
> Fuera de alcance: proveedores de B5, portal, Typesense y la consola de plataforma.
> Cierras cuando declares congelado el contrato con ruta y versión y pasen tus pruebas de integración.

## Cierre

INFORME de la fase: `docs/informes/INFORME-TRANSVERSAL-BUSQUEDA-PORTAL-v1.0.md`, con conteo antes → después por paquete, líneas agregadas y quitadas, atajos con límite, lo omitido y el riesgo que queda.
