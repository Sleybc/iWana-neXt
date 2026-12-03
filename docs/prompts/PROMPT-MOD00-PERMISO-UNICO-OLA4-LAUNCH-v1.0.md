# LAUNCH — MOD00 · Permiso como única autoridad · Ola 4 (tasks y assurance)

**Plan:** `docs/plans/2026-12-01-adr120-permiso-autoridad-unica.md` v1.0 · **Encargo:** `docs/prompts/PROMPT-MOD00-PERMISO-UNICO-OLA4-v1.0.md` v1.0 (lleva bloques y matriz hasta que B9 los pase al plan)
**Gates:** G-1, ola 1 en G6 (cerrado, `c65764c1`) · G-2, revisión de seguridad del encargo (cerrado: GO condicionado, SR4-01 a SR4-07 incorporadas) · G-3, ola 2 en `main` (`7e6dc9ea`, resuelto)
**Bloqueos abiertos:** ninguno. Al empezar el turno se rebasa sobre `main`, antes de B0

| # | Subagente | Encargo (prompt · bloque) | Skills a leer antes de codificar | Contrato congelado |
| --- | --- | --- | --- | --- |
| 1 | `gate-verifier` | encargo · B0 | `iwana-test-evidence` | — |
| 2 | `sr-backend` | encargo §B1, §B2 y §B3, en orden | matriz del encargo | claves congeladas, D-1 a D-10 y «Revisión» |
| 3 | `fe-platform` | encargo · §B4 | `frontend-dev-guidelines`, `system-vocabulary-review`, `testing-patterns` | claves congeladas |
| 4 | `test-change-reviewer`, `boundary-reviewer`, `contract-drift-reviewer`, `sec-eng`, `regulatory-reviewer` | encargo · B5 a B8 | `security-auditor` (solo `sec-eng`) | — |
| 5 | `gate-verifier` | encargo · B9 | `iwana-test-evidence` | — |

**Paralelo y orden:**
- 3 empieza cuando 2 cierra B1.
- Los revisores corren en paralelo.
- Las pruebas corren en serie, con `--maxWorkers=1`. Las integraciones usan `DB_NAME=iwana_it_ola4`.

**Cierre de ola:** B9 en verde y la foto solo con las diferencias admitidas → commit local en la rama de la ola. El push lo ordena el usuario. G6.5 antes de desplegar, porque hay migración 232.

---

### Bloque copiar-pegar

> Actúa como `sr-backend`. Lee `AGENTS.md`, ADR-120 D4, D7 y D8, PRD-MOD00 §4.3.5 y tu encargo `docs/prompts/PROMPT-MOD00-PERMISO-UNICO-OLA4-v1.0.md` §B1 a §B3, en orden.
> Antes de escribir código, lee los `SKILL.md` que la matriz del encargo asigna a cada bloque, en `.agents/skills/<nombre>/SKILL.md`. Confirma que B0 anotó la línea base y que la rama está rebasada sobre la ola 2 (G-3).
> Consumes las claves congeladas y las decisiones D-1 a D-10. Si un techo o un alcance no cuadra, emite `[BLOQUEO]` y para.
> Alcance: tasks y assurance. Fuera de alcance: los demás módulos y la consola de plataforma.
> Cierras cuando la foto solo muestre las diferencias admitidas y pasen tus pruebas. Reporta entregables con ruta, conteo real de pruebas y deuda nueva por severidad.
