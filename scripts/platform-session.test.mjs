import assert from 'node:assert/strict';
import { afterEach, beforeEach, test } from 'node:test';
import {
  enrollPlatformMfa,
  loginPlatform,
  nextTotpCode,
  platformAccessToken,
  totpCode,
} from './lib/platform-session.mjs';

// Semilla pública de RFC 6238, apéndice B.
const SECRET = 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ';
const credentials = { apiUrl: 'http://api.test', email: 'a@example.invalid', password: 'x' };
const originalFetch = globalThis.fetch;
const originalNow = Date.now;
const originalSetTimeout = globalThis.setTimeout;
let calls;

function reply(...responses) {
  calls = [];
  globalThis.fetch = async (url, init) => {
    calls.push({ url, body: JSON.parse(init.body) });
    const [status, body] = responses.shift();
    return { status, json: async () => body };
  };
}

beforeEach(() => {
  // Cada lectura del reloj avanza un paso: el helper nunca espera de verdad.
  let now = originalNow();
  Date.now = () => (now += 30_000);
  process.env.E2E_PLATFORM_TOTP_SECRET = SECRET;
});
afterEach(() => {
  globalThis.fetch = originalFetch;
  Date.now = originalNow;
  globalThis.setTimeout = originalSetTimeout;
  delete process.env.E2E_PLATFORM_TOTP_SECRET;
});

test('genera los códigos de RFC 6238', () => {
  assert.equal(totpCode(SECRET, Math.floor(59 / 30)), '287082');
  assert.equal(totpCode(SECRET, Math.floor(1111111109 / 30)), '081804');
  assert.equal(totpCode(SECRET, Math.floor(20000000000 / 30)), '353130');
});

test('sin MFA entra con una sola petición', async () => {
  reply([200, { data: { accessToken: 't' } }]);
  assert.equal((await loginPlatform(credentials)).accessToken, 't');
  assert.equal(calls.length, 1);
});

test('con MFA envía el código y no reintenta una cuenta bloqueada', async () => {
  reply(
    [200, { data: { accessToken: '', mfaRequired: true } }],
    [401, { code: 'AUTH_ACCOUNT_LOCKED' }],
  );
  await assert.rejects(loginPlatform(credentials), /HTTP 401/u);
  assert.match(calls[1].body.totpCode, /^\d{6}$/u);
  assert.equal(calls.length, 2);
});

test('tras un 401 espera y usa otro código', async () => {
  reply(
    [200, { data: { accessToken: '', mfaRequired: true } }],
    [401, {}],
    [200, { data: { accessToken: 't' } }],
  );
  await loginPlatform(credentials);
  assert.notEqual(calls[1].body.totpCode, calls[2].body.totpCode);
});

test('reutiliza la sesión y no inscribe', async () => {
  reply([200, { data: { accessToken: 't' } }]);
  assert.equal(await platformAccessToken(credentials), 't');
  assert.equal(await platformAccessToken(credentials), 't');
  assert.equal(calls.length, 1);
  reply([200, { data: { accessToken: 's', mfaSetupRequired: true } }]);
  await assert.rejects(platformAccessToken({ ...credentials, email: 'b@example.invalid' }), /MFA/u);
  assert.equal(calls.length, 1);
});

test('inscribe y devuelve el secreto', async () => {
  reply([200, { data: { otpauthUri: `otpauth://totp/x?secret=${SECRET}` } }], [204, null]);
  let saved;
  assert.equal(await enrollPlatformMfa('http://api.test', 't', (s) => (saved = s)), SECRET);
  assert.equal(saved, SECRET);
});

test('entrega el secreto aunque la confirmación falle', async () => {
  reply([200, { data: { otpauthUri: `otpauth://totp/x?secret=${SECRET}` } }], [500, null]);
  let saved;
  await assert.rejects(
    enrollPlatformMfa('http://api.test', 't', (s) => (saved = s)),
    /HTTP 500/u,
  );
  assert.equal(saved, SECRET);
});

// Reloj simulado: `setTimeout` avanza el reloj y registra cuánto se esperó, sin esperar de verdad.
function fakeClock(startMs) {
  let now = startMs;
  const sleeps = [];
  Date.now = () => now;
  globalThis.setTimeout = (callback, ms) => {
    sleeps.push(ms);
    now += ms;
    queueMicrotask(callback);
  };
  return { sleeps, step: () => Math.floor(now / 1000 / 30) };
}

// Un secreto por prueba: el último paso usado vive en el módulo y el reloj simulado parte de cero.
const SECRET_A = 'MFRGGZDFMZTWQ2LKNNWG23TPOBYXE43U';
const SECRET_B = 'MFRGGZDFMZTWQ2LKNNWG23TPOBYXE43V';
const SECRET_C = 'MFRGGZDFMZTWQ2LKNNWG23TPOBYXE43W';
const SECRET_D = 'MFRGGZDFMZTWQ2LKNNWG23TPOBYXE43X';
// Un paso entero más 5 s: lejos de ambos bordes.
const stepStart = (n) => n * 30_000;

test('dos códigos seguidos salen sin esperar: el paso actual y el siguiente', async () => {
  const clock = fakeClock(stepStart(1_000_000) + 5_000);
  assert.equal(await nextTotpCode(SECRET_A), totpCode(SECRET_A, 1_000_000));
  assert.equal(await nextTotpCode(SECRET_A), totpCode(SECRET_A, 1_000_001));
  assert.deepEqual(clock.sleeps, []);
});

test('un tercer código espera al cambio de paso y usa el posterior al último', async () => {
  const clock = fakeClock(stepStart(2_000_000) + 5_000);
  await nextTotpCode(SECRET_B);
  await nextTotpCode(SECRET_B);
  assert.equal(await nextTotpCode(SECRET_B), totpCode(SECRET_B, 2_000_002));
  // Espera hasta entrar en el paso 2_000_001 (25 s) y ni un segundo más.
  assert.equal(clock.step(), 2_000_001);
  assert.ok(clock.sleeps.length > 0 && clock.sleeps.reduce((a, b) => a + b) <= 25_000);
});

test('cada secreto lleva su propio paso', async () => {
  const clock = fakeClock(stepStart(3_000_000) + 5_000);
  await nextTotpCode(SECRET_C);
  await nextTotpCode(SECRET_C);
  assert.equal(await nextTotpCode(SECRET_D), totpCode(SECRET_D, 3_000_000));
  assert.deepEqual(clock.sleeps, []);
});
