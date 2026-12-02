# INFORME — MOD00 · Permiso como única autoridad de acceso (ADR-120)

**Versión:** 1.0 · **Fecha:** 2026-12-01 · **Autor:** AI-EM-ARCH
**Fuentes:** [ADR-120](../adrs/ADR-120-Permiso-Unica-Autoridad-de-Acceso-en-el-Tenant.md) · [PRD-MOD00 §4.3.5](../prds/PRD-MOD00-CONFIGURACION-CONTROL-PLANE-v1.0.md) · [Plan](../plans/2026-12-01-adr120-permiso-autoridad-unica.md) · [Encargo de la ola 0](../prompts/PROMPT-MOD00-PERMISO-UNICO-OLA0-v1.0.md)

Informe vivo de la fase: una sección por ola.

## Antecedente: S-13 (fuera del plan)

| Hecho | Evidencia |
| --- | --- |
| El NIT y el documento fiscal de persona natural se enmascaran sin `crm.subscribers.document.read` en suscriptor, contratos y expedientes | `4ad431b7` |
| Rojo de CI en las pruebas de PostgreSQL y en la guarda de mocks del portal; se corrigieron los fixtures | `074728dd` |
| Desplegado en el estable | Imagen `4ad431b7`; CA-11 93/93 |
| G6.5 | CI 46750203358 y E2E 46750203417 en `074728dd`: success |

## Ola 0 — base común, sin retirar techos

**Estado:** G6, con commit local. El push lo ordena el usuario. Las migraciones con CHECK obligan a cerrar G6.5 antes de la ola 1.

### Qué entró

| Requisito | Resultado |
| --- | --- |
| RF-ACC-22/23 | Un predicado único (`isAccessProfileEffectiveForUser` y su SQL `effective-access-profile.sql.ts`) en los sitios del API y del portal. Cualquier rol de empresa activo cuenta para un usuario interno; un usuario externo no recibe roles de empresa |
| RF-ACC-24 | Disponibilidad `ADMIN_ONLY` para `access.profiles.manage`, `access.assignments.manage`, `users.manage`, `migration.import.manage` y `organization.assignments.manage`. El acceso completo de ADMIN es `ASSIGNABLE ∪ ADMIN_ONLY` |
| RF-ACC-25 | Solo un ADMIN escribe la categoría ADMIN, por cualquier ruta. Nadie cambia su propia categoría. El actor de plataforma se reconoce por `actor.type` (P-5) |
| RF-ACC-26 | Plantilla estándar al dar de alta, intercambio al cambiar de categoría, e identificación por `standard_template_role` (migración 227). La caché se invalida después del commit, con reintento |
| RF-ACC-27 | Anti escalada sobre permisos y sobre el alcance de sede (`access-escalation.service.ts`) |
| RF-ACC-28 | El bloqueo del último administrador se calcula por categoría ADMIN activa |
| RF-ACC-29/30 | Finalidad del rol de empresa y del catálogo (31 claves con dato personal). La auditoría guarda el delta de claves por usuario |
| RF-ACC-31 | Guard de audiencia *default-deny* en 68 controladores. Gate de arquitectura con lista blanca de 14 rutas, 106 pendientes y 34 excepciones H-1 |

### Decisiones tomadas durante la ola

| Decisión | Motivo |
| --- | --- |
| Pendientes: 106, no 104 | Es el conteo real. Tres rutas que se contaban como autoservicio no lo son según ADR-120 D1 |
| Contrato v1.0 → v1.1 (aditivo): `standardTemplateRole` | B5 lo necesitaba para que el reemplazo de roles no quite la plantilla sin aviso |
| Migración 227, fuera del encargo | SR-5 pide identificar la plantilla por una clave estable, no por su nombre |
| Al pasar a una categoría externa se desactivan sus roles de empresa | B6: sin esto, las asignaciones quedaban inertes y el portal recibía 403 |
| El resumen vuelve a listar las asignaciones con vigencia futura | B6: el guardado con reemplazo las perdía |
| Fecha civil de Bogotá en todos los cálculos de vigencia | B8: el cálculo de permisos y el de destinatarios usaban días distintos |
| La cola de alta masiva se valida con Zod, y el actor de plataforma se comprueba como `SYSTEM_ADMIN` activo | SEC-1 |
| `billing.policy.manage` y `billing.courtesies.manage` siguen marcadas como dato personal | Así lo dice el addendum aprobado; marcar de más solo pide finalidad |

