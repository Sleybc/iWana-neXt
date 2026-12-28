---
name: requesting-code-review
description: "Pide y procesa revisiones de código: enruta el diff al revisor del repo (boundary-reviewer, contract-drift-reviewer, test-change-reviewer, regulatory-reviewer o sec-eng) y verifica cada hallazgo antes de aplicarlo. Usar cuando se termina una tarea u ola, antes de integrar o al recibir hallazgos. No usar para auditar la seguridad de un módulo (→ security-auditor)."
---

# Revisión de código

El revisor recibe el diff y el contexto justo, nunca el historial de la sesión.

## Cuándo pedirla

- **Siempre:** una por ola, antes de cerrarla (G6) y de `iwana-checkpoint-commit`. Una tarea recibe además la suya si toca seguridad, aislamiento de tenant, migraciones, dinero o un contrato compartido.
- **Cuando ayuda:** estás atascado, vas a refactorizar o acabas de cerrar un bug difícil.

## Cómo pedirla

### 1. Delimit the diff (`DIFF_SCOPE`)

Los revisores de `.claude/agents/` citan este título: no lo cambies.

Nada se commitea por tarea: la ola se commitea una vez, con `iwana-checkpoint-commit`, cuando el
usuario lo pide. Por eso se revisa el árbol de trabajo, y un rango solo si la ola ya está commiteada.
Todos los revisores reciben el mismo bloque:

```text
DIFF_SCOPE:
  Paths: <archivos o carpetas de la tarea, relativos al repo, separados por espacios>
  Range: working tree          # o <base>..<head> si la ola ya está commiteada
```

`Paths` sale de la lista de archivos de la tarea o del «Files changed» del implementador. No lo amplíes
a todo el árbol: ahí hay trabajo sin commitear de otras sesiones.

`Range: working tree` cubre lo preparado, lo no preparado y los archivos nuevos:

```bash
git status --porcelain -- <Paths>                     # inventario de los tres estados
git diff HEAD -- <Paths>                              # cambios de archivos versionados
git ls-files --others --exclude-standard -- <Paths>   # archivos nuevos: leer cada uno completo
```

`Range: <base>..<head>` cubre solo ese rango. El árbol no cuenta, porque puede tener cambios
posteriores: un archivo completo se lee del commit, nunca del disco.

```bash
git diff --stat <base>..<head> -- <Paths>
git diff <base>..<head> -- <Paths>
git show <head>:<path>     # archivo completo al final del rango
git show <base>:<path>     # archivo que el rango borró
```

Ninguno cambia el índice ni el árbol.

### 2. Elige el revisor según el diff

| El diff toca | Revisor (subagente de `.claude/agents/`) |
| --- | --- |
| `apps/api`, `apps/worker` o `packages/database` (boundaries, tenancy) | `boundary-reviewer` |
| Un contrato de `packages/shared` o una proyección que lo expone | `contract-drift-reviewer` |
| Specs existentes con fixture o expectativa cambiados | `test-change-reviewer` |
| Auth, PII, aislamiento de tenant o entrada no confiable | `sec-eng` |
| Plazos, tarifas, compensaciones o citas normativas (Billing, CRM/Portal, PQR, Reporting, HCM) | `regulatory-reviewer` |
| Ninguna de las anteriores | `general-purpose` con la plantilla `code-reviewer.md` |

Si cumple varias filas, despacha todos los que apliquen, en paralelo. Son de solo lectura y reportan
con `archivo:línea`.

### 3. Despacha

Al revisor del repo le basta el `DIFF_SCOPE`, qué debía hacer el cambio y la tarea del plan. La
plantilla [`code-reviewer.md`](code-reviewer.md) se rellena solo para la última fila.

## Qué hacer con los hallazgos

Verifica cada uno contra el código antes de tocar nada, y corrige los bloqueantes antes de seguir.
Cómo se procesan, cuándo se objetan y cómo se responden: [`references/recibir-revision.md`](references/recibir-revision.md).
Una ola no se cierra con hallazgos críticos o importantes abiertos.
