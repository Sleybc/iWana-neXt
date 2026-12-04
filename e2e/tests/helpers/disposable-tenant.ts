import { test, type APIRequestContext } from '@playwright/test';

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

/** Estado de la empresa desechable de un spec, tal como lo guarda su módulo. */
export interface DisposableTenantRef {
  api: APIRequestContext | undefined;
  /** Prefijo de la API, p. ej. `/api/v1`. */
  apiPrefix: string;
  platformToken: string | undefined;
  tenantId: string | undefined;
}

// Playwright corre el `afterAll` aunque el `beforeAll` falle: la limpieza ya hecha no se repite.
const retiredTenantIds = new Set<string>();

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * Desactiva la empresa desechable (PATCH 200) y la da de baja (DELETE 204). Si alguna respuesta no
 * es la esperada lanza un error que nombra el paso y la empresa: antes la limpieza ignoraba el
 * estado y la empresa quedaba ACTIVA sin aviso. Un 404 cuenta como «ya no existe». Sin API, token
 * o empresa (la preparación no llegó a crearla) no hay nada que limpiar.
 */
export async function retireDisposableTenant(ref: DisposableTenantRef): Promise<void> {
  const { api, apiPrefix, platformToken, tenantId } = ref;
  if (!api || !platformToken || !tenantId || retiredTenantIds.has(tenantId)) return;

  const headers = { Authorization: `Bearer ${platformToken}` };
  const deactivated = await api.fetch(`${apiPrefix}/tenants/${tenantId}`, {
    method: 'PATCH',
    headers,
    data: { status: 'INACTIVE' },
  });
  if (deactivated.status() !== 404 && !deactivated.ok()) {
    throw new Error(
      `Limpieza E2E: no se pudo desactivar la empresa desechable ${tenantId} (PATCH respondió ${deactivated.status()}). Sigue ACTIVA: desactívala a mano.`,
    );
  }
  const deleted = await api.fetch(`${apiPrefix}/tenants/${tenantId}`, {
    method: 'DELETE',
    headers,
  });
  if (deleted.status() !== 404 && deleted.status() !== 204) {
    throw new Error(
      `Limpieza E2E: la empresa desechable ${tenantId} quedó INACTIVA pero no se dio de baja (DELETE respondió ${deleted.status()}).`,
    );
  }
  retiredTenantIds.add(tenantId);
}

/**
 * Para el `catch` del `beforeAll`: corre la limpieza y relanza el fallo de preparación. Si la
 * limpieza también falla, el error lo dice y conserva la causa original en `cause`; nunca la traga.
 */
export async function rethrowAfterCleanup(
  setupError: unknown,
  cleanup: () => Promise<void>,
): Promise<never> {
  try {
    await cleanup();
  } catch (cleanupError) {
    throw new Error(
      `${errorMessage(setupError)}\n[Además la limpieza de la empresa desechable falló: ${errorMessage(cleanupError)}]`,
      { cause: setupError },
    );
  }
  throw setupError;
}
