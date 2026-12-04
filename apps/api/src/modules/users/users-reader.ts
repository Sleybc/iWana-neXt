import type { AccessPermissionKey } from '@iwana/shared';
import type { RequestWithEffectivePermissions } from '../access-control/guards/permissions.guard';
import type { JwtPayload } from '../auth/interfaces/jwt-payload.interface';

/**
 * Quien lee o escribe usuarios, para D-1 y D-3 (ADR-120 ola 7). El token de plataforma no trae
 * permisos efectivos (`permissions.guard.ts`): se reconoce por el tipo del token y conserva la
 * lectura completa (SR7-01). Un tenant sin la clave se trata como sin permiso, nunca como pleno.
 */
export interface UsersReader {
  readonly userId: string;
  readonly platform: boolean;
  readonly permissions: ReadonlySet<AccessPermissionKey>;
}

export function usersReaderOf(
  actor: JwtPayload,
  request: RequestWithEffectivePermissions,
): UsersReader {
  return {
    userId: actor.sub,
    platform: actor.type === 'platform',
    permissions: new Set(request.effectivePermissions ?? []),
  };
}

export function readerHas(reader: UsersReader, key: AccessPermissionKey): boolean {
  return reader.platform || reader.permissions.has(key);
}
