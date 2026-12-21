---
name: writing-plans
description: "Plan de implementación de varios pasos a partir de una spec aprobada. Usar cuando hay una spec o requisitos aprobados y faltan los pasos, antes de tocar código. No usar para cerrar una fase (→ iwana-cierre-fase) ni para ejecutar el plan (→ executing-plans)."
---

# Writing Plans

## Overview

Write the plan for a skilled engineer who has no context for this codebase or its domain: the plan is all they will have. Give them what they cannot infer: which files each task touches, the interfaces and contracts involved, the test that proves the behavior, the docs to check and the exact commands. No commit steps: the wave is committed once, with `iwana-checkpoint-commit`, when the user asks.

**Context:** All work happens on `main`: a plan never creates branches or worktrees, and never includes `git commit`, `git stash` or `git push` steps.

**Save plans to:** `docs/plans/YYYY-MM-DD-<feature-name>.md`
- (User preferences for plan location override this default)

## Scope Check

If the spec covers multiple independent subsystems, it should have been broken into sub-project specs during brainstorming. If it wasn't, suggest breaking this into separate plans — one per subsystem. Each plan should produce working, testable software on its own.

## File Structure

Before defining tasks, map out which files will be created or modified and what each one is responsible for. This is where decomposition decisions get locked in.

- Design units with clear boundaries and well-defined interfaces. Each file should have one clear responsibility.
- You reason best about code you can hold in context at once, and your edits are more reliable when files are focused. Prefer smaller, focused files over large ones that do too much.
- Files that change together should live together. Split by responsibility, not by technical layer.
- In existing codebases, follow established patterns. If the codebase uses large files, don't unilaterally restructure - but if a file you're modifying has grown unwieldy, including a split in the plan is reasonable.

This structure informs the task decomposition. Each task should produce self-contained changes that make sense independently.

## Task Granularity

A task is one coherent change that can be verified on its own. Its steps follow test first: write the failing test, run it to see it fail, implement, run it to see it pass. Spell out a step when the executor could get it wrong (a contract, a migration, tenancy, money); do not spell out what any engineer would do unprompted.

## Plan Document Header

Every plan starts with this header:

```markdown
# [Feature Name] Implementation Plan

> **For agentic workers:** implement this plan with `executing-plans`. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** [One sentence describing what this builds]

**Architecture:** [2-3 sentences about approach]

**Tech Stack:** [Key technologies/libraries]

---
```

## Task Structure

````markdown
### Task N: [Component Name]

**Files:**
- Create: `exact/path/to/file.ts`
- Modify: `exact/path/to/existing.ts:123-145`
- Test: `exact/path/to/file.spec.ts`

- [ ] **Step 1: Write the failing test**

```typescript
it('does the specific behavior', () => {
  expect(fn(input)).toBe(expected);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter @iwana/api exec jest src/path/to/file.spec.ts -t "does the specific behavior"`
Expected: FAIL with "fn is not defined"

- [ ] **Step 3: Write minimal implementation**

```typescript
export function fn(input: Input): Output {
  return expected;
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm --filter @iwana/api exec jest src/path/to/file.spec.ts -t "does the specific behavior"`
Expected: PASS
````

## No Placeholders

A step that defers the decision leaves the executor guessing. Avoid:
- "TBD", "TODO", "implement later", "fill in details"
- "Add appropriate error handling" / "add validation" / "handle edge cases"
- "Write tests for the above" (without actual test code)
- "Similar to Task N" (a subagent receives only its own task)
- A step on a contract, a migration, tenancy or money that says what to do without showing the signature, the SQL or the test
- References to types, functions, or methods not defined in any task

## Self-Review

After writing the complete plan, look at the spec with fresh eyes and check the plan against it. This is a checklist you run yourself — not a subagent dispatch.

**1. Spec coverage:** Skim each section/requirement in the spec. Can you point to a task that implements it? List any gaps.

**2. Placeholder scan:** Search your plan for red flags — any of the patterns from the "No Placeholders" section above. Fix them.

**3. Type consistency:** Do the types, method signatures, and property names you used in later tasks match what you defined in earlier tasks? A function called `clearLayers()` in Task 3 but `clearFullLayers()` in Task 7 is a bug.

If you find issues, fix them inline. No need to re-review — just fix and move on. If you find a spec requirement with no task, add the task.

## Execution Handoff

After saving the plan, say where it is (`docs/plans/<filename>.md`) and recommend an execution mode of `executing-plans` with the reason: subagents when the tasks are mostly independent, sequential when they are tightly coupled. The user decides.
