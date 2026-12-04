import 'reflect-metadata';
import { METHOD_METADATA, PATH_METADATA } from '@nestjs/common/constants';
import { AccessPermissionKey } from '@iwana/shared';
import { AuditController } from '../../audit/audit.controller';
import { ROLES_KEY } from '../../auth/decorators/roles.decorator';
import { ConfigurationController } from '../../configuration/configuration.controller';
import { MediaController } from '../../media/media.controller';
import { PartiesController } from '../../parties/parties.controller';
import { TenantController } from '../../tenant/tenant.controller';
import { UsersController } from '../../users/users.controller';
import { AccessControlController } from '../access-control.controller';
import { PERMISSIONS_KEY } from '../decorators/permissions.decorator';

const K = AccessPermissionKey;

/**
 * Rutas de la ola 7 (ADR-120, B4) leídas de los metadatos de sus controladores: las que declaran
 * solo claves de la ola. Lo comparten la prueba de acceso y la de OpenAPI.
 */
/** Claves que esta ola declara o reparte (las rutas de la ola son las que declaran alguna). */
const OLA7_KEYS: ReadonlySet<string> = new Set([
  K.USERS_READ,
  K.USERS_EXPORT,
  K.USERS_DATA_MANAGE,
  K.ACCESS_PERMISSIONS_READ,
  K.ACCESS_PROFILES_READ,
  K.SETTINGS_READ,
  K.SETTINGS_PRIORITY_READ,
  K.AUDIT_LOGS_READ,
  K.AUDIT_LOGS_EXPORT,
  K.TENANT_READ,
  K.TENANT_SUMMARY_READ,
  K.TENANT_PROFILE_MANAGE,
  K.TENANT_SETTINGS_MANAGE,
  K.TENANT_BRANDING_MANAGE,
  K.TENANT_CATALOG_MANAGE,
  K.TENANT_COVERAGE_MANAGE,
  K.MEDIA_GENERIC_READ,
  K.PARTIES_READ,
  K.PARTIES_MANAGE,
]);

export interface Ola7Route {
  id: string;
  controller: object;
  method: string;
  handler: object;
  keys: AccessPermissionKey[];
  adminOnly: boolean;
}

const requestMethod = ['GET', 'POST', 'PUT', 'DELETE', 'PATCH'];
export const OLA7_ROUTES: Ola7Route[] = [
  AuditController,
  ConfigurationController,
  MediaController,
  PartiesController,
  TenantController,
  UsersController,
  AccessControlController,
].flatMap((controller) => {
  const proto = controller.prototype as unknown as Record<string, object>;
  return Object.getOwnPropertyNames(proto).flatMap((method) => {
    const handler = proto[method];
    if (typeof handler !== 'function') return [];
    const verb = Reflect.getMetadata(METHOD_METADATA, handler) as number | undefined;
    const keys = Reflect.getMetadata(PERMISSIONS_KEY, handler) as AccessPermissionKey[] | undefined;
    if (verb === undefined || !keys || !keys.every((key) => OLA7_KEYS.has(key))) return [];
    const base = Reflect.getMetadata(PATH_METADATA, controller) as string;
    const path = Reflect.getMetadata(PATH_METADATA, handler) as string;
    // `GET` es 0, `POST` 1, `PUT` 2, `DELETE` 3 y `PATCH` 4 en `RequestMethod`.
    return [
      {
        id: `${requestMethod[verb]} /${[base, path === '/' ? '' : path].filter(Boolean).join('/')}`,
        controller: proto,
        handler,
        method,
        keys,
        adminOnly: Reflect.getMetadata(ROLES_KEY, handler) !== undefined,
      },
    ];
  });
});
