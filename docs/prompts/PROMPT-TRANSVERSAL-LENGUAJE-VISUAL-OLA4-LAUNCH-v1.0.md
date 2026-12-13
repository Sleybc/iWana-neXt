# LAUNCH — TRANSVERSAL · Lenguaje visual único · Ola 4 (portal: Programación, Operaciones y Red)

**Plan:** `docs/plans/2026-12-08-lenguaje-visual-unico.md` v1.5 · **Encargo:** `docs/prompts/PROMPT-TRANSVERSAL-LENGUAJE-VISUAL-OLA4-v1.0.md` v1.0 · **Contrato:** v2.35
**Base:** `main` en `c5df1ca4` (olas 0-3 en local; ola 3 sin push) · **Gates:** G1-G3 cerrados · G4 cerrado con este encargo
**Bloqueos abiertos:** cambios ajenos en `DashboardClient.*` y `portal-ui.tsx` (fuera del alcance de esta ola)

| #   | Subagente              | Encargo (bloque)                    | Skills a leer antes de codificar                                  |
| --- | ---------------------- | ----------------------------------- | ----------------------------------------------------------------- |
| 1   | `gate-verifier`        | B0, B8                              | `iwana-test-evidence`                                             |
| 2   | `fe-platform`          | B1, B2, B3 (un bloque por despacho) | `frontend-dev-guidelines`, `core-components`, `tailwind-patterns` |
| 3   | `sr-qa`                | B5                                  | `testing-patterns`, `e2e-testing-patterns`                        |
| 4   | `test-change-reviewer` | B6                                  | —                                                                 |
| 5   | `ds-owner`             | B7                                  | `iwana-identity-ui-review`                                        |

**En paralelo:** nada. Todo va en serie y con pocos workers.
**Cierre de la ola:** B8 en verde sin bajar de la línea base de B0. Después, la lista de rutas pasa por el orquestador y se hace el commit local con el visto bueno del usuario. Los PNG van aparte y no hay push.

---

### Bloque copiar-pegar

> Actúa como `fe-platform`. Lee `AGENTS.md`, el plan y tu encargo `docs/prompts/PROMPT-TRANSVERSAL-LENGUAJE-VISUAL-OLA4-v1.0.md` §B1 y «Lecciones de la ola 3».
> Antes de escribir código, lee los `SKILL.md` de `frontend-dev-guidelines`, `core-components` y `tailwind-patterns`.
> El contrato `docs/specs/2026-12-08-lenguaje-visual-unico-ds-contrato.md` v2.35 está congelado. Si un valor no compila o rompe AA, emite `[BLOQUEO]` y para. Si falta una variante, anota `[BLOQUEO-DS]` en la tabla consolidada.
> Alcance: Programación del portal sobre primitives de `@iwana/ui`. Fuera: backend, `portal-ui.tsx` y archivos con cambios ajenos. Ejecuta `git status --short` al empezar y antes de cerrar.
> El gate `ui-reuse.baseline.json` solo baja y U3 no sube. Cierras con typecheck del portal y las specs tocadas con `pnpm exec jest --maxWorkers=2` en verde.
> Reporta los archivos, el conteo real antes → después por regla y la deuda por severidad.
