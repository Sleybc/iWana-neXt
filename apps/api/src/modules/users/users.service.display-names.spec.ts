import { runInTenantSchema } from '@iwana/db';
import { UsersService } from './users.service';

jest.mock('otplib', () => ({
  TOTP: class {},
  NobleCryptoPlugin: class {},
  ScureBase32Plugin: class {},
}));

jest.mock('@iwana/db', () => ({
  ...jest.requireActual('@iwana/db'),
  TenantContext: {
    getOrThrow: jest.fn().mockReturnValue({ tenantId: 'tenant-001', schemaName: 'tenant_001' }),
  },
  runInTenantSchema: jest.fn(),
}));

const id = (n: number) => `00000000-0000-4000-8000-00000000000${n}`;

describe('UsersService.findDisplayNamesByIds', () => {
  const rows = [
    { id: id(1), tenantId: 'tenant-001', firstName: 'Ana', lastName: 'Torres' },
    { id: id(2), tenantId: 'tenant-001', firstName: null, lastName: null, email: 'a@example.test' },
    { id: id(3), tenantId: 'tenant-otro', firstName: 'Luis', lastName: 'Rey' },
  ];
  const find = jest.fn(async (_entity, options: { where: { tenantId?: string } }) =>
    rows.filter((row) => row.tenantId === options.where.tenantId),
  );
  const service = Object.create(UsersService.prototype) as UsersService;
  Object.assign(service as object, { dataSource: {} });

  beforeEach(() => {
    (runInTenantSchema as jest.Mock).mockImplementation(async (_ds, _schema, work) =>
      work({ manager: { find } }),
    );
  });

  it('con correo y sin nombre queda fuera, y la de otro tenant también', async () => {
    const names = await service.findDisplayNamesByIds([id(1), id(2), id(3)]);
    expect([...names]).toEqual([[id(1), 'Ana Torres']]);
  });
});
