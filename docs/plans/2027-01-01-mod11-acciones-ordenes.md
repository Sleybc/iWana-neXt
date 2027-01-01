# MOD11 Operaciones · Acciones de la orden y bandeja · Plan de orquestación

**Spec:** [2027-01-01-mod11-acciones-ordenes-ux](../specs/2027-01-01-mod11-acciones-ordenes-ux.md) (G0 2027-01-01, D1–D6 resueltas)
**Alcance de este plan:** entrega A de la spec §8 (solo portal, con la API de hoy). La entrega B tendrá su plan cuando lo pendiente de `apps/api/src/modules/tasks` esté en git.

## Reglas

- `main`, sin ramas ni worktrees; sin commit ni push hasta que el usuario lo pida. Los cambios ajenos del árbol no se revierten ni se reformatean.
- Archivos propios: en `apps/portal/src/components/operations`, `ExecutionOrder*`, `execution-order*`, `use-execution-order*` y sus specs; los E2E de órdenes; de `api-client.ts`, solo la sección `executionOrders` y sus tipos.
- No se tocan `Task*`, `Tasks*`, `OperationsFrame.tsx`, `OperationsModuleTabs.tsx`, `operations-labels.ts`, `components/scheduling`, `apps/api`, `apps/worker` ni `packages/`. Otra sesión construye la [bandeja de tareas](2027-01-01-mod11-bandeja-tareas.md) a la vez; A2 usa su `use-task-case.ts`, que se guarda antes o junto.
- Todo en serie, Jest con 2 procesos como máximo. Un solo build del portal a la vez, anotado en la carpeta de notas compartida.

## Bloques

| Bloque                                                                                | Spec               | Agente                                                            | Skills obligatorias                                                                                  | De apoyo                   |
| ------------------------------------------------------------------------------------- | ------------------ | ----------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- | -------------------------- |
| **A1** Acciones: asignar, reasignar, bloquear, desbloquear; «Siguiente paso»; anulada | §1, §3 A, §4, §5.3 | `fe-platform` (high: permisos, versión y recuperación de errores) | `frontend-dev-guidelines`, `frontend-security-coder`, `testing-patterns`, `system-vocabulary-review` | `core-components`          |
| **A2** Bandeja: filtros, móvil, etiqueta única, término visible                       | §5, §5.2, §7       | `fe-platform`                                                     | `frontend-dev-guidelines`, `tailwind-patterns`, `system-vocabulary-review`, `testing-patterns`       | `iwana-identity-ui-review` |
| **S1** Permisos y datos personales                                                    | §1, §3             | `sec-eng`                                                         | `security-auditor`                                                                                   | —                          |
| **Q1** CA-1 a CA-13, E2E, axe, capturas                                               | §9                 | `sr-qa`                                                           | `e2e-testing-patterns`, `iwana-test-evidence`, `wcag-audit-patterns`                                 | `testing-patterns`         |
| **R1** Specs existentes cuya expectativa cambió                                       | —                  | `test-change-reviewer`                                            | `requesting-code-review`                                                                             | —                          |

Orden: línea base → A1 → A2 → S1 → Q1 → R1 → informe.

## Gates

CA-1 a CA-13 con evidencia; specs de `src/components/operations`, lint y typecheck de `@iwana/portal` en verde; conteos no inferiores a la línea base sin justificar; capturas a 1440 y 375 px. G6.5 solo tras un push pedido por el usuario.

## Línea base de pruebas

Tomada el 2027-01-01 sobre `81eef3ef` más los cambios ajenos del árbol, `--no-cache`, filtro `ExecutionOrder|execution-order|use-execution-order`: **40 suites / 887 tests**, todos en verde, 0 omitidos.
