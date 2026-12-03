import type { AccessPermissionKey } from '@iwana/shared';
import type { EntityManager } from 'typeorm';

export interface PermissionInSiteInput {
  tenantId: string;
  userId: string;
  siteId: string;
  permission: AccessPermissionKey;
}

/**
 * Lectura de solo lectura de access-control (ADR-120 H-7): ¿tiene el usuario activo la clave por
 * un perfil efectivo de empresa o de esa sede? El manager es el de la transacción del llamador.
 */
export abstract class IPermissionInSiteReadPort {
  abstract holdsInSite(manager: EntityManager, input: PermissionInSiteInput): Promise<boolean>;
}
