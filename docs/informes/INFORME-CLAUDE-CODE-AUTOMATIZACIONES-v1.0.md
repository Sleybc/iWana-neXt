# INFORME — Automatizaciones de Claude Code

**Modo activo:** ejecutor
**Version:** 1.7
**Estado:** Vigente
**Fecha:** 2026-10-08 (**v1.1: 2026-10-09 — cierre de las cinco decisiones abiertas**, ver §9; **v1.2: 2026-10-09 — segunda pasada: decisiones de guard-bash, Redis, tests de hooks y commit**, ver §10; **v1.3: 2026-10-09 — segunda ola implementada y diagnóstico de CI**, ver §11; **v1.4: 2026-10-31 — tercera pasada: CI de `main`, documentos versionados, pruebas ajustadas y checkpoint de commits**, ver §12; **v1.5: 2026-11-30 — cuarta pasada: MCP multiplataforma, reglas de `guard-bash`, aviso de MCP y revisor regulatorio**, ver §13; **v1.6: 2026-12-28 — quinta pasada: evaluación y baja de MCP, controles sobre ediciones por Bash y skill de despliegue al estable**, ver §14; **v1.7: 2026-12-28 — sexta pasada: falsos positivos de `guard-bash` y commit invocable por Claude**, ver §15)
**Origen:** analisis `claude-code-setup` (`claude-automation-recommender`) del 2026-10-08; implementacion aprobada por el usuario con 15 recomendaciones.
**Convencion documental:** {TIPO}-{MODULO}-{FASE}-v{VERSION}.md

## 1. Resumen

Se implementaron 5 hooks, 3 servidores MCP de proyecto, 3 skills y 3 subagentes auxiliares para Claude Code. Todo respeta la gobernanza existente: skills en `.agents/skills/`, subagentes en `.claude/agents/` con `pnpm sync:agents`, prompts solo en `docs/prompts/` y solo `pnpm`. El MCP de GitHub no se declaro en el repo por decision del usuario (se usa el conector de claude.ai).

## 2. Decisiones de gobernanza tomadas por el usuario (2026-10-08)

| Decision | Opcion elegida | Efecto |
| --- | --- | --- |
| Donde registrar los hooks | `.claude/settings.json` compartido y versionado | Aplican a todo el equipo que use Claude Code en el repo |
| Rol de solo lectura para `postgres-dev` | Diferir a `sec-eng` | No se creo ningun rol; el servidor queda declarado e inactivo (§6) |
| MCP de GitHub | Conector de claude.ai | Nada en el repo; requiere autorizar el conector del plugin engineering |

## 3. Inventario

### 3.1 Hooks (`.claude/settings.json` + `.claude/hooks/`)

| Hook | Evento | Que hace |
| --- | --- | --- |
| `guard-paths.mjs` | PreToolUse `Edit\|Write\|MultiEdit\|NotebookEdit` | Bloquea `.env` reales (permite `*.example`), `secrets/`, `pnpm-lock.yaml`, `.opencode/agents/`, `.codex/agents/` y `PROMPT-*.md` fuera de `docs/prompts/` |
| `tenant-migration-gate.mjs` | PostToolUse | Para `packages/database/src/migrations/tenant/NNN_*.ts`: exige `down()`, el `import` en `runner.ts` y la clase en `TENANT_MIGRATIONS` |
| `format-file.mjs` | PostToolUse | Prettier sobre el archivo editado en `apps/`, `packages/` o `e2e/`; nunca bloquea |
| `sync-surfaces.mjs` (v1.0: `sync-agents.mjs`) | PostToolUse | Al editar una fuente canónica corre su sincronizador: `.claude/agents/*.md` → `sync-agents`, `.agents/skills/*/SKILL.md` → `sync-skills`, `.agents/mcp/servers.json` → `sync-mcp`; bloquea si falla |
| `doc-audits.mjs` | Stop | Si hay cambios en `docs/` o `AGENTS.md`, corre `audit-doc-locations` y `audit-adr-citations`; respeta `stop_hook_active` |

Los cinco comparten `.claude/hooks/lib/hook-input.mjs` (lectura de stdin, normalizacion de rutas Windows, bloqueo con exit 2). Estan en Node porque Node 24 ya es requisito del repo.

**Limites declarados:** `guard-paths` solo cubre las herramientas de edicion; una escritura via Bash no pasa por el hook. ESLint queda fuera de `format-file` a proposito (reglas type-aware, coste por edicion); sigue en lint-staged y CI.

### 3.2 MCP de proyecto (`.mcp.json`)

Tabla del alta inicial (2026-10-08). El catálogo vigente está en §14.1.

| Servidor | Comando | Estado |
| --- | --- | --- |
| `postgres-dev` | `docker run -i --rm crystaldba/postgres-mcp --access-mode=restricted` | Declarado, **inactivo** hasta que exista el rol y la variable `IWANA_MCP_DATABASE_URI` (§6) |
| `playwright` | `node scripts/mcp/pnpm-dlx.mjs @playwright/mcp@0.0.82` | Declarado; requiere aprobacion del servidor en la primera sesion |
| `context7` | `node scripts/mcp/pnpm-dlx.mjs @upstash/context7-mcp@4.1.1` | Declarado; en la app de escritorio ya existia como conector |

`DATABASE_URI` usa `${IWANA_MCP_DATABASE_URI:-}`: sin la variable, solo falla ese servidor y no la lectura de `.mcp.json`. El lanzador `scripts/mcp/pnpm-dlx.mjs` aplica `cmd /c` en Windows nativo y `pnpm` directo en Linux o macOS. Versiones fijadas a publicaciones de mas de dos semanas.

### 3.3 Skills (`.agents/skills/`)

`iwana-tenant-migration`, `iwana-test-evidence` e `iwana-cierre-fase`. Alta registrada en `INDEX.md` v1.5, `MANIFEST.json` v1.5, `README.md` v1.5 e `INFORME-SISTEMA-SKILLS-AUDITORIA-v1.0.md` (catalogo 46 → 49).

### 3.4 Subagentes (`.claude/agents/`)

`boundary-reviewer` (readonly), `gate-verifier` y `docs-governance` (readonly), como verificadores auxiliares sin perfil en `docs/roles/`. Registrados en `AGENTS.md` → Superficies activas e `INFORME-ROLES-ECOSISTEMA-MULTIAGENTE-v1.0.md` §10.

### 3.5 Superficies documentales tocadas

`AGENTS.md` (superficies activas: subagentes auxiliares, hooks, `.mcp.json`), `.agents/skills/{INDEX.md,MANIFEST.json,README.md}`, `INFORME-SISTEMA-SKILLS-AUDITORIA-v1.0.md` y `INFORME-ROLES-ECOSISTEMA-MULTIAGENTE-v1.0.md`.

## 4. Correccion respecto al analisis previo

El analisis del 2026-10-08 afirmaba «70 migraciones tenant, siguiente 071» leyendo solo el inicio de `runner.ts`. El conteo real en disco es **135 migraciones** con numeracion hasta **139**; la siguiente libre hoy es la **140**. El skill `iwana-tenant-migration` no fija el numero: lo calcula del directorio en cada uso.

