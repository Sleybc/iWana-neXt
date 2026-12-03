import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { AccessPermissionKey } from '@iwana/shared';
import {
  EffectivePermissionScopePort,
  type AuthorizedSiteScope,
} from '../../access-control/ports/effective-permission-scope.port';

@Injectable()
export class NetworkAuthorizationFacade {
  constructor(private readonly scopePort: EffectivePermissionScopePort) {}

  async requireTenantWideAction(
    actorId: string,
    permissionKey: AccessPermissionKey,
  ): Promise<void> {
    if (!(await this.scopePort.authorizeTenantWide({ actorId, permissionKey }))) {
      throw this.forbidden();
    }
  }

  async requireSiteAction(
    actorId: string,
    siteId: string,
    permissionKey: AccessPermissionKey,
  ): Promise<void> {
    const decision = await this.scopePort.evaluateSite({ actorId, siteId, permissionKey });
    if (decision === 'OUT_OF_SCOPE') throw this.notFound();
    if (decision === 'IN_SCOPE_NO_ACTION') throw this.forbidden();
  }

  async requireSiteOrTenantWideAction(
    actorId: string,
    siteId: string | null,
    permissionKey: AccessPermissionKey,
  ): Promise<void> {
    if (siteId === null) {
      if (!(await this.scopePort.authorizeTenantWide({ actorId, permissionKey }))) {
        throw this.notFound();
      }
      return;
    }
    await this.requireSiteAction(actorId, siteId, permissionKey);
  }

  async requireCreateScope(
    actorId: string,
    siteId: string | null,
    permissionKey: AccessPermissionKey,
  ): Promise<void> {
    if (siteId === null) {
      await this.requireTenantWideAction(actorId, permissionKey);
      return;
    }
    await this.requireSiteAction(actorId, siteId, permissionKey);
  }

  authorizedSiteScope(
    actorId: string,
    permissionKey: AccessPermissionKey,
  ): Promise<AuthorizedSiteScope> {
    return this.scopePort.listAuthorizedSiteScope({ actorId, permissionKey });
  }

  /** ¿Tiene la clave en algún alcance, de empresa o de cualquier sede? (marcador D-1, SR2-03). */
  async hasActionInAnyScope(actorId: string, permissionKey: AccessPermissionKey): Promise<boolean> {
    try {
      await this.scopePort.listAuthorizedSiteScope({ actorId, permissionKey });
      return true;
    } catch (error) {
      if (error instanceof ForbiddenException) return false;
      throw error;
    }
  }

  /** La clave de empresa, o la de la sede del recurso si la tiene; nunca lanza por falta de clave. */
  async hasSiteOrTenantWideAction(
    actorId: string,
    siteId: string | null,
    permissionKey: AccessPermissionKey,
  ): Promise<boolean> {
    if (await this.scopePort.authorizeTenantWide({ actorId, permissionKey })) return true;
    if (siteId === null) return false;
    return (await this.scopePort.evaluateSite({ actorId, siteId, permissionKey })) === 'ALLOWED';
  }

  /**
   * Acceso al contexto de una orden (SR2-01): lectura de aprovisionamiento de empresa o de la sede
   * de la reserva, y lectura de órdenes de empresa para la vista reducida del técnico asignado.
   */
  async orderContextAccess(
    actorId: string,
    provisioningSiteId: string | null,
  ): Promise<{ provisioningRead: boolean; executionRead: boolean }> {
    const provisioningRead = await this.hasSiteOrTenantWideAction(
      actorId,
      provisioningSiteId,
      AccessPermissionKey.NETWORK_PROVISIONING_READ,
    );
    // SR4-03: la lectura de órdenes se parte en «todas» y «asignadas»; vale cualquiera de las dos.
    const executionRead =
      (await this.scopePort.authorizeTenantWide({
        actorId,
        permissionKey: AccessPermissionKey.OPERATIONS_EXECUTION_ORDERS_READ,
      })) ||
      (await this.scopePort.authorizeTenantWide({
        actorId,
        permissionKey: AccessPermissionKey.OPERATIONS_EXECUTION_ORDERS_READ_ASSIGNED,
      }));
    return { provisioningRead, executionRead };
  }

  private notFound(): NotFoundException {
    return new NotFoundException({
      code: 'RESOURCE_NOT_FOUND',
      message: 'La referencia no está disponible para esta operación.',
    });
  }

  private forbidden(): ForbiddenException {
    return new ForbiddenException({
      code: 'FORBIDDEN',
      message: 'No tienes autorización para esta operación.',
    });
  }
}
