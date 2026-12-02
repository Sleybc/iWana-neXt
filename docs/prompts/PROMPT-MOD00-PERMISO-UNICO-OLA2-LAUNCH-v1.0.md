# LAUNCH — MOD00 · Permiso como única autoridad · Ola 2 (red, migración y privacidad)

**Plan:** `docs/plans/2026-12-01-adr120-permiso-autoridad-unica.md` v1.0 · **Encargo:** `docs/prompts/PROMPT-MOD00-PERMISO-UNICO-OLA2-v1.0.md` v1.0 (incluye bloques y matriz hasta que pasen al plan)
**Gates:** G-1, ola 1 en G6 (abierto) · G-2, revisión de seguridad (cerrado: GO condicionado, SR2-01 a SR2-08 incorporadas)
**Bloqueos abiertos:** [BLOQUEO] G-1: no lanzar hasta que la ola 1 cierre en G6

| # | Subagente | Encargo (prompt · bloque) | Skills a leer antes de codificar | Contrato congelado |
| --- | --- | --- | --- | --- |
| 1 | `gate-verifier` | encargo · B0 | `iwana-test-evidence` | — |
| 2 | `sr-backend` | encargo §B1, §B2 y §B3, en orden | matriz del encargo | encargo, D-1 a D-6 y «Revisión» (SR2-01 a SR2-08) |
| 3 | `fe-platform` | encargo · B4 | `frontend-dev-guidelines`, `system-vocabulary-review`, `testing-patterns` | claves de D-3 y D-4 |
| 4 | `test-change-reviewer`, `boundary-reviewer`, `contract-drift-reviewer`, `sec-eng` | encargo · B5 a B8 | `security-auditor` (solo `sec-eng`) | — |
| 5 | `gate-verifier` | encargo · B9 | `iwana-test-evidence` | — |

**Paralelo:**
- 3 empieza cuando 2 cierre B2.
- Los revisores corren en paralelo.
- Las pruebas, en serie y con `--maxWorkers=2`.

**Cierre de ola:** B9 en verde y la foto solo con las diferencias admitidas → commit local. Push (lo ordena el usuario) y G6.5 antes de desplegar, porque hay migración 229.

---

### Bloque copiar-pegar

> Actúa como `sr-backend`. Lee `AGENTS.md`, ADR-120 D4 y D7, PRD-MOD00 §4.3.5 y tu encargo `docs/prompts/PROMPT-MOD00-PERMISO-UNICO-OLA2-v1.0.md` §B1 a §B3, en orden.
> Antes de escribir código, lee los `SKILL.md` que la matriz del encargo asigna a cada bloque, en `.agents/skills/<nombre>/SKILL.md`, como documentación. Confirma que B0 anotó la línea base y que la ola 1 está en G6.
> Consumes las decisiones D-1 a D-6 del encargo. Si un servicio de red no autoriza con la fachada, emite `[BLOQUEO]` y para.
> Alcance: red, migración y privacidad. Fuera de alcance: los demás módulos y la consola de plataforma.
> Cierras cuando la foto solo muestre las diferencias admitidas y pasen tus pruebas. Reporta entregables con ruta, conteo real de pruebas y deuda nueva por severidad.
