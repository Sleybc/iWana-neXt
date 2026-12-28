export type TenantResolutionSource = 'input' | 'env' | 'storage' | 'none';

export interface ResolvedTenantSlug {
  slug: string;
  source: TenantResolutionSource;
  isLocked: boolean;
}

export const TENANT_SLUG_STORAGE_KEY = 'iwana.portal.tenant-slug';
export const TENANT_SCOPE_CHANGED_EVENT = 'iwana:tenant-scope-changed';
export const TENANT_SCOPE_CHANGED_STORAGE_KEY = 'iwana.portal.tenant-scope-changed';

const LEGACY_TEST_TENANT_SLUG = 'test-isp';
let scopeChangeSequence = 0;

function announceTenantScopeChanged(): void {
  window.dispatchEvent(new CustomEvent(TENANT_SCOPE_CHANGED_EVENT));
  window.localStorage.setItem(
    TENANT_SCOPE_CHANGED_STORAGE_KEY,
    `${Date.now()}:${++scopeChangeSequence}`,
  );
}

export function normalizeTenantSlug(value: string | null | undefined): string {
  return value?.trim().toLowerCase() ?? '';
}

function sanitizeStoredSlug(value: string): string {
  if (value === LEGACY_TEST_TENANT_SLUG) {
    return '';
  }

  return value;
}

export function readStoredTenantSlug(): string {
  if (typeof window === 'undefined') {
    return '';
  }

  const storedSlug = normalizeTenantSlug(window.localStorage.getItem(TENANT_SLUG_STORAGE_KEY));
  return sanitizeStoredSlug(storedSlug);
}

export function persistTenantSlug(tenantSlug: string): void {
  if (typeof window === 'undefined') {
    return;
  }

  const previousSlug = readStoredTenantSlug();
  const normalizedSlug = normalizeTenantSlug(tenantSlug);

  if (!normalizedSlug) {
    window.localStorage.removeItem(TENANT_SLUG_STORAGE_KEY);
  } else {
    window.localStorage.setItem(TENANT_SLUG_STORAGE_KEY, normalizedSlug);
  }

  if (previousSlug !== normalizedSlug) {
    announceTenantScopeChanged();
  }
}

export function clearTenantSlugFromStorage(): void {
  if (typeof window === 'undefined') {
    return;
  }

  window.localStorage.removeItem(TENANT_SLUG_STORAGE_KEY);
  announceTenantScopeChanged();
}

let forcedReload = false;

// Se registra al cargar el módulo, antes que cualquier formulario: en `window` los escuchas de
// `beforeunload` corren por orden de registro (Chromium, aun en captura), así que solo el primero
// puede impedir que las guardias de cambios sin guardar pregunten.
if (typeof window !== 'undefined') {
  window.addEventListener('beforeunload', (event) => {
    if (forcedReload) event.stopImmediatePropagation();
  });
  // Restaurada desde la caché de página («atrás»), seguiría oculta y con los datos viejos.
  window.addEventListener('pageshow', (event) => {
    if (forcedReload && event.persisted) window.location.reload();
  });
}

/**
 * Carga completa de una ruta del portal: descarta el estado en memoria del cliente (React, caché del
 * router y cachés de módulo). Se usa cuando la sesión puede pasar a otra persona o a otra empresa.
 *
 * No pregunta por cambios sin guardar: cancelar el aviso dejaría a la vista datos de la sesión
 * anterior y guardaría con la nueva. La pantalla se oculta ya: si la carga tarda o la detienen, no
 * queda a la vista ni se puede guardar desde ella.
 */
export function reloadPortalAt(path: '/dashboard' | '/auth/login'): void {
  forcedReload = true;
  document.documentElement.style.visibility = 'hidden';
  window.location.replace(path);
}

export function resolveTenantSlug(inputSlug?: string | null): ResolvedTenantSlug {
  const envSlug = normalizeTenantSlug(process.env.NEXT_PUBLIC_TENANT_SLUG);
  if (envSlug) {
    return {
      slug: envSlug,
      source: 'env',
      isLocked: true,
    };
  }

  const normalizedInput = normalizeTenantSlug(inputSlug);
  if (normalizedInput) {
    return {
      slug: normalizedInput,
      source: 'input',
      isLocked: false,
    };
  }

  const storedSlug = readStoredTenantSlug();
  if (storedSlug) {
    return {
      slug: storedSlug,
      source: 'storage',
      isLocked: false,
    };
  }

  return {
    slug: '',
    source: 'none',
    isLocked: false,
  };
}
