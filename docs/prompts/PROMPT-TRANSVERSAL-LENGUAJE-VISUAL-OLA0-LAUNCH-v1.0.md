# LAUNCH — TRANSVERSAL · Lenguaje visual único · Ola 0 (base)

**Plan:** `docs/plans/2026-12-08-lenguaje-visual-unico.md` v1.1 · **Encargo:** `docs/prompts/PROMPT-TRANSVERSAL-LENGUAJE-VISUAL-OLA0-v1.0.md` v1.1 · **Contrato:** v2.29
**Base:** el commit de `main` que incluya el contrato v2.29 y la lámina · **Gates:** G1 cerrado · G2 cerrado · G3 lo cierra B1 · G4 cerrado
**Bloqueos abiertos:** ninguno

| # | Subagente | Encargo (prompt · bloque) | Skills a leer antes de codificar | Contrato congelado |
| --- | --- | --- | --- | --- |
| 1 | `gate-verifier` | encargo · B0 | `iwana-test-evidence` | — |
| 2 | `fe-platform` | encargo · B1 | `core-components`, `tailwind-patterns`, `iwana-identity-ui-review` | `docs/specs/2026-12-08-lenguaje-visual-unico-ds-contrato.md` |
| 3 | `sr-qa` | encargo · B2 y B3 | `testing-patterns`, `core-components`, `e2e-testing-patterns` | ídem |
| 4 | `test-change-reviewer` | encargo · B4 | — | — |
| 5 | `ds-owner` | encargo · B5 | `iwana-identity-ui-review` | ídem |
| 6 | `gate-verifier` | encargo · B6 | `iwana-test-evidence` | — |

**Paralelo:** B2 y B3 tras B1 (no comparten archivos); el resto en serie. Pruebas en serie, pocos workers.
**Cierre de ola:** B6 en verde sin bajar la línea base de B0 → commit local, sin push.

---

### Bloque copiar-pegar

> Actúa como `fe-platform`. Lee `AGENTS.md`, el plan `docs/plans/2026-12-08-lenguaje-visual-unico.md` y tu encargo `docs/prompts/PROMPT-TRANSVERSAL-LENGUAJE-VISUAL-OLA0-v1.0.md` §B1.
> Antes de escribir código lee los `SKILL.md` de `core-components`, `tailwind-patterns` e `iwana-identity-ui-review` (en `.agents/skills/<nombre>/SKILL.md`, como documentación).
> Consumes el contrato congelado `docs/specs/2026-12-08-lenguaje-visual-unico-ds-contrato.md`: no lo modifiques; si un valor no compila o rompe AA, emite `[BLOQUEO]` y para.
> Alcance: tokens y primitives existentes de `@iwana/ui`. Fuera de alcance: primitives nuevos, migración de pantallas, backend.
> Cierras cuando compilen y pasen los tests de `@iwana/ui`. Reporta archivos con ruta, conteo real de pruebas y deuda nueva por severidad.
