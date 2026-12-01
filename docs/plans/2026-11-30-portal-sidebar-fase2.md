# Plan — Menú lateral del portal, fase 2

Spec: [2026-11-30-portal-sidebar-contadores-tooltip-ux](../specs/2026-11-30-portal-sidebar-contadores-tooltip-ux.md). Una ola con un solo ejecutor en la sesión principal; no lleva launcher (ADR-107 D8).

**Convivencia.** La sesión «Búsqueda global del portal» tiene código sin commitear en `apps/portal/src/components/search/`. Esta fase:

- no toca `search/*`;
- conserva los exports de `portal-nav.ts`;
- pone la lógica de contadores en módulos propios.

## Bloques

| #   | Bloque                                                                                                                                      | Responsable             | Depende de | Gate                                |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------- | ---------- | ----------------------------------- |
| B1  | Línea base de `@iwana/ui` y `@iwana/portal`                                                                                                 | `fe-platform`           | —          | Conteo anotado abajo                |
| B2  | `Tooltip` en `@iwana/ui` (dependencia `@radix-ui/react-tooltip`, export, pruebas)                                                           | `fe-platform`           | B1         | CA 7 en la primitive                |
| B3  | Contexto de contadores, función de conteo compartida con la cola, badge y punto, `Tooltip` en el menú colapsado, enlace de `cases-breached` | `fe-platform`           | B2         | CA 1-8                              |
| B4  | Revisión de pruebas ajustadas                                                                                                               | `test-change-reviewer`  | B3         | Sin ajuste que oculte una regresión |
| B5  | Gates de `@iwana/ui` y `@iwana/portal`, `pnpm audit` de la dependencia nueva                                                                | `gate-verifier`         | B4         | Gates en verde y sin CVE críticas   |
| B6  | Commit, despliegue al estable y revisión en el navegador                                                                                    | AI-EM-ARCH + `plat-ops` | B5         | Capturas en el estable              |

## Matriz de dispatch

| Bloque | Agente                        | Obligatorias                                                                                                                                                         | De apoyo                                                                                          | Descartadas                     |
| ------ | ----------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------- | ------------------------------- |
| B1-B3  | `fe-platform` (base)          | `core-components`, `frontend-dev-guidelines`, `tailwind-patterns`, `iwana-identity-ui-review`, `system-vocabulary-review`, `testing-patterns`, `iwana-test-evidence` | `wcag-audit-patterns` (tooltip y punto), `frontend-security-coder` (no pedir fuentes sin permiso) | `nestjs-expert`: no hay backend |
| B4     | `test-change-reviewer` (base) | —                                                                                                                                                                    | —                                                                                                 | —                               |
| B5     | `gate-verifier` (base)        | `iwana-test-evidence`, `codebase-cleanup-deps-audit`                                                                                                                 | —                                                                                                 | —                               |
| B6     | `plat-ops` (base)             | —                                                                                                                                                                    | —                                                                                                 | —                               |

Restricción local: pruebas y gates en serie, con pocos workers.

## Línea base de pruebas

| Paquete         | Suites                                | Tests             | Skipped | Fuente                                                                                                                                                                                                                                          |
| --------------- | ------------------------------------- | ----------------- | ------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `@iwana/ui`     | 16                                    | 184               | 0       | `pnpm --filter @iwana/ui exec jest --maxWorkers=2` sin Turbo, 2026-11-30, HEAD `b1f4f095`                                                                                                                                                       |
| `@iwana/portal` | 469 (467 pasan, 2 fallan al compilar) | 5452 (5451 pasan) | 1       | `pnpm --filter @iwana/portal exec jest --maxWorkers=2` sin Turbo, mismo HEAD. Incluye código sin commitear de la sesión de búsqueda: fallan `search/GlobalSearch.spec.tsx` y `search/GlobalSearchResultItem.spec.tsx` (deuda ajena a esta fase) |

## Cierre

Se actualiza el informe vivo `docs/informes/INFORME-PORTAL-SIDEBAR-REAGRUPACION-v1.0.md` con una sección de la fase 2, sin abrir un informe nuevo.
