# PROMPT — TRANSVERSAL · Búsqueda global del portal, ola 2 (backend)

**Versión:** 1.0 · **Fecha:** 2026-11-30 · **Generado por:** AI-EM-ARCH
**Launcher:** [PROMPT-TRANSVERSAL-BUSQUEDA-PORTAL-OLA2-LAUNCH-v1.0](PROMPT-TRANSVERSAL-BUSQUEDA-PORTAL-OLA2-LAUNCH-v1.0.md) · **Plan:** [2026-11-30-portal-busqueda-global](../plans/2026-11-30-portal-busqueda-global.md)

## Entradas

- Decisión: [ADR-119](../adrs/ADR-119-Busqueda-Global-del-Portal-sobre-PostgreSQL.md) D1-D10 y §2.1 (Aprobado). Es el contrato de esta ola; no se reinterpreta.
- UX: [spec v1.1](../specs/2026-11-30-portal-busqueda-global-ux.md) §9 (datos que la UI necesita) y CA-16 a CA-30, CA-45 a CA-47.
- Arquitectura: [HLD-TRANSVERSAL-BUSQUEDA-GLOBAL](../hlds/HLD-TRANSVERSAL-BUSQUEDA-GLOBAL-v1.0.md) §13. Proyección de PII: [ADR-067](../adrs/ADR-067-Proyeccion-PII-Listados-Operativos.md).
- Patrón de referencia: búsqueda de suscriptores (`apps/api/src/modules/crm/subscribers/subscribers.service.ts`, `escapeLikePattern`, HMAC, `excludeBlocked`).

## §B4 — Núcleo y proveedores de `crm` y `users`

1. Línea base de `@iwana/api` y `@iwana/shared` en el plan antes de tocar código.
2. Contrato Zod `.strict()` en `@iwana/shared`: petición `{ q, limit ≤ 10 }`, respuesta por grupos con estado (`ok`, `error`, `timeout`), `exactMatch`, ítems por tipo según §2.1 y la respuesta 429 (ventana y segundos restantes). Se publica en OpenAPI.
3. Puerto `PortalSearchProvider` con roles y permiso obligatorios; sin ellos el proveedor no se registra.
4. `POST /api/v1/portal/search` según D1: solo `type === 'tenant'`, `@HttpCode(200)`, `@SkipAudit()`, cubeta `portal-search` (30/min y 120/hora con identificadores personales).
5. Orquestador: clasifica y normaliza (D4), corre proveedores en paralelo con `SET LOCAL statement_timeout` por transacción (D7), calcula `exactMatch` y conteos solo sobre lo servido, audita según D9.
6. Proveedores de `crm` (suscriptores, contratos, oportunidades) y `users`, cada uno dentro de su módulo.
7. Tabla proveedor → roles y permiso copiada de cada controlador canónico, en el informe de la fase, con una prueba que compare cada proveedor con esos decoradores.
8. Declarar congelado el contrato con ruta y versión antes de abrir B5.

## §B5 — Proveedores restantes

`assurance` (número de ticket, CUN), `tasks` (número de orden de ejecución), `billing` (número de factura), `inventory` (serial y MAC normalizados). IP fuera de la fase 1 (ADR-119 §2). Amplía el contrato de forma aditiva a la versión 2 con los ítems de estos cuatro tipos. Exclusión de titulares bloqueados y anonimizados en el SQL en todo proveedor ligado a una parte (D5). Migración tenant reversible solo si falta índice o `unaccent`.

## §B6-B9 — Revisión y gates

Según el plan: `boundary-reviewer`, `contract-drift-reviewer` y `sec-eng` en paralelo sobre el diff de B4-B5; después `gate-verifier`.

## Pruebas obligatorias (integración contra Postgres)

| Caso | Bloque |
| --- | --- |
| Token de plataforma → 403 | B4 |
| TECHNICIAN y AUDITOR no reciben grupo de suscriptores | B4 |
| Titular bloqueado o anonimizado ausente de resultados y conteos sin `canSeeBlocked` | B4, B5 |
| Ninguna respuesta con `email`, `phone`, `documentNumber` ni `address`; documento enmascarado | B4 |
| Un proveedor que vence devuelve `timeout` y los demás grupos llegan | B4 |
| Término con `%` o `_` no actúa como comodín | B4, B5 |
| Identificador exacto único → `exactMatch`; un carácter distinto → sin coincidencia | B4, B5 |
| Auditoría sin término, hash ni longitud | B4 |
| Límite superado → 429 sin el término | B4 |

## Restricciones

pnpm; pruebas en serie y con pocos workers. Sin `any`, sin PII en logs ni en fixtures. Sin acceso a tablas de otro módulo. No tocar el portal, Typesense ni la consola de plataforma.

## Stop

Detenerse y escalar a AI-EM-ARCH si un proveedor no tiene listado canónico del que copiar roles y permiso, o si cumplir D7 exige salir de la transacción del módulo.

## Salida

Gates de merge de `@iwana/api`, `@iwana/shared` y `@iwana/database` en verde con conteo no menor que la línea base, migraciones reversibles, revisiones B6-B8 sin hallazgos abiertos, y la sección de la ola 2 en `docs/informes/INFORME-TRANSVERSAL-BUSQUEDA-PORTAL-v1.0.md`.
