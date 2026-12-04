# RUNBOOK — Provisioning de Tenant

**Tipo:** Runbook operativo
**Módulo:** MOD01 — Auth + Tenant + Audit
**Versión:** 1.0
**Fecha:** 2026-03-15
**Estado:** Vigente (contrastado con el processor y el controller el 2026-11-29)
**Autor:** AI-EM-ARCH
**Referencia:** [ADR-017](../adrs/ADR-017-Provisioning-Schema-BullMQ.md) | [ADR-018](../adrs/ADR-018-Ciclo-Vida-Tenant.md)

---

## Descripción del Proceso

Cuando se crea un tenant via `POST /api/v1/tenants`, el API responde HTTP 201 con el tenant en estado `PROVISIONING`. El worker `@iwana/worker` consume el job de la cola `tenant-provisioning` (BullMQ sobre Redis), crea el schema del tenant, ejecuta las migraciones tenant (rol migrator), **otorga privilegios SEC-04 al rol app** (`GRANT USAGE` + DML; endurece `audit_logs`), realiza el seed del ADMIN inicial (rol app) y actualiza el estado a `ACTIVE`.

Orden obligatorio: `CREATE SCHEMA` → migraciones (migrator) → **GRANT** → seed (app). Un fallo de GRANT aborta el provisioning (no se siembra a ciegas). Ver [RUNBOOK-DB-LEAST-PRIVILEGE-v1.0.md](./RUNBOOK-DB-LEAST-PRIVILEGE-v1.0.md).

Este runbook cubre los procedimientos operativos cuando el proceso falla o queda en estado inconsistente.

---

## 1. Diagnóstico de PROVISIONING_FAILED

### URLs operativas por ambiente

- Desarrollo local: `http://localhost:3000/api/v1`
- Otros ambientes: definir `API_BASE_URL` con la URL pública correspondiente antes de ejecutar los `curl`

### Síntoma
El tenant aparece con `status: PROVISIONING_FAILED` en `GET /api/v1/tenants/:id`.

### Causas comunes

| Causa | Indicador en logs |
|-------|------------------|
| PostgreSQL no disponible al momento del job | `Error: connect ECONNREFUSED` o `getaddrinfo ENOTFOUND` |
| `schemaName` con formato inválido | `UnrecoverableError: schemaName "<schema>" no pasa la validacion de seguridad. Job abortado.` — no genera reintentos |
| Tenant no encontrado en DB al consumir el job | `UnrecoverableError: Tenant <tenantId> no encontrado en public.tenants.` — no genera reintentos |
| DDL parcialmente ejecutado (schema corrupto) | `Error: relation "users" already exists` o similar en el template SQL |
| Gap SEC-04: app sin `USAGE` en schema nuevo (corregido: el processor otorga los privilegios antes del seed) | Solo en versiones anteriores al fix: `relation "users" does not exist` en `TenantSeedService` tras migraciones OK |
| Fallo al otorgar privilegios app post-DDL | `rol app … ausente` / error en `grantTenantSchemaAppPrivileges` |
| Timeout de conexión PostgreSQL | `Error: Connection terminated unexpectedly` |
| Redis no disponible (imposible ACK al worker) | Job queda en `active` sin mover a `completed` o `failed` |

### Localizar el error en logs del worker

```bash
# Flujo recomendado: pnpm dev levanta infraestructura, API y worker.
pnpm dev

# Diagnostico aislado: en una terminal levantar solo la infraestructura Docker:
docker compose --env-file .env -f docker-compose.yml -f docker-compose.dev.yml up -d postgres redis pgbouncer minio typesense nginx

# Adminer es opcional y solo se publica en loopback:
docker compose --profile development --profile adminer --env-file .env -f docker-compose.yml -f docker-compose.dev.yml up -d adminer

# Luego ejecutar el worker en otra terminal y observar su salida:
pnpm --filter @iwana/worker dev

# Filtrar errores relacionados con provisioning en ejecucion aislada
pnpm --filter @iwana/worker dev 2>&1 | grep -i "provisioning\|failed\|error"

# Buscar un tenantId especifico en la salida del worker
pnpm --filter @iwana/worker dev 2>&1 | grep "<tenantId>"
```

