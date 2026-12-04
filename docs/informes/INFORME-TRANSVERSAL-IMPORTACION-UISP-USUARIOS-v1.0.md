# INFORME — Transversal · Importación UISP: usuarios del personal · Cierre v1.0

**Fecha:** 2026-11-15
**Spec:** [2026-11-15-transversal-importacion-uisp-usuarios](../specs/2026-11-15-transversal-importacion-uisp-usuarios.md) v1.1 (G0 2026-11-15) · **ADR:** [ADR-110](../adrs/ADR-110-Importacion-por-Lotes-desde-UISP-y-Portabilidad.md) v1.2 D15 · **Plan:** [2026-11-15-transversal-importacion-uisp-usuarios](../plans/2026-11-15-transversal-importacion-uisp-usuarios.md) · **Runbook:** [RUNBOOK-UISP-CLAVE-API-USUARIOS-v1.0](../runbooks/RUNBOOK-UISP-CLAVE-API-USUARIOS-v1.0.md)
**Estado:** G6 ✅ (local) · sin commit · G6.5 pendiente de push y CI

## 1. Entregado

| Ola | Resultado |
|---|---|
| 1 | W0 línea base (687 verdes). A: contrato `migration-uisp-users`, kind `USUARIO`, migración tenant 211 (conexión y filas de revisión con CHECKs de purga de PII), supresión y K2 |
| 2 | B: conexión cifrada, cliente de solo lectura con huella TLS fijada, job «Traer usuarios», filas «sin datos». D: atribución al promover (asignado, autores, creador, registrador) y «Actualizar autores» |
| 3 | C: enlazar, crear y descartar en lote (inactivos `INACTIVE` y fuera de Programación), invitar, `.invalid` bloqueado por el mailer. F: sección «Usuarios de UISP» y botón en el lote |
| 4 | QA (E2E en vivo con UISP falso), revisiones y correcciones; invitación que crea la contraseña; página de crear contraseña en modo invitación |

## 2. Evidencia (conteo real, sin caché)

| Corrida | Resultado |
|---|---|
| API completa | 588 suites · 7838/7838 |
| Integración de migración (`DB_NAME=test`) | 40 + 1 omitida (Redis) |
| Integración de usuarios UISP + bloqueo de login (`AuthService` real: invitar → crear contraseña → login) | 22/22 |
| K2 (`iwana_it_g7_*`) | 5/5 (bloque A) |
| Portal (Importaciones · auth · usuarios) | ver §5 |
| E2E `portal-importacion-uisp-usuarios-live` + `portal-importacion-uisp-live` | 3/3 (antes del bloqueo SSRF; ver §4 D1) |
| `audit-ui.mjs` | sin hallazgos |

## 3. Revisiones

| Revisor | Veredicto | Atendido |
|---|---|---|
| `boundary-reviewer` | Sin bloqueantes | `tenant_id` en `recordCheck`; `emailTaken` documentado (unicidad por schema) |
| `contract-drift-reviewer` | Sin deriva de forma | Código propio `MIGRATION_UISP_USER_ALREADY_RESOLVED`; 409 unificado; textos; OpenAPI |
| `test-change-reviewer` | Sin regresiones ocultas | Retención de filas pendientes; `DELETE` genérico de `USUARIO` bloqueado; pruebas de «respetados» en creador, autores y pagos |
| `sec-eng` | GO condicionado | S-1 SSRF (lista de bloqueo con validación en el connect, excepción solo de pruebas prohibida en producción); S-2 «olvidé» no activa cuentas pendientes; S-3 purga a 30 días y al retirar; S-4 auditoría por fila; S-5 y S-6 roles importables |

## 4. Deudas

| # | Deuda | Dueño |
|---|---|---|
| D1 | El E2E en vivo necesita `MIGRATION_UISP_ALLOWED_PRIVATE_HOSTS=127.0.0.1` en la API. En el job E2E del CI ya lo fija `scripts/e2e-provision-operational.mjs`; falta en el `.env.development` local | usuario |
| D2 | `PORTAL_URL` no se pasa a la API en el compose de producción: el enlace de invitación caería en `FRONTEND_URL` | `plat-ops` (G7) |
| D3 | «Olvidé mi contraseña» y la verificación de correo del personal arman sus enlaces con `FRONTEND_URL` (apps/web) y sin `tenant`: probablemente rotos hoy (previo a esta fase) | `sr-backend` |
| D4 | El login no precarga la empresa desde `?tenant=` tras crear la contraseña | `fe-platform` |
| D5 | Un error transitorio de UISP queda registrado en cada intento del job; el portal puede cortar la espera antes de un reintento exitoso | `sr-backend` |
| D6 | Conectar la instancia real, revisar los 62 usuarios y «Actualizar autores» en el lote del cliente 22 | usuario |

