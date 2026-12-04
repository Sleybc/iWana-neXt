# LAUNCH — MOD00 · Permiso como única autoridad · Ola 6 (comercial e impuestos)

**Plan:** `docs/plans/2026-12-01-adr120-permiso-autoridad-unica.md` v1.0 · **Encargo:** `docs/prompts/PROMPT-MOD00-PERMISO-UNICO-OLA6-v1.0.md` v1.0 (lleva bloques y matriz hasta que pasen al plan)
**Gates:** G-1, ola 1 en G6 (cerrado, `c65764c1`) · G-2, revisión de seguridad (cerrado: GO condicionado, SR6-01 a SR6-03 incorporadas)
**Bloqueos abiertos:** ninguno

| # | Subagente | Encargo (prompt · bloque) | Skills a leer antes de codificar | Contrato congelado |
| --- | --- | --- | --- | --- |
| 1 | `gate-verifier` | encargo · B0 | `iwana-test-evidence` | — |
| 2 | `sr-backend` | encargo §B1 a §B3, en orden | matriz del encargo | claves congeladas, D-1 a D-4 y «Revisión» |
| 3 | `fe-platform` | encargo · B4 | `frontend-dev-guidelines`, `system-vocabulary-review`, `testing-patterns` | claves congeladas y D-5 |
| 4 | `test-change-reviewer`, `boundary-reviewer`, `contract-drift-reviewer`, `sec-eng` | encargo · B5 a B8 | `security-auditor` (solo `sec-eng`) | — |
| 5 | `gate-verifier` | encargo · B9 | `iwana-test-evidence` | — |

**Paralelo:**
- 3 empieza cuando 2 cierre B1.
- Los revisores corren en paralelo.
- Las pruebas corren en serie, con `--maxWorkers=1`, y las de integración en `DB_NAME=iwana_it_g7_ola6`.

**Cierre de ola:** B9 en verde y la foto solo con las diferencias admitidas → commit local. Antes de desplegar hacen falta el push, que ordena el usuario, y G6.5, porque hay migración 234.

---

### Bloque copiar-pegar

> Actúa como `sr-backend`. Lee `AGENTS.md`, ADR-120 D4 y D7, PRD-MOD00 §4.3.5 y tu encargo `docs/prompts/PROMPT-MOD00-PERMISO-UNICO-OLA6-v1.0.md` §B1 a §B3, en orden.
> Antes de escribir código, lee los `SKILL.md` que la matriz del encargo asigna a cada bloque, en `.agents/skills/<nombre>/SKILL.md`, como documentación. Confirma que B0 anotó la línea base.
> Consumes las claves congeladas y D-1 a D-4. Si una ruta cambia su `allowed` en la foto, emite `[BLOQUEO]` y para.
> Alcance: `commercial` y `taxation`. Fuera de alcance: los demás módulos, la consola de plataforma y los gestores tributarios del portal.
> Cierras cuando la foto solo muestre las diferencias admitidas y pasen tus pruebas. Reporta entregables con ruta, conteo real de pruebas y deuda nueva por severidad.
