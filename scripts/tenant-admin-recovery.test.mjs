import assert from 'node:assert/strict';
import { afterEach, beforeEach, test } from 'node:test';
import {
  E2E_ADMIN_RECOVERY_REASON,
  adminRecoveryBody,
  clearRecoveredAdminMfa,
  provisionTenantAdminAccess,
  recoverTenantAdmin,
} from './lib/tenant-admin-recovery.mjs';

// Semillas públicas de RFC 6238: una para el operador y otra para el administrador de la empresa.
const OPERATOR_SECRET = 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ';
const ADMIN_SECRET = 'MFRGGZDFMZTWQ2LKNNWG23TPOBYXE43U';
const API = 'http://api.test/api/v1';
const originalFetch = globalThis.fetch;
const originalNow = Date.now;
const subject = 'user-1';
const jwt = `h.${Buffer.from(JSON.stringify({ sub: subject })).toString('base64url')}.s`;
let calls;

/** API simulada: `mfaRequired` reproduce la cuenta que deja la recuperación (SR7-06). */
function fakeApi({ mfaRequired }) {
  const state = { mfaEnabled: false, mfaRequired };
  calls = [];
  globalThis.fetch = async (url, init) => {
    const path = new URL(url).pathname.replace('/api/v1', '');
    const body = init.body ? JSON.parse(init.body) : {};
    calls.push({ path, method: init.method, headers: init.headers, body });
    const reply = (status, data, code) => ({ status, json: async () => ({ data, code }) });
    if (path.endsWith('/admin-recovery')) {
      return reply(200, { adminEmail: 'admin@example.invalid', temporaryPassword: 'Temp-1' });
    }
    if (path === '/auth/login') {
      if (body.password === 'Temp-1')
        return reply(200, { accessToken: jwt, passwordResetRequired: true });
      if (state.mfaEnabled && !body.totpCode)
        return reply(200, { accessToken: '', mfaRequired: true });
      if (state.mfaRequired && !state.mfaEnabled) {
        return reply(200, { accessToken: jwt, mfaSetupRequired: true });
      }
      return reply(200, { accessToken: jwt });
    }
    if (path === '/auth/change-password') return reply(200, { message: 'ok' });
    if (path === '/auth/mfa/setup') {
      return reply(200, { otpauthUri: `otpauth://totp/x?secret=${ADMIN_SECRET}` });
    }
    if (path === '/auth/mfa/verify') {
      state.mfaEnabled = true;
      return reply(200, { mfaEnabled: true });
    }
    if (path === `/users/${subject}`) {
      state.mfaRequired = body.mfaRequired;
      return reply(200, {});
    }
    if (path === '/auth/mfa/disable') {
      state.mfaEnabled = false;
      return reply(200, { mfaEnabled: false });
    }
    return reply(404, null);
  };
}

beforeEach(() => {
  // Cada lectura del reloj avanza un paso: el helper nunca espera de verdad.
  let now = originalNow();
  Date.now = () => (now += 30_000);
  process.env.E2E_PLATFORM_TOTP_SECRET = OPERATOR_SECRET;
});
afterEach(() => {
  globalThis.fetch = originalFetch;
  Date.now = originalNow;
  delete process.env.E2E_PLATFORM_TOTP_SECRET;
});

test('el cuerpo lleva el motivo válido y un TOTP; sin secreto del operador falla', async () => {
  const body = await adminRecoveryBody({ adminEmail: 'a@example.invalid' });
  assert.equal(body.reason, E2E_ADMIN_RECOVERY_REASON);
  assert.ok(body.reason.length >= 20 && body.reason.length <= 500);
  assert.match(body.totpCode, /^\d{6}$/u);
  assert.equal(body.adminEmail, 'a@example.invalid');
  assert.notEqual((await adminRecoveryBody()).totpCode, body.totpCode);

  delete process.env.E2E_PLATFORM_TOTP_SECRET;
  await assert.rejects(adminRecoveryBody(), /E2E_PLATFORM_TOTP_SECRET/u);
});

test('la recuperación va a admin-recovery con clave de idempotencia y token de plataforma', async () => {
  fakeApi({ mfaRequired: true });
  const result = await recoverTenantAdmin({ apiUrl: API, platformToken: 'p', tenantId: 't-1' });
  assert.deepEqual(result, { adminEmail: 'admin@example.invalid', temporaryPassword: 'Temp-1' });
  const [call] = calls;
  assert.equal(call.path, '/tenants/t-1/admin-recovery');
  assert.match(call.headers['idempotency-key'], /^e2e-/u);
  assert.equal(call.headers.authorization, 'Bearer p');
  assert.match(call.body.totpCode, /^\d{6}$/u);
});

test('con MFA exigido lo inscribe, quita la exigencia y lo desactiva, en ese orden', async () => {
  fakeApi({ mfaRequired: true });
  const token = await clearRecoveredAdminMfa({
    apiUrl: API,
    slug: 'srqa',
    email: 'admin@example.invalid',
    password: 'Nueva-1',
  });
  assert.equal(token, jwt);
  assert.deepEqual(
    calls.map((call) => call.path),
    [
      '/auth/login',
      '/auth/mfa/setup',
      '/auth/mfa/verify',
      '/auth/login',
      `/users/${subject}`,
      '/auth/mfa/disable',
      '/auth/login',
    ],
  );
  assert.ok(calls.every((call) => call.headers['x-tenant-slug'] === 'srqa'));
  const codes = [calls[2].body.totpCode, calls[3].body.totpCode, calls[5].body.totpCode];
  assert.ok(codes.every((code) => /^\d{6}$/u.test(code)));
  assert.equal(new Set(codes).size, 3);
  assert.deepEqual(calls[4].body, { mfaRequired: false });
  assert.match(calls[4].headers['idempotency-key'], /^e2e-/u);
  assert.equal(calls[5].body.password, 'Nueva-1');
});

test('sin MFA exigido no toca nada', async () => {
  fakeApi({ mfaRequired: false });
  await clearRecoveredAdminMfa({
    apiUrl: API,
    slug: 's',
    email: 'a@example.invalid',
    password: 'x',
  });
  assert.equal(calls.length, 1);
});

test('el flujo de un spec hace recuperación, primer ingreso cambio de clave y limpieza', async () => {
  fakeApi({ mfaRequired: true });
  const result = await provisionTenantAdminAccess({
    apiUrl: API,
    platformToken: 'p',
    tenantId: 't-1',
    slug: 'srqa',
    newPassword: 'Nueva-1',
  });
  assert.deepEqual(result, { adminEmail: 'admin@example.invalid', accessToken: jwt });
  assert.deepEqual(
    calls.slice(0, 3).map((call) => call.path),
    ['/tenants/t-1/admin-recovery', '/auth/login', '/auth/change-password'],
  );
  assert.equal(calls[2].body.currentPassword, 'Temp-1');
  assert.equal(calls.at(-1).path, '/auth/login');
});

test('un fallo no filtra el cuerpo de la respuesta', async () => {
  globalThis.fetch = async () => ({
    status: 403,
    json: async () => ({ code: 'AUTH_MFA_CODE_INVALID', data: { temporaryPassword: 'Secreta-1' } }),
  });
  await assert.rejects(
    recoverTenantAdmin({ apiUrl: API, platformToken: 'p', tenantId: 't-1' }),
    (error) =>
      /HTTP 403 \(AUTH_MFA_CODE_INVALID\)/u.test(error.message) && !/Secreta/u.test(error.message),
  );
});
