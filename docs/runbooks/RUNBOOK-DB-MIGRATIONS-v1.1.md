# RUNBOOK — Migraciones de Base de Datos

**Tipo:** Runbook operativo
**Módulo:** TRANSVERSAL — Base de datos / Tenancy
**Versión:** 1.1
**Fecha:** 2026-04-18
**Estado:** Vigente
**Autor:** AI-EM-ARCH
**Referencia:** [ADR-017](../adrs/ADR-017-Provisioning-Schema-BullMQ.md) | [ADR-018](../adrs/ADR-018-Ciclo-Vida-Tenant.md)

---

## Descripción

Este runbook cubre la operación normal de migraciones en `@iwana/db` para los dos flujos vigentes del repositorio:

- Migraciones del schema público via TypeORM.
- Migraciones retroactivas sobre schemas tenant via runner centralizado.

No cubre cambios de modelo nuevos ni generación de migraciones; cubre ejecución, validación y rollback operativo cuando el artefacto ya existe en el repositorio.

---

## 1. Prerrequisitos

- El package `@iwana/db` debe compilar sin errores.
- PostgreSQL y Redis deben estar accesibles según el entorno activo. En desarrollo local, el data source intenta resolver primero `.env.development` y, si faltan variables, cae a `.env`; además, `docker compose` usa `.env` para la infraestructura local.
- No ejecutar migraciones tenant durante incidentes de conectividad inestables.
- Validar primero el estado de la base si hubo fallos previos de provisioning o migraciones parciales.
- **SEC-04 (opt-in):** si el entorno usa least privilege, las migraciones deben correr como `iwana_migrator` (`DB_MIGRATOR_USER`), no como `iwana_app`. En volúmenes ya inicializados con bootstrap `iwana`, **re-aplica** [RUNBOOK-DB-LEAST-PRIVILEGE-v1.0.md](./RUNBOOK-DB-LEAST-PRIVILEGE-v1.0.md) (bloque `$owner$`) antes de migrar; si no, `ALTER TABLE` falla con `must be owner of table …`. Por defecto local histórico (`DB_USER=iwana` bootstrap) no cambia.

Comandos de validación rápida:

```bash
pnpm --filter @iwana/db typecheck
pnpm --filter @iwana/db build
```

### Flujo local vigente

```bash
pnpm dev
```

El flujo raíz recomendado ya levanta la infraestructura Docker y luego ejecuta `pnpm db:migrate:all` desde el host antes de arrancar API, web, portal y worker. **`db:migrate:all` aplica `pnpm db:apply-least-privilege` al final** (SEC-04: grants + ownership tras DDL). Usar los comandos de este runbook cuando necesites diagnosticar, repetir o aisolar el paso de migraciones fuera del arranque normal.

---

## 2. Migraciones del Schema Público

### Ejecutar ambas capas desde la raíz

```bash
pnpm db:migrate:all
```

Este comando:
- compila `@iwana/db`
- ejecuta migraciones públicas
- ejecuta migraciones tenant sobre los schemas activos

### Mostrar migraciones

```bash
pnpm --filter @iwana/db migration:show
```

### Ejecutar migraciones pendientes

```bash
pnpm --filter @iwana/db migration:run
```

### Revertir la última migración pública

```bash
pnpm --filter @iwana/db migration:revert
```

### Cómo funciona

- TypeORM usa `dist/data-source.js`.
- El `DataSource` resuelve migraciones públicas por glob: `dist/migrations/public/*.js`.
- No se deben crear scripts manuales por número de migración para este flujo.

---

## 3. Migraciones Retroactivas sobre Tenants

### Ejecutar migraciones tenant

```bash
pnpm --filter @iwana/db migration:tenant:run
```

### Preflight recomendado

Antes de ejecutar el runner tenant en una ventana productiva:

```sql
SELECT id, slug, schema_name, status
FROM public.tenants
WHERE status = 'ACTIVE'
ORDER BY created_at ASC;
```

Esto define el alcance real del cambio, porque el runner opera sobre todos los tenants activos.

### Cómo funciona

- El CLI operativo vive en `packages/database/src/cli/tenant-migrate.ts`.
- La orquestación tenant vive en `packages/database/src/migrations/tenant/runner.ts`.
- El runner consulta `public.tenants` con `status = 'ACTIVE'` y migra cada `schema_name`.
- Usa `pg_advisory_lock(42, 1001)` para evitar ejecuciones concurrentes del runner.
- Para cada tenant crea un `DataSource` aislado con `search_path` forzado al schema objetivo.
- La lista de migraciones tenant se registra explícitamente en `TENANT_MIGRATIONS` (no descubrimiento por glob).

