# LAUNCH — MOD00 · Permiso como única autoridad · Ola 8 (WFM)

**Plan:** `docs/plans/2026-12-01-adr120-permiso-autoridad-unica.md` v1.0 · **Encargo:** `docs/prompts/PROMPT-MOD00-PERMISO-UNICO-OLA8-v1.0.md` v1.1 (lleva bloques y matriz hasta que pasen al plan)
**Base:** `main` `63b94c94` (olas 2 a 7) · **Gates:** G-1, olas 1 a 7 en G6 (cerrado) · G-2, revisión de seguridad (cerrado: GO condicionado, SR8-01 a SR8-12 incorporadas)
**Bloqueos abiertos:** ninguno

| # | Subagente | Encargo (prompt · bloque) | Skills a leer antes de codificar | Contrato congelado |
| --- | --- | --- | --- | --- |
| 1 | `gate-verifier` | encargo · B0 | `iwana-test-evidence` | — |
| 2 | `sr-backend` | encargo §B1, §B2 y §B3, en orden | matriz del encargo | claves congeladas, D-1 a D-7 y «Revisión» (SR8-01 a SR8-12) |
| 3 | `fe-platform` | encargo · B4 | `frontend-dev-guidelines`, `system-vocabulary-review`, `testing-patterns` | claves congeladas, D-4 |
| 4 | `test-change-reviewer`, `boundary-reviewer`, `contract-drift-reviewer`, `sec-eng` | encargo · B5 a B8 | `security-auditor` (solo `sec-eng`) | — |
| 5 | `gate-verifier` | encargo · B9 | `iwana-test-evidence` | — |

**Paralelo:**
- 3 empieza cuando 2 cierre B1.
- Los revisores corren en paralelo.
- Las pruebas, en serie y con `--maxWorkers=1`; integraciones en `iwana_it_g7_ola8`; todo bajo `flock`.

**Cierre de ola:** B9 en verde y la foto solo con las diferencias admitidas → commit local. Push (lo ordena el usuario) y G6.5 antes de desplegar, porque hay migración 236.

---

### Bloque copiar-pegar

> Actúa como `sr-backend`. Lee `AGENTS.md`, ADR-120 D1, D4 y D7, PRD-MOD00 §4.3.5 y tu encargo `docs/prompts/PROMPT-MOD00-PERMISO-UNICO-OLA8-v1.0.md` §B1 a §B3, en orden.
> Antes de escribir código, lee los `SKILL.md` que la matriz del encargo asigna a cada bloque, en `.agents/skills/<nombre>/SKILL.md`, como documentación. Confirma que B0 anotó la línea base.
> Consumes las claves congeladas y D-1 a D-7. Si una decisión por rol no cuadra con ninguna clave, emite `[BLOQUEO]` y para.
> Alcance: `modules/wfm`, `POST /portal/search` (D-8) y sus entradas en los archivos compartidos. Fuera de alcance: tasks, assurance y la consola de plataforma.
> Cierras cuando la foto solo muestre las diferencias admitidas y pasen tus pruebas. Reporta entregables con ruta, conteo real de pruebas y deuda nueva por severidad.
