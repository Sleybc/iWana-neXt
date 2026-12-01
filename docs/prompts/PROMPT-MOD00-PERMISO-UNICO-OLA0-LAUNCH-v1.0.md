# LAUNCH — MOD00 · Permiso como única autoridad · Ola 0

**Plan:** `docs/plans/2026-12-01-adr120-permiso-autoridad-unica.md` v1.0 · **Definición:** PRD-MOD00 §4.3.5 (v1.8) · ADR-120 v1.1
**Encargo:** `docs/prompts/PROMPT-MOD00-PERMISO-UNICO-OLA0-v1.0.md` v1.0
**Ola que lanza:** Ola 0 — base común, sin retirar techos · **Gates:** G-A cerrado · G-B cerrado (CTO, 2026-12-01, P-5 reconocida)
**Bloqueos abiertos:** ninguno

| # | Subagente | Encargo (prompt · bloque) | Skills a leer antes de codificar | Contrato congelado |
| --- | --- | --- | --- | --- |
| 1 | `gate-verifier` | encargo · B0 (plan, «Línea base») | `iwana-test-evidence` | — |
| 2 | `sr-backend` | encargo §B1 a §B4, en orden | por bloque, según la matriz de dispatch del plan | encargo «Contrato congelado» v1.0 |
| 3 | `fe-platform` | encargo §B5 | `frontend-dev-guidelines`, `system-vocabulary-review`, `testing-patterns` | encargo «Contrato congelado» v1.0 |
| 4 | `test-change-reviewer`, `boundary-reviewer`, `contract-drift-reviewer`, `sec-eng` | plan, bloques B6 a B9 | `security-auditor` (solo `sec-eng`) | — |
| 5 | `gate-verifier` | plan, bloque B10 | `iwana-test-evidence` | — |

**Paralelo:**
- 3 empieza cuando 2 publica el contrato en `@iwana/shared` (B2) y corre junto a B3 y B4.
- Los cuatro revisores de 4 corren en paralelo.
- Las pruebas corren en serie, con `--maxWorkers=2`.

**Cierre de ola:** B10 en verde y foto congelada con solo las cuatro diferencias admitidas → commit local. Push (lo ordena el usuario) y G6.5 antes de la ola 1, porque hay migración con CHECK (ADR-107).

---

### Bloque copiar-pegar

> Actúa como `sr-backend`. Lee `AGENTS.md`, `docs/adrs/ADR-120-Permiso-Unica-Autoridad-de-Acceso-en-el-Tenant.md`, PRD-MOD00 §4.3.5 y tu encargo `docs/prompts/PROMPT-MOD00-PERMISO-UNICO-OLA0-v1.0.md` §B1 a §B4, en orden.
> Antes de escribir código, lee los `SKILL.md` que la matriz de dispatch del plan asigna a cada bloque, en `.agents/skills/<nombre>/SKILL.md`, como documentación. Confirma que B0 anotó la línea base.
> Consumes el contrato congelado v1.0 del encargo: no lo modifiques; si necesitas cambiarlo, emite `[BLOQUEO]` y para.
> Alcance: solo B1 a B4. Fuera de alcance: retirar techos `@Roles`, `allowedRoles` del portal, grupos de campos del suscriptor y la consola de plataforma.
> Cierras cuando la foto congelada solo muestre las cuatro diferencias admitidas y pasen tus pruebas. Reporta entregables con ruta, conteo real de pruebas y deuda nueva por severidad.