## 5. Verificacion

### 5.1 Hooks — casos que bloquean y casos que pasan

Arnes en Node que envia por stdin el mismo JSON que Claude Code (`JSON.stringify`, rutas Windows con `\`), con `CLAUDE_PROJECT_DIR=C:\appiw`:

| Hook | Bloquea (exit 2) | Pasa (exit 0) | Resultado |
| --- | --- | --- | --- |
| `guard-paths` | `.env`, `.env.development`, `.env.development.local`, `secrets/db.txt`, `pnpm-lock.yaml`, `.opencode/agents/sr-qa.md`, `.codex/agents/sr-qa.toml`, `.github/prompts/PROMPT-X-v1.0.md` | `.env.example`, `.env.production.example`, `docs/prompts/PROMPT-X-v1.0.md`, `.claude/agents/sr-qa.md`, `apps/api/src/main.ts`, payload sin ruta | 14/14 |
| `tenant-migration-gate` | migracion sin `down()` ni registro; migracion con `down()` sin registro | `070_…` registrada; `runner.ts` | 4/4 |
| `tenant-migration-gate` (barrido) | — | las 135 migraciones reales | 0 falsos positivos |
| `format-file` | — (no bloquea por diseño) | sonda en `apps/api/src/` formateada (`{a:1,b:"dos"}` → `{ a: 1, b: 'dos' };`); sonda en `scripts/` intacta | 4/4 |
| `sync-agents` | agente sin frontmatter → `sync` falla | agente valido regenera; otro archivo no actua; `sync:agents:check` OK | 4/4 |
| `doc-audits` | `PROMPT-*.md` depositado en `docs/informes/` → `audit-doc-locations` bloquea | `stop_hook_active`; `docs/` con cambios y auditorias limpias | 3/3 |

Las sondas temporales se eliminaron tras cada caso; `git status` lo confirmo.

### 5.2 Hooks en vivo

Con `.claude/settings.json` creado, Claude Code cargo los hooks en la misma sesion:

- **Bloqueo real:** un `Write` de `docs/informes/PROMPT-LIVEPROBE-HOOK-v1.0.md` fue rechazado por `guard-paths` («los prompts viven solo en docs/prompts/») y el archivo no llego a existir.
- **Paso real:** todas las escrituras de esta implementacion pasaron el hook; `sync-agents` genero `.opencode/agents/` y `.codex/agents/` de los tres subagentes nuevos antes de correr `pnpm sync:agents` a mano.

### 5.3 Catalogo, agentes y documentacion

- `MANIFEST.core`: 49 skills unicas · 49 directorios con `SKILL.md` · `coreCount` 49 · sin divergencias.
- `pnpm sync:agents:check` → «OK: 11 agentes sincronizados (opencode + codex)».
- `pnpm --filter @iwana/db exec jest src/migrations/tenant/migration-order.spec.ts` → 1 suite, 6 tests, 6 passed (comando citado por el skill).
- `pnpm audit:doc-locations` y `pnpm audit:adr-citations` → ver §8.

### 5.4 Lo que no se verifico

- **`playwright` y `context7`:** no se arrancaron. Claude Code pide aprobar los servidores de `.mcp.json` al abrir una sesion nueva; la primera ejecucion de `pnpm dlx` descarga el paquete.
- **`postgres-dev`:** no puede arrancar sin el rol y la variable (§6). No se descargo la imagen Docker.

## 6. Encargo a sec-eng — rol de solo lectura para `postgres-dev`

**Estado (v1.1):** **superado**. El usuario decidió crearlo el 2026-10-09; la implementación final está en §9.1 y difiere de esta propuesta (permisos por columna, script solo de dev, credencial por `--env-file`). Se conserva el texto original.

**Estado original:** propuesta, **no ejecutada**. Toca SEC-04 (minimo privilegio).

Los roles actuales son `iwana` (bootstrap), `iwana_app` y `iwana_migrator`; ninguno es de solo lectura. El modo `restricted` de Postgres MCP envuelve las consultas en transacciones de solo lectura, pero no sustituye un rol sin privilegios de escritura.

Propuesta para revisar (solo base de desarrollo, nunca produccion):

```sql
CREATE ROLE iwana_readonly LOGIN PASSWORD :'readonly_password' NOSUPERUSER NOCREATEDB NOCREATEROLE;
GRANT CONNECT ON DATABASE :"db_name" TO iwana_readonly;
GRANT USAGE ON SCHEMA public TO iwana_readonly;
GRANT SELECT ON ALL TABLES IN SCHEMA public TO iwana_readonly;
-- Por cada schema tenant_* (mismo patron de bucle que apply-least-privilege.sql):
--   GRANT USAGE ON SCHEMA <schema> TO iwana_readonly;
--   GRANT SELECT ON ALL TABLES IN SCHEMA <schema> TO iwana_readonly;
```

Preguntas para sec-eng:

1. Si el rol debe excluir tablas con secretos o PII (hashes de contraseña, secretos MFA, `audit_logs`, datos de suscriptores) aunque la base sea de desarrollo (Ley 1581).
2. Si el alta va en `apply-least-privilege.sql` (se reaplica en cada `db:migrate:all` y cubre schemas tenant nuevos) o en un script aparte solo para dev.
3. Donde vive la credencial: la variable `IWANA_MCP_DATABASE_URI` en el entorno del usuario, nunca en el repo.

Con la decision, el usuario define `IWANA_MCP_DATABASE_URI=postgresql://iwana_readonly:<clave>@host.docker.internal:5433/<base_dev>` y el servidor queda operativo.

## 7. Decisiones abiertas

| # | Decision | Responsable |
| --- | --- | --- |
| 1 | Rol `iwana_readonly` (§6) | sec-eng → **cerrada 2026-10-09** (§9.1) |
| 2 | Skills como `/comando`: Claude Code solo los expone desde `.claude/skills/` y `CLAUDE.md` prohibe copiar el catalogo; seguir por lectura documental o generar `.claude/skills/` desde `.agents/skills/` con un sincronizador | AI-EM-ARCH (ADR) → **cerrada 2026-10-09**: sincronizador, ADR-092 (§9.2) |
| 3 | Perfil en `docs/roles/` para los verificadores auxiliares | AI-EM-ARCH / CTO → **cerrada 2026-10-09** (§9.4) |
| 4 | Fuente unica de MCP entre `.mcp.json` y `.opencode/opencode.json` | plat-ops → **cerrada 2026-10-09**: ADR-092 (§9.3) |
| 5 | Autorizar el conector GitHub del plugin engineering en claude.ai | Usuario → **aprobada; pendiente de que el usuario la ejecute** (el OAuth no lo puede iniciar Claude) |

## 8. Estado de gates documentales

Resultados de `pnpm audit:doc-locations` y `pnpm audit:adr-citations` tras escribir este informe: ambos sin hallazgos bloqueantes (exit 0).

## 9. Actualizacion 2026-10-09 — Cierre de las decisiones abiertas

Respuestas del usuario a §7: 1 «si es necesario, créalo» · 2 «genera un sincronizador» · 3, 4 y 5 «sí».

### 9.1 Rol `iwana_readonly` (decisión 1)

| Pieza | Detalle |
| --- | --- |
| `scripts/db/dev-readonly-role.sql` | Idempotente. `LOGIN NOINHERIT CONNECTION LIMIT 3`, `default_transaction_read_only = on`, `statement_timeout = 15s`. `SELECT` **por columna** en `public` y `tenant_*`, excluyendo columnas cuyo nombre casa `password`, `secret`, `token`, `recovery`, `_encrypted$` o `_hash$` (credenciales y PII cifrada o derivada, inventariadas desde entidades y migraciones). |
| `scripts/db/dev-readonly-role.mjs` (`pnpm db:dev:readonly-role`) | Fail-closed: solo modo docker, contenedor `*_dev` y fuera de `NODE_ENV=production`. Reutiliza `scripts/db/lib/tenant-tooling.mjs`. Genera la clave una vez, la reutiliza al re-ejecutar y nunca la imprime. |
| `.claude/mcp-postgres.local.env` | Credencial local, ignorada por git y bloqueada por `guard-paths`. `postgres-dev` la recibe con `docker run --env-file` y comparte la red del contenedor Postgres (`--network container:iwana_postgres_dev`), sin depender de variables de entorno ni del nombre de red de compose. |
| Imagen | `crystaldba/postgres-mcp` fijada por digest `sha256:dbbd3468…`; `--access-mode=restricted`. |

No va en `apply-least-privilege.sql` ni en migraciones: ese script corre también en producción. Tras crear tenants nuevos hay que re-ejecutar `pnpm db:dev:readonly-role`.

**Evidencia:**

- Creación: «iwana_readonly creado (357 relaciones, 4 schemas)». Re-ejecución: «re-sincronizado (357 relaciones, 4 schemas)».
- Conectado como `iwana_readonly` con la misma credencial y consultas `LIMIT 0` (sin leer datos), 7/7: identidad con `read_only=on`; columna permitida `platform_users.id`; `password_hash` y `mfa_secret` → *permission denied*; `CREATE TABLE` y `UPDATE` → *read-only transaction*; `CREATE TABLE` tras `SET default_transaction_read_only = off` → falla igual por privilegios.
- Servidor MCP lanzado con el comando exacto de `.mcp.json`: `initialize` → postgres-mcp 1.6.0; `tools/list` → 9 herramientas; `list_schemas` → 4 schemas de usuario (public + 3 tenant).
- Claude Code conectará `postgres-dev` al **reiniciar la sesión**: al abrir esta falló porque la credencial aún no existía.
- Durante la preparación, el clasificador de permisos bloqueó dos consultas exploratorias al catálogo de la base. No se reintentaron; las columnas sensibles se inventariaron desde el código fuente.

### 9.2 Sincronizador de skills (decisión 2) — ADR-092

`pnpm sync:skills` genera en `.claude/skills/` un **puntero** por skill: frontmatter original y un cuerpo que remite al `SKILL.md` canónico, sin copiar contenido. Actualizados `CLAUDE.md`, `AGENTS.md`, `.agents/skills/README.md` e `INDEX.md`. Evidencia: 49 punteros; Claude Code listó las skills del catálogo en la misma sesión. Las dos de invocación solo manual (`iwana-tenant-migration`, `iwana-cierre-fase`) quedan disponibles como `/comando`.

### 9.3 Fuente única de MCP (decisión 4) — ADR-092

`.agents/mcp/servers.json` es canónico; `pnpm sync:mcp` genera `.mcp.json` y la clave `mcp` de `.opencode/opencode.json`, formateados con el Prettier del repo. Cambios efectivos en OpenCode: `npx` sin versión → `pnpm dlx` con versión fija (`chrome-devtools-mcp@1.10.1`, `@upstash/context7-mcp@4.1.1`, `@playwright/mcp@0.0.82`) y alta de `postgres-dev`. `github` sigue solo en OpenCode; Claude Code usa el conector.

### 9.4 Perfiles de los verificadores auxiliares (decisión 3)

Perfiles en `docs/roles/` (`Perfil_IA_Verificador_Boundaries_v1`, `Perfil_IA_Verificador_Gates_v1`, `Perfil_IA_Auditor_Gobernanza_Documental_v1`), protocolo **v1.6** con la categoría *verificadores auxiliares* (fuera de la RACI y de la red de consulta; el motivo está en el informe de roles §10.3) y subagentes que remiten a su perfil.

### 9.5 Conector GitHub (decisión 5)

Aprobado. La autorización OAuth la hace el usuario en la configuración de conectores de claude.ai; Claude no puede iniciarla.

### 9.6 Superficies tocadas en v1.1

- **Nuevos:** `.agents/mcp/servers.json`, `.claude/skills/` (49, generados), `scripts/sync-skills.mjs`, `scripts/sync-mcp.mjs`, `scripts/lib/generated-surface.mjs`, `scripts/sync-surfaces.test.mjs`, `scripts/db/dev-readonly-role.mjs` y `.sql`, `.claude/hooks/sync-surfaces.mjs` (reemplaza a `sync-agents.mjs`), ADR-092 y tres perfiles.
- **Modificados:** `package.json` (`sync:skills`, `sync:mcp` y sus `:check`, `db:dev:readonly-role`, `test:tooling`), `.github/workflows/ci.yml` (checks de skills y MCP), `.gitignore`, `.claude/settings.json`, `.claude/hooks/guard-paths.mjs` (bloquea `.claude/skills/`, `.mcp.json` y la credencial), `.mcp.json` y `.opencode/opencode.json` (generados), `CLAUDE.md`, `AGENTS.md`, protocolo v1.6, informe de roles v1.8, `.agents/skills/INDEX.md` y `README.md`, y los tres subagentes.

### 9.7 Verificación de v1.1

| Prueba | Resultado |
| --- | --- |
| Hooks, arnés por stdin | `guard-paths` 20/20 · `tenant-migration-gate` 4/4 y barrido de 135 migraciones sin falsos positivos · `format-file` 4/4 · `sync-surfaces` 6/6 más 3 `--check` · `doc-audits` 3/3 |
| `sync-surfaces` en vivo | Al editar los subagentes regeneró `.opencode/` y `.codex/` sin intervención |
| `pnpm test:tooling` | 134 tests, 134 pass, 0 fail, 0 skipped (incluye los 8 de `sync-surfaces.test.mjs`) |
| `sync:agents:check` · `sync:skills:check` · `sync:mcp:check` | 11 agentes · 49 skills · 3 + 5 servidores, todos OK |
| Rol y servidor MCP | §9.1 |
| `audit:doc-locations` · `audit:adr-citations` | 0 bloqueantes; avisos sin variación (3 preexistentes en `.playwright-mcp/`; 142 con 77 ADR indexados) |
| Prettier sobre todo lo nuevo o generado | Sin cambios pendientes |

## 10. Actualizacion 2026-10-09 (v1.2) — Segunda pasada de `claude-code-setup`

La segunda pasada confirmó implementadas 14 de las 15 recomendaciones (falta autorizar el conector GitHub) y propuso una segunda ola de 9. Tabla interactiva: artefacto «Automatizaciones iWana neXt». Respuestas del usuario a las cuatro decisiones abiertas: 1 «comprueba» · 2, 3 y 4 «sí».

### 10.1 Commit de la primera ola (decisión 4)

`2dbec9c6 chore(ia): hooks, skills, MCP y verificadores de Claude Code (ADR-092)`: 93 archivos, solo superficies IA, separado de la ola MOD11-MOD12 y del trabajo de ADR-074 (P2). lint-staged y commitlint en verde.

### 10.2 `guard-bash` y comportamiento de `ask` (decisión 1)

Prueba en vivo en esta sesión, en modo bypassPermissions, con sondas `echo` inofensivas: `deny` bloqueó el comando; `ask` lo dejó pasar **sin mostrar confirmación** (confirmado por el usuario). Conclusión: un `ask` no protege en bypassPermissions. `guard-bash` niega todo lo que casa y, para lo destructivo pero legítimo, el motivo indica que lo ejecute el usuario en su terminal.

| Niega | Motivo |
| --- | --- |
| `git checkout -b`, `switch -c`, `worktree add`, `git branch <nombre>` | Se trabaja siempre en `main` |
| `--no-verify` | No se saltan husky ni commitlint |
| `>`, `>>`, `tee`, `cp`, `mv` hacia `.env` reales, `secrets/`, lockfile, `.mcp.json`, `.claude/skills/`, `mcp-*.local.env` | Rutas de `guard-paths` |
| `push --force`, `reset --hard`, `clean -f`, `compose down -v`, `volume rm`, `migration(:tenant):revert`, `db:restore` | Destructivo; lo ejecuta el usuario |

Falso positivo corregido el mismo día: el primer intento de escribir esta sección con un heredoc fue bloqueado porque la tabla menciona `git checkout -b`. El hook ahora descarta el cuerpo de los heredocs (texto, no comandos) y conserva la línea que los abre, así que `cat <<EOF > .env` sigue negado. Los patrones son una red, no una frontera de seguridad: un comando ofuscado puede evadirlos.

### 10.3 MCP `redis-dev` de solo lectura (decisión 2)

| Pieza | Detalle |
| --- | --- |
| `scripts/db/dev-redis-readonly-user.mjs` (`pnpm dev:redis-readonly-user`) | Fail-closed: fuera de `NODE_ENV=production` y contenedor `*_dev`. Crea `iwana_readonly` con `reset on ~bull:* resetchannels -@all +@read` más los comandos de conexión del cliente. Autentica como admin con `REDIS_PASSWORD` (exigida tras el ajuste de P2 a ADR-074). Las claves entran por stdin a `redis-cli`, nunca en argv. Se autoverifica: `PING` → `PONG` y `SET bull:…` → `NOPERM`. |
| `.claude/mcp-redis.local.env` | Credencial local, ignorada por git y bloqueada por `guard-paths` y `guard-bash`. |
| `.agents/mcp/servers.json` → `redis-dev` | `mcp/redis` fijada por digest `sha256:e886a7e9…`, red del contenedor `iwana_redis_dev`, `--env-file`. |

**Evidencia:** creación y re-ejecución idempotente en `iwana_redis_dev`. Servidor lanzado con el comando exacto: `initialize` → Redis MCP Server 1.26.0; `tools/list` → 53 herramientas (incluye escrituras); `dbsize` responde; `set` → «no permissions to run the 'set' command». La barrera es el ACL del servidor, no el MCP.

**Dependencia con P2 (ADR-074):** el usuario ACL vive en memoria. Cuando P2 recree `iwana_redis_dev` con `--requirepass`, hay que re-ejecutar `pnpm dev:redis-readonly-user` con `REDIS_PASSWORD` en `.env`. Claude Code conecta `redis-dev` al reiniciar la sesión.

### 10.4 Tests de los hooks (decisión 3)

`scripts/claude-hooks.test.mjs`, incluido en `test:tooling`: caja negra por stdin, con fixtures en un directorio temporal para los hooks que leen el repo o ejecutan scripts (`tenant-migration-gate`, `format-file`, `sync-surfaces`, `doc-audits` con un repo git temporal). 7 tests: `guard-paths`, `guard-bash` (deny, pass y heredocs), `tenant-migration-gate`, `format-file`, `sync-surfaces` y `doc-audits`. `sync-surfaces.test.mjs` suma 2 tests del script de Redis.

### 10.5 Verificación de v1.2

| Prueba | Resultado |
| --- | --- |
| `pnpm test:tooling` | 143 tests, 143 pass, 0 fail, 0 skipped |
| `sync:agents:check` · `sync:skills:check` · `sync:mcp:check` | OK · OK · 4 servidores → `.mcp.json`, 6 → `opencode.json` |
| `guard-bash` en vivo | `deny` bloquea; `ask` no pregunta en bypassPermissions (§10.2); heredoc con texto prohibido pasa |
| `redis-dev` | §10.3 |

### 10.6 Pendiente

- Autorizar el conector GitHub (usuario, claude.ai).
- Segunda ola sin implementar: `rejection-reason-coverage`, `pii-log-guard`, `session-context`, `iwana-matriz-motivos`, `iwana-queue-inspect`, `contract-drift-reviewer`, `e2e-triage`.
- Los cambios de v1.2 quedan sin commitear: `package.json` y `.gitignore` comparten árbol con P2 de ADR-074, en curso.

## 11. Actualizacion 2026-10-09 (v1.3) — Segunda ola implementada

Aprobada por el usuario a partir de la selección de la tabla interactiva (7 de las 8 piezas; el conector GitHub depende de él).

| Pieza | Tipo | Ubicación | Evidencia |
| --- | --- | --- | --- |
| `rejection-reason-coverage` | Hook PostToolUse | `.claude/hooks/rejection-reason-coverage.mjs` | Test: bloquea si un motivo no tiene spec integrada (también cuenta una spec sin commitear) y pasa al completarla. Contra el repo real: exit 0 (4 de 4 motivos cubiertos). |
| `pii-log-guard` | Hook PostToolUse | `.claude/hooks/pii-log-guard.mjs` | Test: bloquea `${subscriber.email}` en un log; deja pasar `${expediente.id}`, specs y archivos fuera de `apps/api` y `apps/worker`. Barrido de todos los `.ts` de `apps/api` y `apps/worker`: 0 avisos. |
| `session-context` | Hook SessionStart | `.claude/hooks/session-context.mjs` | Test con repo temporal y fuera de un repo (nunca falla). En el repo real: rama, commits por delante de origin, 70 rutas sin commitear y plan más reciente. |
| `iwana-matriz-motivos` | Skill | `.agents/skills/iwana-matriz-motivos/SKILL.md` | Registrada en INDEX v1.6 y MANIFEST v1.6; visible como `/comando`. |
| `iwana-queue-inspect` | Skill | `.agents/skills/iwana-queue-inspect/SKILL.md` | Ídem; usa el MCP `redis-dev` o `redis-cli` con la contraseña por stdin (ADR-074). |
| `contract-drift-reviewer` | Subagente | `.claude/agents/contract-drift-reviewer.md` + perfil `Perfil_IA_Revisor_Contratos_v1.md` (AI-CONTRACT-REV) | Alta en un acto según protocolo §9 (v1.7) e informe de roles §11. |
| `e2e-triage` | Subagente | `.claude/agents/e2e-triage.md` + perfil `Perfil_IA_Triador_E2E_v1.md` (AI-E2E-TRIAGE) | Ídem. |

### 11.1 Conector GitHub

`plugin:engineering:github` sigue en `needs_auth` en esta sesión. La CLI `gh` sí está autenticada (cuenta `Sleybc`, permisos `repo`, `workflow`, `read:org`) y se usó para leer CI.

### 11.2 Diagnóstico de CI (run 37919521519, commit `1af90dd8`)

CI de `main` falla desde el 2026-10-06 en tres commits seguidos. Dos causas independientes, ninguna de las superficies IA:

1. **Unit tests (`@iwana/api`): 4 suites, 8 tests.** `6ed0b845` volvió obligatoria `INTERNAL_QUEUE_SIGNING_KEY` en producción y las specs `app.config.production-urls`, `app.config.bootstrap-credential`, `app.module.config` y `app.config.cookie-secure` no la incluyen en su entorno de producción simulado. El árbol de trabajo (P2 de ADR-074, sin commitear) ya las corrige: en local, 4 suites y 58 tests en verde.
2. **E2E operativo R4.1: falla al arrancar.** `quay.io/minio/minio:RELEASE.2025-09-07T16-13-09Z` y `quay.io/minio/mc:RELEASE.2025-08-13T08-35-41Z` ya no existen en el registro (`docker manifest inspect` → *no such manifest*; en CI, *unauthorized*). En local funciona solo porque las imágenes están en caché. Requiere decisión de `plat-ops`: fuente alternativa de MinIO o imagen propia.

### 11.3 Verificación de v1.3

| Prueba | Resultado |
| --- | --- |
| `pnpm test:tooling` | 146 tests, 146 pass, 0 fail, 0 skipped |
| `scripts/claude-hooks.test.mjs` | 10 tests, 10 pass |
| `sync:agents:check` · `sync:skills:check` · `sync:mcp:check` | 13 agentes · 51 skills · 4 + 6 servidores, todos OK |
| Catálogo de skills | 51 en `core` = 51 directorios = `coreCount` |

## 12. Actualizacion 2026-10-31 (v1.4) — Tercera pasada de `claude-code-setup`

**Origen:** el usuario pidió implementar las cinco recomendaciones del análisis del 2026-10-31. Cada pieza cubre un incidente registrado que la configuración vigente no evitaba. No se agregaron servidores MCP ni plugins: `gh` está autenticado y cubre GitHub, y los cuatro MCP del repo cubren documentación, navegador, Postgres y Redis.

| Pieza | Tipo | Ubicación | Incidente que cubre |
| --- | --- | --- | --- |
| CI de `main` al abrir | Hook SessionStart (ampliación) | `.claude/hooks/session-context.mjs` | CI de `main` en rojo sin que nadie lo viera: 12 a 14-10, 16-10 y 17-10. Nueva línea `CI main: <conclusión> · <sha> <título> · run <id>`; solo consulta `gh` si hay upstream y la omite sin red o sin remoto. |
| `post-push-ci` | Hook PostToolUse (Bash\|PowerShell) | `.claude/hooks/post-push-ci.mjs` | Mismo origen. Tras un `git push` devuelve un `additionalContext` con `gh run list --commit <sha>`. Ignora el cuerpo de los heredocs y no bloquea nunca. |
| Documentos versionados | Hook PreToolUse (ampliación) | `.claude/hooks/guard-paths.mjs` | El 2026-10-12, un `Write` reemplazó el informe T11 que otra sesión había creado sobre el mismo checkout. Niega `Write` sobre un `.md` existente de `docs/{adrs,hlds,informes,plans,prds,prompts,specs}/`; `Edit` sigue permitido. |
| `gate-verifier` | Subagente (ajuste) | `.claude/agents/gate-verifier.md` + perfil v1.1 | Suite completa cuando el diff toca un `@Module` (privacy B6, 2026-10-29); G6.5 solo con la corrida de CI del commit; las pruebas ajustadas se derivan a `test-change-reviewer`. |
| `test-change-reviewer` | Subagente nuevo | `.claude/agents/test-change-reviewer.md` + perfil `Perfil_IA_Revisor_Cambios_Pruebas_v1.md` (AI-TEST-CHANGE-REV) | Tres fixtures «obsoletos» que ocultaban regresiones con las suites verdes (ADR-100 el 2026-10-26; MOD05 360° el 2026-10-31). Alta según el protocolo §9 (v1.8) y el informe de roles §12. |
| `iwana-checkpoint-commit` | Skill (solo usuario) | `.agents/skills/iwana-checkpoint-commit/SKILL.md` | Cinco incidentes de commit y push (2026-10-17 a 2026-10-31): migración NOT NULL pusheada sola, `.cache/` en el índice, `next-env.d.ts` en el stash, edición del árbol durante F1 y líneas reordenadas por staging parcial. Empaqueta las reglas 2, 4 enmendada, 4-ter y 7 de `PROMPT-TRANSVERSAL-CHECKPOINT-COMMITS-v1.0.md`, que sigue prevaleciendo. Registrada en INDEX v1.8 y MANIFEST v1.8. |

### 12.1 Descartado a propósito

- **Typecheck o ESLint por edición:** `format-file` ya documenta por qué ESLint queda en lint-staged y CI. El hook más lento por edición tiene un p95 de unos 0,36 s (`pnpm hooks:timings`), y un `tsc` por paquete lo multiplicaría.
- **MCP de GitHub en el repo:** se mantiene la decisión del 2026-10-08. `gh` cubre la lectura de CI.

### 12.2 Verificación de v1.4

| Prueba | Resultado |
| --- | --- |
| `pnpm test:tooling` | 182 tests, 182 pass, 0 fail, 0 skipped |
| `scripts/claude-hooks.test.mjs` | 13 tests, 13 pass. Nuevos: Write sobre un informe existente (bloquea), versión nueva, Edit y fuera de `docs/` (pasan); `post-push-ci` con cuatro formas de push y tres que no lo son; `session-context` sin upstream no consulta `gh` |
| Árbol real | `session-context` en 1,1 s, con la línea `CI main: success · 6dbdda8a … · run 41249281896`; `guard-paths` niega un `Write` sobre este informe (exit 2); `post-push-ci` devuelve el recordatorio con el SHA de `HEAD` |
| `sync:agents:check` · `sync:skills:check` · `sync:mcp:check` | 14 agentes · 52 skills · 4 + 6 servidores, todos OK |
| `audit:adr-citations` · `audit:doc-locations` | `BLOQUEANTE: 0` en ambas |

## 13. Actualizacion 2026-11-30 (v1.5) — Cuarta pasada de `claude-code-setup`

**Origen:** análisis del 2026-11-30 en un puesto Linux; el usuario pidió implementar las recomendaciones. La tabla de §3.2 ya refleja el lanzador nuevo.

| Pieza | Tipo | Ubicación | Qué cubre |
| --- | --- | --- | --- |
| Lanzador `pnpm-dlx` | Script + generador | `scripts/mcp/pnpm-dlx.mjs`, `scripts/sync-mcp.mjs` | `.mcp.json` fijaba `cmd /c` y `context7` y `playwright` no arrancaban en Linux (`Executable not found in $PATH: cmd`). El lanzador aplica `cmd /c` solo en Windows y rechaza todo argumento que no sea `pkg@x.y.z`. ADR-092 enmendado (sección «Enmienda (2026-11-30)»). |
| `guard-bash` | Hook PreToolUse (ampliación) | `.claude/hooks/guard-bash.mjs` | Niega `npm`/`yarn` en posición de comando («solo `pnpm`» era texto) y `pnpm lint\|typecheck\|build` o `turbo` de todo el monorepo sin `--concurrency` ni `--filter`: el 2026-11-24 una corrida de gates saturó el equipo y la sesión no terminó. `pnpm test` ya trae `--concurrency=1`. |
| Aviso de MCP | Hook SessionStart (ampliación) | `.claude/hooks/session-context.mjs` | Una línea por MCP de datos que no podrá conectar (contenedor dev ausente o credencial faltante) con el comando que lo arregla. Calla si todo está listo. |
| Contexto de Docker | Scripts + hook | `scripts/mcp/docker-env.mjs`, `redis-dev.mjs`, `postgres-dev.mjs`, `session-context.mjs` | `pnpm dev` elige el Engine por el `DOCKER_CONTEXT` del `.env` y descarta el `DOCKER_HOST` del shell; los MCP de datos y los scripts de credenciales no lo hacían y podían mirar otro Engine. Los dos lanzadores, `db:dev:readonly-role`, `dev:redis-readonly-user` y el aviso heredan ese contexto como `scripts/dev.mjs`; del `.env` solo se lee esa clave. Linux trabaja con Docker Engine y Windows con Docker Desktop: el `.env` de cada puesto debe decir el suyo. `redis-dev` pasa de comando `docker` directo a lanzador. Pedido por el usuario el 2026-11-30. |
| Playwright con Chromium | Fuente MCP + generador | `.agents/mcp/servers.json` (`args`), `scripts/sync-mcp.mjs`, `pnpm-dlx.mjs` | El MCP `playwright` buscaba Google Chrome, que el puesto Linux no tiene. Los `package` admiten `args` (opciones simples, validadas) y `playwright` usa `--browser chromium`. Cada puesto instala ese navegador una vez: `pnpm dlx @playwright/mcp@0.0.82 install-browser chrome-for-testing`. Verificado el 2026-11-30 en el puesto Linux: con el navegador instalado, `browser_navigate` carga la página. |
| `regulatory-reviewer` | Subagente nuevo | `.claude/agents/regulatory-reviewer.md` + perfil `Perfil_IA_Revisor_Regulatorio_v1.md` (AI-REG-REV) | La regla «no inventar regulación» no tenía verificador. Alta según el protocolo §9 (v1.12) y el informe de roles §18. |

### 13.1 Descartado a propósito

- **Skill `iwana-dev-up`:** recomendada en el análisis y retirada por la política de admisión de INDEX. El aviso de `session-context` ya entrega los comandos, y §9.1, §10.3 e `INFORME-MCP-DEV-POSTGRES-REDIS-v1.0.md` documentan el procedimiento.
- **Lista `permissions.allow` compartida:** la skill `/fewer-permission-prompts` la ejecuta el usuario; una IA no relaja sus propios permisos.
- **Plugin `typescript-lsp` y MCP `next-devtools-mcp` (Next.js 16):** quedan como recomendación; instalar un plugin o sumar un servidor es decisión del usuario. Tampoco se sumó un MCP de Typesense: los dos encontrados son de terceros.

### 13.2 Verificación de v1.5

| Prueba | Resultado |
| --- | --- |
| Saludo MCP por el lanzador (Linux) | `context7` 4.1.1 y `playwright` responden `initialize` |
| `scripts/claude-hooks.test.mjs` | 14 tests, 14 pass. Nuevos casos: 6 comandos que `guard-bash` niega y 7 que deja pasar; `session-context` avisa de ambos MCP sin credencial y calla el de Postgres con ella |
| `scripts/mcp/pnpm-dlx.test.mjs` · `docker-env.test.mjs` | 3 + 2 tests, todos pass |
| `pnpm test:tooling` | 325 tests, 325 pass, 0 fail, 0 skipped (gate del commit, 2026-11-30). La primera corrida dio 13 fallos de `apply-least-privilege.integration.test.mjs`: el `.env` del puesto Linux apuntaba a Docker Desktop; corregido a `DOCKER_CONTEXT=default` |
| `sync:agents:check` · `sync:skills:check` · `sync:mcp:check` | 16 agentes · 43 skills · 4 + 6 servidores, todos OK |
| `audit:adr-citations` · `audit:doc-locations` | `BLOQUEANTE: 0` · sin hallazgos |

### 13.3 Lo que no se verificó

- La rama Windows del lanzador solo tiene prueba unitaria.
- `postgres-dev` y `redis-dev`: verificados el 2026-11-30 en el puesto Linux con `pnpm dev` arriba; ambos lanzadores responden `initialize`. Antes fallaban porque el `.env` traía `DOCKER_CONTEXT=desktop-linux` (ese puesto usa Docker Engine) y el shell un `DOCKER_HOST` rootless inexistente; el usuario corrigió ambos. Falta verlos conectados dentro de una sesión nueva de Claude Code.
- **G6.5 en rojo (2026-11-30).** Commits `7ffba5f0` y `b49e4abe` publicados en el tren `7b560f72..b49e4abe`. Run CI `46530503591`: failure; run E2E Web Admin Smoke `46530503582`: success. Jobs en rojo: Integration (`text-erasure-coverage`: 828 columnas de texto contra 827 del manifiesto), E2E portal (7 pruebas de configuración de empresa) y E2E operativo R4.1 (sin clasificar). Los dos commits de esta pasada no tocan `apps/`, `packages/` ni `e2e/`; el tren incluía `ddb2ef04` (PQR de MOD10), que añade `support_tickets.pqr_cun` y cambia el formulario de configuración. Corrección y su corrida: informe de MOD10, fase 01. La primera corrida de `regulatory-reviewer` y la revisión `docs-governance` están en el informe de roles §18.

## 14. Actualizacion 2026-12-28 (v1.6) — Quinta pasada de `claude-code-setup`

**Origen:** el usuario pidió implementar «MCP y controles» y evaluar cada MCP. Las cuatro bajas o recortes de §14.1 las aprobó el mismo día.

### 14.1 Evaluación de los MCP del repo

Uso en Claude Code del 2026-11-24 al 2026-12-28 (1292 transcripciones). OpenCode: 10 sesiones guardadas desde el 2026-11-17, sin llamadas a ninguno. La memoria es RSS dividida entre las 7 sesiones abiertas al medir, con páginas compartidas incluidas: orientativa.

| Servidor | Uso | Hallazgo | Decisión |
| --- | --- | --- | --- |
| `postgres-dev` | 70 llamadas en 20 sesiones, 0 errores | Rechazaba conexiones: huérfanos y un tope de 10 en `iwana_readonly` | **Conservar y corregir** (§14.2) |
| `playwright` | 261 llamadas en 2 sesiones, la última el 2026-12-10; ~215 MB por sesión | El navegador integrado de Desktop cubre el día a día (1319 llamadas en 21 sesiones), pero no existe en CLI ni en OpenCode | **Conservar** |
| `context7` | 3 llamadas; ~195 MB por sesión | El conector Context7 de la cuenta hace lo mismo sin proceso local | **Solo OpenCode**, que lo exige en `.agents/BOOTSTRAP.md` |
| `redis-dev` | 5 llamadas | Conecta, pero no ofrece `ZCARD` ni `HMGET`, que `iwana-queue-inspect` necesita para los trabajos fallidos y retrasados | **Baja**: la skill usa `redis-cli` con el mismo usuario ACL |
| `chrome-devtools` (OpenCode) | 0 | Lo cubre `playwright` | **Baja** |
| `github` (OpenCode) | 0 | Pide `GITHUB_PERSONAL_ACCESS_TOKEN`, sin definir en este puesto; `gh` está autenticado | **Baja**: `github-ops` opera con `gh` |

El usuario ACL de Redis, su script y su credencial se conservan: los usan la skill y `e2e/tests/api/mod11-mod12-reverso.spec.ts`.

### 14.2 Conexiones agotadas de `postgres-dev`

`crystaldba/postgres-mcp` no termina cuando se cierra su stdin. Reproducido el 2026-12-28: tras EOF, `SIGTERM` o `SIGKILL` al lanzador, el contenedor seguía vivo a los 15 s. Había 8 huérfanos, de hasta 2 días, y 90 rechazos `too many connections for role "iwana_readonly"` en 72 h. El lanzador ahora elimina su contenedor al cerrarse y, al arrancar, los etiquetados cuyo lanzador ya no existe.

Los huérfanos no eran la única causa. Con la app reiniciada, 6 sesiones y 0 huérfanos, el tope de 10 seguía lleno: cada sesión abre 2 conexiones al arrancar (hasta 5 con uso), así que solo cabían 5. `CONNECTION LIMIT` sube de 10 a 30 en `scripts/db/dev-readonly-role.sql`, solo en desarrollo; la base admite 100. No cambian la contraseña, el modo de solo lectura ni los permisos por columna.

**Límite de utilidad en este puesto:** la base que consulta (`dbiw`) se creó el 2026-11-30 y nunca ha tenido tenants: 9 tablas en `public` y ningún schema `tenant_*`.

### 14.3 Controles sobre ediciones por Bash

Desde el 2026-12-26 los controles de edición corrieron 27 veces y `guard-bash`, unas 8000: casi todo se edita por shell, así que los primeros apenas actuaban.

- `guard-bash` niega también `sed -i`, `perl -i` y escrituras de Python o Node en rutas protegidas, prompts fuera de `docs/prompts/` y `>` sobre un documento versionado existente. Comparte la lista con `guard-paths` (`.claude/hooks/lib/protected-paths.mjs`).
- PII en logs, migración tenant y motivos de rechazo corren también en el pre-commit para cualquier IA (`scripts/check-staged.mjs`; lógica en `scripts/lib/merge-gates.mjs`). `.husky/pre-commit` lo llama también con las specs de integración borradas, que lint-staged no entrega.
- `stable.env` y sus copias quedan en la lista protegida: el patrón nuevo la había perdido.
- El pre-commit ejecuta el `--check` de `sync-agents`, `sync-skills` o `sync-mcp` cuando el commit incluye una fuente o un generado (ADR-092).

**Contraste con el historial:** pasé por `guard-bash` anterior y nuevo, sin ejecutarlos, los 87 290 comandos Bash únicos guardados. El nuevo añade 20 negaciones y deja de negar 8, archivos de trabajo como `gate.env` y texto con `stable.env` en otra línea. De las 20, 10 son `>` sobre un documento existente, 8 tocan `stable.env` o sus copias, 1 escribe `.mcp.json` y 1 pone un prompt fuera de `docs/prompts/`.

**Límites:** borrar solo un agente, un skill o un generado no dispara el `--check` local (lo cubre el prepush); un agente o skill sin versionar de otra sesión puede hacerlo fallar; `guard-bash` no sigue un `cd` ni una ruta guardada entera en una variable.

### 14.4 Verificación de v1.6

| Prueba | Resultado |
| --- | --- |
| `pnpm test:tooling` | 425 tests, 423 pass, 0 fail, 2 skipped |
| Cierre de `postgres-dev` con Docker real | EOF y `SIGTERM`: sin contenedor a los 15 s. `SIGKILL`: sobrevive hasta el siguiente arranque, que lo elimina |
| Pre-commit real en un clon temporal | Un log con `user.email` hace fallar lint-staged; con `user.id` pasa |
| Superficies y borrados, commit real en un clon temporal | Agente sin regenerar: falla; regenerado: pasa. Borrar las dos specs de `ITEM_INACTIVE`: falla |
| `postgres-dev` en una sesión nueva | Conecta y consulta como `iwana_readonly` |
| 11 servidores `postgres-dev` a la vez, con el tope en 30 | 22 conexiones, 0 rechazos; los 6 de prueba eliminan su contenedor al cerrar |
| Rol `iwana_readonly` antes y después del cambio de tope | Mismos permisos (128 filas, mismo md5); `password_hash` → `permission denied` |
| Barrido del árbol con `check-staged` | 3833 archivos, 0 hallazgos |
| Redis con `iwana_readonly` | `SCAN`, `LLEN`, `ZCARD`, `ZREVRANGE` y `HMGET` responden; `SET` → `NOPERM` |
| `sync:mcp:check` · `sync:skills:check` · `sync:agents:check` | 2 + 3 servidores · 43 skills · 16 agentes, todos OK |

La skill de colas pedía `attemptsMade`, que salía vacío: BullMQ lo guarda como `atm`. Corregido.

**No verificado:** Windows; la carga de la configuración nueva en OpenCode; el E2E `mod11-mod12-reverso`.

**Plugins retirados por el usuario el 2026-12-28:** `playwright` (duplicado del MCP del repo, `@latest`; sus 3 llamadas fallaron porque busca Google Chrome), `workflow-audit` (SwiftUI) y `pdf-viewer` (0 llamadas a su MCP, ~150 MB por sesión). `AGENTS.md`, `INDEX.md`, `MANIFEST.json` y `sr-qa` ya no los citan.

### 14.5 Skill `iwana-desplegar-estable`

Cada despliegue al estable rehacía a mano el script de la ventana y el acta: 16 carpetas `iwana-release-*`, 9 desde el 2026-12-24. Ahora los pasos son `preparar`, `cambiar`, `verificar` y `revertir` en `scripts/lan/desplegar-estable.mjs`, y la skill dice cuándo usarlos, quién y qué hacer si paran. Solo la invoca el usuario. La norma sigue en el RUNBOOK-RELEASE-ROLLBACK §1.3 (v1.10).

| Prueba | Resultado |
| --- | --- |
| `node --test scripts/lan-ops.test.mjs` | 18 tests, 18 pass (antes, 7) |
| `pnpm test:tooling` | 436 tests, 434 pass, 0 fail, 2 skipped |
| `preparar` real de `37d30de7` | 1 min 26 s; 5 imágenes, preflight sin diferencias, copia con suma e índice correctos; el estable no se movió |
| `cambiar --dry-run` sobre esa carpeta | Orden correcto; `estado.json`, acta y contenedores sin cambios |
| `cambiar` real, `bb66228c` → `37d30de7`, 2026-12-28 | API sin responder menos de 7 s; los cuatro servicios `healthy` a los 21 s; migraciones 37 y 247, sin cambios |
| `verificar` real | 21 de 21 comprobaciones; CA-11 93/93; 0 errores en logs; 0 respuestas 5xx tras health 200 |
| Rechazos reales | SHA corto, SHA que ya corre, SHA inexistente, `cambiar` sin autorización y `revertir` sin preparación: se niega |
| Ensayo de migraciones con Docker real | Base vacía, `public` 0 → 37; sin contenedores, redes ni volúmenes sobrantes |

**No verificado:** `revertir` contra el estable real; un despliegue con migraciones; el ensayo de migraciones sobre una copia con datos; las ramas de fallo, probadas solo con un ejecutor simulado.

**Atajos:** la búsqueda de NOT NULL, CHECK y FK lee el archivo entero, también `down`, y puede exigir `--g65` de más. Un cambio de `postgres` en el Compose solo lo frena `--g65`, porque su hash guarda la ruta del clon que lo creó.

## 15. Actualizacion 2026-12-28 (v1.7) — Sexta pasada de `claude-code-setup`

**Origen:** análisis del uso real desde el 2026-11-24; el usuario ordenó aplicar las dos mejoras del repo. No hubo altas de hooks, agentes ni MCP.

### 15.1 `guard-bash`: falsos positivos

La regla del monorepo negó 102 comandos y ninguno era una tarea real de todo el monorepo: 82 eran de un solo paquete (`cd apps/api; pnpm typecheck`), 19 eran texto de búsqueda (`grep "turbo run"`) y 1 una sonda. No se veía porque `pnpm hooks:timings` solo contaba `exit 2` y este hook niega con exit 0.

| Cambio | Detalle |
| --- | --- |
| Directorio efectivo | La regla solo niega si el comando actúa sobre el `package.json` de la raíz. Parte del `cwd` y sigue los `cd` y los subshells |
| Texto de búsqueda | Las reglas ignoran lo entrecomillado en `grep`, `egrep`, `fgrep`, `rg`, `pgrep` y `git grep`, salvo con `$(` o backticks |
| Registro | La negación queda en `hook-timings.jsonl` con el motivo, sin el comando, y cuenta en «bloqueos» |

La detección de escrituras protegidas no cambia.

**Atajo:** un `cd` con destino variable, `cd -` o `pushd` deja pasar la regla del monorepo, que protege la carga del equipo y no la seguridad.

**Límites:** texto citado en `sed`, `echo` o `git commit -m` se sigue negando; `bash -c "cd apps/api; pnpm typecheck"` también. `bash -c "pnpm lint"`, `pnpm -r build` y `pnpm -w lint` desde la raíz pasan, igual que antes. `rg --pre` y `git grep -O` ejecutan su argumento, que ya no se revisa.

### 15.2 `iwana-checkpoint-commit`, invocable por Claude

En dos semanas, unos 70 de 457 mensajes del usuario piden commit, publicación o despliegue con sus palabras, y solo 3 usan `/`. La skill no aparecía en el listado de Claude, y 6 de 28 sesiones con commits no la leyeron. Se retira `disable-model-invocation`, lo que enmienda G0-3 del 2026-11-08. Sigue exigiendo petición expresa. Registro en `INFORME-SISTEMA-SKILLS-AUDITORIA-v1.0.md`.

### 15.3 Verificación de v1.7

| Prueba | Resultado |
| --- | --- |
| `node --test scripts/claude-hooks.test.mjs` | 21 tests, 21 pass (antes, 18); ninguna expectativa previa cambió |
| `pnpm test:tooling` | 439 tests, 437 pass, 0 fail, 2 skipped |
| Hook anterior y nuevo sobre 1459 comandos del historial, sin ejecutarlos | 135 dejan de negarse y 0 negaciones nuevas. De la regla del monorepo son 128 comandos con 160 apariciones: 116 clasificadas por script y 44 a mano, todas de un paquete o texto |
| Negaciones que se conservan | `--no-verify`, `migration:tenant:revert`, `volume rm`, `npm` y las escrituras protegidas |
| p95 del hook | 48 ms (antes, 46) |
| `iwana-checkpoint-commit` | Aparece en el listado de Claude Code en la misma sesión |

**No verificado:** Windows; que Claude invoque la skill ante un commit real.

### 15.4 Plugins y conectores de la cuenta

Aplicado el 2026-12-28 por el usuario y comprobado en una sesión nueva el mismo día:

| Punto | Resultado |
| --- | --- |
| `firecrawl`, `caveman`, `senior-architect` | Ya no cargan |
| `senior-fullstack`, `prompt-engineering-patterns` | Seguían cargando porque son skills subidas a la cuenta («My Uploads»), no plugins. El usuario las quitó después; ya no están en el registro local de la app |
| Gmail, Microsoft 365, Perplexity, GitHub MCP | Fuera de la sesión |
| Claude Docs | Apagado; sigue agregado a la cuenta |
| Descripciones del repo recortadas | 10 de 42 en una sesión nueva sin esas dos (28 de 41 antes de la limpieza; 16 de 42 con esas dos todavía cargadas) |

`prompt-engineering-patterns` no estaba en la lista inicial; el usuario decidió quitarla tras esa comprobación. Tenía 0 usos desde el 2026-11-24 y sale de `INDEX.md` y `MANIFEST.json` (v1.14).

El mismo día el catálogo del repo bajó de 44 a 33 skills (`INFORME-SISTEMA-SKILLS-AUDITORIA-v1.0.md`) y los plugins `design` y `modern-web-guidance` dejaron de figurar activos en la cuenta. En el listado real de la sesión ya no sale recortada ninguna de las 31 descripciones visibles del repo (sí 9 de las 39 externas), así que no hace falta tocar `skillListingBudgetFraction` ni dejar skills solo con su nombre. Por decisión del usuario, las skills de esos dos plugins salen también de `AGENTS.md`, el catálogo y los agentes.

Lista inicial:

- **Desactivar los plugins `firecrawl`, `caveman`, `senior-architect` y `senior-fullstack`:** 0 usos y ya fuera del dispatch. El listado de skills supera su espacio y recorta 28 de las 41 descripciones visibles del repo. Si no basta, `skillListingBudgetFraction` en `.claude/settings.json`.
- **Apagar los conectores Gmail, Microsoft 365, Perplexity, Claude Docs y GitHub MCP:** 0 usos, salvo 4 de GitHub el 2026-11-24.

### 15.5 Descartado a propósito

- **Precargar `iwana-test-evidence` en `gate-verifier`:** las corridas que no la leyeron entregaron conteos en 13 de 16 casos; las que sí, en 21 de 32.
- **Hook `PreCompact`:** 95 de 98 resúmenes conservan el rol de orquestador.