## 5. Ampliación v1.6 — Importar nombres del personal eliminado (2026-12-02)

**Por qué:** la API pública de UISP responde 404 para personal eliminado (verificado con el n.º 3301 del ticket 4555) y no tiene parámetro para incluirlo; el nombre solo está en la base interna de UISP. Spec §2.2.1, runbook §4.1.

**Entregado:** `POST /migration/uisp-users/names` (Zod, tope 500, ADMIN + `migration.import.manage`, auditoría `IMPORTAR_NOMBRES` solo con conteos); migración tenant **229** (relaja `chk_migration_uisp_users_sin_datos` para el nombre; `down` destructivo bloqueado sin `IWANA_ALLOW_DESTRUCTIVE_TENANT_DOWN`); portal: «Importar nombres» (CSV leído en el navegador), conteos y prellenado de «Crear» que cede ante un nombre reimportado.

| Paquete | Comando (en serie, `--maxWorkers=2`, sin Turbo) | Resultado |
|---|---|---|
| shared | `jest` completo | 72 suites, 972 tests |
| db | `jest src/migrations` | 85 suites, 443 tests |
| api | `jest src/modules/migration src/modules/access-control/tests` | 41 suites, 651 tests (tras ajustes: migration 37/599) |
| api integración | `migration-uisp-users.postgres.integration.spec.ts`, `DB_NAME=test` | 27 pasan; 12 del bloque C omitidos (previo, falta `E2E_TENANT_SLUG`) |
| portal | `jest src/components/settings/migration src/lib` | 33 suites, 318 tests (tras ajuste: migration 6/129) |
| typecheck / lint | shared, db, api, portal | 0 errores; warnings preexistentes |

**Revisiones:** `boundary-reviewer` sin hallazgos; `contract-drift-reviewer` sin deriva (3 menores); `test-change-reviewer` sin regresiones ocultas, hueco de prellenado corregido y caso «la API reemplaza el nombre» añadido.

| # | Deuda | Dueño |
|---|---|---|
| D7 | Aplicar la 229 en cada entorno antes de usar «Importar nombres» (sin ella, 23514) | usuario / `plat-ops` |
| D8 | Cobertura medida (acotada a los archivos del cambio): servicio 97/95/98 %, contrato 100 %, portal ≥80 % tras el spec de `MigrationUispUserNamesImport` (100 % ramas; carpeta 7 suites, 143 tests). La 229 no tiene spec que ejecute `up`/`down`: ida y vuelta comprobada a mano en un schema temporal de `test` con transacción revertida (211 rechaza nombre; 229 lo admite y sigue rechazando correo; `down` bloqueado sin bandera; con bandera borra nombres y restaura el CHECK; reaplicar OK). Sin línea base de conteos | `sr-qa` |
| D9 | `maxItems: 500` fijo en el OpenAPI (no usa la constante); 500 nombres largos con tildes podrían dar 413 | `sr-backend` |
| D10 | Sin prueba de purga del nombre importado al enlazar, descartar, recuperar o a los 30 días | `sr-qa` |
| D11 | ~~Tabla de UISP sin verificar~~ Verificada el 2026-12-02: `ucrm."user"` (usuario `unms`) mezcla 9 072 clientes y 76 de personal; los 45 «sin datos» de iWana existen, todos `ROLE_ADMIN` eliminados y con nombre (control 3301 OK). Runbook §4.1 filtra por rol | cerrada |

### 5.1 Despliegue y verificación en el estable (2026-12-02)

- `d56f6c49` (CI 46971350177 success tras relanzar un E2E inestable de facturación ajeno) y `4aaf0d3c` (fix: creador desde el primer comentario de UISP aunque esté vacío; solo api) desplegados por `plat-ops` con respaldo y checksum (`/var/backups/iwana/pre-d56f6c49/`, `pre-4aaf0d3c/`). Migración 229 aplicada en `tenant_iwana`.
- 45 nombres importados desde `ucrm."user"` (solo personal); 73 equivalencias `USUARIO`. «Actualizar autores» 22:18: 13 tickets, 31 comentarios, 103 pagos, 10 órdenes, sin enlazar 0; 22:33 tras el fix: 1 ticket (creador del 4555 → UISP 2465).
- Ticket 4555 verificado por identificadores: creador, asignado, comentarios y eventos coinciden con UISP (n.º 2454 es la cuenta de quien importó, confirmado por el usuario).
