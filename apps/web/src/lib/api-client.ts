// apps/web/src/lib/api-client.ts

import type {
  PlatformHealthHistory,
  PlatformRole,
  PlatformUserDirectory,
  PlatformUsersSummary,
  PublicHealth,
  TenantStatusCounts,
  TenantStatusSummary,
  AuditHistoryGroup,
  AuditHistoryPart,
  AuditHistorySummary,
  AuditHistoryWindow,
  TenantStatusSummaryPeriodMonths,
  TenantUsage,
  TenantUsageVisibility,
  UpdateTenantUsageVisibility,
  UserStatus,
  AuditChangedFields,
} from '@iwana/shared';
import { reloadConsoleAt } from './session-sync';

/**
 * Cliente HTTP para @iwana/web — Portal Administrativo.
 * Conecta con la API en /api/v1 (proxy Next.js o directo en dev).
 * Endpoint de autenticación de plataforma: POST /auth/platform/login
 */

function resolveApiBase(): string {
  // C-4 (ADR-081): variable por aplicación. Vacía ⇒ same-origin `/api/v1`
  // (el rewrite de Next.js proxea al API; los mocks E2E interceptan sin CORS).
  const configuredApiBase = process.env.NEXT_PUBLIC_WEB_API_URL?.trim();

  if (!configuredApiBase) {
    return '/api/v1';
  }

  return configuredApiBase.replace(/\/$/, '');
}

const API_BASE = resolveApiBase();

interface PendingPlatformMfaLogin {
  email: string;
  password: string;
}

let pendingPlatformMfaLogin: PendingPlatformMfaLogin | null = null;
let refreshAccessTokenPromise: Promise<string> | null = null;

/**
 * Access token (y token limitado de primer ingreso `password-change`) en estado
 * del cliente, en memoria. Se pierde al recargar — aceptado por diseño (ADR-081,
 * decisión 6). El transporte de sesión es la cookie httpOnly emitida por el API.
 */
let inMemoryAccessToken: string | null = null;

export class ApiError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
    /** Cuerpo del error cuando el llamador lo necesita (p. ej. ventana y espera del 429 de la búsqueda). */
    public readonly details?: unknown,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

/** 429 y 5xx son pasajeros: la sesión puede seguir viva y vale la pena reintentar. */
function isTransientStatus(status: number): boolean {
  return status === 429 || status >= 500;
}

interface ApiEnvelope<T> {
  data: T;
}

function unwrapApiResponse<T>(body: unknown): T {
  if (!body || typeof body !== 'object') {
    return body as T;
  }

  const record = body as Record<string, unknown>;

  // Respuestas paginadas de auditoría conservan data + nextCursor en el cuerpo raíz.
  if (Array.isArray(record['data']) && 'nextCursor' in record) {
    return body as T;
  }

  // Payloads sin envelope (health, etc.) se devuelven tal cual.
  if (!('data' in record)) {
    return body as T;
  }

  return record['data'] as T;
}

export interface JwtProfile {
  sub: string;
  email: string;
  role: string;
  tenantId: string | null;
  schemaName: string | null;
  jti: string;
  type: 'platform' | 'tenant';
  /** Indica si el usuario debe cambiar su contrasena en el siguiente ingreso */
  passwordResetRequired?: boolean;
  iat?: number;
  exp?: number;
}

interface RequestOptions extends RequestInit {
  skipAuth?: boolean;
  skipRefreshRetry?: boolean;
}

function normalizeApiErrorMessage(payload: unknown): string {
  if (typeof payload === 'string' && payload.trim()) {
    return payload;
  }

  if (Array.isArray(payload)) {
    const messages = payload
      .map((entry) => normalizeApiErrorMessage(entry))
      .filter((message) => message.length > 0);
    return messages.join(' ');
  }

  if (payload && typeof payload === 'object') {
    const candidate = payload as { message?: unknown; error?: unknown };
    return (
      normalizeApiErrorMessage(candidate.message) || normalizeApiErrorMessage(candidate.error) || ''
    );
  }

  return '';
}

function isBrowser(): boolean {
  return typeof window !== 'undefined';
}

export function getStoredAccessToken(): string {
  return inMemoryAccessToken ?? '';
}

/**
 * Decodifica el payload de un JWT sin verificar la firma (solo cliente).
 * Retorna null si el token es inválido o está expirado.
 */
function decodeJwtPayload(token: string): { exp?: number } | null {
  try {
    const parts = token.split('.');
    if (parts.length !== 3) return null;
    const encodedPayload = parts[1];
    if (!encodedPayload) return null;
    const payload = JSON.parse(atob(encodedPayload.replace(/-/g, '+').replace(/_/g, '/'))) as {
      exp?: number;
    };
    return payload;
  } catch {
    return null;
  }
}

/**
 * Verifica si el access token almacenado tiene payload válido y no está expirado.
 * Usa un margen de 30 segundos para anticipar expiración inminente.
 */
export function isStoredTokenValid(): boolean {
  const token = getStoredAccessToken();
  if (!token) return false;
  const payload = decodeJwtPayload(token);
  if (!payload?.exp) return false;
  const nowSec = Math.floor(Date.now() / 1000);
  return payload.exp > nowSec + 30;
}

export function persistAccessToken(token: string): void {
  inMemoryAccessToken = token || null;
}

/**
 * La consola declara su superficie: si comparte host con el portal, el
 * navegador envía las cookies de ambos y la API debe usar la de plataforma.
 */
const SESSION_AUDIENCE_HEADERS = { 'X-Session-Audience': 'platform' } as const;

/** Tiempo máximo del cierre de sesión y de la renovación (el mismo del portal). */
const SESSION_TIMEOUT_MS = 12_000;