### Verificar el estado del tenant via API

```bash
# Requiere token de SYSTEM_ADMIN
export API_BASE_URL="${API_BASE_URL:-http://localhost:3000/api/v1}"

curl -X GET "$API_BASE_URL/tenants/<tenantId>" \
  -H "Authorization: Bearer <access_token>"

# Verificar el campo status en la respuesta
# Esperado en fallo: "status": "PROVISIONING_FAILED"
```

---

## 2. Inspección del Job BullMQ

BullMQ no expone una CLI oficial. Los jobs se inspeccionan via Redis CLI o via los logs del worker.

### Via Redis CLI

```bash
# Conectarse al contenedor Redis
docker compose --env-file .env -f docker-compose.yml exec redis redis-cli

# Listar todas las claves relacionadas con la cola tenant-provisioning
KEYS "bull:tenant-provisioning:*"

# Ver los jobs en estado "failed"
ZREVRANGE "bull:tenant-provisioning:failed" 0 -1

# Ver los jobs en estado "completed"
ZREVRANGE "bull:tenant-provisioning:completed" 0 -1

# Ver detalle de un job específico (reemplazar <jobId>)
HGETALL "bull:tenant-provisioning:<jobId>"
```

Los campos relevantes del job son:
- `data`: payload del job (contiene `tenantId` y `schemaName`)
- `failedReason`: mensaje del último error
- `attemptsMade`: número de intentos realizados
- `stacktrace`: stacktrace del último error

### Via logs del worker con BullMQ events

El worker registra en consola los eventos `completed`, `failed` y `error` de BullMQ. Buscar en los logs:

```
[provisioning] <mensaje>   (prefijo real del processor; los fallos marcan el tenant como PROVISIONING_FAILED)
```

---

## 3. Reintento de Provisioning

### Cuándo usarlo

- El tenant está en estado `PROVISIONING_FAILED` o `PROVISIONING` (job atascado). Si el estado no es reintentable o ya hay un job en curso, el endpoint responde `409` (`TENANT_NOT_RETRYABLE` o `TENANT_PROVISIONING_IN_PROGRESS`).
- Los logs del worker muestran un error transitorio (PostgreSQL temporalmente no disponible, timeout de red, etc.).
- Se ha verificado que el error no era estructural (schema name inválido, tenant inexistente).

### Cuándo NO usarlo sin limpieza previa

- Si el error en los logs es `relation "users" already exists` u otro error que indica que el DDL se ejecutó parcialmente. En ese caso, proceder primero a la **sección 5 (Reparación Manual)** antes de reintentar.

### Comando

```bash
# Requiere token de SYSTEM_ADMIN
export API_BASE_URL="${API_BASE_URL:-http://localhost:3000/api/v1}"

curl -X PATCH "$API_BASE_URL/tenants/<tenantId>/retry-provisioning" \
  -H "Authorization: Bearer <access_token>" \
  -H "Content-Type: application/json"
```

Respuesta esperada:
```json
{
  "data": {
    "id": "<tenantId>",
    "status": "PROVISIONING",
    "slug": "<slug>",
    ...
  }
}
```

El endpoint actualiza el estado del tenant de `PROVISIONING_FAILED` a `PROVISIONING` y encola un nuevo job en BullMQ. El worker lo procesará según su disponibilidad.

### Verificar que el reintento progresó

```bash
# Sondear el estado cada 30 segundos hasta que cambie a ACTIVE o PROVISIONING_FAILED
watch -n 30 'curl -s -H "Authorization: Bearer <token>" \
  "${API_BASE_URL:-http://localhost:3000/api/v1}/tenants/<tenantId>" | jq .status'
```

---

## 4. Verificación del Schema en PostgreSQL

