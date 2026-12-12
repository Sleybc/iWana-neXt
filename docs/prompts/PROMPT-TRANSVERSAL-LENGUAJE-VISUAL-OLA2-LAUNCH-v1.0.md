# LAUNCH — TRANSVERSAL · Lenguaje visual único · Ola 2 (shell)

**Plan:** `docs/plans/2026-12-08-lenguaje-visual-unico.md` v1.3 · **Encargo:** `docs/prompts/PROMPT-TRANSVERSAL-LENGUAJE-VISUAL-OLA2-v1.0.md` v1.0 · **Contrato:** v2.34
**Base:** `main` en `8efd6785` (olas 0 y 1 publicadas) · **Gates:** G1-G3 cerrados · G4 cerrado con este encargo
**Bloqueos abiertos:** nombres del menú de la consola (riesgo 233, dueño); backend de la búsqueda de la consola (riesgo 259, fuera de la ola)

| # | Subagente | Encargo (bloque) | Skills a leer antes de codificar |
| --- | --- | --- | --- |
| 1 | `gate-verifier` | B0, B10 | `iwana-test-evidence` |
| 2 | `fe-platform` | B1-B4 (un bloque por despacho) | `core-components`, `tailwind-patterns`, `iwana-identity-ui-review`; B4 también `frontend-security-coder` |
| 3 | `fe-platform` | B5, B6 | `frontend-dev-guidelines`, `core-components`, `frontend-security-coder` |
| 4 | `sr-qa` | B7 | `testing-patterns`, `e2e-testing-patterns` |
| 5 | `test-change-reviewer` | B8 | — |
| 6 | `ds-owner` | B9 | `iwana-identity-ui-review` |

**Paralelo:** ninguno; todo en serie y con pocos workers.
**Cierre de ola:** B10 en verde sin bajar la línea base de B0 → commit local con visto bueno del usuario (PNG aparte), sin push.

---

### Bloque copiar-pegar

> Actúa como `fe-platform`. Lee `AGENTS.md`, el plan y tu encargo `docs/prompts/PROMPT-TRANSVERSAL-LENGUAJE-VISUAL-OLA2-v1.0.md` §B1.
> Antes de escribir código lee los `SKILL.md` de `core-components`, `tailwind-patterns` e `iwana-identity-ui-review`.
> Contrato congelado `docs/specs/2026-12-08-lenguaje-visual-unico-ds-contrato.md` v2.34: si un valor no compila o rompe AA, emite `[BLOQUEO]` y para.
> Alcance: primitives del shell en `packages/ui`, con spec y fila en `core-components`. Fuera: pantallas, `portal-ui.tsx`, backend.
> Toda capa nueva pasa por `lib/layer-stack.ts` con prueba de foco de retorno con dos capas abiertas.
> Cierras con typecheck y `pnpm exec jest --maxWorkers=2` en `packages/ui` en verde. Reporta archivos, conteo real y deuda por severidad.