async function executeRefreshAccessToken(): Promise<string> {
  const res = await fetch(`${API_BASE}/auth/refresh`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...SESSION_AUDIENCE_HEADERS,
      // C-2 (ADR-081): el refresh se autentica por la cookie httpOnly de
      // refresh; todo método mutante cookie-autenticado exige la cabecera CSRF.
      'X-Requested-With': 'XMLHttpRequest',
    },
    credentials: 'include',
    // La renovación la comparten todas las peticiones: colgada, dejaría sin respuesta el cierre.
    signal: AbortSignal.timeout(SESSION_TIMEOUT_MS),
  });

  if (!res.ok) {
    // Ante un fallo pasajero ni se sale ni se borra el token. Cualquier otro rechazo (401, 403 de
    // empresa suspendida, 404) da la sesión por terminada.
    if (isTransientStatus(res.status)) {
      throw new ApiError(
        res.status,
        'SESSION_REFRESH_FAILED',
        'No pudimos renovar la sesión. Intenta de nuevo en un momento.',
      );
    }
    persistAccessToken('');
    throw new ApiError(401, 'SESSION_EXPIRED', 'La sesión expiró. Inicia sesión de nuevo.');
  }

  const body = (await res.json()) as ApiEnvelope<{ accessToken: string }>;
  persistAccessToken(body.data.accessToken);
  return body.data.accessToken;
}

async function refreshAccessToken(): Promise<string> {
  refreshAccessTokenPromise ??= executeRefreshAccessToken().finally(() => {
    refreshAccessTokenPromise = null;
  });

  return refreshAccessTokenPromise;
}

function wait(ms: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) {
    return Promise.reject(new DOMException('Operación cancelada.', 'AbortError'));
  }

  return new Promise((resolve, reject) => {
    const timeoutId = globalThis.setTimeout(resolve, ms);

    const abort = () => {
      globalThis.clearTimeout(timeoutId);
      reject(new DOMException('Operación cancelada.', 'AbortError'));
    };

    signal?.addEventListener('abort', abort, { once: true });
  });
}

async function authorizeAndFetch(path: string, options?: RequestOptions): Promise<Response> {
  const token = getStoredAccessToken();
  const headers = new Headers(options?.headers);
  headers.set('X-Session-Audience', SESSION_AUDIENCE_HEADERS['X-Session-Audience']);
  const isFormDataBody = typeof FormData !== 'undefined' && options?.body instanceof FormData;

  if (!headers.has('Content-Type') && options?.body !== undefined && !isFormDataBody) {
    headers.set('Content-Type', 'application/json');
  }

  if (!options?.skipAuth && token) {
    headers.set('Authorization', `Bearer ${token}`);
  }

  // C-2 (ADR-081): los métodos mutantes autenticados por cookie requieren una
  // cabecera personalizada que el navegador no adjunta cross-origin sin
  // preflight. GET/HEAD/OPTIONS y rutas públicas (skipAuth) quedan exentos.
  const method = (options?.method ?? 'GET').toUpperCase();
  const isMutatingMethod =
    method === 'POST' || method === 'PATCH' || method === 'PUT' || method === 'DELETE';
  if (isMutatingMethod && !options?.skipAuth && !headers.has('X-Requested-With')) {
    headers.set('X-Requested-With', 'XMLHttpRequest');
  }

  const res = await fetch(`${API_BASE}${path}`, {
    ...options,
    headers,
    credentials: 'include',
  });

  if (res.status === 401 && !options?.skipAuth && !options?.skipRefreshRetry) {
    try {
      const renewedToken = await refreshAccessToken();
      return authorizeAndFetch(path, {
        ...options,
        headers: {
          ...Object.fromEntries(headers.entries()),
          Authorization: `Bearer ${renewedToken}`,
        },
        skipRefreshRetry: true,
      });
    } catch (refreshError) {
      if (
        isBrowser() &&
        refreshError instanceof ApiError &&
        refreshError.code === 'SESSION_EXPIRED'
      ) {
        const nextPath = `${window.location.pathname}${window.location.search}`;
        const loginUrl = `/auth/login?next=${encodeURIComponent(nextPath)}&reason=session-expired`;
        reloadConsoleAt(loginUrl);

        // Promesa pendiente: evita overlay de runtime mientras redirige al login.
        return new Promise<Response>(() => {
          // Intencionalmente vacío.
        });
      }

      throw refreshError;
    }
  }

  return res;
}

async function request<T>(path: string, options?: RequestOptions): Promise<T> {
  const res = await authorizeAndFetch(path, options);

  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    throw new ApiError(
      res.status,
      typeof body['code'] === 'string' ? body['code'] : 'UNKNOWN',
      normalizeApiErrorMessage(body) || 'Error del servidor',
      body['details'] ?? body,
    );
  }

  if (res.status === 204) {
    return undefined as T;
  }

  const body = await res.json();
  return unwrapApiResponse<T>(body);
}

/** Respuesta binaria (CSV, etc.) con lectura de headers de exportación. */
export interface BlobDownloadResult {
  blob: Blob;
  truncated: boolean;
  filename: string | null;
}

function parseContentDispositionFilename(header: string | null): string | null {
  if (!header) return null;
  const utfMatch = /filename\*=UTF-8''([^;]+)/i.exec(header);
  if (utfMatch?.[1]) {
    try {
      return decodeURIComponent(utfMatch[1].trim());
    } catch {
      return utfMatch[1].trim();
    }
  }
  const plainMatch = /filename="?([^";]+)"?/i.exec(header);
  return plainMatch?.[1]?.trim() ?? null;
}

async function requestBlob(path: string, options?: RequestOptions): Promise<BlobDownloadResult> {
  const res = await authorizeAndFetch(path, options);

  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    throw new ApiError(
      res.status,
      typeof body['code'] === 'string' ? body['code'] : 'UNKNOWN',
      normalizeApiErrorMessage(body) || 'Error del servidor',
    );
  }

  const truncated = res.headers.get('X-Export-Truncated')?.toLowerCase() === 'true';
  const filename = parseContentDispositionFilename(res.headers.get('Content-Disposition'));
  const blob = await res.blob();
  return { blob, truncated, filename };
}

export interface PlatformLoginResponse {
  accessToken: string;
  mfaRequired?: boolean;
  mfaSetupRequired?: boolean;
  /**
   * true cuando la cuenta sigue usando la credencial de arranque. El accessToken
   * recibido tiene alcance limitado: solo sirve para POST /auth/change-password.
   * No intentes /auth/me con el — el guard responde 403.
   */
  passwordResetRequired?: boolean;
}

