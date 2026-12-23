# HLD — Módulo 2: Auth Empresarial de Tenant Activo

## Arquitectura de Alto Nivel — iWana neXt Platform

**Versión:** 1.0
**Fecha:** 2026-03-16
**Estado:** APROBADO
**Autor:** AI-ARCH (Architect Software)
**Orquestado por:** AI-EM (Engineering Manager)
**PRD de referencia:** docs/prds/PRD-MOD02-DEFINICION-v1.0.md (v1.1)
**HLD heredado:** docs/hlds/HLD-MOD01-ARQUITECTURA-v1.0.md
**Stack tecnológico:** docs/prds/Stack_Tecnologico.md
**Política de ejecución:** docs/adrs/ADR-022-Politica-Ejecucion-Modular-Por-Fases.md

---

## 1. Visión General del Módulo

### Naturaleza del módulo

MOD02 es una **separación documental**, no de código. Los mismos módulos NestJS de MOD01 (`AuthModule`, `AuditModule`, `TenantModule`) forman la base técnica. MOD02 completa el conjunto de capacidades operativas para empresas ya creadas, hardening puntual de brechas funcionales y el flujo completo de primer acceso del ADMIN.

### Boundary explícito: MOD01 vs MOD02

| Capacidad                                                                       | MOD01 (fundacional) | MOD02 (operativo)      |
| ------------------------------------------------------------------------------- | ------------------- | ---------------------- |
| Infraestructura JWT RS256 + refresh rotation                                    | ✅ Implementado     | Heredado               |
| MFA TOTP setup/verify/disable                                                   | ✅ Implementado     | Heredado               |
| TenantMiddleware + AsyncLocalStorage                                            | ✅ Implementado     | Heredado               |
| Guards (JwtAuthGuard, RolesGuard, AbacGuard)                                    | ✅ Implementados    | JwtAuthGuard extendido |
| Entidades TypeORM (User, RefreshToken, AuditLog)                                | ✅ Implementadas    | Heredadas              |
| AuditInterceptor global (CUD)                                                   | ✅ Implementado     | Heredado               |
| Token scope `mfa-setup` para MFA exigido y sin configurar                       | ❌ Brecha           | **Nuevo MOD02**        |
| Audit events: REFRESH, EMAIL_VERIFIED, PASSWORD_RESET_COMPLETED, ACCOUNT_LOCKED | ❌ Incompleto       | **Nuevo MOD02**        |
| Página `/auth/mfa/setup` en portal                                              | ❌ No existía       | **Nuevo MOD02**        |
| Flujo E2E completo primer acceso ADMIN                                          | ❌ No cubierto      | **Nuevo MOD02**        |

---

## 2. Arquitectura de Auth Empresarial

### 2.1 Pipeline de request autenticado

```mermaid
flowchart LR
    A[Cliente Web/Portal] -->|TLS + Rate Limiter| B[NestJS API]
    B --> C{JwtAuthGuard}
    C -->|Token inválido| D[401 Unauthorized]
    C -->|scope=mfa-setup| E{¿Ruta MFA?}
    E -->|No| F[403 Forbidden]
    E -->|Sí| G[AuthController /mfa/*]
    C -->|Token completo| H[TenantMiddleware]
    H --> I[RolesGuard]
    I --> J[AbacGuard]
    J --> K[AuthController]
    K --> L[AuthService]
    L --> M[(PostgreSQL\ntenant schema)]
    L --> N[(Redis\nJTI blacklist)]
    L --> O[(audit_logs)]
```

### 2.2 Nuevo: Scope Check en JwtAuthGuard

El JwtAuthGuard verifica el campo `scope` del payload JWT:

- Si `scope === 'mfa-setup'`: solo permite `POST /auth/mfa/setup` y `POST /auth/mfa/verify`. Cualquier otra ruta → HTTP 403.
- Si `scope` ausente o diferente: flujo normal (TenantMiddleware → RolesGuard → AbacGuard).

