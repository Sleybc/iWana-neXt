# LAUNCH — TRANSVERSAL · Lenguaje visual único · Ola 3 (portal: Mesa de ayuda, CRM e Inicio)

**Plan:** `docs/plans/2026-12-08-lenguaje-visual-unico.md` v1.4 · **Encargo:** `docs/prompts/PROMPT-TRANSVERSAL-LENGUAJE-VISUAL-OLA3-v1.0.md` v1.0 · **Contrato:** v2.34
**Base:** `main` en `486460c1` (olas 0-2 publicadas, CI verde) · **Gates:** G1-G3 cerrados · G4 cerrado con este encargo
**Bloqueos abiertos:** cambios ajenos en `DashboardClient.*` y `portal-ui.tsx` (regla de archivos ajenos; Inicio al final)

| #   | Subagente              | Encargo (bloque)                          | Skills a leer antes de codificar                                  |
| --- | ---------------------- | ----------------------------------------- | ----------------------------------------------------------------- |
| 1   | `gate-verifier`        | B0, B8                                    | `iwana-test-evidence`                                             |
| 2   | `fe-platform`          | B1, B2, B3a, B3b (un bloque por despacho) | `frontend-dev-guidelines`, `core-components`, `tailwind-patterns` |
| 3   | `fe-platform`          | B4                                        | ídem + `iwana-identity-ui-review` (por `ActivityFeed`)            |
| 4   | `sr-qa`                | B5                                        | `testing-patterns`, `e2e-testing-patterns`                        |
| 5   | `test-change-reviewer` | B6                                        | —                                                                 |
| 6   | `ds-owner`             | B7                                        | `iwana-identity-ui-review`                                        |

**En paralelo:** nada. Todo va en serie y con pocos workers.
**Cierre de la ola:** B8 en verde sin bajar de la línea base de B0. Luego, commit local con el visto bueno del usuario, que incluye el registro de G6.5 de `486460c1`; los PNG van aparte. Sin push.

---

### Bloque copiar-pegar

> Actúa como `fe-platform`. Lee `AGENTS.md`, el plan y tu encargo `docs/prompts/PROMPT-TRANSVERSAL-LENGUAJE-VISUAL-OLA3-v1.0.md` §B1.
> Antes de escribir código lee los `SKILL.md` de `frontend-dev-guidelines`, `core-components` y `tailwind-patterns`.
> El contrato `docs/specs/2026-12-08-lenguaje-visual-unico-ds-contrato.md` v2.34 está congelado: si un valor no compila o rompe AA, emite `[BLOQUEO]` y para.
> Alcance: Mesa de ayuda del portal sobre primitives de `@iwana/ui`. Fuera: backend, `portal-ui.tsx` y archivos con cambios ajenos (`git status --short` antes de empezar y antes de cerrar).
> El gate `ui-reuse.baseline.json` solo baja. Cierras con typecheck del portal y las specs tocadas con `pnpm exec jest --maxWorkers=2` en verde.
> Reporta los archivos, el conteo real antes → después por regla y la deuda por severidad.
