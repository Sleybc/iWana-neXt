# Code Quality Reviewer Prompt Template

Use this template when dispatching a code quality reviewer subagent.

**Purpose:** Verify implementation is well-built (clean, tested, maintainable)

**When a task gets both reviews, dispatch this one after the spec compliance review passes.**

```text
Task tool (general-purpose):
  Use template at requesting-code-review/code-reviewer.md
  (or the repo reviewer that applies, see requesting-code-review)

  WHAT_WAS_IMPLEMENTED: [from implementer's report]
  DESCRIPTION: [task summary]
  PLAN_OR_REQUIREMENTS: Task N from [plan-file]
  DIFF_SCOPE:
    Paths: [the task's files from the implementer's "Files changed", repo-relative, space-separated]
    Range: working tree
```

Nothing is committed per task, so `Range` is always `working tree` here. The format and the commands the reviewer runs are in `requesting-code-review` → «Delimit the diff».

**Code reviewer returns:** Strengths, Issues (Critical/Important/Minor), Assessment
