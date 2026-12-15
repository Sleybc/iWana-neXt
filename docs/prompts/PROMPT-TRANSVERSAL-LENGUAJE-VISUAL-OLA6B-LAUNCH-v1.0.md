# LAUNCH — TRANSVERSAL · Lenguaje visual único · Ola 6b (primitives, retiro final y Agenda)

**Plan:** `docs/plans/2026-12-08-lenguaje-visual-unico.md` v1.8 · **Encargo:** `docs/prompts/PROMPT-TRANSVERSAL-LENGUAJE-VISUAL-OLA6B-v1.0.md` v1.0 · **Contrato:** v2.40 (v2.41 en B1, la aprueba el dueño)
**Base:** `main` en `bef07f66` (publicado, CI en verde) · **Gates:** G1-G3 cerrados · G4 cerrado con este encargo
**Bloqueos abiertos:** cambios ajenos en 3 archivos de `apps/api/src/modules/crm/` (fuera del alcance)

| #   | Subagente              | Encargo (bloque)                            | Skills a leer antes de codificar                                  |
| --- | ---------------------- | ------------------------------------------- | ----------------------------------------------------------------- |
| 1   | `gate-verifier`        | B0, B9, B0b, B9b                            | `iwana-test-evidence`                                             |
| 2   | `ds-owner`             | B1, B8, B8b                                 | `iwana-identity-ui-review`, `core-components`                     |
| 3   | `fe-platform`          | B2, B3, B4, B5, B10, B11 (uno por despacho) | `frontend-dev-guidelines`, `core-components`, `tailwind-patterns` |
| 4   | `sr-qa`                | B6, B6b                                     | `testing-patterns`, `e2e-testing-patterns`                        |
| 5   | `test-change-reviewer` | B7, B7b                                     | —                                                                 |

**De apoyo:** `wcag-audit-patterns` en B2, B3, B10 y B6 (teclado, foco y contraste); `system-vocabulary-review` en B4 (títulos de `EmptyState`) y en todo texto visible nuevo.
**En paralelo:** nada. Todo en serie y con pocos workers. B1 **espera la aprobación del dueño**; nada se construye antes.
**Cierre de cada tramo (6b1 y 6b2):** B9 en verde sin bajar de su B0; la lista de rutas pasa por el orquestador y se hace el commit local con el visto bueno del usuario; después `pnpm prepush` sobre el commit. Los PNG van aparte.

---

### Bloque copiar-pegar

> Actúa como sesión principal de la ola 6b del lenguaje visual único, en modo Orquestador AI-EM-ARCH. Lee `AGENTS.md`, el plan, el contrato v2.40 y tu encargo `docs/prompts/PROMPT-TRANSVERSAL-LENGUAJE-VISUAL-OLA6B-v1.0.md`. Despacha los bloques en el orden del encargo, uno a la vez, con la tabla de arriba. Tras B1, detente y entrega el borrador v2.41 al orquestador padre para el dueño. Aplica la regla de archivos ajenos y las lecciones. Ante un `[BLOQUEO]`, detente y consulta. Cierra cada tramo con su sección del informe y la lista de rutas para el commit.
