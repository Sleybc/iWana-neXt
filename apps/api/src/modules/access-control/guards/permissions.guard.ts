import { CanActivate, ExecutionContext, ForbiddenException, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { AccessPermissionKey } from '@iwana/shared';
import { JwtPayload } from '../../auth/interfaces/jwt-payload.interface';
import { PERMISSIONS_KEY } from '../decorators/permissions.decorator';
import {
  SITE_SCOPED_PERMISSIONS_KEY,
  type SiteScopeInput,
} from '../decorators/site-scoped-permissions.decorator';
import {
  READ_SCOPE_PERMISSIONS_KEY,
  resolveReadAccessScope,
  type ReadAccessScope,
  type ReadScopePermissionsInput,
} from '../decorators/read-scope-permissions.decorator';
import { ANY_OF_PERMISSIONS_KEY } from '../decorators/any-of-permissions.decorator';
import { BLOCKED_DATA_READ_ALTERNATIVE_KEY } from '../decorators/blocked-data-read-alternative.decorator';
import { EffectivePermissionsService } from '../services/effective-permissions.service';

/**
 * Request tras el guard: guarda los permisos efectivos con que decidió (ADR-120 D4), para que
 * la proyección de campos los use sin una segunda lectura de caché. Solo los del tenant sin sede:
 * el `siteId` lo envía el cliente y activaría perfiles de sede sobre datos de todo el tenant
 * (SEC-2). Ausentes con sede, en tokens de plataforma y en rutas sin `@Permissions`: quien los
 * lea los trata como ninguno y enmascara. Con sede solo decide en handlers con
 * `@SiteScopedPermissions` (S-10).
 */
export interface RequestWithEffectivePermissions {
  effectivePermissions?: readonly AccessPermissionKey[];
  /**
   * Solo en handlers con `@SiteScopedPermissions`: los de empresa, calculados sin sede, aparte de
   * los de sede con que decidió el guard y nunca mezclados con ellos (SR8-02, SEC-2).
   */
  tenantEffectivePermissions?: readonly AccessPermissionKey[];
  /** Solo en handlers con `@ReadScopePermissions` (SR-03). */
  readAccessScope?: ReadAccessScope;
}

@Injectable()
export class PermissionsGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly effectivePermissionsService: EffectivePermissionsService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const requiredPermissions = this.reflector.getAllAndOverride<AccessPermissionKey[]>(
      PERMISSIONS_KEY,
      [context.getHandler(), context.getClass()],
    );

    if (!requiredPermissions || requiredPermissions.length === 0) {
      return true;
    }

    const request = context.switchToHttp().getRequest<
      RequestWithEffectivePermissions & {
        user?: JwtPayload;
        params?: Record<string, string | undefined>;
        body?: Record<string, unknown>;
        query?: Record<string, string | undefined>;
      }
    >();
    const user = request.user;

    if (!user?.sub) {
      throw new ForbiddenException({
        code: 'FORBIDDEN',
        message: 'No tienes autorización para esta operación.',
      });
    }

    if (user.type === 'platform') {
      return true;
    }

    // La sede la envía el cliente: solo cuenta en handlers marcados (ADR-120 D4, S-10).
    const siteScope = this.reflector.getAllAndOverride<SiteScopeInput | undefined>(
      SITE_SCOPED_PERMISSIONS_KEY,
      [context.getHandler(), context.getClass()],
    );
    const scopedSiteId = siteScope ? this.resolveScopedSiteId(request, siteScope) : undefined;

    const effectivePermissions =
      await this.effectivePermissionsService.getEffectivePermissionsForUser(user.sub, scopedSiteId);

    const grantedPermissions = new Set(effectivePermissions);
    const readScope = this.reflector.getAllAndOverride<ReadScopePermissionsInput | undefined>(
      READ_SCOPE_PERMISSIONS_KEY,
      [context.getHandler(), context.getClass()],
    );
    // Con «cualquiera de» basta una de sus claves; sin él, todas (SR-03). `ALL` gana (D-1).
    const scope = readScope ? resolveReadAccessScope(grantedPermissions, readScope) : null;
    const blockedAlternative =
      this.reflector.getAllAndOverride<boolean | undefined>(BLOCKED_DATA_READ_ALTERNATIVE_KEY, [
        context.getHandler(),
        context.getClass(),
      ]) === true &&
      (grantedPermissions.has(AccessPermissionKey.PRIVACY_READ) ||
        grantedPermissions.has(AccessPermissionKey.CRM_BLOCKED_DATA_READ));
    // Solo del handler: declarado en la clase no abre nada (sec-eng B-2).
    const anyOf =
      this.reflector.getAllAndOverride<boolean | undefined>(ANY_OF_PERMISSIONS_KEY, [
        context.getHandler(),
      ]) === true;
    const allowed = readScope
      ? scope !== null
      : anyOf
        ? requiredPermissions.some((permission) => grantedPermissions.has(permission))
        : requiredPermissions.every((permission) => grantedPermissions.has(permission)) ||
          blockedAlternative;

    if (!allowed) {
      throw new ForbiddenException({
        code: 'FORBIDDEN',
        message: 'No tienes autorización para esta operación.',
      });
    }

    if (scopedSiteId === undefined) request.effectivePermissions = effectivePermissions;
    if (siteScope) {
      request.tenantEffectivePermissions =
        scopedSiteId === undefined
          ? effectivePermissions
          : await this.effectivePermissionsService.getEffectivePermissionsForUser(user.sub);
    }
    if (scope) request.readAccessScope = scope;
    return true;
  }

  private resolveScopedSiteId(
    request: {
      params?: Record<string, string | undefined>;
      body?: Record<string, unknown>;
      query?: Record<string, string | undefined>;
    },
    { from, key }: SiteScopeInput,
  ): string | undefined {
    const value: unknown = (request[from] as Record<string, unknown> | undefined)?.[key];
    return typeof value === 'string' && value.length > 0 ? value : undefined;
  }
}
