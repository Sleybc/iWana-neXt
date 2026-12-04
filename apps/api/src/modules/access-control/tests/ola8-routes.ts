import 'reflect-metadata';
import { METHOD_METADATA, PATH_METADATA } from '@nestjs/common/constants';
import type { AccessPermissionKey } from '@iwana/shared';
import { PortalSearchController } from '../../search/portal/portal-search.controller';
import { WfmSubscriberVisitsController } from '../../wfm/wfm-subscriber-visits.controller';
import { WfmController } from '../../wfm/wfm.controller';
import { PERMISSIONS_KEY } from '../decorators/permissions.decorator';

export interface Ola8Route {
  id: string;
  controller: object;
  method: string;
  handler: object;
  keys: AccessPermissionKey[];
}

const requestMethod = ['GET', 'POST', 'PUT', 'DELETE', 'PATCH'];

/**
 * Rutas de la ola 8 (ADR-120): WFM y `POST /portal/search`, leídas de los metadatos de sus
 * controladores. Lo comparten la prueba de acceso y la de OpenAPI.
 */
export const OLA8_ROUTES: Ola8Route[] = [
  WfmController,
  WfmSubscriberVisitsController,
  PortalSearchController,
].flatMap((controller) => {
  const proto = controller.prototype as unknown as Record<string, object>;
  return Object.getOwnPropertyNames(proto).flatMap((method) => {
    const handler = proto[method];
    if (method === 'constructor' || typeof handler !== 'function') return [];
    const verb = Reflect.getMetadata(METHOD_METADATA, handler) as number | undefined;
    if (verb === undefined) return [];
    const base = Reflect.getMetadata(PATH_METADATA, controller) as string;
    const path = Reflect.getMetadata(PATH_METADATA, handler) as string;
    // `GET` es 0, `POST` 1, `PUT` 2, `DELETE` 3 y `PATCH` 4 en `RequestMethod`.
    return [
      {
        id: `${requestMethod[verb]} /${[base, path === '/' ? '' : path].filter(Boolean).join('/')}`,
        controller: proto,
        handler,
        method,
        keys: (Reflect.getMetadata(PERMISSIONS_KEY, handler) as AccessPermissionKey[]) ?? [],
      },
    ];
  });
});