export function setPendingPlatformMfaLogin(payload: PendingPlatformMfaLogin): void {
  pendingPlatformMfaLogin = payload;
}

export function getPendingPlatformMfaLogin(): PendingPlatformMfaLogin | null {
  return pendingPlatformMfaLogin;
}

export function clearPendingPlatformMfaLogin(): void {
  pendingPlatformMfaLogin = null;
}

export const authApi = {
  platformLogin: async (email: string, password: string, totpCode?: string) => {
    const response = await request<PlatformLoginResponse>('/auth/platform/login', {
      method: 'POST',
      body: JSON.stringify({ email, password, ...(totpCode ? { totpCode } : {}) }),
      skipAuth: true,
      skipRefreshRetry: true,
    });

    if (response.accessToken && !response.mfaRequired) {
      persistAccessToken(response.accessToken);
    } else if (response.mfaRequired) {
      persistAccessToken('');
    }

    return response;
  },

  setupPlatformMfa: () =>
    request<{ qrCodeBase64: string; otpauthUri: string }>('/auth/platform/mfa/setup', {
      method: 'POST',
      skipRefreshRetry: true,
    }),

  verifyPlatformMfa: (totpCode: string) =>
    request<void>('/auth/platform/mfa/verify', {
      method: 'POST',
      body: JSON.stringify({ totpCode }),
      skipRefreshRetry: true,
    }),

  setupPlatformSelfMfa: (currentPassword: string) =>
    request<{ qrCodeBase64: string; otpauthUri: string; challenge: string }>(
      '/auth/platform/mfa/self/setup',
      { method: 'POST', body: JSON.stringify({ currentPassword }), skipRefreshRetry: true },
    ),

  verifyPlatformSelfMfa: (challenge: string, totpCode: string) =>
    request<void>('/auth/platform/mfa/self/verify', {
      method: 'POST',
      body: JSON.stringify({ challenge, totpCode }),
      skipRefreshRetry: true,
    }),

  me: () => request<JwtProfile>('/auth/me'),

  changePassword: (currentPassword: string, newPassword: string) =>
    request<{ message: string }>('/auth/change-password', {
      method: 'POST',
      body: JSON.stringify({ currentPassword, newPassword }),
      // Un 401 aqui significa "la contrasena actual no coincide", no "sesion
      // expirada". Sin esto el cliente intentaria /auth/refresh —que en el
      // primer ingreso de plataforma no existe, porque ese login no emite
      // refresh token— y expulsaria al usuario al login en vez de mostrarle el
      // error del formulario.
      skipRefreshRetry: true,
    }),

  logout: async () => {
    try {
      // Sin respuesta en 12 s es un fallo más: se avisa y se puede reintentar.
      await request<{ message: string }>('/auth/logout', {
        method: 'POST',
        signal: AbortSignal.timeout(SESSION_TIMEOUT_MS),
      });
    } catch (error) {
      // Sin respuesta, 429 o 5xx: la sesión sigue abierta, se avisa y se conserva el token en
      // memoria para reintentar. Con otro rechazo (401, 403, 404) reintentar no sirve: se limpia lo
      // local y se va al ingreso, aunque tras un 403 la cookie pueda seguir en el navegador.
      if (!(error instanceof ApiError) || isTransientStatus(error.status)) throw error;
    }
    persistAccessToken('');
    clearPendingPlatformMfaLogin();
  },

  /**
   * Verifica el email del usuario con el token recibido por correo.
   * Requiere header X-Tenant-Slug para identificar el tenant.
   */
  verifyEmail: (token: string, tenantSlug: string) =>
    request<{ message: string }>('/auth/email/verify', {
      method: 'POST',
      body: JSON.stringify({ token }),
      skipAuth: true,
      skipRefreshRetry: true,
      headers: { 'X-Tenant-Slug': tenantSlug },
    }),

  /**
   * Reenvía el correo de verificacion de email.
   * Requiere header X-Tenant-Slug para identificar el tenant.
   */
  resendVerification: (email: string, tenantSlug: string) =>
    request<{ message: string }>('/auth/email/resend-verification', {
      method: 'POST',
      body: JSON.stringify({ email }),
      skipAuth: true,
      skipRefreshRetry: true,
      headers: { 'X-Tenant-Slug': tenantSlug },
    }),
};

