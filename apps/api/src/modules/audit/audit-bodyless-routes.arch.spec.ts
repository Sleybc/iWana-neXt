/**
 * Un `PUT`/`PATCH` sin `@Body()` no dice qué cambia: si lo audita el interceptor y el servicio no
 * lo declara, la fila se clasifica solo por lo que traiga la respuesta. Cada una de esas rutas
 * declara su cambio o queda exceptuada aquí con su motivo.
 */
// otplib@13 trae ESM (@scure/base) que el runner CJS de Jest no carga.
jest.mock('otplib', () => ({
  TOTP: jest.fn(),
  NobleCryptoPlugin: jest.fn(),
  ScureBase32Plugin: jest.fn(),
}));

import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { RequestMethod } from '@nestjs/common';
import { METHOD_METADATA, PATH_METADATA, ROUTE_ARGS_METADATA } from '@nestjs/common/constants';
import { RouteParamtypes } from '@nestjs/common/enums/route-paramtypes.enum';
import { PartyRoleService } from '../parties/services/party-role.service';
import { TenantService } from '../tenant/tenant.service';
import { UsersService } from '../users/users.service';
import { SKIP_AUDIT_KEY } from './decorators/skip-audit.decorator';

const method = (service: { prototype: object }, name: string): string => {
  const fn = (service.prototype as Record<string, unknown>)[name];
  return typeof fn === 'function' ? fn.toString() : '';
};

/** Ruta → método del servicio que llama a `declareAuditChanges`. */
const DECLARED: Record<string, () => string> = {
  'PartiesController.deactivateRole': () => method(PartyRoleService, 'deactivate'),
  'TenantController.suspend': () => method(TenantService, 'updateStatus'),
  'TenantController.activate': () => method(TenantService, 'updateStatus'),
  // `retryProvisioning` escribe el estado con `setProvisioningStatus` → `updateStatus`.
  'TenantController.retryProvisioning': () => method(TenantService, 'updateStatus'),
  'UsersController.setPrincipalAdmin': () => method(UsersService, 'transferPrincipalAdmin'),
};

/** Ruta → por qué no declara nada. */
const EXEMPT: Record<string, string> = {
  'HabeasDataController.patchArcoStatus': 'Ruta retirada: responde error sin escribir.',
};

function controllerFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return controllerFiles(path);
    return entry.name.endsWith('.controller.ts') ? [path] : [];
  });
}

/** `PUT`/`PATCH` que audita el interceptor y no reciben cuerpo. */
function bodylessAuditedRoutes(): string[] {
  const routes = controllerFiles(join(__dirname, '..')).flatMap((file) =>
    Object.values(require(file) as Record<string, unknown>).flatMap((exported) => {
      if (typeof exported !== 'function' || !Reflect.hasMetadata(PATH_METADATA, exported)) {
        return [];
      }
      if (Reflect.getMetadata(SKIP_AUDIT_KEY, exported)) return [];
      const prototype = exported.prototype as Record<string, object>;

      return Object.getOwnPropertyNames(prototype)
        .filter((name) => {
          const handler = Object.getOwnPropertyDescriptor(prototype, name)?.value as unknown;
          if (name === 'constructor' || typeof handler !== 'function') return false;
          const verb = Reflect.getMetadata(METHOD_METADATA, handler) as RequestMethod | undefined;
          if (verb !== RequestMethod.PUT && verb !== RequestMethod.PATCH) return false;
          if (Reflect.getMetadata(SKIP_AUDIT_KEY, handler)) return false;
          const args = Reflect.getMetadata(ROUTE_ARGS_METADATA, exported, name) ?? {};
          return !Object.keys(args).some((key) => key.startsWith(`${RouteParamtypes.BODY}:`));
        })
        .map((name) => `${exported.name}.${name}`);
    }),
  );
  return [...new Set(routes)].sort();
}

describe('PUT y PATCH sin cuerpo auditados por el interceptor', () => {
  it('cada uno declara su cambio en el servicio o está exceptuado con motivo', () => {
    expect(bodylessAuditedRoutes()).toEqual(Object.keys({ ...DECLARED, ...EXEMPT }).sort());
  });

  it.each(Object.keys(DECLARED))('%s: su servicio llama a declareAuditChanges', (route) => {
    expect(DECLARED[route]!()).toContain('declareAuditChanges');
  });
});
