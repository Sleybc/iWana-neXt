# ADR-121: Versionado del sistema iWana neXt

**Versión:** 1.0
**Estado:** Aprobado (CTO, 2026-12-05)
**Fecha:** 2026-12-05
**Autor:** AI-EM-ARCH (modo Architect), con las decisiones del usuario del 2026-12-05
**Aprobador requerido:** CTO
**Módulos:** `packages/shared` · `scripts/` · `apps/api` · `apps/worker` · `apps/portal` · `apps/web`
**Plan:** [2026-12-05-versionado-sistema](../plans/2026-12-05-versionado-sistema.md)

## 1. Contexto

El sistema no lleva un número de versión con significado. Los 10 `package.json` siguen en `0.1.0` desde el scaffold. No hay tags de versión, CHANGELOG ni releases de GitHub, y Swagger dice `1.0` fijo (`apps/api/src/main.ts:133`). Por eso no se puede decir qué entrega está corriendo ni qué cambió entre una entrega y otra.

## 2. Decisión

| # | Decisión |
| --- | --- |
| D1 | SemVer `0.MÓDULO.ENTREGA`, con una sola versión para todo el sistema (API, worker, portal, consola y paquetes). Al cerrar un módulo sube el minor y el patch vuelve a 0 (`0.4.3` → `0.5.0`). Al cerrar una fase, un panel o una corrección publicada sube el patch (`0.4.3` → `0.4.4`). |
| D2 | `1.0.0` es la beta mínima en producción (G7, [ADR-095](ADR-095-Topologia-Productiva-Dominio-TLS-Hosting.md)). Antes de ese hito el major es `0`. |
| D3 | La numeración arranca en `0.1.0` el 2026-12-05. La historia anterior queda en git, sin reconstruir versiones retroactivas. |
| D4 | La fuente única es `packages/shared/src/release/release-notes.json`, con `unreleased` (frases pendientes) y `releases` (de la más reciente a la más antigua). `@iwana/shared` exporta `APP_VERSION` y `RELEASE_NOTES`. Las frases se escriben para el usuario del ISP, en español y en sentence case, y no llevan datos personales ni términos internos (skill `system-vocabulary-review`). |
| D5 | Sube con `pnpm release <minor\|patch\|major>` (`scripts/release.mjs`) al cerrar una fase o un módulo, nunca en cada commit ni de forma automática en CI. El comando exige estar en `main` y que `unreleased` no esté vacío. Mueve las frases a la versión nueva, sincroniza los `package.json`, regenera `CHANGELOG.md` en la raíz, commitea solo esas rutas y crea el tag anotado `vX.Y.Z`. No hace push: el tag sale con `git push --follow-tags` en el tren de [ADR-107](ADR-107-Publicacion-por-Lotes-y-G6.5-Asincrono.md). |
| D6 | `CHANGELOG.md` en la raíz es un archivo generado (excepción a «toda la documentación vive bajo `docs/`», porque es la convención que leen git y GitHub). No se edita a mano. |
| D7 | La versión se muestra en el pie del menú lateral del portal y de la consola, en la página «Novedades» del portal (`/dashboard/novedades`, para cualquier usuario autenticado), en Swagger (que solo se publica fuera de producción) y en el log de arranque de la API y del worker. |
| D8 | El `GET /health` público **no** expone la versión. Su contrato `PublicHealth` v1.0 es mínimo a propósito, y publicar la versión de la aplicación sin autenticación facilita el fingerprinting (OWASP ASVS 4.0 V14.3.3). |
| D9 | Al cerrar un módulo, `github-ops` crea el release de GitHub a partir del tag, con las frases de esa versión. |

## 3. Consecuencias

- Cada cierre de fase o de módulo agrega una tarea: escribir sus frases en `unreleased` y ejecutar `pnpm release`. Queda en la skill `iwana-checkpoint-commit`.
- Todas las aplicaciones comparten una sola versión, aunque una entrega solo toque una de ellas. Es más simple de leer y se publica igual: todo sale junto en `main`.
- Si alguna vez las aplicaciones se despliegan por separado, esta decisión se revisa con un ADR nuevo.

## 4. Alternativas descartadas

- **Decimal `V0.01` / `V0.10`:** se rompe cuando un módulo pasa de 9 entregas y no es SemVer.
- **Versión por fecha (`2026.12.1`):** no distingue un módulo completo de un panel.
- **Changesets o release-please:** agregan una dependencia y versionan por paquete. Aquí hay una sola versión de sistema y un comando de unas pocas líneas basta.
