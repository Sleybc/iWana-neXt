import { DataSource } from 'typeorm';
import { ExecutionOrder, ExecutionOrderEvidence, runInTenantSchema } from '@iwana/db';
import { ExecutionOrderResult, ExecutionOrderStatus, UserRole } from '@iwana/shared';
import type { JwtPayload } from '../../auth/interfaces/jwt-payload.interface';
import { ExecutionOrdersService } from '../services/execution-orders.service';

jest.mock('../services/tasks.service', () => ({ TasksService: class TasksService {} }));
jest.mock('@iwana/db', () => ({
  ...jest.requireActual('@iwana/db'),
  TenantContext: {
    getOrThrow: jest.fn().mockReturnValue({ tenantId: 'tenant-001', schemaName: 'tenant_001' }),
  },
  runInTenantSchema: jest.fn(),
}));

const CAUSE_ID = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const actor: JwtPayload = {
  sub: 'tech-001',
  email: 'tecnico@example.test',
  role: UserRole.TECHNICIAN,
  tenantId: 'tenant-001',
  schemaName: 'tenant_001',
  jti: 'jti-001',
  type: 'tenant',
};
const runInTenant = runInTenantSchema as jest.MockedFunction<typeof runInTenantSchema>;

function setup(options: {
  cause?: { requiresEvidence: boolean } | null;
  photo?: object | null;
  status?: ExecutionOrderStatus;
  withoutPort?: boolean;
  usages?: object[];
}) {
  const order = {
    id: 'eo-001',
    tenantId: 'tenant-001',
    status: options.status ?? ExecutionOrderStatus.IN_PROGRESS,
    version: 1,
    taskId: null,
    ticketId: null,
    templateRequirementsSnapshot: [],
  };
  const chain = {
    where: jest.fn().mockReturnThis(),
    andWhere: jest.fn().mockReturnThis(),
    orderBy: jest.fn().mockReturnThis(),
    getMany: jest.fn().mockResolvedValue(options.usages ?? []),
    update: jest.fn().mockReturnThis(),
    set: jest.fn().mockReturnThis(),
    execute: jest.fn().mockResolvedValue({ affected: 1 }),
  };
  const manager = {
    findOne: jest.fn(async (entity: unknown) => {
      if (entity === ExecutionOrder) return order;
      if (entity === ExecutionOrderEvidence) return options.photo ?? null;
      return null;
    }),
    createQueryBuilder: jest.fn(() => chain),
    query: jest.fn().mockResolvedValue([]),
    create: jest.fn((_entity: unknown, value: unknown) => value),
    save: jest.fn(async (_entity: unknown, value: unknown) => value),
  };
  runInTenant.mockImplementation(async (_ds, _schema, fn) => fn({ manager } as never));
  const causes = { findActiveWithManager: jest.fn().mockResolvedValue(options.cause ?? null) };
  const service = new ExecutionOrdersService({} as DataSource);
  if (!options.withoutPort) {
    (service as unknown as { nonRealizationCauses: unknown }).nonRealizationCauses = causes;
  }
  const close = (reasonCode = CAUSE_ID, result = ExecutionOrderResult.NOT_EXECUTED) =>
    service.close('eo-001', { result, reasonCode, summary: 'No se pudo ejecutar.' }, actor);
  return { close, causes, chain, manager };
}

const rejectionOf = async (run: Promise<unknown>) => {
  const error = await run.then(
    () => undefined,
    (reason: unknown) => reason,
  );
  return error as { status: number; response: { code: string; message: string } };
};

