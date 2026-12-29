# RUNBOOK — E2E operativo R4.1

**Tipo:** Runbook operativo de pruebas
**Módulo:** MOD09–MOD11 — Órdenes de ejecución
**Versión:** 1.0
**Fecha:** 2026-07-31
**Estado:** Vigente (comandos, configs y job de CI verificados el 2026-11-29)
**Autor:** AI-PLAT-OPS
**Alcance:** desarrollo local y CI efímero; nunca producción

## 1. Propósito

Ejecutar el flujo vertical de R4.1 contra PostgreSQL, Redis/BullMQ, MinIO
compatible con S3 y la API real. No se permiten mocks, `test.skip` ni una
dependencia de storage local para esta corrida.

El provisionador usa únicamente estos archivos Compose:

```text
docker-compose.yml
docker-compose.e2e.yml
```

`docker-compose.e2e.yml` declara las dependencias aisladas y `worker-e2e`; nunca
se carga con el perfil `production`.

## 2. Prerrequisitos

- Docker Engine/Compose disponible y daemon activo.
- Node.js y pnpm del baseline del workspace.
- Variables de plataforma E2E disponibles en el entorno local o en
  `.env.development` (`E2E_PLATFORM_*` o `PLATFORM_SUPER_ADMIN_*`).
- Claves de bootstrap de la API (CI las genera efímeras y enmascaradas; en
  local el provisionador aplica defaults si faltan — no sobrescribe valores
  ya presentes):
  - `PII_HASH_KEY` — 64 hex (`openssl rand -hex 32`), SEC-P1, **independiente**
    de `MFA_ENCRYPTION_KEY`.
  - `MFA_ENCRYPTION_KEY` — 64 hex (`openssl rand -hex 32`).
  - `EXECUTION_ORDER_IDEMPOTENCY_SECRET` — mínimo 32 caracteres
    (`openssl rand -hex 24`).
  - `TASK_IDEMPOTENCY_SECRET` — mínimo 32 caracteres (`openssl rand -hex 24`),
    distinto del anterior.
- No se requiere ningún secreto de CI para MinIO: el script genera credenciales
  efímeras en memoria cuando el entorno no las proporciona y no las imprime.

Si Docker no está disponible, el procedimiento debe terminar con:

```text
[BLOQUEO] Docker no está disponible o el daemon no responde. No se ejecuta el E2E: R4.1 requiere MinIO y worker BullMQ reales.
```

No sustituir esa condición por un mock, un skip o el adaptador `local`.

**Diagnóstico — fallo de config vs Playwright:** si el log muestra
`API E2E terminó antes del healthcheck` y la cola de la API incluye
`PII_HASH_KEY es obligatoria`, la causa es configuración (clave SEC-P1
ausente), no Playwright ni flakiness de tests. Corregir la inyección de
entorno antes de reintentar la suite.

**Diagnóstico — `POST /tenants` HTTP 403:** si aparece
`E2E_SETUP=FAILED|POST /tenants respondió HTTP 403` con `E2E_API_HEALTH=OK`,
el login de plataforma entregó un JWT con `scope=password-change` (cuenta
creada por `PlatformBootstrapService` con `passwordResetRequired=true`). Ese
token solo alcanza `POST /auth/change-password`; no es un fallo de RBAC del
rol SYSTEM_ADMIN ni de headers mal formados. El provisionador debe completar
el primer ingreso y volver a autenticar antes de crear tenants.

## 3. Provisionamiento y orden obligatorio

Desde la raíz del workspace:

```bash
node scripts/e2e-provision-operational.mjs
```

El script ejecuta este orden y aborta ante cualquier código distinto de cero:

1. `docker compose config --quiet` sobre los dos archivos E2E.
2. Arranque con `--wait` de PostgreSQL, Redis, MinIO y Typesense.
3. Healthcheck de PostgreSQL, Redis, MinIO y Typesense.
4. Bootstrap privado del bucket mediante `minio-init`.
5. Compilación de `@iwana/shared` y `@iwana/storage`.
6. Migraciones públicas y tenant con `pnpm db:migrate:all`.
7. Build, arranque y healthcheck del `worker-e2e` BullMQ.
8. Arranque o reutilización de la API y healthcheck real
   `/api/v1/health`.
9. Provisionamiento de fixtures E2E y ejecución de Playwright.

El worker no expone HTTP. Su healthcheck de Compose verifica que el proceso
BullMQ PID 1 sigue vivo; el `--wait` de Compose debe terminar correctamente
antes de iniciar Playwright.

## 4. Variables no persistentes

El Compose no contiene valores de credenciales. El provisionador inyecta en el
proceso los valores de laboratorio necesarios para:

