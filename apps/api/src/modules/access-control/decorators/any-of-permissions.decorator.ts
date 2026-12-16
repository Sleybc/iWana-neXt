import { applyDecorators, SetMetadata } from '@nestjs/common';
import { AccessPermissionKey } from '@iwana/shared';
import { PERMISSIONS_KEY } from './permissions.decorator';

export const ANY_OF_PERMISSIONS_KEY = 'anyOfPermissions';

/**
 * «Cualquiera de» sin alcance: basta una de las claves y no cambia lo que responde el handler.
 * Declara las claves en `@Permissions` para que la autoridad, el inventario de rutas y OpenAPI las
 * vean. Solo se aplica a un método (el guard lo lee del handler, nunca de la clase). Una lista vacía falla al decorar: el guard nunca abre una ruta por falta de claves. Uso
 * limitado a una lista cerrada por `any-of-permissions.arch.spec.ts`.
 */
export const AnyOfPermissions = (...keys: AccessPermissionKey[]): MethodDecorator => {
  if (keys.length === 0) {
    throw new Error('@AnyOfPermissions exige al menos una clave.');
  }
  return applyDecorators(
    SetMetadata(PERMISSIONS_KEY, keys),
    SetMetadata(ANY_OF_PERMISSIONS_KEY, true),
  ) as MethodDecorator;
};