export interface PlatformUserProfile {
  id: string;
  email: string;
  role: string;
  status: string;
  mfaEnabled: boolean;
  firstName: string | null;
  lastName: string | null;
  phone: string | null;
  timezone: string;
  language: string;
  lastLoginAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface UpdatePlatformUserPayload {
  firstName?: string;
  lastName?: string;
  phone?: string;
  timezone?: string;
  language?: string;
}

export interface ChangePlatformUserLoginEmailPayload {
  email: string;
  currentPassword: string;
}

export interface ChangePlatformUserPasswordPayload {
  currentPassword: string;
  newPassword: string;
}

export interface BootstrapStatusResponse {
  hasUsers: boolean;
  pendingUser: boolean;
}

export interface CreateBootstrapUserPayload {
  email: string;
  password: string;
  confirmPassword: string;
}

export const platformUsersApi = {
  directory: (page: number, filters?: { search?: string; status?: UserStatus }) =>
    filters?.search || filters?.status
      ? request<PlatformUserDirectory>('/platform-users/search', {
          method: 'POST',
          body: JSON.stringify({ page, ...filters }),
        })
      : request<PlatformUserDirectory>(`/platform-users?page=${page}`),
  createDirectoryAccount: (account: {
    email: string;
    firstName: string;
    lastName: string;
    role: PlatformRole;
  }) =>
    request<{ id: string; temporaryPassword: string }>('/platform-users', {
      method: 'POST',
      body: JSON.stringify(account),
    }),
  updateDirectoryName: (id: string, name: { firstName: string; lastName: string }) =>
    request<void>(`/platform-users/${encodeURIComponent(id)}/name`, {
      method: 'PATCH',
      body: JSON.stringify(name),
    }),
  /** Conteos del equipo interno (PlatformUsersSummary v1.0). */
  summary: () => request<PlatformUsersSummary>('/platform-users/summary'),

  me: () => request<PlatformUserProfile>('/platform-users/me'),

  updateMe: (data: UpdatePlatformUserPayload) =>
    request<PlatformUserProfile>('/platform-users/me', {
      method: 'PATCH',
      body: JSON.stringify(data),
    }),

  changeLoginEmail: (data: ChangePlatformUserLoginEmailPayload) =>
    request<PlatformUserProfile>('/platform-users/me/login-email', {
      method: 'PATCH',
      body: JSON.stringify(data),
    }),

  changePassword: (data: ChangePlatformUserPasswordPayload) =>
    request<{ message: string }>('/platform-users/me/change-password', {
      method: 'POST',
      body: JSON.stringify(data),
    }),

  bootstrapStatus: () =>
    request<BootstrapStatusResponse>('/platform-users/bootstrap/status', {
      skipAuth: true,
      skipRefreshRetry: true,
    }),

  createBootstrapUser: (data: CreateBootstrapUserPayload) =>
    request<{ accessToken: string; mfaSetupRequired: true }>('/platform-users/bootstrap', {
      method: 'POST',
      body: JSON.stringify(data),
      skipAuth: true,
      skipRefreshRetry: true,
    }),
};

export type PlatformBrandingUsage = 'logo' | 'favicon' | 'login_background';
export type PlatformBrandingThemeVariant = 'light' | 'dark';

export interface PlatformPublicBranding {
  productName: string;
  surfaceName: string;
  metadataTitle: string;
  metadataDescription: string;
  logoUrl: string | null;
  faviconUrl: string | null;
  loginBackgroundLightUrl: string | null;
  loginBackgroundDarkUrl: string | null;
}

export interface PlatformBranding extends PlatformPublicBranding {
  logoAssetId: string | null;
  faviconAssetId: string | null;
  loginBackgroundLightAssetId: string | null;
  loginBackgroundDarkAssetId: string | null;
  updatedAt: string;
}

/** Salud pública de la plataforma: contrato `PublicHealth` v1.0 de `@iwana/shared`. */
export type HealthStatusResponse = PublicHealth;

function isPublicHealth(body: unknown): body is PublicHealth {
  if (!body || typeof body !== 'object') return false;
  const record = body as Record<string, unknown>;
  const level = (value: unknown) => value === 'ok' || value === 'error';
  return (
    (record['status'] === 'ok' || record['status'] === 'degraded') &&
    level(record['db']) &&
    level(record['redis']) &&
    typeof record['timestamp'] === 'string'
  );
}

export interface UpdatePlatformBrandingPayload {
  productName?: string;
  surfaceName?: string;
  metadataTitle?: string;
  metadataDescription?: string;
  logoUrl?: string | null;
  logoAssetId?: string | null;
  faviconUrl?: string | null;
  faviconAssetId?: string | null;
  loginBackgroundLightUrl?: string | null;
  loginBackgroundLightAssetId?: string | null;
  loginBackgroundDarkUrl?: string | null;
  loginBackgroundDarkAssetId?: string | null;
}

export const platformBrandingApi = {
  getPublic: () =>
    request<PlatformPublicBranding>('/platform/branding/public', {
      skipAuth: true,
      skipRefreshRetry: true,
    }),

  get: () => request<PlatformBranding>('/platform/branding'),

  update: (data: UpdatePlatformBrandingPayload) =>
    request<PlatformBranding>('/platform/branding', {
      method: 'PATCH',
      body: JSON.stringify(data),
    }),

  reset: () =>
    request<PlatformBranding>('/platform/branding/reset', {
      method: 'POST',
    }),

  uploadAsset: (payload: {
    usage: PlatformBrandingUsage;
    themeVariant?: PlatformBrandingThemeVariant;
    file: File;
  }) => {
    const formData = new FormData();
    formData.append('usage', payload.usage);
    if (payload.themeVariant) {
      formData.append('themeVariant', payload.themeVariant);
    }
    formData.append('file', payload.file);

    return request<MediaAsset>('/platform/branding/assets', {
      method: 'POST',
      body: formData,
    });
  },
};

/** Historia de salud autenticada (contrato P2 v1.0, `{ data }`). */
export const platformHealthApi = {
  history: () => request<PlatformHealthHistory>('/platform/health/history'),
};

export const healthApi = {
  /**
   * `GET /health` responde 503 con el mismo cuerpo cuando la base de datos o Redis
   * fallan (contrato `PublicHealth` v1.0): esa respuesta es una lectura de salud
   * `degraded`, no un error. Solo se lanza `ApiError` si el cuerpo no cumple el
   * contrato; un fallo de red se propaga tal cual.
   */
  get: async (): Promise<PublicHealth> => {
    const res = await authorizeAndFetch('/health', { skipAuth: true, skipRefreshRetry: true });
    const body: unknown = await res.json().catch(() => null);

    if ((res.ok || res.status === 503) && isPublicHealth(body)) {
      return { status: body.status, db: body.db, redis: body.redis, timestamp: body.timestamp };
    }

    const record = (body ?? {}) as Record<string, unknown>;
    throw new ApiError(
      res.status,
      typeof record['code'] === 'string' ? record['code'] : 'UNKNOWN',
      normalizeApiErrorMessage(record) || 'Error del servidor',
    );
  },
};

export interface TenantListItem {
  id: string;
  name: string;
  slug: string;
  schemaName: string;
  status:
    | 'ACTIVE'
    | 'PROVISIONING'
    | 'PROVISIONING_FAILED'
    | 'SUSPENDED'
    | 'INACTIVE'
    | 'MARKED_FOR_DELETION';
  contactEmail: string;
  /** NULL en tenants anteriores al campo, sembrados con la constante. */
  adminEmail?: string | null;
  maxSubscribers: number | null;
  settings: Record<string, unknown>;
  // Datos legales
  legalName?: string | null;
  nit?: string | null;
  nitDv?: string | null;
  companyType?: string | null;
  // Dirección
  address?: string | null;
  city?: string | null;
  department?: string | null;
  countryCode?: string | null;
  postalCode?: string | null;
  coordinates?: string | null;
  // Contacto adicional
  phone?: string | null;
  website?: string | null;
  economicSector?: string | null;
  logoLightUrl?: string | null;
  logoLightAssetId?: string | null;
  logoDarkUrl?: string | null;
  logoDarkAssetId?: string | null;
  sealLightUrl?: string | null;
  sealLightAssetId?: string | null;
  sealDarkUrl?: string | null;
  sealDarkAssetId?: string | null;
  faviconLightUrl?: string | null;
  faviconLightAssetId?: string | null;
  faviconDarkUrl?: string | null;
  faviconDarkAssetId?: string | null;
  loginBackgroundLightUrl?: string | null;
  loginBackgroundLightAssetId?: string | null;
  loginBackgroundDarkUrl?: string | null;
  loginBackgroundDarkAssetId?: string | null;
  showTenantName?: boolean;
  createdAt: string;
  updatedAt: string;
}

export type BrandingUsage = 'logo' | 'seal' | 'favicon' | 'login_background';
export type BrandingThemeVariant = 'light' | 'dark';

export interface UpdateTenantBrandingPayload {
  logoLightUrl?: string | null;
  logoLightAssetId?: string | null;
  logoDarkUrl?: string | null;
  logoDarkAssetId?: string | null;
  sealLightUrl?: string | null;
  sealLightAssetId?: string | null;
  sealDarkUrl?: string | null;
  sealDarkAssetId?: string | null;
  faviconLightUrl?: string | null;
  faviconLightAssetId?: string | null;
  faviconDarkUrl?: string | null;
  faviconDarkAssetId?: string | null;
  loginBackgroundLightUrl?: string | null;
  loginBackgroundLightAssetId?: string | null;
  loginBackgroundDarkUrl?: string | null;
  loginBackgroundDarkAssetId?: string | null;
  showTenantName?: boolean;
}

export interface MediaAsset {
  id: string;
  usage: BrandingUsage | 'general';
  themeVariant: BrandingThemeVariant | null;
  mimeType: string;
  sizeBytes: number;
  publicUrl: string | null;
  createdAt: string;
}

interface TenantListParams {
  limit?: number;
  offset?: number;
  /** Uno o varios estados (`status=A,B`). */
  status?: TenantListItem['status'] | readonly TenantListItem['status'][];
  search?: string;
}

interface TenantProvisioningWaitOptions {
  signal?: AbortSignal;
  maxAttempts?: number;
  onTick?: (tenant: TenantListItem) => void;
}

export const tenantApi = {
  list: (params?: TenantListParams) => {
    const searchParams = new URLSearchParams();
    if (params?.limit !== undefined) {
      searchParams.set('limit', String(params.limit));
    }
    if (params?.offset !== undefined) {
      searchParams.set('offset', String(params.offset));
    }
    const status = [params?.status ?? []].flat().join(',');
    if (status) {
      searchParams.set('status', status);
    }
    if (params?.search?.trim()) {
      searchParams.set('search', params.search.trim());
    }

    const query = searchParams.toString();
    return request<TenantListItem[]>(`/tenants${query ? `?${query}` : ''}`);
  },

  /** Conteo del directorio por estado, con la misma búsqueda del listado. */
  statusCounts: (search?: string) => {
    const query = search?.trim() ? `?search=${encodeURIComponent(search.trim())}` : '';
    return request<TenantStatusCounts>(`/tenants/status-counts${query}`);
  },

  /**
   * Conteo por estado y avisos del directorio completo (TenantStatusSummary v1.2).
   * `months` alarga la serie mensual (6, 12 o 24); sin él, el servidor usa 12.
   */
  summary: (params?: { months?: TenantStatusSummaryPeriodMonths }) =>
    request<TenantStatusSummary>(
      `/tenants/summary${params?.months ? `?months=${params.months}` : ''}`,
    ),

  /** Uso por empresa (contrato P4 v1.0, `{ data }`); el API decide quién lo ve (ADR-114 §9). */
  usage: () => request<TenantUsage>('/tenants/usage'),

  /** Ajuste de visibilidad del uso por empresa y `canView` del usuario actual (ADR-114 §9). */
  usageVisibility: () => request<TenantUsageVisibility>('/tenants/usage/visibility'),

  /** Cambia el ajuste; solo el administrador de plataforma (el API responde 403 a los demás). */
  updateUsageVisibility: (body: UpdateTenantUsageVisibility) =>
    request<TenantUsageVisibility>('/tenants/usage/visibility', {
      method: 'PUT',
      body: JSON.stringify(body),
    }),

  getOne: (id: string, options?: { signal?: AbortSignal }) =>
    request<TenantListItem>(
      `/tenants/${encodeURIComponent(id)}`,
      options?.signal ? { signal: options.signal } : undefined,
    ),

  create: (data: CreateTenantPayload) =>
    request<TenantListItem>('/tenants', {
      method: 'POST',
      body: JSON.stringify(data),
    }),

  // `getBootstrapCredentials` se eliminó junto con su endpoint: consultaba una
  // contraseña fija compartida por todas las empresas del despliegue. La
  // credencial se emite ahora con `recoverAdmin`, que la genera contra
  // la base y la muestra una sola vez.

  getSettings: (id: string) =>
    request<TenantSettings>(`/tenants/${encodeURIComponent(id)}/settings`),

  updateSettings: (id: string, data: UpdateTenantSettingsPayload) =>
    request<TenantSettings>(`/tenants/${encodeURIComponent(id)}/settings`, {
      method: 'PATCH',
      body: JSON.stringify(data),
    }),

  update: (id: string, data: UpdateTenantPayload) =>
    request<TenantListItem>(`/tenants/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(data),
    }),

  updateBranding: (id: string, data: UpdateTenantBrandingPayload) =>
    request<TenantListItem>(`/tenants/${encodeURIComponent(id)}/branding`, {
      method: 'PATCH',
      body: JSON.stringify(data),
    }),

  uploadBrandingAsset: (
    id: string,
    payload: { usage: BrandingUsage; themeVariant: BrandingThemeVariant; file: File },
  ) => {
    const formData = new FormData();
    formData.append('usage', payload.usage);
    formData.append('themeVariant', payload.themeVariant);
    formData.append('file', payload.file);

    return request<MediaAsset>(`/tenants/${encodeURIComponent(id)}/branding/assets`, {
      method: 'POST',
      body: formData,
    });
  },

  /**
   * Recuperación del administrador de una empresa (ADR-120 D-7.4). Sustituye a
   * `regenerate-admin-credentials`, que solo queda como alias deprecado. La contraseña temporal sale
   * una sola vez en la respuesta; el motivo y el código del operador no se registran ni se guardan.
   */
  recoverAdmin: (id: string, payload: AdminRecoveryPayload, idempotencyKey: string) =>
    request<AdminCredentials>(`/tenants/${encodeURIComponent(id)}/admin-recovery`, {
      method: 'POST',
      headers: { 'Idempotency-Key': idempotencyKey },
      body: JSON.stringify(payload),
    }),

  /**
   * Contención de un ADMIN que no es el principal (ADR-120 D-7.4bis, opción A1): suspender o degradar.
   * Mismos controles que `recoverAdmin`; la respuesta no trae contraseña temporal.
   */
  containAdmin: (id: string, payload: AdminContainmentPayload, idempotencyKey: string) =>
    request<AdminContainmentResult>(`/tenants/${encodeURIComponent(id)}/admin-recovery`, {
      method: 'POST',
      headers: { 'Idempotency-Key': idempotencyKey },
      body: JSON.stringify(payload),
    }),

  waitForProvisioning: async (id: string, options: TenantProvisioningWaitOptions = {}) => {
    const maxAttempts = options.maxAttempts ?? 24;
    const delaysMs = [2000, 3000, 5000, 8000];

    for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
      await wait(delaysMs[Math.min(attempt, delaysMs.length - 1)] ?? 8000, options.signal);
      const tenant = await tenantApi.getOne(
        id,
        options.signal ? { signal: options.signal } : undefined,
      );
      options.onTick?.(tenant);

      if (tenant.status === 'ACTIVE' || tenant.status === 'PROVISIONING_FAILED') {
        return tenant;
      }
    }

    return tenantApi.getOne(id, options.signal ? { signal: options.signal } : undefined);
  },

  suspend: (id: string) =>
    request<TenantListItem>(`/tenants/${encodeURIComponent(id)}/suspend`, {
      method: 'PATCH',
    }),

  activate: (id: string) =>
    request<TenantListItem>(`/tenants/${encodeURIComponent(id)}/activate`, {
      method: 'PATCH',
    }),

  retryProvisioning: (id: string) =>
    request<TenantListItem>(`/tenants/${encodeURIComponent(id)}/retry-provisioning`, {
      method: 'PATCH',
    }),

  delete: (id: string) =>
    request<void>(`/tenants/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),
};

export interface CreateTenantPayload {
  name: string;
  slug: string;
  contactEmail: string;
  /** Email con el que iniciará sesión el ADMIN de la empresa. */
  adminEmail: string;
  maxSubscribers?: number | null;
  settings?: {
    timezone?: string;
    currency?: string;
    language?: string;
    country?: string;
    features?: {
      billing?: boolean;
      mfa_required_all?: boolean;
    };
  };
  // Datos legales opcionales
  legalName?: string;
  nit?: string;
  nitDv?: string;
  companyType?: string;
  // Dirección opcionales
  address?: string;
  city?: string;
  department?: string;
  countryCode?: string;
  postalCode?: string;
  coordinates?: string;
  // Contacto adicional opcionales
  phone?: string;
  website?: string;
  economicSector?: string;
}

export interface UpdateTenantPayload {
  name?: string;
  contactEmail?: string;
  maxSubscribers?: number | null;
  settings?: Omit<UpdateTenantSettingsPayload, 'maxSubscribers'> & {
    fiberInstallationThresholdMeters?: number;
  };
  // Datos legales opcionales
  legalName?: string;
  nit?: string;
  nitDv?: string;
  companyType?: string;
  // Dirección opcionales
  address?: string;
  city?: string;
  department?: string;
  countryCode?: string;
  postalCode?: string;
  coordinates?: string;
  // Contacto adicional opcionales
  phone?: string;
  website?: string;
  economicSector?: string;
}

export interface TenantSettings {
  tenantId: string;
  timezone: string;
  currency: string;
  language: string;
  country: string;
  maxSubscribers: number | null;
  features: {
    billing: boolean;
    mfa_required_all: boolean;
  };
}

export interface UpdateTenantSettingsPayload {
  timezone?: string;
  currency?: string;
  language?: string;
  country?: string;
  maxSubscribers?: number | null;
  features?: {
    billing?: boolean;
    mfa_required_all?: boolean;
  };
}

/** Límites del motivo de la recuperación; espejo de `tenant-admin-recovery.dto.ts` del API. */
export const ADMIN_RECOVERY_REASON_MIN = 20;
export const ADMIN_RECOVERY_REASON_MAX = 500;

export interface AdminRecoveryPayload {
  reason: string;
  totpCode: string;
  /** Solo si la empresa no tiene ningún administrador activo: el correo del administrador nuevo. */
  adminEmail?: string;
}

interface AdminContainmentBase {
  reason: string;
  totpCode: string;
  targetUserId: string;
}

/** Cuerpo de `SUSPEND`/`DEMOTE`; `DEMOTE` exige una categoría interna que no sea ADMIN. */
export type AdminContainmentPayload =
  | (AdminContainmentBase & { action: 'SUSPEND' })
  | (AdminContainmentBase & { action: 'DEMOTE'; targetCategory: string });

export interface AdminContainmentResult {
  outcome: 'SUSPENDED' | 'DEMOTED';
  adminEmail: string;
  message: string;
}

export interface AdminCredentials {
  /** `REACTIVATED`: se reactivó al principal; `CREATED`: se creó un administrador nuevo. */
  outcome: 'REACTIVATED' | 'CREATED';
  message: string;
  adminEmail: string;
  temporaryPassword: string;
  expiresAt: string;
}

export interface UserListItem {
  id: string;
  email: string;
  role: string;
  status: string;
  tenantId: string;
  mfaEnabled: boolean;
  mfaRequired: boolean;
  emailVerified: boolean;
  passwordResetRequired: boolean;
  lastLoginAt: string | null;
  createdAt: string;
  updatedAt: string;
  /** True cuando es el administrador principal de la empresa (GET list/detail). */
  isPrincipalAdmin?: boolean;
  // Campos de perfil (opcionales — solo presentes cuando el backend los retorna)
  firstName?: string | null;
  lastName?: string | null;
  phone?: string | null;
  jobTitle?: string | null;
  documentType?: string | null;
  avatarUrl?: string | null;
}

export interface UserListResponse {
  data: UserListItem[];
  meta: {
    nextCursor: string | null;
    total: number;
  };
}

export interface CreateUserPayload {
  email: string;
  role: string;
  password?: string;
  // Perfil opcional
  firstName?: string;
  lastName?: string;
  phone?: string;
  jobTitle?: string;
  documentType?: string;
  documentNumber?: string;
  avatarUrl?: string;
  mfaRequired?: boolean;
}

export interface UpdateUserPayload {
  status?: string;
  role?: string;
  // Perfil opcional
  firstName?: string;
  lastName?: string;
  phone?: string;
  jobTitle?: string;
  documentType?: string;
  documentNumber?: string;
  avatarUrl?: string;
  mfaRequired?: boolean;
}

export interface ChangeLoginEmailAsAdminPayload {
  email: string;
  syncCompanyContactEmail?: boolean;
}

export interface ResetUserPasswordPayload {
  password?: string;
}

export interface ResetUserPasswordResponse {
  temporaryPassword: string;
}

export interface GlobalSearchItem {
  id: string;
  type: 'tenant' | 'user' | 'module';
  title: string;
  subtitle: string;
  meta?: string;
  route: string;
  /** Nunca traen el correo: ese campo coincide solo como `matchedBy`. */
  highlights: string[];
  /** Identificador que coincidió, sin su valor («Coincide el correo»). */
  matchedBy?: 'email' | 'slug' | null;
}

export interface GlobalSearchGroup {
  type: 'tenants' | 'users' | 'modules';
  label: string;
  total: number;
  items: GlobalSearchItem[];
}

export interface GlobalSearchResponse {
  query: string;
  groups: GlobalSearchGroup[];
  tookMs: number;
  /** Registro único cuyo identificador completo es el texto («Mejor coincidencia»). */
  exactMatch?: { type: 'tenants' | 'users'; id: string } | null;
}

// Entrada de audit log — registro de una operación CUD en el sistema
export interface AuditActorInfo {
  id: string | null;
  type: 'tenant' | 'platform' | 'system' | 'unknown';
  displayName: string;
  role?: string;
  status?: string;
  isDeleted?: boolean;
}

export interface AuditLogEntry extends Partial<AuditChangedFields> {
  id: string;
  tenantId: string;
  userId: string | null;
  actor?: AuditActorInfo | null;
  action: string;
  entityType: string;
  entityId: string | null;
  oldValue: Record<string, unknown> | null;
  newValue: Record<string, unknown> | null;
  ipAddress: string | null;
  userAgent: string | null;
  requestId: string | null;
  createdAt: string;
}

// Parámetros de filtrado para consulta de audit logs
export interface AuditLogQueryParams {
  cursor?: string;
  limit?: number;
  entityType?: string;
  action?: string;
  /** ISO 8601 → query `fromDate` */
  from?: string;
  fromDate?: string;
  /** ISO 8601 → query `toDate` */
  to?: string;
  toDate?: string;
  /** Excluye en servidor las acciones de sesión (`AUDIT_SESSION_ACTIONS`). */
  excludeSessionEvents?: boolean;
  /** Excluye en servidor las lecturas auditadas (LIST_ACCESS, RECORD_ACCESS). */
  excludeAccessEvents?: boolean;
  /** Tarjeta elegida; `part` sin `group` es del reparto del total. */
  group?: AuditHistoryGroup;
  part?: AuditHistoryPart;
}

/** Filtros del resumen: los del listado sin grupo, parte, cursor ni límite. */
export type AuditSummaryParams = Pick<AuditLogQueryParams, 'action' | 'fromDate' | 'toDate'> & {
  window?: AuditHistoryWindow;
};

/** Filtros de export CSV (sin cursor/limit; máx. 5000 filas en servidor). */
export type AuditCsvExportParams = Pick<
  AuditLogQueryParams,
  'action' | 'entityType' | 'from' | 'fromDate' | 'to' | 'toDate' | 'group' | 'part'
>;

export interface AuditLogListResponse<TEntry> {
  data: TEntry[];
  nextCursor: string | null;
  total: number;
}

function auditSummaryQuery(params: AuditSummaryParams): string {
  const searchParams = new URLSearchParams(
    Object.entries(params).filter((entry): entry is [string, string] => Boolean(entry[1])),
  ).toString();
  return searchParams ? `?${searchParams}` : '';
}

function appendAuditFilterParams(
  searchParams: URLSearchParams,
  params?: AuditLogQueryParams | AuditCsvExportParams,
): void {
  if (!params) return;
  if (params.group) {
    searchParams.set('group', params.group);
  }
  if (params.part) {
    searchParams.set('part', params.part);
  }
  if ('limit' in params && params.limit !== undefined) {
    const limit = Math.min(Math.max(1, Math.trunc(params.limit)), 100);
    searchParams.set('limit', String(Number.isFinite(limit) ? limit : 50));
  }
  if ('cursor' in params && params.cursor) {
    searchParams.set('cursor', params.cursor);
  }
  if (params.entityType) {
    searchParams.set('entityType', params.entityType);
  }
  if (params.action) {
    searchParams.set('action', params.action);
  }
  const fromDate = params.fromDate ?? params.from;
  const toDate = params.toDate ?? params.to;
  if (fromDate) {
    searchParams.set('fromDate', fromDate);
  }
  if (toDate) {
    searchParams.set('toDate', toDate);
  }
  if ('excludeSessionEvents' in params && params.excludeSessionEvents) {
    searchParams.set('excludeSessionEvents', 'true');
  }
  if ('excludeAccessEvents' in params && params.excludeAccessEvents) {
    searchParams.set('excludeAccessEvents', 'true');
  }
}

// API de audit logs — solo lectura (append-only por diseño)
export const auditApi = {
  list: (params?: AuditLogQueryParams, tenantSlug?: string) => {
    const searchParams = new URLSearchParams();
    appendAuditFilterParams(searchParams, params);
    const query = searchParams.toString();
    return request<AuditLogListResponse<AuditLogEntry>>(`/audit-logs${query ? `?${query}` : ''}`, {
      headers: tenantSlug ? { 'X-Tenant-Slug': tenantSlug } : {},
    });
  },

  summary: (params: AuditSummaryParams, tenantSlug?: string) =>
    request<AuditHistorySummary>(`/audit-logs/summary${auditSummaryQuery(params)}`, {
      ...(tenantSlug ? { headers: { 'X-Tenant-Slug': tenantSlug } } : {}),
    }),
  exportCsv: (params?: AuditCsvExportParams, tenantSlug?: string) => {
    const searchParams = new URLSearchParams();
    appendAuditFilterParams(searchParams, params);
    const query = searchParams.toString();
    return requestBlob(`/audit-logs/export${query ? `?${query}` : ''}`, {
      headers: tenantSlug ? { 'X-Tenant-Slug': tenantSlug } : {},
    });
  },
};

// Platform audit log entry — sin tenantId (schema público)
export interface PlatformAuditLogEntry extends Partial<AuditChangedFields> {
  id: string;
  userId: string | null;
  actor?: AuditActorInfo | null;
  action: string;
  entityType: string;
  entityId: string | null;
  oldValue: Record<string, unknown> | null;
  newValue: Record<string, unknown> | null;
  ipAddress: string | null;
  userAgent: string | null;
  requestId: string | null;
  createdAt: string;
}

export const platformAuditApi = {
  summary: (params: AuditSummaryParams) =>
    request<AuditHistorySummary>(`/platform-audit-logs/summary${auditSummaryQuery(params)}`),
  list: (params?: AuditLogQueryParams) => {
    const searchParams = new URLSearchParams();
    appendAuditFilterParams(searchParams, params);
    const query = searchParams.toString();

    return request<AuditLogListResponse<PlatformAuditLogEntry>>(
      `/platform-audit-logs${query ? `?${query}` : ''}`,
      {
        skipRefreshRetry: false,
      },
    );
  },

  exportCsv: (params?: AuditCsvExportParams) => {
    const searchParams = new URLSearchParams();
    appendAuditFilterParams(searchParams, params);
    const query = searchParams.toString();
    return requestBlob(`/platform-audit-logs/export${query ? `?${query}` : ''}`);
  },
};

export const usersApi = {
  list: (
    tenantSlug: string,
    params?: {
      cursor?: string;
      page?: number;
      limit?: number;
      sortBy?: string;
      sortDir?: 'asc' | 'desc';
      status?: string;
      role?: string;
      search?: string;
    },
  ) => {
    const searchParams = new URLSearchParams();
    if (params?.cursor) searchParams.set('cursor', params.cursor);
    if (params?.page) searchParams.set('page', String(params.page));
    if (params?.sortBy) searchParams.set('sortBy', params.sortBy);
    if (params?.sortDir) searchParams.set('sortDir', params.sortDir);
    if (params?.limit) searchParams.set('limit', String(params.limit));
    if (params?.status) searchParams.set('status', params.status);
    if (params?.role) searchParams.set('role', params.role);
    if (params?.search?.trim()) searchParams.set('search', params.search.trim());
    const query = searchParams.toString();

    return request<UserListResponse>(`/users${query ? `?${query}` : ''}`, {
      headers: { 'X-Tenant-Slug': tenantSlug },
    });
  },

  create: (tenantSlug: string, data: CreateUserPayload, idempotencyKey: string) =>
    request<UserListItem & { temporaryPassword?: string }>('/users', {
      method: 'POST',
      body: JSON.stringify(data),
      headers: {
        'X-Tenant-Slug': tenantSlug,
        'Idempotency-Key': idempotencyKey,
      },
    }),

  getOne: (tenantSlug: string, userId: string) =>
    request<UserListItem>(`/users/${encodeURIComponent(userId)}`, {
      headers: { 'X-Tenant-Slug': tenantSlug },
    }),

  update: (tenantSlug: string, userId: string, data: UpdateUserPayload, idempotencyKey: string) =>
    request<UserListItem>(`/users/${encodeURIComponent(userId)}`, {
      method: 'PATCH',
      body: JSON.stringify(data),
      headers: {
        'X-Tenant-Slug': tenantSlug,
        'Idempotency-Key': idempotencyKey,
      },
    }),

  changeLoginEmailAsAdmin: (
    tenantSlug: string,
    userId: string,
    data: ChangeLoginEmailAsAdminPayload,
    idempotencyKey: string,
  ) =>
    request<UserListItem>(`/users/${encodeURIComponent(userId)}/login-email/admin`, {
      method: 'PATCH',
      body: JSON.stringify(data),
      headers: {
        'X-Tenant-Slug': tenantSlug,
        'Idempotency-Key': idempotencyKey,
      },
    }),

  resetPassword: (
    tenantSlug: string,
    userId: string,
    data: ResetUserPasswordPayload,
    idempotencyKey: string,
  ) =>
    request<ResetUserPasswordResponse>(`/users/${encodeURIComponent(userId)}/password`, {
      method: 'PATCH',
      body: JSON.stringify(data),
      headers: {
        'X-Tenant-Slug': tenantSlug,
        'Idempotency-Key': idempotencyKey,
      },
    }),

  remove: (tenantSlug: string, userId: string) =>
    request<void>(`/users/${encodeURIComponent(userId)}`, {
      method: 'DELETE',
      headers: {
        'X-Tenant-Slug': tenantSlug,
      },
    }),
};

export const globalSearchApi = {
  search: (query: string, limit = 5, options?: { signal?: AbortSignal }) => {
    const searchParams = new URLSearchParams({
      q: query.trim(),
      limit: String(limit),
    });

    return request<GlobalSearchResponse>(`/search/global?${searchParams.toString()}`, {
      ...(options?.signal ? { signal: options.signal } : {}),
    });
  },
};
