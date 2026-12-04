# LAUNCH — MOD00 · Permiso como única autoridad · Ola 7 (gobierno y transversales)

**Plan:** `docs/plans/2026-12-01-adr120-permiso-autoridad-unica.md` v1.0 · **Encargo:** `docs/prompts/PROMPT-MOD00-PERMISO-UNICO-OLA7-v1.0.md` v1.0 (lleva los bloques y la matriz hasta que pasen al plan)
**Gates:** G-1, ola 1 en G6 (cerrado) · G-2, revisión de `sec-eng` (cerrado: GO condicionado, SR7-01 a SR7-13 incorporadas) · G-3, P-5 (cerrado: opción A, 2026-12-03)
**Bloqueos abiertos:** ninguno de diseño; la ejecución espera el turno de la cola de olas (3 → 8)

| # | Subagente | Encargo (prompt · bloque) | Skills a leer antes de codificar | Contrato congelado |
| --- | --- | --- | --- | --- |
| 1 | `gate-verifier` | encargo · B0 (base `iwana_it_g7_ola7`) | `iwana-test-evidence` | — |
| 2 | `sr-backend` | encargo §B1, §B2, §B3 y §B4, en orden | matriz del encargo | claves congeladas v1.0, D-1 a D-8 |
| 3 | `fe-platform` | encargo · B5 | `frontend-dev-guidelines`, `system-vocabulary-review`, `testing-patterns` | claves congeladas v1.0, D-9 y D-10 |
| 4 | `test-change-reviewer`, `boundary-reviewer`, `contract-drift-reviewer`, `sec-eng` | encargo · B6 a B8 | `security-auditor` (solo `sec-eng`) | — |
| 5 | `gate-verifier` | encargo · B9 | `iwana-test-evidence` | — |

**Paralelo:**
- 3 empieza cuando 2 cierre B1. D-10 espera a B3.
- Los revisores corren en paralelo.
- Las pruebas, en serie y con `--maxWorkers=1`.

**Cierre de ola:** B9 en verde y la foto solo con las diferencias admitidas → commit local. El push lo ordena el usuario, y hace falta G6.5 antes de desplegar, porque hay migración 235.

---

### Bloque copiar-pegar

> Actúa como `sr-backend`. Lee `AGENTS.md`, ADR-120 D1, D3 y D7, PRD-MOD00 §4.3.5 (P-5) y tu encargo `docs/prompts/PROMPT-MOD00-PERMISO-UNICO-OLA7-v1.0.md` §B1 a §B4, en orden.
> Antes de escribir código, lee los `SKILL.md` que la matriz del encargo asigna a cada bloque, en `.agents/skills/<nombre>/SKILL.md`. Confirma que B0 anotó la línea base en `iwana_it_g7_ola7`.
> Consumes las claves congeladas v1.0, las decisiones D-1 a D-8 y las condiciones SR7-01 a SR7-13. Si un techo no cuadra, emite `[BLOQUEO]` y para.
> Alcance: users, access-control, configuration, búsqueda (solo el grupo de usuarios), audit, media, tenant y parties. Fuera de alcance: los techos de otros módulos y H-5.
> Cierras cuando la foto solo muestre las diferencias admitidas y pasen tus pruebas. Reporta los entregables con ruta, el conteo real de pruebas y la deuda nueva por severidad.
