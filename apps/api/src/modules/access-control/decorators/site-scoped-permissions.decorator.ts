import { SetMetadata } from '@nestjs/common';

export const SITE_SCOPED_PERMISSIONS_KEY = 'siteScopedPermissions';

/** Dónde lee el handler la sede por la que filtra su servicio. */
export interface SiteScopeInput {
  from: 'params' | 'query' | 'body';
  key: string;
}

/**
 * Opt-in de ADR-120 D4: solo en un handler marcado el `PermissionsGuard` usa la sede que envía
 * el cliente para activar perfiles con alcance de sede, y la lee solo de `from.key`, el mismo
 * campo con que filtra el servicio. Sin marcador decide con los perfiles sin sede (S-10). La
 * lista de handlers marcados es cerrada: `permission-authority.arch.spec.ts`, regla 5.
 */
export const SiteScopedPermissions = (input: SiteScopeInput) =>
  SetMetadata(SITE_SCOPED_PERMISSIONS_KEY, input);
