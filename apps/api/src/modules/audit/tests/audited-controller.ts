import { CallHandler, ExecutionContext, RequestMethod } from '@nestjs/common';
import { METHOD_METADATA } from '@nestjs/common/constants';
import { Reflector } from '@nestjs/core';
import { from, lastValueFrom } from 'rxjs';
import { TenantContext } from '@iwana/db';
import { AuditInterceptor } from '../audit.interceptor';
import { AuditService } from '../audit.service';
import { SKIP_AUDIT_KEY } from '../decorators/skip-audit.decorator';
import { PlatformAuditService } from '../platform-audit.service';

/** Ejecuta un controlador real con el interceptor real y dice qué guardaría la auditoría. */
export const ID = '11111111-1111-4111-8111-111111111111';
export const MARK = 'SINTETICO';
export const mark = (field: string) => `${MARK}-${field}`;
export const marked = (...fields: string[]) =>
  Object.fromEntries(fields.map((field) => [field, mark(field)]));

export const actor = {
  sub: ID,
  role: 'ADMIN',
  type: 'tenant',
  tenantId: ID,
  schemaName: 'tenant_x',
};

/** Doble de servicio: cualquier método resuelve el valor dado. */
export const answering = (value: unknown) =>
  new Proxy({}, { get: (_t, key) => (key === 'then' ? undefined : async () => value) }) as never;

export async function auditedValue(
  controller: { constructor: unknown },
  handlerName: string,
  method: string,
  args: unknown[],
): Promise<{ newValue: Record<string, unknown> | null; response: unknown }> {
  const auditService = { log: jest.fn() };
  const interceptor = new AuditInterceptor(
    auditService as unknown as AuditService,
    { log: jest.fn() } as unknown as PlatformAuditService,
    new Reflector(),
  );
  const handler = (controller as unknown as Record<string, (...a: unknown[]) => unknown>)[
    handlerName
  ]!;
  const context = {
    getType: () => 'http',
    getClass: () => controller.constructor,
    getHandler: () => Object.getPrototypeOf(controller)[handlerName],
    switchToHttp: () => ({
      getRequest: () => ({
        method,
        user: actor,
        params: { id: ID },
        headers: {},
        body: {},
        socket: {},
      }),
    }),
  } as unknown as ExecutionContext;

  const response = await TenantContext.run({ tenantId: ID, schemaName: 'tenant_x' } as never, () =>
    lastValueFrom(
      interceptor.intercept(context, {
        handle: () => from(Promise.resolve(handler.apply(controller, args))),
      } as CallHandler),
    ),
  );

  expect(auditService.log).toHaveBeenCalledTimes(1);
  return { newValue: auditService.log.mock.calls[0]![0].newValue, response };
}

const handlerOf = (controller: { prototype: object }, name: string): object =>
  (controller.prototype as unknown as Record<string, object>)[name]!;

/** Verbo de la ruta que atiende el método; `undefined` si no es una ruta. */
export const routeMethod = (
  controller: { prototype: object },
  name: string,
): RequestMethod | undefined => {
  const handler = handlerOf(controller, name);
  return typeof handler === 'function'
    ? (Reflect.getMetadata(METHOD_METADATA, handler) as RequestMethod | undefined)
    : undefined;
};

export const mutationHandlers = (controller: { prototype: object }) =>
  Object.getOwnPropertyNames(controller.prototype).filter((name) => {
    if (name === 'constructor') return false;
    const method = routeMethod(controller, name);
    return method !== undefined && method !== RequestMethod.GET;
  });

export const skipsAudit = (controller: { prototype: object }, name: string): boolean =>
  Boolean(
    Reflect.getMetadata(SKIP_AUDIT_KEY, handlerOf(controller, name)) ??
    Reflect.getMetadata(SKIP_AUDIT_KEY, controller),
  );

/** Mutaciones cuya respuesta acaba en `newValue`: ni `@SkipAudit` ni borrados. */
export const auditedMutations = (controller: { prototype: object }) =>
  mutationHandlers(controller).filter(
    (name) =>
      !skipsAudit(controller, name) && routeMethod(controller, name) !== RequestMethod.DELETE,
  );
