---
name: auth-implementation-patterns
description: "Sesión, tokens, MFA, guards y permisos: JWT RS256, cookies por superficie, revocación y @Permissions. Usar cuando se escribe o cambia login, tokens, permisos o guards, o se protege un endpoint nuevo. No usar para revisar la seguridad de un diff (→ security-auditor) ni para el resto del endpoint (→ backend-security-coder)."
---

# Sesión y permisos

Decisiones: ADR-061 (audiencias), ADR-081 (cookies `httpOnly`) y ADR-120 (el permiso es la única
autoridad dentro del tenant). Gotchas 4 a 7, 10 y 14 de `AGENTS.md`. Las rutas de abajo salen de
`apps/api/src/modules/`, y las de `common/`, de `apps/api/src/`. Un cambio aquí pasa por `sec-eng`
antes de integrarse.

## Proteger un endpoint

```ts
@UseGuards(JwtAuthGuard, AudienceGuard, PermissionsGuard)
@TenantAudience()
@Controller('…')
export class EjemploController {
  @Get()
  @Permissions(AccessPermissionKey.ORGANIZATION_SITES_READ)
```

- **`AudienceGuard` va justo después de `JwtAuthGuard`** y nunca como guard global. Sin `@TenantAudience` o `@PlatformAudience`, la ruta responde 403. Hace falta porque `PermissionsGuard` deja pasar cualquier token de plataforma.
- **`@Permissions` es obligatorio** en toda ruta de tenant y exige todas sus claves. Un servicio no decide por `role`: recibe los permisos con `@RequestPermissions()`. Si llegan `undefined`, cuentan como ninguno: enmascara o niega.
- Variantes en `access-control/decorators/`:
  - `@ReadScopePermissions` (todos, asignados o propios) y `@AnyOfPermissions` **sustituyen** a `@Permissions`. Con alcance, el servicio filtra por él; en `crm.subscribers.*` la ruta lleva además `@AssignedSubscriberScope`.
  - `@SiteScopedPermissions` (la sede que manda el cliente) se **suma** a `@Permissions`: solo, el guard deja pasar. El servicio filtra por esa misma sede, y los permisos de empresa llegan por `@RequestTenantPermissions()`.
  - `@SiteScopedPermissions` y `@AnyOfPermissions` tienen lista cerrada en sus pruebas.
- **Actuar sobre la cuenta de otro usuario** (clave, correo de acceso, estado, MFA): `assertTargetWithinActor` y, si puede quitar a un administrador, `assertAdminRemainsWithin`. Los dos son de `AccessControlService` y van dentro de la transacción (ADR-120 D3.5).
- **`RolesGuard` y `@Roles(UserRole.ADMIN)`** solo en las claves de gobierno `ADMIN_ONLY`. En código nuevo del tenant no hay otro uso.
- **Plataforma:** `@UseGuards(JwtAuthGuard, RolesGuard, PlatformOnlyGuard)` con `@Roles(PlatformRole.…)`.
- **Pública:** `@Public()` y su clasificación en `tenant/public-routes.ts` (con tenant o sin él). Sin clasificar, la prueba falla.

Una ruta nueva o cambiada rompe la foto congelada de acceso
(`access-control/tests/access-route-snapshot.arch.spec.ts`). **No la regeneres:**
`ACCESS_SNAPSHOT_UPDATE=1` reemplaza la línea base. Añade a mano en `admittedDifferences` del fixture
la línea que pide la prueba (`route GET /x :: added`) y, si otra prueba del mismo archivo la rechaza, en
su lista `admittedDebtDifferences` con el motivo. Es la revisión de quién gana o pierde acceso, no un trámite.

**Clave de permiso nueva:** enum y contrato en `packages/shared`, catálogo y plantillas en
`access-control/access-control.constants.ts`, migración tenant que las siembra con los mismos valores
y etiqueta visible en `mod00-settings-labels.ts`. Modelo: la migración tenant 249 y su commit, que
hereda las suspensiones de la clave de la que nace (`SUSPENSION_CEILINGS`). La 249 no expone datos
personales: si la tuya sí, declara `personal_data` y la finalidad en la migración y en
`PERSONAL_DATA_PERMISSION_PURPOSES` (ADR-120 D5).

## Tokens

- RS256. Claves por `ConfigService` (`JWT_PRIVATE_KEY`, `JWT_PUBLIC_KEY`) con `.replace(/\\n/g, '\n')`; nunca HS256 ni un algoritmo tomado del token.
- Plataforma y tenant comparten clave: los separan `iss`, `aud` y `type`, que deben casar (`auth/auth.constants.ts`).
- El claim `email` es un hash. No metas en el token datos personales ni permisos.
- **Alcance limitado** (`scope`: `mfa-setup`, `password-change`, `platform-mfa-setup`): solo abre las rutas de `LIMITED_SCOPES` en `auth/guards/jwt-auth.guard.ts`, comparadas por segmento completo. Un token así nunca abre la consola ni puebla el estado del usuario.
- Duraciones solo por `auth/token-ttl.constants.ts`: acceso 15 min, refresh 7 días y tope de sesión de 12 h en plataforma y 30 días en tenant. La cookie dura lo mismo que su token.

## Cookies

- Nombre por superficie en `auth/session-cookies.constants.ts`: `portalAccessToken` y `webAccessToken` (con `__Host-` en producción), `refreshToken` y `webRefreshToken` limitadas a `/api/v1/auth`.
- `X-Tenant-Slug` o `X-Session-Audience: platform` dicen qué cookie leer. **Eligen credencial, no autorizan.**
- `CsrfGuard` es global: una mutación con cookie y sin Bearer exige `X-Requested-With`. El cliente de cada consola ya la envía; no llames a `fetch` por fuera de él. No cubre las rutas `@Public()`: si una actúa sobre la cookie, comprueba la cabecera en el handler, como `session/close`.

## Sesión y credenciales

- **Refresh:** cada uso rota. Un token ya usado revoca la familia entera (`REUSE_ATTACK`).
- **Cortar sesiones** (`auth/session-revocation.ts`):
  - Tenant: `revokeUserSessionsWithin` dentro de la transacción del cambio. Revoca los refresh y marca en Redis los access ya emitidos. Si Redis falla, el cambio se deshace.
  - Plataforma: `markUserSessionsRevoked(redis, null, …)` después de guardar. El refresh deja de valer porque lleva la huella de la contraseña y del MFA. Un fallo de Redis no deshace el cambio.
- **Contraseñas:** `common/password-policy.ts` al fijarlas, nunca al verificarlas en el login. bcrypt con coste 12 (`USER_PASSWORD_BCRYPT_ROUNDS`).
- **Bloqueo:** en el tenant, 5 fallos y 15 minutos (`common/account-lockout.policy.ts`), también donde se pide la contraseña actual. En el ingreso de plataforma, `PlatformLoginThrottleService`: 10 fallos en 15 minutos por cuenta e IP.
- **MFA:** secreto TOTP cifrado en reposo, y un código usado no vale dos veces.
- **Errores:** el mismo mensaje exista o no la cuenta. Códigos estables en `auth/auth-errors.ts`.
- Auditoría de cada ingreso, fallo, cambio de credencial y revocación, sin correo, token ni código.

## Pruebas

`access-control/tests/permission-authority.arch.spec.ts` (guards, audiencia y claves), la foto de
acceso y `auth/guards/*.spec.ts`. Además, el caso negativo por HTTP: token de la otra superficie,
sin la clave, de otra empresa y con alcance limitado.
