/**
 * Recuperación del administrador de una empresa de prueba para los E2E (ADR-120 ola 7, D-7).
 *
 * `POST /tenants/:id/admin-recovery` exige el motivo y el TOTP del operador de plataforma, y deja
 * al administrador con `mfaRequired=true` y sin MFA. El alias retirado dejaba la cuenta sin MFA, y
 * los E2E (API y portal) entran con clave sola. Estas funciones hacen la recuperación y devuelven
 * la cuenta a ese estado: el administrador inscribe un MFA efímero, se quita la exigencia y se
 * desactiva. Solo se usa con empresas efímeras de prueba.
 *
 * Usa `fetch`, no el cliente de Playwright: ni claves, ni secretos, ni códigos quedan en trazas, y
 * ningún error lleva el cuerpo de la respuesta (trae la clave temporal).
 */
import { randomUUID } from 'node:crypto';
import { nextTotpCode } from './platform-session.mjs';

export const E2E_ADMIN_RECOVERY_REASON =
  'Preparación de una empresa efímera para pruebas E2E automatizadas';

async function call(apiUrl, path, { method = 'POST', token, slug, headers = {}, body } = {}) {
  const response = await fetch(`${apiUrl}${path}`, {
    method,
    headers: {
      'content-type': 'application/json',
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      ...(slug ? { 'x-tenant-slug': slug } : {}),
      ...headers,
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const json = await response.json().catch(() => null);
  return { status: response.status, data: json?.data ?? null, code: json?.code ?? null };
}

function expectStatus(result, expected, label) {
  if (result.status !== expected) {
    const code = typeof result.code === 'string' ? ` (${result.code})` : '';
    throw new Error(`${label}: HTTP ${result.status}${code}.`);
  }
  return result.data ?? {};
}

/** `sub` del JWT, sin verificar la firma: solo para apuntar al propio usuario. */
function subjectOf(accessToken) {
  const payload = JSON.parse(Buffer.from(accessToken.split('.')[1] ?? '', 'base64url').toString());
  if (typeof payload.sub !== 'string' || !payload.sub) throw new Error('El JWT no trae sub.');
  return payload.sub;
}

/**
 * Cuerpo de la recuperación: el motivo y un TOTP del operador de plataforma que este proceso no
 * ha usado (el servidor lo consume). Pide `E2E_PLATFORM_TOTP_SECRET`, como el login con MFA.
 */
export async function adminRecoveryBody({ adminEmail } = {}) {
  const secret = process.env.E2E_PLATFORM_TOTP_SECRET;
  if (!secret) throw new Error('La recuperación del administrador exige E2E_PLATFORM_TOTP_SECRET.');
  return {
    reason: E2E_ADMIN_RECOVERY_REASON,
    totpCode: await nextTotpCode(secret),
    ...(adminEmail ? { adminEmail } : {}),
  };
}

/**
 * Recupera al administrador principal de la empresa. Devuelve `{ adminEmail, temporaryPassword }`.
 * `apiUrl` incluye el prefijo `/api/v1`.
 */
export async function recoverTenantAdmin({ apiUrl, platformToken, tenantId, adminEmail }) {
  const result = await call(apiUrl, `/tenants/${tenantId}/admin-recovery`, {
    token: platformToken,
    headers: { 'idempotency-key': `e2e-${randomUUID()}` },
    body: await adminRecoveryBody({ adminEmail }),
  });
  const data = expectStatus(result, 200, 'Recuperación del administrador');
  if (typeof data.adminEmail !== 'string' || typeof data.temporaryPassword !== 'string') {
    throw new Error('La recuperación no devolvió las credenciales temporales.');
  }
  return { adminEmail: data.adminEmail, temporaryPassword: data.temporaryPassword };
}

/**
 * Desde un administrador con clave propia (primer ingreso ya hecho), devuelve su sesión completa
 * y sin MFA. Si el login ya entrega sesión completa, no toca nada.
 */
export async function clearRecoveredAdminMfa({ apiUrl, slug, email, password }) {
  const login = (extra = {}) =>
    call(apiUrl, '/auth/login', { slug, body: { email, password, ...extra } });

  const first = expectStatus(await login(), 200, 'Login del administrador');
  if (!first.mfaSetupRequired) return first.accessToken;

  // 1. Inscribe un MFA con el token acotado de configuración.
  const setup = expectStatus(
    await call(apiUrl, '/auth/mfa/setup', { token: first.accessToken, slug, body: {} }),
    200,
    'Inicio del MFA del administrador',
  );
  const secret = setup.otpauthUri ? new URL(setup.otpauthUri).searchParams.get('secret') : null;
  if (!secret) throw new Error('La configuración de MFA no devolvió el secreto.');
  expectStatus(
    await call(apiUrl, '/auth/mfa/verify', {
      token: first.accessToken,
      slug,
      body: { totpCode: await nextTotpCode(secret) },
    }),
    200,
    'Confirmación del MFA del administrador',
  );

  // 2. Sesión completa con el MFA; con ella se quita la exigencia y se desactiva.
  const full = expectStatus(
    await login({ totpCode: await nextTotpCode(secret) }),
    200,
    'Login del administrador con MFA',
  );
  if (!full.accessToken || full.mfaSetupRequired) {
    throw new Error('El login con MFA no entregó la sesión completa.');
  }
  expectStatus(
    await call(apiUrl, `/users/${subjectOf(full.accessToken)}`, {
      method: 'PATCH',
      token: full.accessToken,
      slug,
      headers: { 'idempotency-key': `e2e-${randomUUID()}` },
      body: { mfaRequired: false },
    }),
    200,
    'Retiro de la exigencia de MFA',
  );
  expectStatus(
    await call(apiUrl, '/auth/mfa/disable', {
      token: full.accessToken,
      slug,
      body: { password, totpCode: await nextTotpCode(secret) },
    }),
    200,
    'Desactivación del MFA del administrador',
  );

  const final = expectStatus(await login(), 200, 'Login final del administrador');
  if (!final.accessToken || final.mfaSetupRequired || final.mfaRequired) {
    throw new Error('El administrador sigue exigiendo MFA tras desactivarlo.');
  }
  return final.accessToken;
}

/**
 * Recuperación completa para un spec: recupera al administrador, hace su primer ingreso con
 * `newPassword` y lo deja sin MFA. Devuelve `{ adminEmail, accessToken }`.
 */
export async function provisionTenantAdminAccess({
  apiUrl,
  platformToken,
  tenantId,
  slug,
  newPassword,
  adminEmail,
}) {
  const recovered = await recoverTenantAdmin({ apiUrl, platformToken, tenantId, adminEmail });
  const initial = expectStatus(
    await call(apiUrl, '/auth/login', {
      slug,
      body: { email: recovered.adminEmail, password: recovered.temporaryPassword },
    }),
    200,
    'Primer login del administrador',
  );
  expectStatus(
    await call(apiUrl, '/auth/change-password', {
      token: initial.accessToken,
      slug,
      body: { currentPassword: recovered.temporaryPassword, newPassword },
    }),
    200,
    'Cambio de contraseña del administrador',
  );
  const accessToken = await clearRecoveredAdminMfa({
    apiUrl,
    slug,
    email: recovered.adminEmail,
    password: newPassword,
  });
  return { adminEmail: recovered.adminEmail, accessToken };
}
