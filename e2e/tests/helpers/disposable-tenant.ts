import { test } from '@playwright/test';

/**
 * Tiempo del `beforeAll` que crea una empresa desechable (ADR-120 ola 7, D-7). El hook no hereda el
 * `test.setTimeout` del `describe`: usa los 30 s de la config del portal. Aprovisionar la empresa
 * (hasta 120 s de sondeo) y recuperar a su administrador espera, cada vez, la siguiente ventana TOTP
 * de 30 s (la API rechaza reusar un paso, SR7-06): operador, confirmación, login y desactivación.
 */
export const DISPOSABLE_TENANT_SETUP_TIMEOUT_MS = 420_000;

/** Primera línea de todo `beforeAll` que llame a `createDisposableTenant`. */
export function allowDisposableTenantSetup(): void {
  test.setTimeout(DISPOSABLE_TENANT_SETUP_TIMEOUT_MS);
}
