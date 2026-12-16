import 'reflect-metadata';
import { AccessPermissionKey } from '@iwana/shared';
import { AnyOfPermissions, ANY_OF_PERMISSIONS_KEY } from './any-of-permissions.decorator';
import { PERMISSIONS_KEY } from './permissions.decorator';

describe('AnyOfPermissions', () => {
  it('declara las claves en PERMISSIONS_KEY y marca el «cualquiera de»', () => {
    class Probe {
      @AnyOfPermissions(
        AccessPermissionKey.WFM_SCHEDULE_READ,
        AccessPermissionKey.INVENTORY_STOCK_READ,
      )
      handler(): void {}
    }
    expect(Reflect.getMetadata(PERMISSIONS_KEY, Probe.prototype.handler)).toEqual([
      AccessPermissionKey.WFM_SCHEDULE_READ,
      AccessPermissionKey.INVENTORY_STOCK_READ,
    ]);
    expect(Reflect.getMetadata(ANY_OF_PERMISSIONS_KEY, Probe.prototype.handler)).toBe(true);
  });

  it('falla cerrado: una lista vacía no decora', () => {
    expect(() => AnyOfPermissions()).toThrow('al menos una clave');
  });
});
