# LAUNCH — TRANSVERSAL · Lenguaje visual único · Ola 6a (retiro mecánico y gate encendido)

**Plan:** `docs/plans/2026-12-08-lenguaje-visual-unico.md` v1.7 · **Encargo:** `docs/prompts/PROMPT-TRANSVERSAL-LENGUAJE-VISUAL-OLA6A-v1.0.md` v1.0 · **Contrato:** v2.39
**Base:** `main` en `d7bc917d` (publicado, CI en verde) · **Gates:** G1-G3 cerrados · G4 cerrado con este encargo
**Bloqueos abiertos:** cambios ajenos en 3 archivos de `apps/api/src/modules/crm/` (fuera del alcance)

| #   | Subagente              | Encargo (bloque)                      | Skills a leer antes de codificar                                  |
| --- | ---------------------- | ------------------------------------- | ----------------------------------------------------------------- |
| 1   | `gate-verifier`        | B0, B9                                | `iwana-test-evidence`                                             |
| 2   | `fe-platform`          | B1, B2, B3, B4, B5 (uno por despacho) | `frontend-dev-guidelines`, `core-components`, `tailwind-patterns` |
| 3   | `sr-qa`                | B6                                    | `testing-patterns`, `e2e-testing-patterns`                        |
| 4   | `test-change-reviewer` | B7                                    | —                                                                 |
| 5   | `ds-owner`             | B8                                    | `iwana-identity-ui-review`                                        |

**De apoyo:** `wcag-audit-patterns` en B4 y B6 (contraste en oscuro); `system-vocabulary-review` si un bloque toca un texto visible.
**En paralelo:** nada. Todo en serie y con pocos workers.
**Cierre:** B9 en verde sin bajar de B0; la lista de rutas pasa por el orquestador y se hace el commit local con el visto bueno del usuario. Los PNG van aparte y no hay push.

---

### Bloque copiar-pegar

> Actúa como sesión principal de la ola 6a del lenguaje visual único, en modo Orquestador AI-EM-ARCH. Lee `AGENTS.md`, el plan, el contrato v2.39 y tu encargo `docs/prompts/PROMPT-TRANSVERSAL-LENGUAJE-VISUAL-OLA6A-v1.0.md`. Despacha los bloques en el orden del encargo, uno a la vez, con la tabla de arriba. Aplica la regla de archivos ajenos y las lecciones. Ante un `[BLOQUEO]`, detente y consulta. Cierra con el informe «Ola 6a» y la lista de rutas para el commit.
