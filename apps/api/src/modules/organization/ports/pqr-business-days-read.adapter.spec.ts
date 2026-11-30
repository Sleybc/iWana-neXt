import { DataSource } from 'typeorm';
import { BusinessHoursWeekday } from '@iwana/shared';
import { PqrBusinessDaysReadAdapter } from './pqr-business-days-read.adapter';

const mockRunInTenantSchema = jest.fn();

jest.mock('@iwana/db', () => {
  const actual = jest.requireActual('@iwana/db') as Record<string, unknown>;
  return {
    ...actual,
    runInTenantSchema: (...args: Parameters<typeof mockRunInTenantSchema>) =>
      mockRunInTenantSchema(...args),
  };
});

describe('PqrBusinessDaysReadAdapter', () => {
  const tenantId = '11111111-1111-4111-8111-111111111111';
  const schemaName = 'tenant_demo';
  const adapter = new PqrBusinessDaysReadAdapter({} as DataSource);
  const find = jest.fn();

  beforeEach(() => {
    jest.clearAllMocks();
    mockRunInTenantSchema.mockImplementation(async (_dataSource, _schemaName, callback) =>
      callback({ manager: { getRepository: () => ({ find }) } }),
    );
  });

  it('el sábado es hábil si el horario de la empresa lo tiene abierto con horas válidas', async () => {
    find.mockResolvedValue([
      {
        weekday: BusinessHoursWeekday.SATURDAY,
        isOpen: true,
        opensAt: '08:00:00',
        closesAt: '12:00:00',
      },
    ]);
    await expect(adapter.isSaturdayBusinessDay({ tenantId, schemaName })).resolves.toBe(true);
    expect(mockRunInTenantSchema).toHaveBeenCalledWith(
      expect.anything(),
      schemaName,
      expect.any(Function),
    );
    expect(find).toHaveBeenCalledWith({
      where: { tenantId, weekday: BusinessHoursWeekday.SATURDAY },
    });
  });

  it('sin fila o cerrado, el sábado no es hábil', async () => {
    find.mockResolvedValue([]);
    await expect(adapter.isSaturdayBusinessDay({ tenantId, schemaName })).resolves.toBe(false);
    find.mockResolvedValue([
      { weekday: BusinessHoursWeekday.SATURDAY, isOpen: false, opensAt: null, closesAt: null },
    ]);
    await expect(adapter.isSaturdayBusinessDay({ tenantId, schemaName })).resolves.toBe(false);
  });
});
