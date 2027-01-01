# MOD11 Operaciones · Bandeja y detalle de tareas · Plan de orquestación

**Spec:** [2027-01-01-mod11-bandeja-tareas-ux](../specs/2027-01-01-mod11-bandeja-tareas-ux.md) (G0 2027-01-01)
**Alcance de este plan:** paso 1 de la spec (solo portal, con la API de hoy). El paso 2 (§8) tendrá su plan cuando lo pendiente de `apps/api/src/modules/tasks` esté en git.

## Reglas

- `main`, sin ramas ni worktrees; sin commit ni push hasta que el usuario lo pida. Cambios ajenos en el árbol: no se revierten ni se reformatean.
- Archivos propios: en `apps/portal/src/components/operations`, `Task*`, `Tasks*`, `task-*`, `tasks-query.ts`, `OperationsFrame.tsx`, `OperationsModuleTabs.tsx`, `operations-labels.ts` y sus specs; los E2E de tareas; de `api-client.ts`, solo la parte de tareas.
- No se tocan `ExecutionOrder*`, `execution-order*`, `components/scheduling`, `apps/api`, `apps/worker`, `packages/`. Otra sesión trabaja en órdenes a la vez.
- Todo en serie, Jest con 2 procesos como máximo. Un solo build del portal a la vez, avisado en la carpeta de notas compartida.

## Bloques

| Bloque                                                                           | Spec        | Agente                 | Skills obligatorias                                                                            | De apoyo                   |
| -------------------------------------------------------------------------------- | ----------- | ---------------------- | ---------------------------------------------------------------------------------------------- | -------------------------- |
| **B1** Bandeja: marco, colas, filtros, tabla, tarjetas, copy                     | §2 a §5, §7 | `fe-platform`          | `frontend-dev-guidelines`, `tailwind-patterns`, `system-vocabulary-review`, `testing-patterns` | `iwana-identity-ui-review` |
| **B2** Detalle: acciones, confirmaciones, editar, reasignar, vínculos, historial | §6, §7      | `fe-platform`          | las de B1 y `frontend-security-coder`                                                          | `core-components`          |
| **Q1** Verificación CA-1 a CA-11, E2E, axe, capturas                             | §9          | `sr-qa`                | `e2e-testing-patterns`, `iwana-test-evidence`, `wcag-audit-patterns`                           | `testing-patterns`         |
| **R1** Specs existentes cuya expectativa cambió                                  | —           | `test-change-reviewer` | `requesting-code-review`                                                                       | —                          |

Orden: línea base → B1 → B2 → Q1 → R1 → informe.

## Gates

CA-1 a CA-11 con evidencia; specs de `src/components/operations`, lint y typecheck de `@iwana/portal` en verde; conteos no inferiores a la línea base sin justificar; capturas a 1440 y 375 px. G6.5 solo tras un push pedido por el usuario.

## Línea base de pruebas

`src/components/operations` (portal, sin caché, 2027-01-01): 56 suites, 1039 pruebas, 0 omitidas.
