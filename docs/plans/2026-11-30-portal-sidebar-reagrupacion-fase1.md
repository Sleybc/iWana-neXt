# Plan — Menú lateral del portal, fase 1

Spec: [2026-11-30-portal-sidebar-reagrupacion-ux](../specs/2026-11-30-portal-sidebar-reagrupacion-ux.md). Una ola, un solo ejecutor en la sesión principal. No lleva launcher (ADR-107 D8).

## Bloques

| #   | Bloque                                                                                            | Responsable            | Depende de | Gate                                |
| --- | ------------------------------------------------------------------------------------------------- | ---------------------- | ---------- | ----------------------------------- |
| B1  | Línea base de pruebas de `@iwana/portal`                                                          | `fe-platform`          | —          | Conteo real anotado abajo           |
| B2  | Reagrupación, iconos, aspecto y atajos de búsqueda desde la lista común del menú, con sus pruebas | `fe-platform`          | B1         | CA 1-8 cubiertos                    |
| B3  | Revisión de las pruebas ajustadas (`Sidebar.spec.tsx` y búsqueda)                                 | `test-change-reviewer` | B2         | Sin ajuste que oculte una regresión |
| B4  | Gates: lint, typecheck, pruebas del portal y conteo contra la línea base                          | `gate-verifier`        | B3         | Gates de merge en verde             |
| B5  | Evidencia visual en el navegador integrado                                                        | AI-EM-ARCH             | B4         | Captura expandida y colapsada       |

## Matriz de dispatch

| Bloque | Agente (modelo/esfuerzo)                  | Obligatorias                                                                                                                                      | De apoyo                                     | Descartadas                                                                                           |
| ------ | ----------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| B1-B2  | `fe-platform` (base Sonnet medium)        | `frontend-dev-guidelines`, `tailwind-patterns`, `iwana-identity-ui-review`, `system-vocabulary-review`, `iwana-test-evidence`, `testing-patterns` | `wcag-audit-patterns` (para medir contraste) | `core-components`: no se crea primitive ni token. `frontend-security-coder`: no hay contenido externo |
| B3     | `test-change-reviewer` (base Sonnet high) | —                                                                                                                                                 | —                                            | —                                                                                                     |
| B4     | `gate-verifier` (base Sonnet medium)      | `iwana-test-evidence`                                                                                                                             | —                                            | —                                                                                                     |

Restricción local: las pruebas y los gates se ejecutan en serie y con pocos workers.

## Línea base de pruebas

| Paquete         | Suites | Tests              | Skipped | Fuente                                                                                                                                                            |
| --------------- | ------ | ------------------ | ------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `@iwana/portal` | 468    | 5452 (5451 passed) | 1       | `pnpm --filter @iwana/portal exec jest --maxWorkers=2` sin Turbo, 2026-11-30 18:32, HEAD `e176170d` con cambios locales de docs/specs; CI de `main` no consultado |

## Cierre

Va en el INFORME de la fase, `docs/informes/INFORME-PORTAL-SIDEBAR-REAGRUPACION-v1.0.md`: conteo antes → después, líneas agregadas y quitadas, lo que se omitió y el riesgo que queda.
