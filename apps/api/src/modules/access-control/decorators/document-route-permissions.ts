import { HttpStatus } from '@nestjs/common';
import { ApiExtension, ApiResponse } from '@nestjs/swagger';
import { PERMISSIONS_KEY } from './permissions.decorator';
import { ANY_OF_PERMISSIONS_KEY } from './any-of-permissions.decorator';
import { READ_SCOPE_PERMISSIONS_KEY } from './read-scope-permissions.decorator';

const SWAGGER_RESPONSES = 'swagger/apiResponse';

/**
 * Documenta en OpenAPI la clave de cada ruta del controlador (ADR-120 ola 4, B7): lee las mismas
 * claves que aplica el guard (`@Permissions` y `@ReadScopePermissions`), así el contrato no se
 * desvía de la autorización. `allOf` exige todas; `anyOf` es el «cualquiera de» con alcance, donde
 * la clave reducida limita la respuesta a lo asignado a quien consulta. Respeta un 403 que la ruta
 * ya documente. Se llama una vez, bajo la clase del controlador.
 */
export function documentRoutePermissions(controller: { prototype: object }): void {
  const prototype = controller.prototype as Record<string, unknown>;
  for (const name of Object.getOwnPropertyNames(prototype)) {
    const handler = prototype[name];
    if (typeof handler !== 'function') continue;
    const keys = Reflect.getMetadata(PERMISSIONS_KEY, handler) as string[] | undefined;
    if (!keys || keys.length === 0) continue;
    const anyOf = Reflect.getMetadata(ANY_OF_PERMISSIONS_KEY, handler) === true;
    const scoped = Reflect.getMetadata(READ_SCOPE_PERMISSIONS_KEY, handler) !== undefined;
    const descriptor = Object.getOwnPropertyDescriptor(prototype, name)!;
    ApiExtension('x-required-permissions', scoped || anyOf ? { anyOf: keys } : { allOf: keys })(
      prototype,
      name,
      descriptor,
    );
    const documented = Reflect.getMetadata(SWAGGER_RESPONSES, handler) as
      | Record<string, unknown>
      | undefined;
    if (documented?.[HttpStatus.FORBIDDEN]) continue;
    ApiResponse({
      status: HttpStatus.FORBIDDEN,
      description: anyOf
        ? `Sin ninguna de las claves ${keys.join(' o ')}.`
        : scoped
          ? `Sin ninguna de las claves ${keys.join(' o ')}, o el recurso no está asignado a quien consulta con la clave reducida.`
          : `Sin la clave ${keys.join(' y ')}.`,
    })(prototype, name, descriptor);
  }
}
