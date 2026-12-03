import {
  applyDecorators,
  type CallHandler,
  createParamDecorator,
  type ExecutionContext,
  type HttpException,
  Injectable,
  type NestInterceptor,
  Optional,
  SetMetadata,
  ServiceUnavailableException,
  UseInterceptors,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Observable } from 'rxjs';
import { AuditAction } from '@iwana/shared';
import type { RequestWithEffectivePermissions } from '../../../access-control/guards/permissions.guard';
import { AuditService } from '../../../audit/audit.service';
import type { JwtPayload } from '../../../auth/interfaces/jwt-payload.interface';
import {
  SUBSCRIBER_ASSIGNED_SCOPE_PAIRS,
  subscriberProjectionAccess,
  type SubscriberProjectionAccess,
} from '../subscriber-projection';
import { SubscriberAssignmentScopeService } from './subscriber-assignment-scope.service';

export const ASSIGNED_SUBSCRIBER_SCOPE_KEY = 'assignedSubscriberScope';

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;

export interface AssignedSubscriberScopeOptions {
  /** Parámetro de ruta con el id del suscriptor. */
  param: string;
  /** El mismo error que la ruta responde a un id inexistente, cuerpo incluido (SR-03). */
  notFound: (subscriberId: string) => HttpException;
  /** La ruta proyecta los grupos de la ficha: también consulta el puerto por `contact`/`address`. */
  projectsGroups?: boolean;
  /** Recurso para la auditoría del rechazo. */
  resource: 'Subscriber' | 'SubscriberNote';
}

/** Request tras el interceptor: `subscriberAssigned` solo si se consultó el puerto. */
export interface SubscriberScopedRequest extends RequestWithEffectivePermissions {
  user?: JwtPayload;
  params?: Record<string, string | undefined>;
  subscriberAssigned?: boolean;
}

/**
 * SR-03: con alcance `ASSIGNED` el puerto se consulta antes que cualquier otra comprobación del
 * handler; sin asignación responde el 404 de un id inexistente y lo audita. Con alcance `ALL`
 * solo lo consulta si la ruta proyecta grupos que el lector tiene únicamente en «asignados».
 * Es un interceptor y no un guard: corre después del `PermissionsGuard`, que fija el alcance.
 */
@Injectable()
export class SubscriberAssignedScopeInterceptor implements NestInterceptor {
  constructor(
    private readonly reflector: Reflector,
    private readonly auditService: AuditService,
    @Optional() private readonly scope?: SubscriberAssignmentScopeService,
  ) {}

  async intercept(context: ExecutionContext, next: CallHandler): Promise<Observable<unknown>> {
    const options = this.reflector.get<AssignedSubscriberScopeOptions | undefined>(
      ASSIGNED_SUBSCRIBER_SCOPE_KEY,
      context.getHandler(),
    );
    const request = context.switchToHttp().getRequest<SubscriberScopedRequest>();
    const user = request.user;
    if (!options || !user?.sub || user.type === 'platform') return next.handle();

    const subscriberId = request.params?.[options.param];
    const granted = new Set<string>(request.effectivePermissions ?? []);
    const restricted = request.readAccessScope !== undefined && request.readAccessScope !== 'ALL';
    const needsPort =
      restricted ||
      (options.projectsGroups === true &&
        SUBSCRIBER_ASSIGNED_SCOPE_PAIRS.some(
          ([all, assigned]) => !granted.has(all) && granted.has(assigned),
        ));
    // Un id que no es uuid lo rechaza el `ParseUUIDPipe` con 400, igual para todos.
    if (!needsPort || !subscriberId || !UUID_PATTERN.test(subscriberId)) return next.handle();

    if (!this.scope) {
      throw new ServiceUnavailableException({
        code: 'ASSIGNMENT_SCOPE_UNAVAILABLE',
        message: 'No se pudo comprobar tu trabajo asignado. Intenta de nuevo.',
      });
    }
    const assigned = await this.scope.isAssigned(user.sub, subscriberId);
    request.subscriberAssigned = assigned;
    if (restricted && !assigned) {
      await this.auditService.log({
        action: AuditAction.RECORD_ACCESS,
        entityType: options.resource,
        entityId: subscriberId,
        userId: user.sub,
        newValue: { role: user.role, scope: 'ASSIGNED', outcome: 'NOT_ASSIGNED' },
      });
      throw options.notFound(subscriberId);
    }
    return next.handle();
  }
}

/**
 * Marca una ruta con alcance «asignados» (SR-03). Toda ruta con `@ReadScopePermissions` debe
 * llevarla; lo exige `subscriber-assigned-scope.arch.spec.ts`.
 */
export const AssignedSubscriberScope = (options: AssignedSubscriberScopeOptions) =>
  applyDecorators(
    SetMetadata(ASSIGNED_SUBSCRIBER_SCOPE_KEY, options),
    UseInterceptors(SubscriberAssignedScopeInterceptor),
  );

/** Acceso de proyección del request: permisos del guard, asignación confirmada y plataforma. */
export function subscriberAccessFromRequest(
  request: SubscriberScopedRequest,
): SubscriberProjectionAccess {
  return subscriberProjectionAccess(request.effectivePermissions, {
    assigned: request.subscriberAssigned,
    platform: request.user?.type === 'platform',
  });
}

/** Parámetro con el acceso de proyección del request (ADR-120 D4, H-4). */
export const SubscriberAccess = createParamDecorator(
  (_data: unknown, context: ExecutionContext): SubscriberProjectionAccess =>
    subscriberAccessFromRequest(context.switchToHttp().getRequest<SubscriberScopedRequest>()),
);
