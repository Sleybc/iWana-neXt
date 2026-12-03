import {
  applyDecorators,
  createParamDecorator,
  ForbiddenException,
  SetMetadata,
  type ExecutionContext,
} from '@nestjs/common';
import { AccessPermissionKey } from '@iwana/shared';
import { PERMISSIONS_KEY } from './permissions.decorator';

export const READ_SCOPE_PERMISSIONS_KEY = 'readScopePermissions';

/**
 * Alcance con que el `PermissionsGuard` dejó pasar el request (ADR-120 D4 y D-1 de la ola 4).
 * `ASSIGNED_OR_OWN` es la unión de las dos claves reducidas cuando no tiene la de «todos».
 */
export type ReadAccessScope = 'ALL' | 'ASSIGNED' | 'OWN' | 'ASSIGNED_OR_OWN';

/** Alcance «todos» o con alguna de las dos reducidas: el tipo exige al menos una (SR4-06). */
export type ReadScopePermissionsInput =
  | {
      /** Clave de alcance «todos». */
      all: AccessPermissionKey;
      /** Clave de alcance «asignados»: recurso asignado al usuario. */
      assigned: AccessPermissionKey;
      /** Clave de alcance «propios»: recurso creado por el usuario. */
      own?: AccessPermissionKey;
    }
  | {
      all: AccessPermissionKey;
      assigned?: AccessPermissionKey;
      own: AccessPermissionKey;
    };

/** Las claves del decorador, en el orden `[all, assigned, own]` y sin las ausentes. */
export function readScopeKeys(input: ReadScopePermissionsInput): AccessPermissionKey[] {
  return [input.all, input.assigned, input.own].filter(
    (key): key is AccessPermissionKey => key !== undefined,
  );
}

/**
 * Alcance que dan los permisos concedidos: `ALL` gana; sin él, la unión de las reducidas.
 * `null` si no concede ninguna de las claves.
 */
export function resolveReadAccessScope(
  granted: ReadonlySet<string>,
  input: ReadScopePermissionsInput,
): ReadAccessScope | null {
  if (granted.has(input.all)) return 'ALL';
  const assigned = input.assigned !== undefined && granted.has(input.assigned);
  const own = input.own !== undefined && granted.has(input.own);
  if (assigned && own) return 'ASSIGNED_OR_OWN';
  if (assigned) return 'ASSIGNED';
  return own ? 'OWN' : null;
}

export const scopeIncludesAssigned = (scope: ReadAccessScope): boolean =>
  scope === 'ASSIGNED' || scope === 'ASSIGNED_OR_OWN';
export const scopeIncludesOwn = (scope: ReadAccessScope): boolean =>
  scope === 'OWN' || scope === 'ASSIGNED_OR_OWN';

/**
 * «Cualquiera de» (SR-03): el handler acepta `all`, `assigned` o `own` y el guard deja en
 * `request.readAccessScope` el alcance concedido, `ALL` si tiene la primera. Declara también las
 * claves en `@Permissions`, para que la autoridad por permiso las vea.
 *
 * - CRM Suscriptores: todo handler marcado consulta el puerto de asignación con
 *   `@AssignedSubscriberScope` antes de responder (`subscriber-assigned-scope.arch.spec.ts`).
 * - Tareas y soporte (ola 4): el handler pasa el alcance a su servicio con `@RequestAccessScope()` y
 *   el servicio filtra por recurso (`ola4-scope.arch.spec.ts`).
 */
export const ReadScopePermissions = (input: ReadScopePermissionsInput) =>
  applyDecorators(
    SetMetadata(PERMISSIONS_KEY, readScopeKeys(input)),
    SetMetadata(READ_SCOPE_PERMISSIONS_KEY, input),
  );

/**
 * Alcance del request para el servicio (D-1). Sin él el servicio no lo recibe: un request sin
 * alcance (plataforma, ruta sin `@ReadScopePermissions`) se rechaza aquí, nunca se asume «todos».
 */
export const requestAccessScopeFactory = (
  _data: unknown,
  context: ExecutionContext,
): ReadAccessScope => {
  const scope = context
    .switchToHttp()
    .getRequest<{ readAccessScope?: ReadAccessScope }>().readAccessScope;
  if (!scope) {
    throw new ForbiddenException({
      code: 'FORBIDDEN',
      message: 'No tienes autorización para esta operación.',
    });
  }
  return scope;
};

export const RequestAccessScope = createParamDecorator(requestAccessScopeFactory);