---

## 3. Flujos de Secuencia Críticos

### 3.1 Flujo de Primer Acceso ADMIN (nuevo en MOD02)

> Pasos 1 y 2 enmendados por [ADR-117](../adrs/ADR-117-Ingreso-con-Contrasena-Temporal-en-el-Portal.md) (2026-11-24).

```mermaid
sequenceDiagram
    participant C as Cliente (Portal)
    participant API as API /auth
    participant DB as PostgreSQL
    participant R as Redis

    Note over C,R: PASO 1 — Login con credenciales temporales
    C->>API: POST /auth/login {email, password, X-Tenant-Slug}
    API->>DB: Validar credenciales + passwordResetRequired=true
    API-->>C: 200 {accessToken scope='password-change', passwordResetRequired: true} (sin refresh ni cookies)
    C->>C: AuthProvider detecta 'password_reset_required' y guarda el token en memoria
    C->>C: redirect → /auth/change-password

    Note over C,R: PASO 2 — Cambiar password temporal
    C->>API: POST /auth/change-password {currentPassword, newPassword}
    API->>DB: Actualizar passwordHash, passwordResetRequired=false (y ACTIVE si estaba pendiente)
    API->>DB: Revocar todos los refresh tokens del usuario
    API->>R: Invalidar JTI del access token actual
    API-->>C: 200 OK
    C->>C: redirect → /auth/login

    Note over C,R: PASO 3 — Re-login (MFA exigido y sin configurar)
    C->>API: POST /auth/login {email, newPassword, X-Tenant-Slug}
    API->>DB: Validar credenciales — mfaEnabled=false, mfaRequired=true
    API->>API: Emitir accessToken scope='mfa-setup' (sin refresh token)
    API-->>C: 200 {accessToken, mfaSetupRequired: true}
    C->>C: AuthProvider detecta 'mfa_setup_required'
    C->>C: Almacena token limitado en localStorage
    C->>C: redirect → /auth/mfa/setup

    Note over C,R: PASO 4 — Configurar MFA
    C->>API: POST /auth/mfa/setup (Authorization: Bearer <token-limitado>)
    API->>API: JwtAuthGuard verifica scope='mfa-setup' + ruta permitida
    API->>R: Almacenar mfaSetupPending con secret TOTP
    API-->>C: 200 {qrCode, secret}
    C->>C: Usuario escanea QR con authenticator
    C->>API: POST /auth/mfa/verify {totpCode} (Bearer <token-limitado>)
    API->>R: Leer + validar secret TOTP
    API->>DB: mfaEnabled=true, mfaSecret=<cifrado>
    API->>DB: Audit: MFA_ENABLED
    API-->>C: 200 {message: 'MFA activado'}
    C->>C: Eliminar token limitado de localStorage
    C->>C: redirect → /auth/login

    Note over C,R: PASO 5 — Login final completo
    C->>API: POST /auth/login {email, password, totpCode, X-Tenant-Slug}
    API->>DB: Validar credenciales + TOTP + mfaEnabled=true
    API->>DB: Crear refresh token (familyId nuevo)
    API->>DB: Audit: LOGIN exitoso
    API-->>C: 200 {accessToken, refreshToken} (cookie httpOnly)
    C->>C: AuthProvider marca usuario como 'authenticated'
    C->>C: redirect → /dashboard
```

### 3.2 Flujo de MFA exigido por la cuenta o por la empresa

> Enmendado el 2026-12-23: no depende del rol ([ADR-020](../adrs/ADR-020-Seed-Inicial-Credenciales-Temporales.md), enmienda). Regla: DA-MOD02-03.