### Cambios de comportamiento visibles

- **Plataforma en rutas solo de tenant:** un token de plataforma recibe 403. Antes, en algunas rutas, recibía 401.
- **Errores retirados:** desaparecen `PROFILE_ROLE_INCOMPATIBLE`, `PERMISSION_ROLE_INCOMPATIBLE` y `PROFILE_BASE_ROLE_REQUIRED`.
- **Errores nuevos:** `ACCESS_PERMISSION_ADMIN_ONLY`, `ACCESS_PROFILE_PURPOSE_REQUIRED` y `USER_ROLE_ADMIN_WRITE_FORBIDDEN`.
- **Último administrador:** el último ADMIN activo no puede desactivarse ni cambiar de categoría.
- **Avisos que antes fallaban:** el adaptador de destinatarios fallaba siempre en PostgreSQL por un `DISTINCT` con `ORDER BY`. Es probable que en el estable no estuvieran saliendo los avisos de contratos pendientes de firma ni los de vencimiento de privacidad. Está corregido y falta verificarlo en el estable.

### Revisiones

| Bloque | Revisor | Veredicto |
| --- | --- | --- |
| B6 | `test-change-reviewer` | Sin regresiones confirmadas. Las 5 posibles se resolvieron en el lote de correcciones |
| B7 | `boundary-reviewer` | Sin bloqueantes. H1 se acepta como atajo (H-7 del plan); H5 y H8 están corregidos |
| B8 | `contract-drift-reviewer` | Sin bloqueantes. Los 3 mayores están corregidos |
| B9 | `sec-eng` | GO condicionado; la condición es registrar SEC-1 y SEC-2 (abajo) |

### Pruebas antes → después

Las tablas con comandos y fuente están en el plan, secciones «Línea base de pruebas» y «Cierre de la ola 0 (B10)». En resumen:

| Paquete | Suites | Tests | Skipped |
| --- | --- | --- | --- |
| `@iwana/shared` | 69 → 72 | 939 → 959 | 0 → 0 |
| `@iwana/db` | 95 → 95 | 498 → 498 | 0 → 0 |
| `@iwana/api` | 680 → 685 | 9424 → 9497 | 11 → 11 |
| `@iwana/api`, `*.arch.spec.ts` | 7 → 9 | 42 → 59 | 0 → 0 |
| `@iwana/portal` | 474 → 474 | 5663 → 5686 | 1 → 1 |
| Integración PostgreSQL: api / db | — → 35 / 4 suites | — → 373 / 8 | — → 8 / 0 |

- **Inestable bajo carga:** `uisp-api.client.spec.ts`, fuera del diff. Falló 2 tests en la corrida completa (un request de más) y pasó 35/35 aislada dos veces. La correrá el CI de G6.5.
- **Inestable, ya resuelta:** `SubscriberDocumentsPanel.importados`, también fuera del diff, falló una vez y pasó en la reverificación.
- **Typecheck y lint:** en verde en los cuatro paquetes.
- **Migraciones 225 a 227:** reversibles, con prueba up/down contra PostgreSQL.

**Tamaño del cambio:** 195 archivos, +8517 / −1358 líneas. Unas 4000 son el fixture de la foto congelada y las pruebas.

### Seguridad: registro exigido por B9

