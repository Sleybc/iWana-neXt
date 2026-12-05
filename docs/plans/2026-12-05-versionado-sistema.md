# Plan — Versionado del sistema iWana neXt

**Fecha:** 2026-12-05 · **Decisión:** [ADR-121](../adrs/ADR-121-Versionado-del-Sistema.md) (Propuesto) · **Emitido por:** AI-EM-ARCH (modo Orquestador)
**Ola única.** La ejecuta esta misma sesión con subagentes, así que no lleva archivo de lanzamiento (TEMPLATE-PROMPT-LANZAMIENTO regla 6, ADR-107 D8.2).

## Bloques y ruta crítica

B1 → B2 → (B3 ∥ B4) → B5. B1 y B2 corren en paralelo porque no comparten archivos.

| Bloque | Alcance | Archivos |
| --- | --- | --- |
| B1 | ADR-121 (propuesto), `AGENTS.md` y paso 6-bis de la skill `iwana-checkpoint-commit` | `docs/adrs/ADR-121-*`, `AGENTS.md`, `.agents/skills/iwana-checkpoint-commit/SKILL.md` |
| B2 | Fuente única y comando de versión | `packages/shared/src/release/*`, `packages/shared/src/index.ts`, `scripts/release{,.test}.mjs`, `package.json`, `CHANGELOG.md` |
| B3 | `setVersion(APP_VERSION)` en Swagger y log de arranque de API y worker | `apps/api/src/main.ts`, `apps/worker/src/main.ts` |
| B4 | Pie del menú lateral en portal y consola, y página «Novedades» del portal | `apps/{portal,web}/src/components/layout/Sidebar.tsx` (+ specs), `apps/portal/src/app/dashboard/novedades/` |
| B5 | Gates, revisión del contrato de shared y evidencia en el navegador | — |

## Matriz de dispatch

| Bloque | Subagente | Obligatorias | Apoyo (condición) | Descartadas (motivo) |
| --- | --- | --- | --- | --- |
| B1 | padre (ADR propuesto) | architecture-decision-records | docs-architect (plan e informe) | mermaid-expert (no hay diagrama) |
| B2 | plat-ops | monorepo-architect, testing-patterns, iwana-test-evidence | typescript-expert (si falla el tipado del JSON) | bullmq-specialist (no hay colas) |
| B3 | sr-backend | nestjs-expert | openapi-spec-generation (solo `setVersion`) | backend-security-coder (no hay frontera nueva) |
| B4 | fe-platform | frontend-dev-guidelines, iwana-identity-ui-review, system-vocabulary-review, tailwind-patterns | wcag-audit-patterns (foco y nombre accesible con el menú colapsado) | core-components (no hay primitive nueva) |
| B5 | gate-verifier, contract-drift-reviewer | iwana-test-evidence | anthropic-skills:built-in-browser (solo Claude Code), para la evidencia visual | — |

## Linea base de pruebas

Se mide antes de tocar código, con conteo real y sin caché. La cifra de cada paquete la registra quien lo mide.

| Paquete | Suites | Tests | Skipped |
| --- | --- | --- | --- |
| `@iwana/shared` | (B2) | | |
| `test:tooling` | (B2) | | |
| `@iwana/api` | (gate-verifier) | | |
| `@iwana/portal` | (gate-verifier) | | |
| `@iwana/web` | (gate-verifier) | | |

## Cierre

G6 con lint, typecheck y pruebas de los cuatro paquetes y de `test:tooling`, sin bajar de la línea base. Después, commit local de la ola y tag `v0.1.0` sobre ese commit. El push sale en el tren con `--follow-tags`, y G6.5 se declara con el CI de `main` en verde.