describe('ExecutionOrdersService.close — causa de «No ejecutada» (ADR-099 D2)', () => {
  beforeEach(() => runInTenant.mockReset());

  it('cierra con una causa activa y consulta el puerto con el manager y la empresa del contexto', async () => {
    const { close, causes, manager } = setup({ cause: { requiresEvidence: false } });
    await expect(close()).resolves.toMatchObject({ status: ExecutionOrderStatus.NOT_EXECUTED });
    expect(causes.findActiveWithManager).toHaveBeenCalledWith(manager, 'tenant-001', CAUSE_ID);
    expect(manager.findOne).not.toHaveBeenCalledWith(ExecutionOrderEvidence, expect.anything());
  });

  it('rechaza una causa que el catálogo no reconoce, sin escribir', async () => {
    const { close, chain } = setup({ cause: null });
    const error = await rejectionOf(close());
    expect(error.status).toBe(422);
    expect(error.response).toEqual({
      code: 'CLOSE_NOT_EXECUTED_REASON_INVALID',
      message: 'La causa elegida no está disponible. Elige otra causa de la lista.',
    });
    expect(chain.execute).not.toHaveBeenCalled();
  });

  it('un valor que no es id se rechaza sin llegar al puerto y sin eco', async () => {
    const { close, causes } = setup({ cause: { requiresEvidence: false } });
    const error = await rejectionOf(close('CAUSA_INVENTADA'));
    expect(error.response.code).toBe('CLOSE_NOT_EXECUTED_REASON_INVALID');
    expect(JSON.stringify(error.response)).not.toContain('CAUSA_INVENTADA');
    expect(causes.findActiveWithManager).not.toHaveBeenCalled();
  });

  it('sin foto rechaza la causa que la exige', async () => {
    const { close, chain, manager } = setup({ cause: { requiresEvidence: true } });
    const error = await rejectionOf(close());
    expect(error.status).toBe(422);
    expect(error.response).toEqual({
      code: 'CLOSE_NOT_EXECUTED_EVIDENCE_REQUIRED',
      message: 'Esta causa exige una foto del intento. Agrégala a la orden antes de cerrarla.',
    });
    expect(manager.findOne).toHaveBeenCalledWith(ExecutionOrderEvidence, {
      where: {
        tenantId: 'tenant-001',
        executionOrderId: 'eo-001',
        evidenceType: 'PHOTO',
        requirementKey: 'NON_REALIZATION_EVIDENCE',
        assetStatus: 'AVAILABLE',
      },
    });
    expect(chain.execute).not.toHaveBeenCalled();
  });

  it('con la foto registrada cierra la causa que la exige', async () => {
    const { close } = setup({ cause: { requiresEvidence: true }, photo: { id: 'ev-001' } });
    await expect(close()).resolves.toMatchObject({ status: ExecutionOrderStatus.NOT_EXECUTED });
  });

  it('sin el puerto de MOD09 falla cerrado con 503', async () => {
    const { close } = setup({ withoutPort: true });
    const error = await rejectionOf(close());
    expect(error.status).toBe(503);
    expect(error.response.code).toBe('CLOSURE_GATE_UNAVAILABLE');
  });

  it('otro resultado no consulta el catálogo', async () => {
    const { close, causes } = setup({ cause: null });
    await expect(close('SEGUIMIENTO', ExecutionOrderResult.EXECUTED)).resolves.toMatchObject({
      status: ExecutionOrderStatus.COMPLETED,
    });
    expect(causes.findActiveWithManager).not.toHaveBeenCalled();
  });
});

describe('ExecutionOrdersService.close — consumos rechazados', () => {
  beforeEach(() => runInTenant.mockReset());

  const installed = (id: string, movementStatus: string | null) => ({
    id,
    movementStatus,
    finalDisposition: 'INSTALLED_AT_CUSTOMER',
  });
  const cause = { requiresEvidence: false };

  it('solo con rechazados cierra como no ejecutada', async () => {
    const { close } = setup({ cause, usages: [installed('u-1', 'REJECTED')] });
    await expect(close()).resolves.toMatchObject({ status: ExecutionOrderStatus.NOT_EXECUTED });
  });

  it.each(['CONFIRMED', 'PENDING', null])(
    'con un rechazado y otro en %s sigue pidiendo el reverso',
    async (movementStatus) => {
      const { close } = setup({
        cause,
        usages: [installed('u-1', 'REJECTED'), installed('u-2', movementStatus)],
      });
      const error = await rejectionOf(close());
      expect(error.status).toBe(422);
      expect(error.response.code).toBe('CLOSE_NOT_EXECUTED_HAS_INSTALLED_EQUIPMENT');
    },
  );

  it.each([
    ['REJECTED', true],
    ['CONFIRMED', false],
  ])('ejecutada con equipo %s: cierra sin firma del cliente: %s', async (status, closes) => {
    const { close } = setup({ usages: [installed('u-1', status)] });
    const attempt = close('SEGUIMIENTO', ExecutionOrderResult.EXECUTED);
    await (closes
      ? expect(attempt).resolves.toMatchObject({ status: ExecutionOrderStatus.COMPLETED })
      : expect(attempt).rejects.toThrow('Debes registrar la evidencia de firma del cliente'));
  });
});

describe('ExecutionOrdersService.close — estado de la orden', () => {
  beforeEach(() => runInTenant.mockReset());

  it.each(
    [
      ExecutionOrderStatus.CREATED,
      ExecutionOrderStatus.ASSIGNED,
      ExecutionOrderStatus.EN_ROUTE,
      ExecutionOrderStatus.BLOCKED,
    ].flatMap((status) =>
      [ExecutionOrderResult.EXECUTED, ExecutionOrderResult.NOT_EXECUTED].map(
        (result) => [status, result] as const,
      ),
    ),
  )('rechaza con 409 cerrar desde %s como %s', async (status, result) => {
    const { close, causes, chain } = setup({ status, cause: { requiresEvidence: false } });
    const error = await rejectionOf(close(CAUSE_ID, result));
    expect(error.status).toBe(409);
    expect(error.response).toEqual({
      code: 'EXECUTION_ORDER_NOT_IN_PROGRESS',
      message:
        'Solo puedes cerrar una orden en progreso. Iníciala o desbloquéala antes de cerrarla.',
    });
    expect(causes.findActiveWithManager).not.toHaveBeenCalled();
    expect(chain.execute).not.toHaveBeenCalled();
  });
});
