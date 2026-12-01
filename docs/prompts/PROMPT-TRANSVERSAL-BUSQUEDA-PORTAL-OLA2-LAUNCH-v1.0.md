# LAUNCH — TRANSVERSAL · Búsqueda global del portal, ola 2

**Plan:** `docs/plans/2026-11-30-portal-busqueda-global.md` v1.0 · **Spec:** `docs/specs/2026-11-30-portal-busqueda-global-ux.md` v1.1 · **ADR:** `docs/adrs/ADR-119-Busqueda-Global-del-Portal-sobre-PostgreSQL.md`
**Ola que lanza:** Ola 2 — capa 1, backend · **Gates verificados:** G-A cerrado · G-B cerrado · G-C cerrado
**Bloqueos abiertos:** [BLOQUEO] no lanzar hasta que la ola 1 cierre en G6.

| # | Subagente | Encargo (prompt · fase) | Skills a leer antes de codificar | Contrato congelado |
| --- | --- | --- | --- | --- |
| 1 | `sr-backend` (Opus high) | `PROMPT-TRANSVERSAL-BUSQUEDA-PORTAL-OLA2-v1.0.md` §B4 | `nestjs-expert`, `backend-security-coder`, `openapi-spec-generation` | ADR-119 D8 y §2.1; lo congela B4 |
| 2 | `sr-backend` (Sonnet high) | Mismo prompt §B5 | `nestjs-expert`, `iwana-tenant-migration`, `postgresql` | [BLOQUEO] esquema Zod de `@iwana/shared` congelado por B4, con ruta y versión |
| 3 | `boundary-reviewer` · `contract-drift-reviewer` · `sec-eng` | Mismo prompt §B6-B8 | `security-auditor` (sec-eng) | Diff de B4-B5 |
| 4 | `gate-verifier` | Mismo prompt §B9 | `iwana-test-evidence` | — |

**Secuencia:** 1 → 2 → 3 (tres revisores en paralelo, solo lectura) → 4. 1 y 2 no corren a la vez: 2 consume el contrato de 1.
**Cierre de ola:** `pnpm --filter @iwana/api --filter @iwana/shared --filter @iwana/database test` sin caché (`Cached: 0`) con conteo no menor que la línea base del plan, más lint y typecheck → commit local. Push solo si lleva migración con NOT NULL, CHECK o FK (ADR-107).

---

### Bloque copiar-pegar

> Actúa como `sr-backend`. Lee `AGENTS.md`, el plan `docs/plans/2026-11-30-portal-busqueda-global.md` y tu encargo `docs/prompts/PROMPT-TRANSVERSAL-BUSQUEDA-PORTAL-OLA2-v1.0.md` §B4.
> Antes de escribir código, lee `nestjs-expert`, `backend-security-coder` y `openapi-spec-generation`, y anota la línea base del plan.
> Consumes ADR-119 D1-D10 y §2.1. Si la ola 1 no cerró en G6, no empieces.
> Fuera de alcance: proveedores de B5, portal, Typesense y la consola de plataforma.
> Cierras cuando declares congelado el contrato con ruta y versión y pasen tus pruebas de integración.
