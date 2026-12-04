import { NotFoundException } from '@nestjs/common';
import type { DataSource, QueryRunner } from 'typeorm';
import { runInTenantSchema, WorkOrder } from '@iwana/db';
import { WfmWorkOrderReadAdapter } from './wfm-work-order-read.adapter';

jest.mock('@iwana/db', () => ({
  ...jest.requireActual('@iwana/db'),
  TenantContext: {
    getOrThrow: jest.fn().mockReturnValue({ tenantId: 'tenant-001', schemaName: 'tenant_001' }),
  },
  runInTenantSchema: jest.fn(),
}));

const WORK_ORDER_ID = '11111111-1111-4111-8111-111111111111';

describe('WfmWorkOrderReadAdapter', () => {
  const runMock = runInTenantSchema as jest.MockedFunction<typeof runInTenantSchema>;
  let findOne: jest.Mock;
  let adapter: WfmWorkOrderReadAdapter;

  beforeEach(() => {
    findOne = jest.fn();
    runMock.mockReset();
    runMock.mockImplementation(async (_ds, _schema, fn) =>
      fn({ manager: { findOne } } as unknown as QueryRunner),
    );
    adapter = new WfmWorkOrderReadAdapter({} as DataSource);
  });

  it('lee en el schema del tenant del contexto y devuelve solo la referencia, sin campos internos', async () => {
    findOne.mockResolvedValue({
      id: WORK_ORDER_ID,
      tenantId: 'tenant-001',
      code: 'OT-0001',
      type: 'SUPPORT',
      status: 'PENDING',
      priority: 'NORMAL',
      summary: 'Revisión de enlace',
      assignedUserId: null,
      notes: 'campo interno que no debe salir',
    });

    const reference = await adapter.getById(WORK_ORDER_ID);

    expect(runMock).toHaveBeenCalledWith(expect.anything(), 'tenant_001', expect.any(Function));
    expect(findOne).toHaveBeenCalledWith(WorkOrder, { where: { id: WORK_ORDER_ID } });
    expect(reference).toEqual({
      id: WORK_ORDER_ID,
      tenantId: 'tenant-001',
      code: 'OT-0001',
      type: 'SUPPORT',
      status: 'PENDING',
      priority: 'NORMAL',
      summary: 'Revisión de enlace',
      assignedUserId: null,
    });
  });

  it('una orden inexistente da nulo en getById', async () => {
    findOne.mockResolvedValue(null);

    await expect(adapter.getById(WORK_ORDER_ID)).resolves.toBeNull();
  });

  it('ensureReference responde 404 cuando la orden no existe', async () => {
    findOne.mockResolvedValue(null);

    await expect(adapter.ensureReference(WORK_ORDER_ID)).rejects.toThrow(NotFoundException);
  });

  it('ensureReference devuelve la referencia cuando existe', async () => {
    findOne.mockResolvedValue({
      id: WORK_ORDER_ID,
      tenantId: 'tenant-001',
      code: 'OT-0001',
      type: 'SUPPORT',
      status: 'PENDING',
      priority: 'NORMAL',
      summary: 'Revisión',
      assignedUserId: 'user-001',
    });

    await expect(adapter.ensureReference(WORK_ORDER_ID)).resolves.toMatchObject({
      id: WORK_ORDER_ID,
      assignedUserId: 'user-001',
    });
  });
});
