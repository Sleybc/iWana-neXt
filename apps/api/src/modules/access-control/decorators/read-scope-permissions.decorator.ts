import { applyDecorators, SetMetadata } from '@nestjs/common';
import { AccessPermissionKey } from '@iwana/shared';
import { PERMISSIONS_KEY } from './permissions.decorator';

export const READ_SCOPE_PERMISSIONS_KEY = 'readScopePermissions';

/** Alcance con que el `PermissionsGuard` dejó pasar el request (ADR-120 D4, SR-03). */
export type ReadAccessScope = 'ALL' | 'ASSIGNED';

export interface ReadScopePermissionsInput {
  /** Clave de alcance «todos». */
  all: AccessPermissionKey;
  /** Clave de alcance «asignados»: OT o visita activa del usuario. */
  assigned: AccessPermissionKey;
}

/**
 * «Cualquiera de» (SR-03): el handler acepta `all` o `assigned` y el guard deja en
 * `request.readAccessScope` el alcance concedido, `ALL` si tiene ambas. Declara también las dos
 * claves en `@Permissions`, para que la autoridad por permiso las vea.
 *
 * Todo handler marcado consulta el puerto de asignación con `@AssignedSubscriberScope` antes de
 * responder: sin asignación, `ASSIGNED` responde el 404 de un id inexistente (B2 de la ola 1). Lo
 * exige `subscriber-assigned-scope.arch.spec.ts`.
 */
export const ReadScopePermissions = (input: ReadScopePermissionsInput) =>
  applyDecorators(
    SetMetadata(PERMISSIONS_KEY, [input.all, input.assigned]),
    SetMetadata(READ_SCOPE_PERMISSIONS_KEY, input),
  );
