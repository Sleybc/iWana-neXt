---
name: requesting-code-review
description: "Enruta el diff al revisor del repo: boundary-reviewer, contract-drift-reviewer, test-change-reviewer, regulatory-reviewer o sec-eng; el revisor genérico solo si ninguno aplica. Usar cuando se termina una tarea u ola o antes de integrar. No usar para procesar feedback recibido (→ receiving-code-review)."
---

# Requesting Code Review

Dispatch a code reviewer subagent to catch issues before they cascade. The reviewer gets precisely crafted context for evaluation, never your session's history. This keeps the reviewer focused on the work product instead of your thought process and preserves your own context for continued work.

**Core principle:** Review early, review often.

## When to Request Review

**Mandatory:**
- After each task in subagent-driven development
- After completing major feature
- Before closing a wave (G6), before `iwana-checkpoint-commit`

**Optional but valuable:**
- When stuck (fresh perspective)
- Before refactoring (baseline check)
- After fixing complex bug

## How to Request

**1. Delimit the diff (`DIFF_SCOPE`):**

Nothing is committed per task: the wave is committed once, with `iwana-checkpoint-commit`, when the user asks. The review target is therefore the working tree, and a commit range only when the wave is already committed. Every reviewer, the repo reviewers included, receives the same block:

```text
DIFF_SCOPE:
  Paths: <repo-relative files or directories of the task, space-separated>
  Range: working tree          # or <base>..<head> when the wave is already committed
```

Take `Paths` from the task's file list or the implementer's "Files changed". Do not widen it to the whole tree: other sessions' uncommitted work lives there.

The reviewer reads the scope with the commands for its `Range`. None of them changes the index or the tree.

`Range: working tree` covers staged changes, unstaged changes and new files:

```bash
git status --porcelain -- <Paths>                     # inventory of the three states
git diff HEAD -- <Paths>                              # staged + unstaged changes of tracked files
git ls-files --others --exclude-standard -- <Paths>   # untracked new files: read each one in full
```

`Range: <base>..<head>` covers only that range and those paths. The working tree is not part of the review, because it may hold later local changes: a whole file is read from the commit, never from disk.

```bash
git diff --stat <base>..<head> -- <Paths>
git diff <base>..<head> -- <Paths>
git show <head>:<path>     # a whole file, as of the end of the range
git show <base>:<path>     # a file the range deleted: its previous content
```

**2. Pick the reviewer from the diff (iWana neXt):**

| El diff toca | Revisor (subagente de `.claude/agents/`) |
| --- | --- |
| `apps/api`, `apps/worker` o `packages/database` (boundaries, tenancy) | `boundary-reviewer` |
| Un contrato de `packages/shared` o una proyección que lo expone | `contract-drift-reviewer` |
| Specs existentes con fixture o expectativa cambiados | `test-change-reviewer` |
| Auth, PII, aislamiento de tenant o entrada no confiable | `sec-eng` |
| Plazos, tarifas, compensaciones o citas normativas (Billing, CRM/Portal, PQR, Reporting, HCM) | `regulatory-reviewer` |
| Ninguna de las anteriores | `general-purpose` con la plantilla `code-reviewer.md` |

Si el diff cumple varias filas, despacha todos los revisores que apliquen. Los revisores del repo son de solo lectura y reportan hallazgos con `archivo:línea`.

**3. Dispatch the reviewer:**

Use Task tool with the chosen type. Only for the last row, fill the template at `code-reviewer.md`

**Placeholders:**
- `{WHAT_WAS_IMPLEMENTED}` - What was built, from the implementer's report
- `{DESCRIPTION}` - Brief summary of the change
- `{PLAN_OR_REQUIREMENTS}` - What it should do
- `{DIFF_SCOPE}` - The block from step 1

**4. Act on feedback:**
- Fix Critical issues immediately
- Fix Important issues before proceeding
- Note Minor issues for later
- Push back if reviewer is wrong (with reasoning)

## Example

```
[Just completed Task 2: Add verification function]

You: Let me request code review before proceeding.

[Dispatch code reviewer subagent]
  WHAT_WAS_IMPLEMENTED: verifyIndex() and repairIndex() with 4 issue types
  DESCRIPTION: Index verification and repair
  PLAN_OR_REQUIREMENTS: Task 2 from docs/plans/2026-11-29-index-verification.md
  DIFF_SCOPE:
    Paths: packages/shared/src/index/verify-index.ts packages/shared/src/index/verify-index.spec.ts
    Range: working tree

[Subagent returns]:
  Strengths: Clean architecture, real tests
  Issues:
    Important: Missing progress indicators
    Minor: Magic number (100) for reporting interval
  Assessment: Ready to proceed

You: [Fix progress indicators]
[Continue to Task 3]
```

## Integration with Workflows

**Subagent-Driven Development:**
- Review after EACH task
- Catch issues before they compound
- Fix before moving to next task

**Executing Plans:**
- Review after each task or at natural checkpoints
- Get feedback, apply, continue

**Ad-Hoc Development:**
- Review before the wave is committed
- Review when stuck

## Red Flags

**Never:**
- Skip review because "it's simple"
- Ignore Critical issues
- Proceed with unfixed Important issues
- Argue with valid technical feedback

**If reviewer wrong:**
- Push back with technical reasoning
- Show code/tests that prove it works
- Request clarification

See template at: requesting-code-review/code-reviewer.md
