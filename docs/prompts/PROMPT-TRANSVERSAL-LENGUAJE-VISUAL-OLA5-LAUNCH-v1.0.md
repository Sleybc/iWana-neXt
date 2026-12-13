# LAUNCH — TRANSVERSAL · Lenguaje visual único · Ola 5 (portal: Inventario a auth; consola web)

**Plan:** `docs/plans/2026-12-08-lenguaje-visual-unico.md` v1.6 · **Encargo:** `docs/prompts/PROMPT-TRANSVERSAL-LENGUAJE-VISUAL-OLA5-v1.0.md` v1.0 · **Contrato:** v2.37
**Base:** `main` en `5d0ecdc6` (publicado, CI en verde) · **Gates:** G1-G3 cerrados · G4 cerrado con este encargo
**Bloqueos abiertos:** cambios ajenos en `DashboardClient.*`, `portal-ui.tsx` y 3 archivos de `apps/api/src/modules/crm/` (fuera del alcance de esta ola)

| #   | Subagente              | Encargo (bloque)                                 | Skills a leer antes de codificar                                  |
| --- | ---------------------- | ------------------------------------------------ | ----------------------------------------------------------------- |
| 1   | `gate-verifier`        | B0, B8, B0b, B8b                                 | `iwana-test-evidence`                                             |
| 2   | `prod-ux`              | B1                                               | `system-vocabulary-review`                                        |
| 3   | `fe-platform`          | B2, B3, B4, B9, B10, B11, B12 (uno por despacho) | `frontend-dev-guidelines`, `core-components`, `tailwind-patterns` |
| 4   | `sr-qa`                | B5, B13, B5b                                     | `testing-patterns`, `e2e-testing-patterns`                        |
| 5   | `test-change-reviewer` | B6, B6b                                          | —                                                                 |
| 6   | `ds-owner`             | B7, B7b                                          | `iwana-identity-ui-review`                                        |

**En paralelo:** nada. Todo va en serie y con pocos workers. B1 espera la aprobación del dueño sin frenar 5a.
**Cierre de cada mitad (5a y 5b):** B8 en verde sin bajar de su B0. Después, la lista de rutas pasa por el orquestador y se hace el commit local con el visto bueno del usuario. Los PNG van aparte y no hay push.

---

### Bloque copiar-pegar

> Actúa como sesión principal de la ola 5 del lenguaje visual único, en modo Orquestador AI-EM-ARCH. Lee `AGENTS.md`, el plan, el contrato v2.37 y tu encargo `docs/prompts/PROMPT-TRANSVERSAL-LENGUAJE-VISUAL-OLA5-v1.0.md`. Despacha los bloques en el orden del encargo, uno por vez, con el subagente y las skills de esta tabla. Antes de cada bloque, aplica la regla de archivos ajenos. El contrato está congelado: si un valor no compila o rompe AA, emite `[BLOQUEO]` y avisa al orquestador. Reporta cada cierre de bloque al orquestador que te lanzó.
