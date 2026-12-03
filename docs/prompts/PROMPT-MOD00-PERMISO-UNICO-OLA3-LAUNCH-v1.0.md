# LAUNCH — MOD00 · Permiso como única autoridad · Ola 3 (inventario, facturación y organización)

**Plan:** `docs/plans/2026-12-01-adr120-permiso-autoridad-unica.md` v1.0 · **Encargo:** `docs/prompts/PROMPT-MOD00-PERMISO-UNICO-OLA3-v1.0.md` v1.0 (bloques y matriz)
**Gates:** G-1, ola 1 en G6 (cerrado) · G-2, revisión de seguridad (cerrado: GO condicionado, SR3-01 a SR3-05 incorporadas; SR3-01 antes de que B4 llegue a G6)
**Bloqueos abiertos:** ninguno

| # | Subagente | Encargo (prompt · bloque) | Skills a leer antes de codificar | Contrato congelado |
| --- | --- | --- | --- | --- |
| 1 | `gate-verifier` | encargo · B0 | `iwana-test-evidence` | — |
| 2 | `sr-backend` | encargo §B1 a §B4, en orden | matriz del encargo | claves congeladas v1.0, D-1 a D-9 y «Revisión» |
| 3 | `fe-platform` | encargo · B5 | `frontend-dev-guidelines`, `system-vocabulary-review`, `testing-patterns` | claves D-1 y D-3 |
| 4 | `test-change-reviewer`, `boundary-reviewer`, `contract-drift-reviewer`, `sec-eng` | encargo · B6 a B9 | `security-auditor` (solo `sec-eng`) | — |
| 5 | `gate-verifier` | encargo · B10 | `iwana-test-evidence` | — |

**Paralelo (desde el 2026-12-03, una sola ola activa y un solo agente de pruebas):**
- 3 empieza cuando 2 cierra B4 (serie: un solo agente con pruebas a la vez).
- Los revisores corren en paralelo.
- Las pruebas, en serie con `--maxWorkers=1`, y la integración en `DB_NAME=iwana_it_g7_ola3`.

**Cierre de ola:** B10 en verde y la foto solo con la diferencia admitida 1 → commit local. Push (lo ordena el usuario) y G6.5 antes de desplegar, porque hay migración 231.

---

### Bloque copiar-pegar

> Actúa como `sr-backend`. Lee `AGENTS.md`, ADR-120 D3, D4 y D7, PRD-MOD00 §4.3.5 y tu encargo `docs/prompts/PROMPT-MOD00-PERMISO-UNICO-OLA3-v1.0.md` §B1 a §B4, en orden.
> Antes de escribir código, lee los `SKILL.md` que la matriz del encargo asigna a cada bloque, en `.agents/skills/<nombre>/SKILL.md`. Confirma que B0 anotó la línea base.
> Consumes las claves congeladas v1.0 y las decisiones D-1 a D-9. Si un techo no cuadra con la tabla de análisis, emite `[BLOQUEO]` y para.
> Alcance: inventario, compras, facturación y organización. Fuera de alcance: otros módulos y la consola de plataforma.
> Cierras cuando la foto conserve `allowed` en las 139 rutas y pasen tus pruebas. Reporta entregables con ruta, conteo real de pruebas y deuda nueva por severidad.
