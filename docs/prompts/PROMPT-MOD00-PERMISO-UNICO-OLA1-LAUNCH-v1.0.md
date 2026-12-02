# LAUNCH — MOD00 · Permiso como única autoridad · Ola 1 (CRM Suscriptores)

**Plan:** `docs/plans/2026-12-01-adr120-permiso-autoridad-unica.md` v1.0, sección «Ola 1» · **Encargo:** `docs/prompts/PROMPT-MOD00-PERMISO-UNICO-OLA1-v1.0.md` v1.0
**Gates:** ola 0 desplegada · S-10 desplegado · P-1 a P-4 decididos (2026-12-02) · G6.5 de `5d370b5b` en verde antes del primer commit
**Bloqueos abiertos:** ninguno

| # | Subagente | Encargo (prompt · bloque) | Skills a leer antes de codificar | Contrato congelado |
| --- | --- | --- | --- | --- |
| 1 | `gate-verifier` | plan · B0 (incluye todas las suites de integración) | `iwana-test-evidence` | — |
| 2 | `sr-backend` | encargo §B1, §B2 y §B3, en orden | según la matriz del plan, sección «Ola 1» | encargo «Claves congeladas» v1.0 |
| 3 | `fe-platform` | encargo §B4 | `frontend-dev-guidelines`, `system-vocabulary-review`, `testing-patterns` | encargo «Claves congeladas» v1.0 |
| 4 | `test-change-reviewer`, `boundary-reviewer`, `contract-drift-reviewer`, `sec-eng` | plan, bloques B5 a B8 | `security-auditor` (solo `sec-eng`) | — |
| 5 | `gate-verifier` | plan · B9 | `iwana-test-evidence` | — |

**Paralelo:**
- 3 empieza cuando 2 cierra B1 y corre junto a B2 y B3.
- Los cuatro revisores corren en paralelo.
- Las pruebas, en serie y con `--maxWorkers=2`.

**Cierre de ola:** B9 en verde y la foto congelada solo con las diferencias admitidas → commit local. Push (lo ordena el usuario) y G6.5 antes de desplegar, porque la migración 228 traduce claves.

---

### Bloque copiar-pegar

> Actúa como `sr-backend`. Lee `AGENTS.md`, ADR-120 D4 y D7, PRD-MOD00 §4.3.5 y tu encargo `docs/prompts/PROMPT-MOD00-PERMISO-UNICO-OLA1-v1.0.md` §B1 a §B3, en orden.
> Antes de escribir código, lee los `SKILL.md` que la matriz del plan (sección «Ola 1») asigna a cada bloque, en `.agents/skills/<nombre>/SKILL.md`, como documentación. Confirma que B0 anotó la línea base.
> Consumes las claves congeladas v1.0 del encargo. Si un techo no cuadra, emite `[BLOQUEO]` y para.
> Alcance: solo el módulo de suscriptores. Fuera de alcance: los techos de contratos, expedientes y facturación, y lo que incrustan OT, visitas y tickets.
> Cierras cuando la foto solo muestre las diferencias admitidas del plan y pasen tus pruebas. Reporta entregables con ruta, conteo real de pruebas y deuda nueva por severidad.