```mermaid
sequenceDiagram
    participant C as Cliente
    participant API as API /auth/login
    participant DB as PostgreSQL

    C->>API: POST /auth/login {email, password}
    API->>DB: Validar credenciales
    DB-->>API: User{mfaRequired, mfaEnabled: false, status: ACTIVE}

    alt MFA exigido (cuenta o empresa) y no configurado
        API->>API: Emitir accessToken con scope='mfa-setup'
        API-->>C: 200 {accessToken, mfaSetupRequired: true}
        Note over C: Sin refresh token — sesión limitada
    else MFA configurado — validar TOTP
        API->>API: Verificar TOTP code
        alt TOTP válido
            API-->>C: 200 {accessToken, refreshToken}
        else TOTP inválido
            API-->>C: 401 Unauthorized
        end
    end
```

### 3.3 Flujo de Recuperación de Contraseña

```mermaid
sequenceDiagram
    participant C as Cliente
    participant API as API /auth
    participant DB as PostgreSQL
    participant M as Mailer (externo)

    C->>API: POST /auth/forgot-password {email, tenantSlug}
    API-->>C: 200 OK (siempre — no revela si existe la cuenta)
    API->>DB: Si usuario existe → generar passwordResetToken + expiresAt
    API->>M: Enviar email con enlace de reset

    C->>API: POST /auth/reset-password {token, newPassword}
    API->>DB: Validar token + expiresAt
    API->>DB: Actualizar passwordHash + limpiar token
    API->>DB: Revocar todos los refresh tokens del usuario
    API->>DB: Audit: PASSWORD_RESET_COMPLETED
    API-->>C: 200 OK
    C->>C: redirect → /auth/login
```

---

## 4. Mapa Completo de Audit Events

### 4.1 Eventos existentes (MOD01)

| AuditAction           | Evento                         | Emitido en                |
| --------------------- | ------------------------------ | ------------------------- |
| `LOGIN`               | Login exitoso                  | `login()`                 |
| `LOGIN_FAILED`        | Intento fallido                | `registerFailedAttempt()` |
| `LOGOUT`              | Cierre de sesión               | `logout()`                |
| `MFA_ENABLED`         | MFA activado                   | `verifyMfa()`             |
| `MFA_DISABLED`        | MFA desactivado                | `disableMfa()`            |
| `PASSWORD_CHANGED`    | Cambio de password autenticado | `changePassword()`        |
| `MFA_SETUP_INITIATED` | Inicio de setup MFA            | `setupMfa()`              |

### 4.2 Eventos nuevos en MOD02

| AuditAction                | Evento                        | Emitido en                               | Brecha resuelta     |
| -------------------------- | ----------------------------- | ---------------------------------------- | ------------------- |
| `REFRESH`                  | Rotación de sesión exitosa    | `refreshTokens()`                        | RF-AUD-02           |
| `EMAIL_VERIFIED`           | Email verificado              | `verifyEmail()` (reemplaza UPDATE)       | RF-AUD-02 semántica |
| `PASSWORD_RESET_COMPLETED` | Reset de password completado  | `resetPassword()`                        | RF-AUD-02           |
| `ACCOUNT_LOCKED`           | Cuenta bloqueada por intentos | `registerFailedAttempt()` en 5to intento | RF-AUD-02           |

---

## 5. Contratos OpenAPI — Refinados

### 5.1 Endpoints core MOD02

| Método | Ruta                                     | Auth                                     | Descripción                                                |
| ------ | ---------------------------------------- | ---------------------------------------- | ---------------------------------------------------------- |
| `POST` | `/api/v1/auth/login`                     | Pública (X-Tenant-Slug)                  | Login. Retorna tokens completos o `mfaSetupRequired: true` |
| `POST` | `/api/v1/auth/refresh`                   | Cookie httpOnly                          | Rotación de refresh token                                  |
| `POST` | `/api/v1/auth/logout`                    | JWT Bearer                               | Revocación de sesión                                       |
| `GET`  | `/api/v1/auth/me`                        | JWT Bearer                               | Perfil del usuario autenticado                             |
| `POST` | `/api/v1/auth/mfa/setup`                 | JWT Bearer (scope: mfa-setup o completo) | Generar QR + secret TOTP                                   |
| `POST` | `/api/v1/auth/mfa/verify`                | JWT Bearer (scope: mfa-setup o completo) | Activar MFA con TOTP                                       |
| `POST` | `/api/v1/auth/mfa/disable`               | JWT Bearer (completo)                    | Desactivar MFA                                             |
| `POST` | `/api/v1/auth/forgot-password`           | Pública                                  | Solicitud de reset (siempre 200)                           |
| `POST` | `/api/v1/auth/reset-password`            | Pública (token en body)                  | Ejecutar reset de password                                 |
| `POST` | `/api/v1/auth/change-password`           | JWT Bearer                               | Cambiar password autenticado                               |
| `POST` | `/api/v1/auth/email/verify`              | Pública (token en body)                  | Verificar email                                            |
| `POST` | `/api/v1/auth/email/resend-verification` | JWT Bearer                               | Reenviar verificación                                      |