- PostgreSQL y sus roles de bootstrap, aplicación y migración.
- Redis sin autenticación en la red local de desarrollo.
- MinIO (`MINIO_ROOT_USER`, `MINIO_ROOT_PASSWORD`, `S3_*`).
- Typesense y referencias de imágenes fijadas.
- Claves de API/worker: `PII_HASH_KEY`, `MFA_ENCRYPTION_KEY` y
  `EXECUTION_ORDER_IDEMPOTENCY_SECRET` y `TASK_IDEMPOTENCY_SECRET` (defaults
  efímeros si el entorno no las aporta; `worker-e2e` exige `PII_HASH_KEY` vía Compose `:?`).

No registrar el entorno completo, ejecutar `docker compose config` sin
`--quiet`, ni imprimir logs que contengan variables. Las credenciales efímeras
no deben copiarse a `.env`, Compose, imágenes, workflows ni informes.

## 5. Evidencia funcional mínima

La suite debe ejecutar el flujo real de creación, inicio, actividad, consumo,
upload de evidencia, registro y cierre. El caso de evidencia debe demostrar:

```text
POST /api/v1/tasks/execution-orders/:id/evidence-assets -> HTTP 202
```

El `202` debe provenir de la API real y el asset debe persistirse en MinIO; no
cuenta una respuesta simulada. El resultado de Playwright debe mostrar el
conteo de casos `passed`, `failed` y `skipped`; cualquier skip o fallo bloquea
R4.1.

La invocación focalizada equivalente, cuando la infraestructura ya esté
levantada y el fixture haya sido provisionado, es:

```bash
pnpm exec playwright test e2e/tests/api/execution-orders-operational.spec.ts --config e2e/playwright.api.config.ts --reporter=list
```

## 6. Limpieza y rollback del entorno E2E

El script elimina los tenants y schemas efímeros al terminar y retira
`worker-e2e`. Usa volúmenes y puertos propios (`15433`, `16380`, `19002`,
`18108` por defecto), no ejecuta comandos sobre el perfil production ni elimina
volúmenes compartidos de desarrollo. También usa el proyecto Compose
`iwana-e2e-r41` y baja sus contenedores al finalizar; no reconcilia contenedores
del proyecto de desarrollo. Si una corrida deja artefactos de prueba en el
bucket, limpiarlos únicamente en el entorno E2E local autorizado.

Un fallo de cualquier healthcheck, migración, worker, API o test es un **NO-GO**
para la evidencia R4.1. No reintentar ocultando el fallo con skips, mocks o
`continue-on-error`.

## 7. CI

El job `execution-orders-e2e` de `.github/workflows/ci.yml` instala las
dependencias y navegadores, genera credenciales efímeras enmascaradas
(`PLATFORM_SUPER_ADMIN_*`, `EXECUTION_ORDER_IDEMPOTENCY_SECRET`,
`TASK_IDEMPOTENCY_SECRET`, `MFA_ENCRYPTION_KEY`, `PII_HASH_KEY`), ejecuta el mismo provisionador y
publica un resumen saneado aunque el job falle; nunca sube reportes crudos de
Playwright. El job usa Docker efímero del runner y no usa el perfil de
producción.

**Solo specs con API real, en 3 partes por manifiesto.** Desde el
[ADR-122](../adrs/ADR-122-Enmienda-ADR-069-Cada-Prueba-E2E-Una-Vez.md) (2026-12-28),
R4.1 corre las 23 specs que usan la API real y «E2E portal» corre la suite
completa con red simulada. El diseño del reparto está en la
[spec de shards](../specs/2026-11-25-plat-ops-ci-e2e-operativo-shards.md). El job
es una matriz `shard: [1, 2, 3]` (`fail-fast: false`, 40 min por parte), visible como
«E2E operativo R4.1 (parte N/3)». Cada parte corre en su propio runner con
infraestructura, credenciales, cuenta de plataforma y limpieza propias, con 1
worker y `--retries=0`.

`e2e/r41-shards.json` asigna cada una de esas specs a una parte (archivo, nunca
casos). También declara el grupo `tenant-privacidad`, las siete specs que
comparten `E2E_PRIVACY_1B_TENANT_SLUG`, que van juntas y en orden alfabético, y
la línea base: aprobadas mínimas y omisiones esperadas, prueba por prueba y con
su motivo. Cambiar esa línea base exige escribir el motivo en `baseline.reason`.

Qué hacer con una spec `portal-*` nueva:

- **Con red simulada:** subir `portal.specs` en el manifiesto. No se asigna.
- **Con API real** (nombre `-live`, variables `E2E_*` o ayudantes como
  `disposable-tenant`): además, asignarla a una parte.

Si falta alguno de los dos pasos, `pnpm prepush` y `pnpm test:tooling` fallan.

**«E2E portal» en 4 partes.** `scripts/e2e-portal-shard.mjs run N` reparte los
archivos por duración, sin asignación manual: una spec pesa los segundos de
`portal.seconds` y, si no está ahí, 1,3 s por prueba. Se anota ahí la spec que
tarda bastante más que eso; si se renombra y sigue en la lista, el trabajo queda
en rojo. El job `e2e-portal-gate`
(«E2E portal») queda en rojo si falta una parte, si la unión no es el listado
completo, si las aprobadas bajan de `portal.passed` o si se omite una prueba de
una spec que R4.1 no tiene asignada. Así, cada prueba aprueba en al menos uno de
los dos trabajos, salvo las omisiones declaradas en `baseline.skipped`.

