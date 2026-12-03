// otplib@13 trae ESM (@scure/base) que el runner CJS de Jest no carga; se importa vía AppModule.
jest.mock('otplib', () => ({
  TOTP: jest.fn(),
  NobleCryptoPlugin: jest.fn(),
  ScureBase32Plugin: jest.fn(),
}));

import { readScopeKeys } from '../../../access-control/decorators/read-scope-permissions.decorator';
import { collectRoutes } from '../../../access-control/tests/access-route-inventory';
import { SubscriberAssignedScopeInterceptor } from '../access/subscriber-assigned-scope.interceptor';

/**
 * ADR-120 SR-03: todo handler que acepta una clave `_assigned` (`@ReadScopePermissions`) consulta
 * el puerto de asignación antes de responder, con `@AssignedSubscriberScope`.
 */
describe('Alcance «asignados»: toda ruta con clave _assigned consulta el puerto', () => {
  const routes = collectRoutes();
  // Solo las claves `crm.subscribers.*` (D-1, ola 4): tareas y soporte filtran por recurso en su
  // servicio (`ola4-scope.arch.spec.ts`), sin el puerto de CRM.
  const scoped = routes.filter(
    (route) =>
      route.readScope !== null &&
      (route.permissions ?? []).some((key) => key.startsWith('crm.subscribers.')),
  );

  it('hay rutas con alcance «asignados» (ficha, 360° y notas)', () => {
    expect(scoped.map((route) => route.id)).toEqual(
      expect.arrayContaining([
        'GET /crm/subscribers/:id',
        'GET /crm/subscribers/:id/360',
        'GET /crm/subscribers/:subscriberId/notes',
      ]),
    );
  });

  it('cada una lleva el interceptor de alcance', () => {
    const missing = scoped
      .filter((route) => !route.interceptors.includes(SubscriberAssignedScopeInterceptor.name))
      .map((route) => `${route.id} (${route.controller}.${route.handler})`);
    expect(missing).toEqual([]);
  });

  it('SEC-06: con @ReadScopePermissions, @Permissions es exactamente sus claves', () => {
    // Una clave de más en @Permissions la exigiría el guard con «todas», y el alcance dejaría de
    // ser «cualquiera de»; una de menos dejaría pasar sin una de las dos.
    const drift = routes
      .filter((route) => route.readScope !== null)
      .filter(
        (route) =>
          JSON.stringify(route.permissions) !== JSON.stringify(readScopeKeys(route.readScope!)),
      )
      .map((route) => `${route.id}: ${JSON.stringify(route.permissions)}`);
    expect(drift).toEqual([]);
  });

  it('el interceptor no aparece en rutas sin clave _assigned', () => {
    const stray = routes
      .filter(
        (route) =>
          !scoped.includes(route) &&
          route.interceptors.includes(SubscriberAssignedScopeInterceptor.name),
      )
      .map((route) => route.id);
    expect(stray).toEqual([]);
  });
});