### 5.2 Respuesta de login extendida (nueva)

```typescript
// Cuando la cuenta o la empresa exige MFA y no está configurado:
{
  accessToken: string,       // scope: 'mfa-setup' — limitado a /mfa/setup y /mfa/verify
  mfaSetupRequired: true,
  refreshToken: ''           // vacío — no se emite refresh token
}

// Cuando se requiere TOTP (MFA configurado pero no enviado en este login):
{
  mfaRequired: true          // señal para que el frontend pida el código TOTP
}

// Login exitoso completo:
{
  accessToken: string,       // scope ausente — token completo
  user: { id, email, role, tenantId, mfaEnabled }
  // refreshToken viaja en cookie httpOnly
}
```

---

## 6. Arquitectura Frontend MOD02

### 6.1 Páginas del Portal (apps/portal)

| Ruta                    | Estado       | Cambio MOD02                                         |
| ----------------------- | ------------ | ---------------------------------------------------- |
| `/auth/login`           | ✅ Existe    | Extender LoginForm para manejar `mfa_setup_required` |
| `/auth/mfa/verify`      | ✅ Existe    | Sin cambios                                          |
| `/auth/change-password` | ✅ Existe    | Sin cambios                                          |
| `/auth/forgot-password` | ✅ Existe    | Sin cambios                                          |
| `/auth/reset-password`  | ✅ Existe    | Sin cambios                                          |
| `/auth/mfa/setup`       | ❌ No existe | **Crear nuevo — flujo primer acceso ADMIN**          |

### 6.2 Flujo AuthProvider extendido

```typescript
// Nuevos estados posibles del resultado de login():
type LoginResult =
  | 'authenticated' // flujo normal completo
  | 'mfa_required' // tiene MFA, no envió TOTP
  | 'password_reset_required' // primer acceso con password temporal
  | 'mfa_setup_required'; // nuevo MOD02: MFA exigido y sin configurar
```

### 6.3 Almacenamiento del token limitado

- Clave localStorage: `iwana.portal.mfa-setup-token`
- Solo existe durante el flujo de MFA setup.
- Se elimina inmediatamente después de activar MFA exitosamente.
- El `AuthProvider` NO lo considera como sesión autenticada — `user` permanece `null`.

---

## 7. Decisiones de Arquitectura

### DA-MOD02-01: Token de alcance limitado para MFA setup

**Contexto:** Los endpoints `/auth/mfa/setup` y `/auth/mfa/verify` son protegidos (requieren JWT). Sin token no se puede llamar a estos endpoints. El usuario llega al flujo de MFA setup con credenciales válidas pero sin MFA configurado.

**Decisión:** Emitir un access token RS256 con `scope: 'mfa-setup'` en el payload cuando la cuenta o la empresa exige MFA (DA-MOD02-03) pero `mfaEnabled === false`. Este token:

- Se firma con la misma clave RS256 (misma infraestructura).
- Incluye `sub`, `tenantId`, `schemaName`, `role`, `jti` y `scope: 'mfa-setup'`.
- Expira en 15 minutos (igual que el access token normal).
- NO incluye refresh token.
- El JwtAuthGuard verifica el scope y restringe las rutas accesibles.