### Señales esperadas en salida

```text
[MIGRATOR] Global lock acquired
[MIGRATOR] Starting migrations for N tenant(s)
[MIGRATOR] Migrating tenant_xxx
[MIGRATOR] Done tenant_xxx in 123ms
[MIGRATOR] Global lock released
```

### Fallos esperables

| Falla | Indicador | Acción |
| --- | --- | --- |
| Schema inválido | `Schema name invalido` | Revisar datos en `public.tenants`; no forzar ejecución manual. |
| Resultado parcial por tenant | logs `✗ tenant_xxx` y error final | Revisar schema afectado antes de reintentar globalmente. |
| Migración no registrada en runner | no aparece en ejecución pese a existir archivo | Agregar la clase al array `TENANT_MIGRATIONS` en `runner.ts` y rebuild de `@iwana/db`. |
| Constraint en `plan_details_installation_rule_check` durante migración 018 | valor legacy como `FIBER_DROP_THRESHOLD` o `NONE` en `plan_catalog_items` | Mapear valores legacy a dominio MOD06 antes de insertar (`FIBER_DROP_THRESHOLD` -> `ON_DEMAND`, `NONE` -> `NEVER`) y volver a ejecutar `migration:tenant:run`. |

---

## 4. Verificación Posterior

### Verificar migraciones públicas aplicadas

```sql
SELECT *
FROM public.typeorm_migrations
ORDER BY id DESC;
```

### Verificar tenants activos

```sql
SELECT id, slug, schema_name, status
FROM public.tenants
ORDER BY created_at DESC;
```

### Verificar una tabla/columna esperada en tenant

```sql
SELECT column_name
FROM information_schema.columns
WHERE table_schema = 'tenant_<slug>'
  AND table_name = 'users'
ORDER BY ordinal_position;
```

### Integración local de la API contra la base `test`

Las suites `*.postgres.integration.spec.ts` que necesitan un tenant real lo eligen con `E2E_TENANT_SLUG`. CI la fija en `test` (tenant ACTIVE `test` / `tenant_test`, que siembra el paso «Run tenant migrations»). En local, si no se exporta, `@iwana/db` la toma de `.env.development.local`, que apunta a un tenant de `dbiw` inexistente en `test`, y esas suites fallan con «No existe el tenant…». Usar las mismas variables que CI:

```bash
bash scripts/db/realign-local-integration-tenant.sh   # informa; --apply corrige
cd apps/api && DB_NAME=test IWANA_DB_INTEGRATION_AVAILABLE=true \
  E2E_TENANT_SLUG=test pnpm exec jest --config jest.integration.config.js --forceExit
```

El script comprueba que `public.tenants.id` del tenant `test` coincida con el `tenant_id` sembrado en `tenant_test`. Si la fila se recreó con otro id, las suites que leen por `tenant_id` no ven las semillas (p. ej. la plantilla INSTALACION_ESTANDAR v3), y `--apply` devuelve a la fila el id de la siembra sin borrar nada. Si el tenant `test` falta, crearlo como CI (paso «Run tenant migrations» de `ci.yml`), nunca contra `dbiw`. No exportar `IWANA_K2_REENCRYPT_INTEGRATION` en local: su guarda solo acepta bases `iwana_it_g7_*` o el runner de CI.

---

## 5. Criterios de Reintento Seguro

- Reintentar migraciones públicas solo si el fallo fue transitorio y no dejó la DB en estado intermedio no reversible.
- Reintentar migraciones tenant solo después de revisar los schemas fallidos.
- Si una migración tenant usa `IF NOT EXISTS`, el reintento puede ser seguro; si no, revisar el DDL antes de reejecutar.
- No modificar manualmente el runner para apuntar a una sola migración salvo diagnóstico controlado y documentado.

---

## 6. Escalación

| Condición | Acción |
| --- | --- |
| Fallo repetido en migración pública con impacto de disponibilidad | Escalar al CTO y congelar cambios de schema. |
| Fallo tenant en múltiples schemas activos | Escalar como incidente operativo; revisar integridad antes de nuevos reintentos. |
| Propuesta de `synchronize: true` o bypass del runner | Bloquear el cambio; no permitido por política del repo. |

---

## Referencias

- `packages/database/package.json`
- `packages/database/src/data-source.ts`
- `packages/database/src/migrations/public/`
- `packages/database/src/migrations/tenant/runner.ts`
- `packages/database/src/cli/tenant-migrate.ts`