### Conectarse a PostgreSQL

```bash
# Via Docker Compose (entorno dev)
docker compose --env-file .env -f docker-compose.yml exec postgres psql \
  -U $DB_USER -d $DB_NAME

# Via psql directo (si tiene acceso al host)
psql -h $DB_HOST -p $DB_PORT -U $DB_USER -d $DB_NAME
```

### Verificar que el schema existe

```sql
-- Listar todos los schemas del tenant (formato: tenant_<slug>)
SELECT schema_name
FROM information_schema.schemata
WHERE schema_name LIKE 'tenant_%'
ORDER BY schema_name;

-- Verificar un schema específico
SELECT schema_name
FROM information_schema.schemata
WHERE schema_name = 'tenant_<slug>';
```

### Verificar que las tablas del schema existen

```sql
-- Listar las tablas del schema del tenant
SELECT table_name
FROM information_schema.tables
WHERE table_schema = 'tenant_<slug>'
ORDER BY table_name;
```

El schema debe contener al menos estas tablas core:
- `users`
- `refresh_tokens`
- `audit_logs`

Tambien es esperable ver `typeorm_migrations` y tablas adicionales de los modulos ya migrados, por ejemplo catálogos comerciales, parties, taxation, WFM y assurance. Si faltan las tablas core o `typeorm_migrations`, tratar el schema como incompleto.

### Verificar que el ADMIN inicial fue creado

```sql
-- Cambiar search_path al schema del tenant
SET search_path TO tenant_<slug>;

-- Verificar usuario ADMIN
SELECT id, email, role, password_reset_required, created_at
FROM users
WHERE role = 'ADMIN'
LIMIT 5;

-- Restaurar search_path
RESET search_path;
```

### Si el tenant quedó `ACTIVE` pero el ADMIN no recibió credenciales iniciales

El seed inicial crea el ADMIN con una contraseña que nadie conoce y `passwordResetRequired=true`. La credencial se emite con la recuperación del administrador (ADR-120 D-7.4, P-5 opción A): es la única vía por la que la plataforma toca a un ADMIN, y exige un operador `SYSTEM_ADMIN` con MFA activo. No se consulta el log del worker.

```bash
export API_BASE_URL="${API_BASE_URL:-http://localhost:3000/api/v1}"

curl -X POST "$API_BASE_URL/tenants/<tenantId>/admin-recovery" \
  -H "Authorization: Bearer <access_token_de_plataforma>" \
  -H "Idempotency-Key: <uuid-unico, maximo 128 caracteres>" \
  -H "Content-Type: application/json" \
  -d '{"reason": "<motivo de 20 a 500 caracteres>", "totpCode": "<codigo vigente del operador>"}'
```

Cuerpo:

- `reason` (obligatorio, 20 a 500 caracteres): queda solo en la auditoría de plataforma y en la de la empresa.
- `totpCode` (obligatorio): código TOTP vigente del operador. Se consume: no se puede reutilizar, y sin él la API responde 403.
- `adminEmail` (solo si la empresa no tiene ningún ADMIN activo ni principal): correo del administrador nuevo. Con el principal presente se reactiva; sin él y sin ADMIN activo se crea uno con la plantilla de ADMIN y se designa principal.

`Idempotency-Key` es obligatorio (400 si falta o supera 128 caracteres). Tope: 3 intentos por 10 minutos por operador y empresa (429); cuentan los fallidos.

Respuesta esperada:

```json
{
  "data": {
    "outcome": "REACTIVATED",
    "adminEmail": "admin@tenant.com",
    "temporaryPassword": "<solo visible en esta respuesta>",
    "expiresAt": "2026-03-18T12:00:00.000Z",
    "message": "Acceso del administrador principal restablecido. Debe cambiar la contraseña y configurar el MFA al ingresar."
  }
}
```

Reglas operativas:

- La credencial temporal vence a las 24 horas y debe tratarse como secreto operativo de un solo uso. La recuperación reinicia el MFA del administrador y cierra sus sesiones.
- No registrarla en tickets, logs, chats ni documentos permanentes.
- Un reintento con la misma `Idempotency-Key` responde 409 y nunca vuelve a mostrar la contraseña: si se perdió, repetir con una clave nueva.
- El alias `POST /tenants/<tenantId>/regenerate-admin-credentials` está deprecado: exige el mismo cuerpo (motivo y TOTP) y responde 400 si llega sin él.

#### Contener a un ADMIN comprometido (ADR-120 D-7.4bis, opción A1)

La misma ruta admite dos acciones sobre un ADMIN que **no** es el principal, con los mismos controles que la recuperación (operador `SYSTEM_ADMIN`, motivo, TOTP, tope de 3 intentos por 10 minutos, `Idempotency-Key`, bloqueo por empresa, auditoría doble y aviso por correo a los ADMIN restantes):

```bash
# Suspender: desactiva la cuenta y cierra sus sesiones
-d '{"action": "SUSPEND", "targetUserId": "<uuid del ADMIN>", "reason": "<20 a 500 caracteres>", "totpCode": "<codigo>"}'

# Degradar: quita la categoría Administrador, asigna la categoría y su plantilla, y cierra sus sesiones
-d '{"action": "DEMOTE", "targetUserId": "<uuid del ADMIN>", "targetCategory": "NOC", "reason": "<...>", "totpCode": "<codigo>"}'
```

- `action` ausente equivale a `RECOVER`: el cuerpo anterior no cambia. El alias deprecado no admite `SUSPEND` ni `DEMOTE` (400).
- Cuándo usar cada una: **credencial comprometida → `SUSPEND`; exceso de privilegio → `DEMOTE`**. `DEMOTE` no cambia la clave ni el MFA del usuario: no sirve para cortar el acceso de quien tiene la credencial.
- `DEMOTE` desactiva todas las asignaciones del usuario (plantilla de ADMIN y roles propios de la empresa) y le deja solo la plantilla de la categoría destino. No levanta las suspensiones D7.4 que existan.
- Ambas cierran las sesiones (refresh tokens), pero **el access token en curso sigue vivo hasta su vencimiento** (`JWT_ACCESS_EXPIRATION`, 15 minutos por defecto): ninguna de las dos lo corta. Tenerlo presente ante una credencial comprometida.
- Si el comprometido es el **principal**: primero `RECOVER` (le restablece clave y MFA), luego la empresa designa a otro ADMIN como principal y después se aplica `SUSPEND` o `DEMOTE` al anterior.
- La respuesta trae `outcome` `SUSPENDED` o `DEMOTED` y **no** lleva contraseña temporal.
- Respuestas: 404 si el usuario no es de la empresa; 409 si no es ADMIN, ya está desactivado (`SUSPEND`), es el principal o es el último ADMIN activo; 400 si `targetCategory` es ADMIN, externa o inexistente.
- En la consola de plataforma, ve a la configuración de la empresa y abre «Contener a un administrador». El diálogo lista hasta 20 ADMIN; si la empresa tiene más, usa la API.

#### Paso de despliegue de la ola 7 (alta masiva firmada)

Antes de desplegar la versión que firma los jobs de `users-bulk-create` (ADR-120 SEC-1):

1. Definir `INTERNAL_QUEUE_SIGNING_KEY` en API y worker (obligatoria en producción; ver `RUNBOOK-INTERNAL-QUEUE-SIGNING-KEY-ROTATION-v1.0.md`).
2. Drenar la cola `users-bulk-create`: los jobs encolados sin firma por la versión anterior se descartan al procesarse, así que no debe quedar ninguno pendiente ni activo al desplegar.

---

## 5. Reparación Manual

### Cuándo aplica

El provisioning actual crea el schema y luego ejecuta la migración base tenant junto con el resto de migraciones registradas. Si PostgreSQL aborta a mitad del proceso o el worker cae entre pasos, el schema podría quedar creado pero incompleto. Esto ocurre en casos extremos como:

- Muerte del proceso PostgreSQL durante el DDL.
- OOM (Out of Memory) del servidor durante la ejecución del template.
- Interrupción manual del worker durante el procesamiento del job.

### Diagnóstico de schema parcialmente creado

```sql
-- Verificar qué tablas existen en el schema
SELECT table_name
FROM information_schema.tables
WHERE table_schema = 'tenant_<slug>'
ORDER BY table_name;

-- Si el resultado no incluye las tablas core (users, refresh_tokens, audit_logs)
-- o falta typeorm_migrations,
-- el schema está incompleto y debe limpiarse.
```

### Limpieza y reintento

**Paso 1 — Eliminar el schema incompleto** (ejecutar con cuidado; esta operación es destructiva):

```sql
-- ADVERTENCIA: Esta operación elimina el schema y todos sus objetos.
-- Ejecutar SOLO si el schema está incompleto y el tenant está en PROVISIONING_FAILED.
-- Confirmar que el tenant NO tiene usuarios activos ni datos de negocio.

DROP SCHEMA IF EXISTS tenant_<slug> CASCADE;
```

Usar este paso solo como reparación manual extraordinaria: el reintento ya completa un schema existente con migraciones incompletas (DEF-08 en el processor), así que normalmente basta con reintentar. La operación destructiva del sistema ya no debe interpretarse como simple eliminación del registro en `public.tenants`; cuando se elimine un tenant debe esperarse también limpieza del schema asociado.

**Paso 2 — Verificar que el schema fue eliminado:**

```sql
SELECT schema_name
FROM information_schema.schemata
WHERE schema_name = 'tenant_<slug>';
-- Debe retornar 0 filas.
```

**Paso 3 — Actualizar el estado del tenant en la base de datos** (si el endpoint de retry no está disponible temporalmente):

```sql
UPDATE public.tenants
SET status = 'PROVISIONING_FAILED'
WHERE id = '<tenantId>';
```

**Paso 4 — Reintentar el provisioning via API** (ver sección 3):

```bash
curl -X PATCH "$API_BASE_URL/tenants/<tenantId>/retry-provisioning" \
  -H "Authorization: Bearer <access_token>"
```

**Paso 5 — Monitorear el nuevo intento** y confirmar que el schema se crea completo (ver sección 4).

---

## 6. Escalación

| Condición | Acción |
|-----------|--------|
| El error es persistente después de 3 reintentos manuales | Escalar al equipo de infraestructura — posible problema en el template SQL o en los permisos del usuario de base de datos |
| El schema existe y tiene datos reales | No eliminar sin autorización escrita del CTO y del cliente — aplica Ley 1581 (protección de datos) |
| El error involucra corrupción de datos | Activar protocolo de incidente — contactar al CTO |
| Redis no disponible | Verificar `docker compose ps redis` y revisar logs de Redis; BullMQ no puede encolar ni procesar jobs sin Redis |

---

## Referencias

- [ADR-017 — Provisioning de Schema PostgreSQL vía BullMQ Worker](../adrs/ADR-017-Provisioning-Schema-BullMQ.md)
- [ADR-018 — Ciclo de Vida del Tenant](../adrs/ADR-018-Ciclo-Vida-Tenant.md)
- [ADR-020 — Seed Inicial + Credenciales Temporales](../adrs/ADR-020-Seed-Inicial-Credenciales-Temporales.md) (superado parcialmente por [ADR-057](../adrs/ADR-057-Credenciales-Iniciales-Por-Tenant.md): credenciales iniciales por tenant)
- [INFORME-MOD01-MIGRATION-LIFECYCLE-v1.0.md](../informes/INFORME-MOD01-MIGRATION-LIFECYCLE-v1.0.md)
- `apps/worker/src/processors/tenant-provisioning.processor.ts`
- `packages/database/src/migrations/tenant/runner.ts`