**Alternativas descartadas:**

- Endpoints MFA públicos: aumenta superficie de ataque, permite ataques de setup sin autenticación.
- Flujo sin token (OTP por email): requiere infraestructura de mailer lista en este sprint.

**Consecuencia:** El JwtAuthGuard se extiende con lógica de scope routing. El frontend almacena el token temporalmente con clave diferente (`mfa-setup-token`) para no confundir con el access token de sesión normal.

### DA-MOD02-02: Separación documental sin ruptura de bounded context

**Decisión:** MOD02 no crea nuevos módulos NestJS ni nuevas entidades TypeORM. Opera sobre la misma base de código de MOD01 con extensiones puntuales. Los cambios son: nuevos enum values en `AuditAction`, extensión de `signAccessToken`, extensión de `JwtAuthGuard`, nueva página en portal.

### DA-MOD02-03: MFA exigido por la política de empresa (2026-12-09, SEC-01/SEC-02)

**Contexto:** la política `settings.features.mfa_required_all` ([ADR-045](../adrs/ADR-045-Consolidacion-Politica-MFA-Global-en-Access.md)) se guardaba, pero `auth` solo exigía MFA con `user.mfaRequired`.

**Decisión:**

- MFA exigido = `user.mfaRequired || mfa_required_all`. Se evalúa en `login` (sin MFA → flujo DA-MOD02-01), en `refreshTokens` y en `disableMfa` (→ 409).
- `auth` lee la política con `TenantMfaPolicyReadPort` (`tenant/ports/`), contra la base y no la caché; sin empresa o con un valor malformado exige MFA.
- El puerto vive en un módulo aparte, `TenantMfaPolicyReadModule`, porque `TenantModule` importa `AuthModule` y el import inverso cerraría un ciclo (excepción a DA-MOD02-02).
- La política se lee antes de la transacción: una activación simultánea se corrige en el siguiente refresh.
- Sesiones abiertas al activar la política: **se cortan en el siguiente refresh** si `!mfaEnabled` (familia revocada con `MFA_REQUIRED`, 401 `SessionEnded`); el siguiente login lleva a la inscripción. El access token vigente vive hasta su vencimiento (15 min, valor por defecto de `JWT_ACCESS_EXPIRATION`).
- Exigir `mfaRequired` a un usuario sin MFA revoca de inmediato sus sesiones (refresh y access, motivo `ADMIN`). El cambio queda auditado con `mfaRequired` antes y después.

**Alternativa descartada:** revocar en bloque al guardar la política. Obliga a `tenant` a escribir sesiones de `auth` y corta también a quien ya tiene MFA; la ganancia es como máximo un access token de 15 min.

**Riesgo aceptado:** quien inscribió MFA durante una sesión abierta sin TOTP conserva esa sesión hasta su vida máxima. DA-MOD02-04 lo cierra para las inscripciones nuevas; las sesiones completas de quien inscribió MFA antes de ese despliegue siguen vivas hasta su vida máxima.

**Escritura de `settings` (2026-12-23):** `PATCH /tenants/:id` valida `settings` y lo fusiona sobre el valor vigente con la fila bloqueada, igual que `PATCH /tenants/:id/settings`; una escritura que no toca `settings` no lo reescribe, así que ninguna apaga la política sin pedirlo.

### DA-MOD02-04: Inscribir MFA desde una sesión completa (2026-12-23)

**Contexto:** quien tuviera una sesión abierta ajena podía inscribir su propio segundo factor sin conocer la contraseña, y las sesiones anteriores seguían vivas.

**Decisión:**