Límite conocido: una prueba simulada en cuarentena (`e2e/QUARANTINE.md`) deja este
agregador en rojo, porque no aprueba en ningún trabajo. Si hiciera falta una, hay que
enseñarle antes a `verifyPortalGate` a aceptarla de forma declarada.

**Tenant operativo y límite de evidencias.** MOD13
(`portal-network-provisioning-live`, parte 2) y las dos specs de cierre de
venta (`cierre-venta-live` y `cierre-venta-f2-live`, parte 1) usan el tenant
operativo (`E2E_TENANT_SLUG` = `E2E_MOD13_TENANT_SLUG`). La subida de evidencias
de OT tiene un límite por tenant, `eo-evidence-media`, de 10 por minuto
(`TenantAwareThrottlerGuard`), y `RATE_LIMIT_E2E_RELAXED` no lo relaja. Con solo 3
specs entre cierre de venta y MOD13 en la misma parte, la corrida 46199596213
(intento 2) dio 429.

Por eso el manifiesto tiene la regla `spread` `tenant-operativo-evidencias`: otra
spec de ese tenant solo puede compartir parte con MOD13 si entre ambas corren al
menos 9 specs, la distancia de la línea base. `validateManifest` la comprueba, así
que un reequilibrio que la incumpla deja el job en rojo antes de levantar nada.
Si una spec nueva usa el tenant operativo y sube evidencias, se añade a esa regla.

Con `E2E_R41_SHARD=N` el provisionador:

- valida el manifiesto y la parte antes de levantar nada;
- lista con `playwright test --list` las specs del manifiesto y comprueba que
  existen todas;
- ejecuta solo las specs de su parte y comprueba que corrió exactamente sus
  pruebas;
- escribe en `E2E_R41_RESULTS_PATH` un JSON saneado: id (archivo › títulos),
  estado, motivo de omisión y duración, nunca errores, trazas ni tokens.

Cada parte aplica el gate `--verify-playwright-markers`: sin fallidas, sin flaky,
sin did-not-run, sin cuarentena, motivo en cada omisión, limpieza OK y
`passed ≥ 1`. Exige el spec de MOD13 solo si la parte lo tiene asignado. Sube
`e2e-r41-summary-N`, con el texto y el JSON.

El job `e2e-operativo-gate` («E2E operativo R4.1», 5 min,
`if: !cancelled()`) descarga los tres resúmenes y corre
`scripts/e2e-r41-gate.mjs`. Queda en rojo en estos casos:

- una parte no terminó en verde, falta o se repite;
- la unión de las partes no es exactamente el `--list` de las specs del
  manifiesto (faltantes, repetidos o sobrantes);
- una prueba corrió en una parte que no le corresponde;
- `passed` queda bajo la línea base o bajo 30;
- hay una omisión no declarada, con otro motivo, o una declarada que ya no ocurre;
- MOD13 no corrió en exactamente una parte;
- el grupo de privacidad no corrió completo y en su orden.

Publica el consolidado `e2e-r41-summary` con la duración por parte y por
archivo. La duración por parte es la de Playwright, con la preparación de cada
spec (crear su empresa son unos 27 s que la duración de las pruebas no cuenta).
Incluye además compilar el portal, igual en todas, así que el desvío sale algo
menor que el real. Si el desvío entre partes supera el 20 %, o una parte pasa de
1445 s de Playwright (80 % del tope calculado, 1806 s: el más bajo medido,
1206 s, más los 10 min que ganó el trabajo), se reequilibra el manifiesto. Para
G6.5 cuentan las tres partes de R4.1 con `e2e-operativo-gate` y las cuatro de
«E2E portal» con `e2e-portal-gate`, en verde sobre el mismo SHA (ADR-122).

Para correr una parte en local: `E2E_R41_SHARD=2
E2E_R41_RESULTS_PATH=/tmp/e2e-r41-results.json node
scripts/e2e-provision-operational.mjs`. Sin `E2E_R41_SHARD` corre la suite
completa, como antes. `E2E_ONLY_SPECS=a.spec.ts,b.spec.ts:350` (archivo o
`archivo:línea`; no se combina con el reparto) recorta qué specs corren y no
cambia nada más: lo usa `pnpm prepush`, CI no. Solo con él, el spec de MOD13 se
exige únicamente si está en la lista.

**Imagen del worker.** En CI, el paso «Prebuild worker E2E image» construye
`apps/worker/Dockerfile` con buildx y la caché de capas de `production-images`
(scope `worker`, solo lectura) y la etiqueta `iwana-ci/worker-e2e:<sha>`. El
provisionador la recibe en `E2E_WORKER_PREBUILT_IMAGE`, comprueba que existe y
arranca `worker-e2e` con `--no-build`. En local, sin esa variable, compose la
construye como siempre.
