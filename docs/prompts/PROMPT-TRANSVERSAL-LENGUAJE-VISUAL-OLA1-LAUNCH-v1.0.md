# LAUNCH — TRANSVERSAL · Lenguaje visual único · Ola 1 (primitives faltantes)

**Plan:** `docs/plans/2026-12-08-lenguaje-visual-unico.md` v1.2 · **Encargo:** `docs/prompts/PROMPT-TRANSVERSAL-LENGUAJE-VISUAL-OLA1-v1.0.md` v1.0 · **Contrato:** v2.32
**Base:** árbol de trabajo con la ola 0 (G6 verde) · **Gates:** G1-G3 cerrados · G4 cerrado con este encargo
**Bloqueos abiertos:** `Sparkline` (enmienda de ADR-112, dueño/CTO)

| # | Subagente | Encargo (bloque) | Skills a leer antes de codificar |
| --- | --- | --- | --- |
| 1 | `gate-verifier` | B0, B10 | `iwana-test-evidence` |
| 2 | `fe-platform` | B1-B5 (un bloque por despacho), B6 | `core-components`, `tailwind-patterns`, `iwana-identity-ui-review`; B6 también `frontend-dev-guidelines` |
| 3 | `sr-qa` | B7 | `testing-patterns`, `e2e-testing-patterns` |
| 4 | `test-change-reviewer` | B8 | — |
| 5 | `ds-owner` | B9 | `iwana-identity-ui-review` |

**Paralelo:** ninguno; todo en serie y con pocos workers.
**Cierre de ola:** B10 en verde sin bajar la línea base de B0 → commit local con visto bueno del usuario (PNG aparte), sin push.

---

### Bloque copiar-pegar

> Actúa como `fe-platform`. Lee `AGENTS.md`, el plan y tu encargo `docs/prompts/PROMPT-TRANSVERSAL-LENGUAJE-VISUAL-OLA1-v1.0.md` §B1.
> Antes de escribir código lee los `SKILL.md` de `core-components`, `tailwind-patterns` e `iwana-identity-ui-review`.
> Contrato congelado `docs/specs/2026-12-08-lenguaje-visual-unico-ds-contrato.md`: si un valor no compila o rompe AA, emite `[BLOQUEO]` y para.
> Alcance: primitives nuevos en `packages/ui`, con spec y fila en `core-components`. Fuera: pantallas, `portal-ui.tsx`, backend.
> Cierras con typecheck y `pnpm --filter @iwana/ui exec jest --maxWorkers=2` en verde. Reporta archivos, conteo real y deuda por severidad.