| # | Hallazgo | Responsable | Destino |
| --- | --- | --- | --- |
| SEC-1 | La cola `users-bulk-create` no está firmada. La corrección mínima ya está aplicada: Zod y verificación del actor de plataforma. Redis sigue siendo de confianza | `sr-backend` | Ola 7: firma HMAC del payload, junto con el cierre de P-5 |
| SEC-2 | El detalle de factura descifraba el documento del adquirente sin `crm.subscribers.document.read`. **Corregido:** toda respuesta JSON de `BillingDocumentsController` lo enmascara (interceptor a cualquier profundidad, con una prueba que recorre los 8 handlers JSON). `PermissionsGuard` deja los permisos efectivos en el request solo si no hay `siteId`, para que un permiso de sede no desenmascare. El PDF y el correo conservan el documento completo, por decisión del CTO del 2026-12-01. El portal muestra «Restringido por tu rol». sec-eng: GO condicionado, con el hallazgo de sede corregido | `sr-backend` | Cerrado en el commit de SEC-2 |
| SEC-3 | Por P-5, el actor de plataforma puede degradar al último ADMIN que no es el principal | — | Aceptado hasta la ola 7 |

### S-10: alcance por sede (requisito de la ola 1)

- **Qué pasaba:** `PermissionsGuard` activaba perfiles de sede con el `siteId` del cliente en cualquier ruta.
- **Corrección:** ahora solo lo hace en los handlers marcados con `@SiteScopedPermissions({ from, key })`, que leen la sede del campo exacto con que filtra su servicio. Son 10: 9 de Organización y la bandeja de órdenes de ejecución. En el resto decide sin sede.
- **Gate:** la regla 5 del gate de arquitectura mantiene la lista cerrada.
- **`POST /wfm/visit-requests`:** no se marca, porque su servicio no filtra por sede. Queda para la ola 8.
- **Impacto en el estable:** ninguno; sus 12 perfiles son de sistema y ninguno tiene sede.
- **Validación:** `siteId` de `getExceptions` con `ParseUUIDPipe`.
- **sec-eng:** GO. Las condiciones latentes para retirar `@Roles` de Organización quedan como requisitos de la ola 3 del plan.

### Rojo de CI tras la ola 0

El run 46858514307 sobre `4ea50ed3` falló en `194_198_import_uisp_schema.integration.spec.ts`: esperaba `migration.import.manage` como `ASSIGNABLE`, y la 226 la pasa a `ADMIN_ONLY`. Lo corrige `0041bda0`. B10 había corrido solo 4 suites de integración de db: la próxima ola corre todas.

### Atajos con límite

- `// atajo:` H-7: Organización sigue leyendo tablas de access-control desde su adaptador. Pasa a un puerto en la ola 3.
- `access_admin_only_backup_226` queda en cada tenant como respaldo del `down` de la 226. Se retira cuando la 226 ya no necesite revertirse.

### Despliegue al estable (pendiente)

1. Antes de desplegar, correr `pnpm db:adr120:cross-category-count` por tenant. Si algo da más de 0, se suspende según ADR-120 D7.4.
2. El usuario hace la copia de `stable.env`. B2 y B3 salen en el mismo despliegue (SR-6). Después se corre CA-11.
3. Durante unas 5 horas como mucho, las asignaciones creadas entre las 19:00 y las 24:00 de Bogotá con el código anterior no cuentan, hasta la medianoche.

### Cierre

- **Qué se omitió:**
  - el texto de la finalidad y del aviso de plantilla, sin validar por `prod-ux` ni con asesoría jurídica (P-4);
  - el vocabulario «Tipo de usuario» frente a «Categoría base»;
  - el E2E del flujo de administración, que no se corrió.
- **Qué no se verificó:**
  - los avisos de firma y de privacidad en el estable;
  - el conteo de asignaciones cruzadas en el estable;
  - la causa de la inestabilidad de `uisp-api.client.spec.ts`.
- **Riesgo que queda:** S-10. El guard activa perfiles de sede con el `siteId` que envía el cliente, sin comprobar que el recurso pertenece a esa sede. Hay que cerrarlo antes de la ola 1. Además, la comprobación de titular bloqueado de `hydrate` en facturas sigue leyendo la caché (familia H-4, ola 1).
