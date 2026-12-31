import { UserRole } from '@iwana/shared';
import { UnitPeopleAdapter } from './unit-people.adapter';

const TENANT = '11111111-1111-4111-8111-111111111111';

describe('UnitPeopleAdapter', () => {
  const query = jest.fn();
  const adapter = new UnitPeopleAdapter();
  beforeEach(() => query.mockReset());

  it('conserva el nombre de quien ya no está activo y no pide correo ni teléfono', async () => {
    query.mockResolvedValue([
      { id: 'u-1', first_name: ' Ana ', last_name: null, role: UserRole.TECHNICIAN, active: false },
      { id: 'u-2', first_name: null, last_name: ' ', role: UserRole.CONTRACTOR, active: true },
    ]);
    const people = await adapter.findByIds({ query } as never, TENANT, ['u-1', 'u-2', 'u-1']);

    expect([...people.values()]).toEqual([
      { id: 'u-1', displayName: 'Ana', category: UserRole.TECHNICIAN, active: false },
      { id: 'u-2', displayName: 'Usuario sin nombre', category: UserRole.CONTRACTOR, active: true },
    ]);
    const [sql, params] = query.mock.calls[0];
    expect(sql).not.toMatch(/email|phone/);
    expect(params).toEqual([TENANT, ['u-1', 'u-2']]);
  });

  it('sin ids no consulta', async () => {
    expect((await adapter.findByIds({ query } as never, TENANT, [])).size).toBe(0);
    expect(query).not.toHaveBeenCalled();
  });
});
