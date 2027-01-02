// otplib@13 trae ESM (@scure/base) que el runner CJS de Jest no carga; se importa vía AppModule.
jest.mock('otplib', () => ({
  TOTP: jest.fn(),
  NobleCryptoPlugin: jest.fn(),
  ScureBase32Plugin: jest.fn(),
}));

import {
  type AccessSnapshot,
  buildAccessSnapshot,
  diffSnapshots,
  readSnapshotFixture,
  writeSnapshotFixture,
} from './access-snapshot';

/**
 * Foto congelada de acceso (ADR-120 D7.3, PRD-MOD00 §4.3.5 criterio 7). Falla ante
 * cualquier diferencia que no esté en `admittedDifferences` del fixture. Para regenerar el
 * fixture con una diferencia admitida por el plan: `ACCESS_SNAPSHOT_UPDATE=1`, y la
 * diferencia se lista a mano en `admittedDifferences`.
 */
describe('Foto congelada de acceso de las rutas de tenant', () => {
  if (process.env['ACCESS_SNAPSHOT_UPDATE'] === '1') {
    it('regenera el fixture conservando las diferencias admitidas', async () => {
      const fixture = readSnapshotFixture();
      writeSnapshotFixture(
        await buildAccessSnapshot(fixture.admittedDifferences, fixture.planDifferences),
      );
    });
    return;
  }

  const fixture = readSnapshotFixture();
  let current: AccessSnapshot;

  beforeAll(async () => {
    current = await buildAccessSnapshot(fixture.admittedDifferences, fixture.planDifferences);
  });

  it('solo difiere en las diferencias admitidas del fixture', () => {
    expect(diffSnapshots(fixture, current)).toEqual([...fixture.admittedDifferences].sort());
  });

  it('lista las cuatro diferencias de la ola 0, las dos de la ola 1, una por cada ola de la 2 a la 8, la H-11 de la deuda D2, B-17 y F-15 de la D3 y F-23 de la D7, y ninguna otra (plan)', () => {
    expect(fixture.planDifferences.map((entry) => entry.split(':')[0])).toEqual([
      'RF-ACC-26',
      'RF-ACC-25',
      'RF-ACC-24',
      'RF-ACC-22',
      'P-2',
      'RF-ACC-33',
      'D-1',
      'Ola 3 (D-1 a D-7)',
      'Ola 4 (D-1 a D-10)',
      'Ola 5 (D-1 a D-5)',
      'Ola 6 (D-1 a D-5)',
      'Ola 7 (B2, D-1 a D-3 y D-6)',
      'Ola 8 (B3, D-1, D-3 y D-8)',
      'Deuda D2 (H-11)',
      'Deuda D3 (B-17, F-15)',
      'Deuda D7 (F-23)',
    ]);
  });

  it('la ola 1 solo admite la ficha del técnico y la búsqueda por identificador; la ola 2, el contexto de una orden (plan)', () => {
    // Campo a campo: P-2 solo marca el alcance en la ficha del técnico; RF-ACC-33 solo quita
    // campos de la búsqueda por identificador (y añade el nombre visible) y cambia sus modos.
    // D-1 (ola 2) solo quita el contexto de una orden a la plataforma y a las categorías sin
    // ninguna de sus dos claves, que ya rechazaba el servicio.
    const admitted =
      /^(route GET \/network\/provisioning\/orders\/:executionOrderId\/context :: allowed\[(SYSTEM_ADMIN|IWANA_SUPPORT|ACCOUNTANT|AUDITOR|HR|SALES)\] lost|subscriberSurfaces\[(TECHNICIAN\]\.record(360)? :: \+scope=ASSIGNED|(ADMIN|NOC|SUPPORT|SALES|ACCOUNTANT)\]\.(searchExact :: (-.+|\+\[\]\.displayName)|portalSearch :: -.+|searchModes :: (-list:text:identifier|\+list:text:identifier:lookup))))$/u;
    // Ola 3: `@Roles` retirado y `@Permissions` cambiados se admiten ruta a ruta (ver la prueba de la ola 3).
    const ola3Route = /^route .+ :: @(Roles|Permissions)$/u;
    // Ola 5: `PermissionsGuard` en atribución y responsabilidad (`guards`) y las trece diferencias `allowed` de la prueba de la ola 5.
    const ola5RouteDiff =
      /^route .+ :: (guards|allowed\[(TECHNICIAN|ACCOUNTANT)\] lost|allowed\[SALES\] gained)$/u;
    const ola5Route = {
      test: (entry: string) => ola5RouteDiff.test(entry) && OLA5_ROUTE.test(entry.slice(6)),
    };
    // Ola 5, diferencia admitida 6 (D-3, SR5-08): solo NOC, SALES y AUDITOR pierden campos o modos.
    // SEC5-02: la ficha deja de mostrar la IP de los consentimientos a quien no revoca.
    const ola5Surface =
      /^(crmSurfaces\[(NOC|SALES|AUDITOR)\]\.\w+ :: -.+|crmSurfaces\[(SUPPORT|SALES|AUDITOR)\]\.expedienteRecord :: -data\.consents\[\]\.ipAddress)$/u;
    // Ola 6: `@Roles`, `@Permissions` y `guards` de comercial e impuestos, nunca `allowed`.
    const ola6Route = {
      test: (entry: string) =>
        /^route .+ :: (@Roles|@Permissions|guards)$/u.test(entry) &&
        OLA6_ROUTE.test(entry.slice(6)),
    };
    // Ola 7: `@Roles`, `@Permissions` y `guards` de las rutas de la ola (B4), la ruta nueva de datos
    // de `PATCH /users/:id/profile` (B2, D-2) y `users.export` (B2, diferencia admitida 2); nunca `allowed`.
    const ola7Route = {
      test: (entry: string) =>
        /^route .+ :: (@Roles|@Permissions|guards|added)$/u.test(entry) &&
        OLA7_ROUTE.test(entry.slice(6).split(' :: ')[0] ?? ''),
    };
    // Ola 8: `@Permissions` de las 34 rutas de WFM y de `POST /portal/search` (B1), y el retiro de
    // `@Roles` y `RolesGuard` (B3); nunca `allowed`.
    const ola8Route = {
      test: (entry: string) =>
        /^route .+ :: (@Roles|@Permissions|guards)$/u.test(entry) &&
        OLA8_ROUTE.test(entry.slice(6).split(' :: ')[0] ?? ''),
    };
    // Deuda D2 (H-11): `GET /wfm/visit-requests` admite también `wfm.visit_requests.read` (SALES lista).
    // Deuda D7 (F-23): rutas nuevas de sedes para el horario, solo `added`.
    // Riesgo 299 (ronda 3): `GET /crm/subscribers/:subscriberId/contracts/plan-price` (tarifa del alta)
    // y `GET /crm/contracts/:id/plan-price` (tarifa del cambio de plan), ambas bajo
    // `crm.contracts.manage`, solo `added`.
    // BZ1 (riesgo 39): `GET /wfm/agenda-settings`, la zona de la empresa, bajo una de las 14 claves
    // de pantallas con horas (`@AnyOfPermissions`, `agenda-zone-keys.ts`), solo `added`.
    // Adopción de flujos, ola 2: `GET /wfm/calendar-closures`, cierres y festivos por rango bajo
    // `wfm.schedule.read` (fecha y nombre, sin campos de cierre), solo `added`.
    // Ficha de oportunidad, seguimiento: `PATCH /crm/expedientes/:id/next-contact`, bajo
    // `crm.expedientes.manage`, solo `added`.
    // 6B1: `GET /wfm/events/:id/reschedules`, el historial de reagendamientos de una visita, bajo la
    // misma clave y el mismo alcance que `GET /wfm/events/:id`, solo `added`.
    // MOD12, totales de los indicadores: `GET /inventory/issues/summary` (`inventory.stock.read`) y
    // `GET /purchasing/requests/summary` (`inventory.purchasing.read`), solo conteos, solo `added`.
    // Después se suma `GET /inventory/counts/summary` (`inventory.stock.read`), también solo conteos
    // y solo `added`.
    // MOD12, lectura agregada de existencias: listado, desglose y resumen de custodia, los tres con
    // `inventory.stock.read`, sin costos y solo `added`.
    // MOD12, terminar pruebas y terminar reparación de un equipo devuelto, con
    // `inventory.stock.manage`, solo `added`.
    // MOD12, material dañado que pasa a reacondicionado, con `inventory.stock.manage`, solo `added`.
    // MOD12, cierre: se retira el consumo directo desde una orden; el de la cola firmada sigue.
    // MOD00 §14.6: `PATCH /assurance/sla-policies/:id`, bajo `assurance.sla_policies.manage`, solo `added`.
    // MOD00 §14.3: plantillas en uso y publicación en una operación, con las claves ya
    // existentes de plantillas, solo `added`.
    // Migración 253: `me/effective-permissions` admite además a `WAREHOUSE`; sin ella el portal no
    // carga sus permisos.
    // Datos vencidos: la lista (`privacy.read`) y la decisión por caso (`privacy.manage`), solo
    // `added`.
    // Retención de los archivos del lote (ADR-110 D10): borrarlos ya y aplazar su borrado, bajo
    // `migration.clients.import.manage` como el resto del lote, solo `added`.
    // Unidades móviles (ADR-123): lectura con `inventory.stock.read`; personal, alta, edición, cierre,
    // relevos, apoyos, ausencias y diferencias con `inventory.mobile_units.manage`; «Mi unidad» con `inventory.own_unit.confirm`, solo `added`.
    const admittedDebtDifferences = new Set([
      'route GET /access-control/me/effective-permissions :: @Roles',
      'route GET /tasks/execution-order-templates/in-use :: added',
      'route POST /tasks/execution-order-templates/publications :: added',
      // MOD11, bandeja de tareas: los vínculos de una tarea y la búsqueda (POST por el texto),
      // con las mismas claves de lectura que `GET /tasks`, solo `added`.
      'route GET /tasks/:id/links :: added',
      'route POST /tasks/search :: added',
      // MOD11, órdenes: desbloquear supervisando y ampliar el plazo del historial, con
      // `operations.execution_orders.supervise`.
      'route POST /tasks/execution-orders/:id/unblock-supervised :: added',
      'route POST /tasks/execution-orders/:id/extend-retention :: added',
      'route PATCH /assurance/sla-policies/:id :: added',
      'route POST /inventory/movements/execution-order :: removed',
      'route POST /inventory/refurbishments :: added',
      'route POST /inventory/assets/:id/finish-testing :: added',
      'route POST /inventory/assets/:id/finish-repair :: added',
      'route GET /inventory/issues/summary :: added',
      'route GET /inventory/counts/summary :: added',
      'route GET /purchasing/requests/summary :: added',
      'route GET /inventory/custody/summary :: added',
      'route GET /inventory/stock-overview :: added',
      'route GET /inventory/stock-overview/:itemId/breakdown :: added',
      'route GET /inventory/mobile-units :: added',
      'route GET /inventory/mobile-units/:id :: added',
      'route GET /inventory/mobile-units/:id/responders :: added',
      'route GET /inventory/mobile-units/people :: added',
      'route POST /inventory/mobile-units :: added',
      'route PATCH /inventory/mobile-units/:id :: added',
      'route PATCH /inventory/mobile-units/absences/:absenceId :: added',
      'route POST /inventory/mobile-units/:id/close :: added',
      'route POST /inventory/mobile-units/:id/handovers :: added',
      'route POST /inventory/mobile-units/:id/handovers/:handoverId/cancel :: added',
      'route POST /inventory/mobile-units/:id/supports :: added',
      'route POST /inventory/mobile-units/:id/absences :: added',
      'route POST /inventory/mobile-units/absences/:absenceId/end :: added',
      'route POST /inventory/mobile-units/absences/:absenceId/void :: added',
      'route POST /inventory/mobile-units/confirmations/:id/resolve :: added',
      'route POST /inventory/mobile-units/confirmations/:id/close-without :: added',
      'route GET /inventory/my-unit :: added',
      'route POST /inventory/my-unit/confirmations/:id/confirm :: added',
      'route POST /inventory/my-unit/confirmations/:id/difference :: added',
      'route GET /crm/contracts/:id/plan-price :: added',
      'route GET /crm/subscribers/:subscriberId/contracts/plan-price :: added',
      'route GET /organization/business-hours/sites :: added',
      'route GET /organization/business-hours/sites/:id :: added',
      'route GET /wfm/agenda-settings :: added',
      'route GET /wfm/calendar-closures :: added',
      'route GET /wfm/events/:id/reschedules :: added',
      'route GET /wfm/visit-requests :: allowed[SALES] gained',
      'route GET /wfm/visit-requests :: scope',
      'route PATCH /crm/expedientes/:id/next-contact :: added',
      'route GET /privacy/retention-expiry :: added',
      'route POST /privacy/retention-expiry/:id/anonymize :: added',
      'route POST /migration/batches/:id/postpone-purge :: added',
      'route POST /migration/batches/:id/purge-files :: added',
    ]);
    expect(
      fixture.admittedDifferences.filter(
        (entry) =>
          !admittedDebtDifferences.has(entry) &&
          !DEUDA_D3.test(entry) &&
          !CIERRE_EXCEPCIONAL.test(entry) &&
          !CIERRE_SENTINELA.test(entry) &&
          !ola8Route.test(entry) &&
          !ola7Route.test(entry) &&
          !ola3Route.test(entry) &&
          !ola6Route.test(entry) &&
          !ola5Route.test(entry) &&
          !ola5Surface.test(entry) &&
          !admitted.test(entry),
      ),
    ).toEqual([]);
  });

  // Rutas de la ola 4: tareas, órdenes de ejecución y soporte, más el contexto de una orden en red (SR4-03).
  const OLA4_ROUTE =
    /^([A-Z]+ \/(tasks|assurance)(\/|$)|GET \/network\/provisioning\/orders\/:executionOrderId\/context$)/u;
  // Rutas de la ola 5: el resto del CRM (expedientes, contratos, cotizaciones, habeas data, atribución, responsabilidad, ciclos y documentos).
  const OLA5_ROUTE =
    /^[A-Z]+ \/(crm\/(contracts|expedientes|billing-cycles|pipeline|execution-orders|subscribers\/:subscriberId\/(contracts|services))|quotes|habeas-data|subscribers\/:subscriberId\/habeas-data)(\/|$)/u;
  // Rutas de la ola 6: comercial e impuestos, con el alias `commercial/tax-*`.
  const OLA6_ROUTE = /^[A-Z]+ \/(commercial|taxation)(\/|$)/u;
  // Rutas de la ola 7: usuarios, auditoría, configuración, media, terceros, `tenants/me` y las tres
  // lecturas de access-control (D-4).
  const OLA7_ROUTE =
    /^[A-Z]+ \/(users|audit-logs|configuration\/settings-(sections|priority)|media|parties|tenants\/me|access-control\/(permissions|profiles|users\/:userId\/effective-permissions))(\/|$)/u;
  // Rutas de la ola 8: WFM y la búsqueda global del portal (D-8).
  const OLA8_ROUTE = /^([A-Z]+ \/wfm(\/|$)|POST \/portal\/search$)/u;
  // Deuda D3 (B-17, F-15): `hasStratumEvidence` en los contratos y los soportes de identidad
  // del expediente sin versiones para quien no tiene `crm.subscribers.document.read` (AUDITOR);
  // SECD3-01 y SECD3-02: `documentSupports` reducido a estados y `stratumEvidenceMediaId` sin `address.read`.
  const DEUDA_D3 =
    /^crmSurfaces\[[A-Z_]+\]\.(contract(List|Record|sOfSubscriber) :: \+data(\[\])?\.hasStratumEvidence|expedienteList :: (\+|-)data\[\]\.documentSupports(\.identity_document\.versions\[\]\.status)?|expedienteRecord :: (\+|-)data\.documentSupports(\.identity_document\.versions\[\]\.status)?|contractList :: -data\[\]\.stratumEvidenceMediaId|expedienteDocumentSupports :: (\+data\.items\[\]\.(requiredPermission|restricted=true)|-data\.items\[\]\.versions\[\]\.(fileName|id|note|status)))$/u;
  // MOD05 cierre de oportunidad (ADR-027, enmienda 2026-12-21): el bootstrap del expediente informa
  // si el usuario puede hacer el cierre excepcional; solo ADMIN tiene la clave por defecto.
  const CIERRE_EXCEPCIONAL =
    /^crmSurfaces\[(ADMIN\]\.expedienteBootstrap :: \+data\.canCloseByException=true|(AUDITOR|SALES|SUPPORT)\]\.expedienteBootstrap :: \+data\.canCloseByException=false)$/u;
  // El bootstrap simulado suma un prospecto con requisitos de activación y un fallo de activación
  // con la causa en el suscriptor (SEC-05), y el aviso de la visita no realizada (R6): campos sin
  // dato del titular, iguales para las cuatro.
  const CIERRE_SENTINELA =
    /^crmSurfaces\[(ADMIN|AUDITOR|SALES|SUPPORT)\]\.expedienteBootstrap :: \+data\.(conversionFailure\.(attempts|causeInSubscriber=true|errorCode|eventName|lastFailedAt)|installationVisitNotice\.(occurredAt|reason)|subscriberSummary\.activationRequirements\.(contactMissing=true|fiscalMissing\[\]))$/u;
  const routeDiffs = (
    suffix: string,
    family: 'ola3' | 'ola4' | 'ola5' | 'ola6' | 'ola7' | 'ola8',
  ) =>
    fixture.admittedDifferences
      .filter((entry) => entry.endsWith(suffix))
      .map((entry) => entry.slice(6, -suffix.length))
      .filter(
        (id) =>
          (family === 'ola4' && OLA4_ROUTE.test(id)) ||
          (family === 'ola5' && OLA5_ROUTE.test(id)) ||
          (family === 'ola6' && OLA6_ROUTE.test(id)) ||
          (family === 'ola7' && OLA7_ROUTE.test(id)) ||
          (family === 'ola8' && OLA8_ROUTE.test(id)) ||
          (family === 'ola3' &&
            // No es de ninguna ola: su `@Roles` cambió con la categoría de la migración 253.
            id !== 'GET /access-control/me/effective-permissions' &&
            !OLA4_ROUTE.test(id) &&
            !OLA5_ROUTE.test(id) &&
            !OLA6_ROUTE.test(id) &&
            !OLA7_ROUTE.test(id) &&
            !OLA8_ROUTE.test(id)),
      );

  it('la ola 3 solo admite `@Roles` retirado y los seis `@Permissions` del plan, nunca `allowed`', () => {
    const roles = routeDiffs(' :: @Roles', 'ola3');
    // 137 de la ola menos la de consumo directo desde una orden, retirada después.
    expect(roles).toHaveLength(136);
    expect(routeDiffs(' :: @Permissions', 'ola3').sort()).toEqual(
      [
        'GET /billing/dashboard/summary',
        'GET /purchasing/tax-presets',
        'POST /inventory/adjustments',
        'POST /inventory/counts/:id/close',
        'POST /inventory/write-offs/:id/approve',
        'POST /inventory/write-offs/:id/reject',
      ].sort(),
    );
    // La ruta que retira `@Roles` queda sin ellos en la foto actual; las ADMIN_ONLY lo conservan.
    for (const id of roles) {
      expect(fixture.routes[id]?.roles).not.toBeNull();
      expect(current.routes[id]?.roles).toBeNull();
      expect(current.routes[id]?.allowed).toEqual(fixture.routes[id]?.allowed);
    }
  });

  it('la ola 4 solo admite `@Roles` retirado de las 65 rutas y sus `@Permissions`, nunca `allowed` ni `scope`', () => {
    const roles = routeDiffs(' :: @Roles', 'ola4');
    expect(roles).toHaveLength(65);
    expect(routeDiffs(' :: @Permissions', 'ola4')).toHaveLength(34);
    // El alcance de hoy (por rol) y el de las claves nuevas coinciden en cada categoría (D-1, D-2).
    for (const id of roles) {
      expect(current.routes[id]?.roles).toBeNull();
      expect(current.routes[id]?.allowed).toEqual(fixture.routes[id]?.allowed);
      expect(current.routes[id]?.scope).toEqual(fixture.routes[id]?.scope);
    }
    expect(
      fixture.admittedDifferences.filter(
        (entry) =>
          entry.endsWith(' :: scope') && !entry.startsWith('route GET /wfm/visit-requests '),
      ),
    ).toEqual([]);
    expect(Object.values(fixture.routes).filter((route) => route.scope !== undefined)).toHaveLength(
      25,
    );
  });

  it('la ola 5 solo admite `@Roles` retirado de las 72 rutas, sus `@Permissions`, el guard y trece diferencias `allowed` (plan)', () => {
    const roles = routeDiffs(' :: @Roles', 'ola5');
    expect(roles).toHaveLength(72);
    expect(routeDiffs(' :: @Permissions', 'ola5')).toHaveLength(47);
    expect(routeDiffs(' :: guards', 'ola5')).toHaveLength(7);
    for (const id of roles) expect(current.routes[id]?.roles).toBeNull();
    // Diferencias `allowed`: solo TECHNICIAN y ACCOUNTANT pierden las seis lecturas de subrecursos
    // del expediente (plantilla sin `crm.expedientes.read`) y SALES gana la gestión del ARCO.
    const allowed = fixture.admittedDifferences
      .filter((entry) => / :: allowed\[/u.test(entry) && OLA5_ROUTE.test(entry.slice(6)))
      .sort();
    expect(allowed).toHaveLength(13);
    expect(allowed.filter((entry) => entry.endsWith('] lost'))).toHaveLength(12);
    expect(allowed.filter((entry) => entry.endsWith('] gained'))).toEqual([
      'route PATCH /habeas-data/arco/:requestId :: allowed[SALES] gained',
    ]);
    // Seis rutas por categoría, exactamente TECHNICIAN y ACCOUNTANT (decisión 3).
    const lostByCategory = allowed
      .filter((entry) => entry.endsWith('] lost'))
      .map((entry) => entry.slice(entry.indexOf('[') + 1, entry.indexOf(']')))
      .sort();
    expect(lostByCategory).toEqual([
      ...Array(6).fill('ACCOUNTANT'),
      ...Array(6).fill('TECHNICIAN'),
    ]);
    expect(
      fixture.admittedDifferences.filter(
        (entry) =>
          entry.endsWith(' :: scope') && !entry.startsWith('route GET /wfm/visit-requests '),
      ),
    ).toEqual([]);
  });

  it('la ola 6 solo admite `@Roles` retirado de las 52 rutas, 32 `@Permissions` y el guard de las 19 de impuestos, nunca `allowed`', () => {
    const roles = routeDiffs(' :: @Roles', 'ola6');
    expect(roles).toHaveLength(52);
    expect(routeDiffs(' :: @Permissions', 'ola6')).toHaveLength(32);
    const guards = routeDiffs(' :: guards', 'ola6');
    expect(guards).toHaveLength(19);
    expect(guards.every((id) => / \/(taxation|commercial\/tax)/u.test(id))).toBe(true);
    for (const id of roles) {
      expect(current.routes[id]?.roles).toBeNull();
      expect(current.routes[id]?.guards).toContain('PermissionsGuard');
      expect({ id, allowed: current.routes[id]?.allowed }).toEqual({
        id,
        allowed: fixture.routes[id]?.allowed,
      });
      // Plataforma: SYSTEM_ADMIN entra y IWANA_SUPPORT no, como hoy.
      expect(current.routes[id]?.allowed).toContain('SYSTEM_ADMIN');
      expect(current.routes[id]?.allowed).not.toContain('IWANA_SUPPORT');
    }
    expect(
      fixture.admittedDifferences.filter(
        (entry) => / :: allowed\[/u.test(entry) && OLA6_ROUTE.test(entry.slice(6)),
      ),
    ).toEqual([]);
  });

  it('la ola 7 solo admite `@Roles` retirado de 46 rutas, 41 `@Permissions`, el guard de las 39 pendientes y la ruta nueva, nunca `allowed`', () => {
    const roles = routeDiffs(' :: @Roles', 'ola7');
    expect(roles).toHaveLength(46);
    expect(routeDiffs(' :: @Permissions', 'ola7')).toHaveLength(41);
    expect(routeDiffs(' :: guards', 'ola7')).toHaveLength(39);
    // `GET /audit-logs/summary` (tarjetas del historial) llegó después, con `audit.logs.read`.
    expect(routeDiffs(' :: added', 'ola7')).toEqual([
      'GET /audit-logs/summary',
      'PATCH /users/:id/profile',
    ]);
    for (const id of roles) {
      expect(current.routes[id]?.roles).toBeNull();
      expect(current.routes[id]?.guards).toContain('PermissionsGuard');
      expect({ id, allowed: current.routes[id]?.allowed }).toEqual({
        id,
        allowed: fixture.routes[id]?.allowed,
      });
    }
    // Las `ADMIN_ONLY` de la ola conservan `@Roles(ADMIN)`: la ruta de ajustes y las de gobierno de usuarios.
    expect(current.routes['PATCH /tenants/me/settings']?.roles).toEqual(['ADMIN']);
    expect(current.routes['PATCH /tenants/me/settings']?.permissions).toEqual([
      'tenant.settings.manage',
    ]);
    expect(current.routes['PATCH /users/:id']?.roles).toEqual(['ADMIN', 'SYSTEM_ADMIN']);
    expect(
      fixture.admittedDifferences.filter(
        (entry) => / :: allowed\[/u.test(entry) && OLA7_ROUTE.test(entry.slice(6)),
      ),
    ).toEqual([]);
  });

  it('la ola 8 solo admite `@Permissions` (B1) y el retiro de `@Roles` y `RolesGuard` (B3) de las 35 rutas, y `allowed` solo en la H-11', () => {
    // `GET /wfm/agenda-settings` (BZ1) y `GET /wfm/calendar-closures` (adopción de flujos, ola 2) son
    // rutas nuevas (`:: added`): no son de las 35 de la ola 8.
    const ids = Object.keys(current.routes).filter(
      (id) =>
        OLA8_ROUTE.test(id) &&
        id !== 'GET /wfm/agenda-settings' &&
        id !== 'GET /wfm/calendar-closures' &&
        id !== 'GET /wfm/events/:id/reschedules',
    );
    expect(ids).toHaveLength(35);
    // 31 sin `@Permissions` hasta hoy más las dos que pasan de `schedule.read` a `dispatch.read` (SR8-06).
    expect(routeDiffs(' :: @Permissions', 'ola8')).toHaveLength(33);
    expect(routeDiffs(' :: @Roles', 'ola8').sort()).toEqual([...ids].sort());
    expect(routeDiffs(' :: guards', 'ola8').sort()).toEqual([...ids].sort());
    for (const id of ids) {
      expect(current.routes[id]?.roles).toBeNull();
      expect(current.routes[id]?.guards).toContain('PermissionsGuard');
      expect(current.routes[id]?.guards).not.toContain('RolesGuard');
      // «Cualquiera de»: la bandeja de solicitudes, dos claves (H-11); las causas de no realización,
      // la agenda o cualquiera de las dos lecturas de órdenes.
      expect(current.routes[id]?.permissions).toHaveLength(
        id === 'GET /wfm/visit-requests' ? 2 : id === 'GET /wfm/non-realization-causes' ? 3 : 1,
      );
      if (id === 'GET /wfm/visit-requests') continue;
      expect({ id, allowed: current.routes[id]?.allowed }).toEqual({
        id,
        allowed: fixture.routes[id]?.allowed,
      });
    }
    expect(
      fixture.admittedDifferences.filter(
        (entry) => / :: allowed\[/u.test(entry) && OLA8_ROUTE.test(entry.slice(6)),
      ),
    ).toEqual(['route GET /wfm/visit-requests :: allowed[SALES] gained']);
  });

  it('cubre las categorías internas, SYSTEM_ADMIN e IWANA_SUPPORT y todas las rutas de tenant', () => {
    expect(fixture.roles).toHaveLength(11);
    // Una ruta nueva admitida (`:: added`) figura en la foto actual y no en la congelada.
    const added = fixture.admittedDifferences.filter((entry) => entry.endsWith(' :: added'));
    // Una retirada (`:: removed`), al revés.
    const removed = fixture.admittedDifferences.filter((entry) => entry.endsWith(' :: removed'));
    expect(Object.keys(fixture.routes)).toHaveLength(
      Object.keys(current.routes).length - added.length + removed.length,
    );
  });

  it('registra las superficies del suscriptor de cada categoría interna (ola 1, B1)', () => {
    expect(Object.keys(fixture.subscriberSurfaces).sort()).toEqual(
      Object.keys(current.subscriberSurfaces).sort(),
    );
    // La ficha de ADMIN muestra el documento completo; la de AUDITOR, sin el permiso, enmascarado.
    expect(current.subscriberSurfaces['ADMIN']?.record).toContain('documentNumber');
    expect(current.subscriberSurfaces['AUDITOR']?.record).toContain('documentNumber~masked');
    expect(current.subscriberSurfaces['HR']?.record).toBeNull();
  });

  it('no lista permitidos fuera de las categorías de la foto', () => {
    for (const route of Object.values(current.routes)) {
      expect(route.allowed.every((role) => current.roles.includes(role))).toBe(true);
    }
  });

  it('fuera de la deuda D3 y del cierre de oportunidad, las superficies de CRM solo pierden campos (diferencia 6 de la ola 5): NOC, SALES, AUDITOR y la IP de la ficha; ADMIN no pierde nada', () => {
    const lost = fixture.admittedDifferences.filter(
      (entry) =>
        entry.startsWith('crmSurfaces[') &&
        !DEUDA_D3.test(entry) &&
        !CIERRE_EXCEPCIONAL.test(entry) &&
        !CIERRE_SENTINELA.test(entry),
    );
    expect(lost.every((entry) => / :: -/u.test(entry))).toBe(true);
    const count = new Map<string, number>();
    for (const entry of lost) {
      const key = entry.slice('crmSurfaces['.length, entry.indexOf(' :: '));
      count.set(key, (count.get(key) ?? 0) + 1);
    }
    // Cantidad exacta de campos o modos perdidos por categoría y superficie.
    expect(Object.fromEntries([...count].sort())).toEqual({
      'AUDITOR].contractList': 7,
      'AUDITOR].expedienteList': 30,
      'AUDITOR].expedienteRecord': 1,
      'AUDITOR].portalSearchContract': 1,
      'AUDITOR].portalSearchOpportunity': 1,
      'AUDITOR].searchModes': 1,
      'NOC].expedienteList': 33,
      'NOC].portalSearchOpportunity': 1,
      'SALES].contractList': 7,
      'SALES].expedienteList': 30,
      'SALES].expedienteRecord': 1,
      'SALES].portalSearchContract': 1,
      'SALES].portalSearchOpportunity': 1,
      'SALES].searchModes': 1,
      'SUPPORT].expedienteRecord': 1,
    });
    expect(lost.filter((entry) => / :: -contract:/u.test(entry)).sort()).toEqual([
      'crmSurfaces[AUDITOR].searchModes :: -contract:text:address',
      'crmSurfaces[SALES].searchModes :: -contract:text:address',
    ]);
  });
});
