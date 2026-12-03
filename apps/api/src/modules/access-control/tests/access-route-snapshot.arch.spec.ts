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

  it('lista las cuatro diferencias de la ola 0, las dos de la ola 1 y la de la ola 3, y ninguna otra (plan)', () => {
    expect(fixture.planDifferences.map((entry) => entry.split(':')[0])).toEqual([
      'RF-ACC-26',
      'RF-ACC-25',
      'RF-ACC-24',
      'RF-ACC-22',
      'P-2',
      'RF-ACC-33',
      'Ola 3 (D-1 a D-7)',
    ]);
  });

  it('la ola 1 solo admite la ficha del técnico y la búsqueda por identificador (plan, «Ola 1»)', () => {
    // Campo a campo: P-2 solo marca el alcance en la ficha del técnico; RF-ACC-33 solo quita
    // campos de la búsqueda por identificador (y añade el nombre visible) y cambia sus modos.
    const admitted =
      /^subscriberSurfaces\[(TECHNICIAN\]\.record(360)? :: \+scope=ASSIGNED|(ADMIN|NOC|SUPPORT|SALES|ACCOUNTANT)\]\.(searchExact :: (-.+|\+\[\]\.displayName)|portalSearch :: -.+|searchModes :: (-list:text:identifier|\+list:text:identifier:lookup)))$/u;
    expect(
      fixture.admittedDifferences.filter(
        (entry) => !entry.startsWith('route ') && !admitted.test(entry),
      ),
    ).toEqual([]);
  });

  it('la ola 3 solo admite `@Roles` retirado y los seis `@Permissions` del plan, nunca `allowed`', () => {
    const route = fixture.admittedDifferences.filter((entry) => entry.startsWith('route '));
    const roles = route.filter((entry) => entry.endsWith(' :: @Roles'));
    const permissions = route.filter((entry) => entry.endsWith(' :: @Permissions'));
    expect(route).toHaveLength(roles.length + permissions.length);
    expect(roles).toHaveLength(137);
    expect(permissions.map((entry) => entry.slice(6, -' :: @Permissions'.length)).sort()).toEqual(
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
    for (const entry of roles) {
      const id = entry.slice(6, -' :: @Roles'.length);
      expect(fixture.routes[id]?.roles).not.toBeNull();
      expect(current.routes[id]?.roles).toBeNull();
      expect(current.routes[id]?.allowed).toEqual(fixture.routes[id]?.allowed);
    }
  });

  it('cubre las categorías internas, SYSTEM_ADMIN e IWANA_SUPPORT y todas las rutas de tenant', () => {
    expect(fixture.roles).toHaveLength(11);
    expect(Object.keys(fixture.routes)).toHaveLength(Object.keys(current.routes).length);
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
});
