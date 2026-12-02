// otplib@13 trae ESM (@scure/base) que el runner CJS de Jest no carga; se importa vía AppModule.
jest.mock('otplib', () => ({
  TOTP: jest.fn(),
  NobleCryptoPlugin: jest.fn(),
  ScureBase32Plugin: jest.fn(),
}));

import {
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
    it('regenera el fixture conservando las diferencias admitidas', () => {
      const fixture = readSnapshotFixture();
      writeSnapshotFixture(
        buildAccessSnapshot(fixture.admittedDifferences, fixture.planDifferences),
      );
    });
    return;
  }

  const fixture = readSnapshotFixture();
  const current = buildAccessSnapshot(fixture.admittedDifferences, fixture.planDifferences);

  it('solo difiere en las diferencias admitidas del fixture', () => {
    expect(diffSnapshots(fixture, current)).toEqual([...fixture.admittedDifferences].sort());
  });

  it('lista las cuatro diferencias admitidas de la ola 0 y ninguna otra (plan, sección «Ola 0»)', () => {
    expect(fixture.planDifferences.map((entry) => entry.split(':')[0])).toEqual([
      'RF-ACC-26',
      'RF-ACC-25',
      'RF-ACC-24',
      'RF-ACC-22',
    ]);
  });

  it('cubre las categorías internas, SYSTEM_ADMIN e IWANA_SUPPORT y todas las rutas de tenant', () => {
    expect(fixture.roles).toHaveLength(11);
    expect(Object.keys(fixture.routes)).toHaveLength(Object.keys(current.routes).length);
  });

  it('no lista permitidos fuera de las categorías de la foto', () => {
    for (const route of Object.values(current.routes)) {
      expect(route.allowed.every((role) => current.roles.includes(role))).toBe(true);
    }
  });
});