- `POST /auth/mfa/setup` con una sesión completa exige `currentPassword`; el error cuenta como intento fallido de la cuenta, igual que en `mfa/disable`. Con el token `mfa-setup` no se pide: se emitió tras validar la contraseña y el ingreso no cambia.
- El secreto pendiente queda ligado a la contraseña y a su origen: con `mfa-setup`, al `jti` de ese token, así que solo lo confirma el ingreso que lo generó; con una sesión completa, a una clave propia sin `jti`, porque su access token puede renovarse entre `setup` y `verify`. Ninguna coincide con la clave anterior a esta decisión.
- Al confirmar en `POST /auth/mfa/verify`, con cualquiera de los dos tokens, se revocan todas las sesiones del usuario, incluida la actual (refresh y access, motivo `MFA_ENABLED`), en la transacción que activa el MFA. Si Redis falla, el MFA no queda activo. La respuesta borra las cookies y el usuario vuelve a ingresar.

---

## 8. Consideraciones de Seguridad

| Control                                   | Implementación                                                    |
| ----------------------------------------- | ----------------------------------------------------------------- |
| Token scope granular                      | `scope: 'mfa-setup'` rechazado fuera de rutas MFA                 |
| Sin refresh token en flujo MFA setup      | Previene sesión persistente con token limitado                    |
| Eliminación del token limitado post-setup | Evita reutilización después de activar MFA                        |
| Audit trail completo                      | REFRESH, EMAIL_VERIFIED, PASSWORD_RESET_COMPLETED, ACCOUNT_LOCKED |
| Respuesta genérica en forgot-password     | No revela existencia de cuenta (OWASP)                            |
| Rate limiting en endpoints de auth        | Heredado de MOD01                                                 |
| Logs sin PII ni tokens                    | Política global — no exentos en MOD02                             |

---

## 9. Plan de Testing

### 9.1 Cobertura objetivo

- Backend (auth.service.ts): >= 85% lines/functions, >= 80% branches.
- Frontend (portal pages + AuthProvider): compilación exitosa.

### 9.2 Tests nuevos requeridos

**Unitarios (auth.service.spec.ts):**

- `login()` con MFA exigido y sin configurar → retorna `mfaSetupRequired: true` + token con scope
- `login()` sin MFA exigido ni configurado → login normal, con cualquier rol
- `refreshTokens()` → emite audit REFRESH
- `resetPassword()` → emite audit PASSWORD_RESET_COMPLETED
- `registerFailedAttempt()` 5to intento → emite audit ACCOUNT_LOCKED
- `verifyEmail()` → emite audit EMAIL_VERIFIED (no UPDATE genérico)

**E2E Playwright (portal):**

- `portal-admin-first-access.spec.ts` — flujo completo 5 pasos
- `portal-password-recovery.spec.ts` — forgot-password → reset → login

---

## 10. Trazabilidad

| Artefacto         | Referencia                                                                                                                                                                                                        |
| ----------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| PRD-MOD02         | docs/prds/PRD-MOD02-DEFINICION-v1.0.md (v1.1)                                                                                                                                                                     |
| HLD-MOD01         | docs/hlds/HLD-MOD01-ARQUITECTURA-v1.0.md                                                                                                                                                                          |
| ADR-019           | JWT RS256 + refresh rotation                                                                                                                                                                                      |
| ADR-020           | Seed inicial ADMIN por tenant                                                                                                                                                                                     |
| ADR-023           | shadcn/ui + Radix + Tailwind 4 CSS-first (Referencia TailAdmin para shell de dashboard)                                                                                                                           |
| _sin ADR_         | Auth híbrida frontend (proxy cookie + AuthProvider) — decisión de implementación, no normada. [ADR-019](../adrs/ADR-019-JWT-RS256-Refresh-Rotation.md) cubre JWT/cookie httpOnly, **no** el patrón `AuthProvider` |
| _sin ADR_         | react-hook-form + zod para formularios — decisión de implementación, no normada. Los ADRs que citan Zod lo hacen para validación backend en boundaries HTTP, no como stack de formularios de frontend             |
| Informe de sprint | docs/informes/INFORME-MOD02-SPRINT-01-v1.0.md                                                                                                                                                                     |
