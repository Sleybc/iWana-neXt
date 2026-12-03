# LAUNCH — MOD00 · Permiso como única autoridad · Ola 5 (resto de CRM)

**Plan:** `docs/plans/2026-12-01-adr120-permiso-autoridad-unica.md` v1.0, sección «Ola 5» · **Encargo:** `docs/prompts/PROMPT-MOD00-PERMISO-UNICO-OLA5-v1.0.md` v1.0
**Gates:** G-1, ola 1 en G6 (cerrado) · G-2, revisión de seguridad (cerrado: GO condicionado, SR5-01 a SR5-11 incorporadas) · G-3, base `iwana_it_g7_ola5`
**Bloqueos abiertos:** ninguno. P5-5 decidido: PARTNER pierde las 5 rutas (diferencia admitida 5)

| # | Subagente | Encargo (prompt · bloque) | Skills a leer antes de codificar | Contrato congelado |
| --- | --- | --- | --- | --- |
| 1 | `gate-verifier` | encargo · B0 | `iwana-test-evidence` | — |
| 2 | `sr-backend` | encargo · B1, B2 y B3, en orden | matriz del encargo | claves congeladas v1.0, D-1 a D-7 y «Revisión» |
| 3 | `fe-platform` | encargo · B4 | `frontend-dev-guidelines`, `system-vocabulary-review`, `testing-patterns` | claves congeladas v1.0 |
| 4 | `test-change-reviewer`, `boundary-reviewer`, `contract-drift-reviewer`, `sec-eng` | encargo · B5 a B8 | `security-auditor` (solo `sec-eng`) | — |
| 5 | `gate-verifier` | encargo · B9 | `iwana-test-evidence` | — |

**Paralelo:**
- 3 empieza cuando 2 cierre B1.
- Los revisores corren uno tras otro (una sola sesión activa).
- Las pruebas, en serie con `--maxWorkers=1`; integración siempre con `DB_NAME=iwana_it_g7_ola5`.

**Cierre de ola:** B9 en verde y la foto sin diferencias fuera de las admitidas → commit local. Push (lo ordena el usuario) y G6.5 antes de desplegar, porque hay migración 233.

---

### Bloque copiar-pegar

> Actúa como `sr-backend`. Lee `AGENTS.md`, ADR-120 D4 y D7, PRD-MOD00 §4.3.5 y tu encargo `docs/prompts/PROMPT-MOD00-PERMISO-UNICO-OLA5-v1.0.md` (bloques B1 a B3 y «Revisión»).
> Antes de escribir código, lee los `SKILL.md` que la matriz del encargo asigna a cada bloque, en `.agents/skills/<nombre>/SKILL.md`, como documentación. Confirma que B0 anotó la línea base.
> Consumes las claves congeladas v1.0 y las condiciones de «Revisión». Si un techo no cuadra o la foto cambia fuera de lo admitido, emite `[BLOQUEO]` y para.
> Alcance: contratos, expedientes, cotizaciones, habeas data, atribución, responsabilidad y ciclos de facturación de CRM. Fuera de alcance: suscriptores (ola 1), OT y tickets (ola 4), búsqueda global (ola 7) y la consola de plataforma.
> Cierras cuando la foto no tenga diferencias fuera de las admitidas y pasen tus pruebas. Reporta entregables con ruta, conteo real de pruebas y deuda nueva por severidad.
