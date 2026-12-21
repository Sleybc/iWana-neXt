---
name: executing-plans
description: Ejecución de un plan escrito de iWana neXt en modo secuencial o con subagentes (un implementador fresco por tarea y una revisión independiente al cerrar la ola). Usar cuando hay un plan escrito en docs/plans/ para ejecutar. No usar sin plan (→ brainstorming o writing-plans), para investigar fallos independientes (→ dispatching-parallel-agents) ni para commitear (→ iwana-checkpoint-commit).
---

# Ejecutar un plan

Cargar el plan, revisarlo con criterio, ejecutar todas las tareas y reportar al terminar. Dos modos:

- **Secuencial:** las tareas se ejecutan en esta sesión.
- **Con subagentes:** un subagente nuevo por tarea. Conviene cuando las tareas son mayormente independientes: cada implementador recibe solo el contexto de su tarea y la sesión principal conserva el suyo para coordinar. Con tareas fuertemente acopladas, modo secuencial.

## Proceso

### 1. Cargar y revisar el plan

Leer el plan completo. Si hay dudas u objeciones, plantearlas al usuario antes de empezar; si no, crear la lista de tareas y seguir.

### 2. Ejecutar las tareas

Por cada tarea: marcarla en curso, seguir sus pasos, correr las verificaciones que indica y marcarla completa. Si un plan antiguo trae pasos de `git commit`, `git stash`, ramas o worktrees, se omiten: el commit sigue el paso 3. Si un paso del plan resulta equivocado al ejecutarlo, se dice y se corrige el rumbo; no se fuerza.

La ejecución es continua: no se pausa entre tareas para pedir confirmación. Se detiene ante un bloqueo que no se puede resolver, una ambigüedad que impide avanzar o una verificación que falla repetidamente; en esos casos se pregunta en lugar de adivinar.

### 3. Cerrar

- Reportar el resultado con evidencia (`verification-before-completion`).
- El commit es de `iwana-checkpoint-commit` y solo cuando el usuario lo pide.
- El trabajo queda en `main`: no hay paso de merge ni de limpieza de ramas.

## Modo con subagentes

### Por tarea

El implementador recibe su encargo ([`references/implementer-prompt.md`](references/implementer-prompt.md)), pregunta lo que le falte, **implementa, prueba y se autorrevisa; no commitea**. La sesión principal lee su reporte y coteja el diff antes de marcar la tarea completa.

Estados del implementador:

- **DONE:** cotejar el diff y pasar a la siguiente tarea.
- **DONE_WITH_CONCERNS:** leer las observaciones. Si tocan corrección o alcance, se resuelven antes de seguir; si son notas (por ejemplo, «este archivo está creciendo»), se registran.
- **NEEDS_CONTEXT:** dar el contexto que falta y volver a despachar.
- **BLOCKED:** evaluar el bloqueo: (1) falta contexto → más contexto, mismo modelo; (2) falta razonamiento → modelo más capaz; (3) tarea demasiado grande → dividirla; (4) el plan está mal → escalar al usuario. No se reintenta con el mismo modelo sin cambiar nada.

### Revisión independiente

Una revisión por ola, al terminar todas las tareas, sobre el diff completo. `requesting-code-review` enruta el diff al revisor del repo que corresponda y define el bloque `DIFF_SCOPE` (rutas y `Range: working tree`, que cubre cambios preparados, sin preparar y archivos nuevos). La ola no se cierra con hallazgos abiertos.

Una tarea recibe además su propia revisión, antes de seguir con la siguiente, solo cuando toca seguridad, aislamiento de tenant, migraciones, dinero o un contrato compartido: ahí un defecto se propaga a las tareas que siguen. Para esa revisión sirven [`references/spec-reviewer-prompt.md`](references/spec-reviewer-prompt.md) (cumplimiento de la spec) y [`references/code-quality-reviewer-prompt.md`](references/code-quality-reviewer-prompt.md) (calidad), o el revisor del repo que aplique.

Revisar cada tarea por rutina duplica el costo sin encontrar más: el implementador ya se autorrevisa y la revisión de la ola ve el conjunto.

### Paralelismo

Nunca dos implementadores en paralelo sobre los mismos archivos: se pisan los cambios. Tareas con archivos disjuntos pueden correr en paralelo; si dependen de un contrato, solo con ese contrato congelado (protocolo §3bis). Ningún subagente commitea, hace stash ni crea ramas.

## Skills relacionadas

- `writing-plans` — crea el plan que esta skill ejecuta.
- `requesting-code-review` — enruta el diff al revisor.
- `test-driven-development` — cuando el plan pide TDD.
- `iwana-checkpoint-commit` — commit de la ola en `main`, a pedido del usuario.
