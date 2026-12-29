/**
 * Tests unitarios de PlatformAuditService — RF-AUD-03.
 *
 * Verifica:
 * - log() persiste en public.platform_audit_logs via DataSource.getRepository.
 * - log() swallows cualquier error de persistencia (nunca relanza).
 * - log() guarda los campos correctos en la entidad PlatformAuditLog.
 * - log() ignora tenantId/schemaName del input (siempre schema público).
 *
 * SEGURIDAD: Sin PII real — datos ficticios de prueba.
 */

import { Test, TestingModule } from '@nestjs/testing';
import { DataSource, EntityManager } from 'typeorm';
import { AuditAction } from '@iwana/shared';
import { PlatformAuditService } from './platform-audit.service';
import { AuditEntryInput } from './interfaces/audit-entry.interface';
import { AuditActorResolver } from './audit-actor.resolver';

// ---------------------------------------------------------------------------
// Helpers de mock para DataSource.getRepository + createQueryBuilder
// ---------------------------------------------------------------------------

function buildMockDataSource(): {
  dataSource: DataSource;
  save: jest.Mock;
  create: jest.Mock;
  findAndCount: jest.Mock;
  find: jest.Mock;
} {
  const save = jest.fn().mockResolvedValue({});
  const create = jest.fn().mockImplementation((_entity: unknown, data: unknown) => data);
  const findAndCount = jest.fn().mockResolvedValue([[], 0]);
  const find = jest.fn().mockResolvedValue([]);
  const dataSource = {
    getRepository: jest.fn().mockReturnValue({ save, create, findAndCount, find }),
    createQueryBuilder: jest.fn(),
  } as unknown as DataSource;
  return { dataSource, save, create, findAndCount, find };
}

/**
 * Construye un mock de query builder encadenable para tests de query().
 */
function buildMockQueryBuilder(
  overrides: {
    getMany?: jest.Mock;
    getCount?: jest.Mock;
    getManyAndCount?: jest.Mock;
  } = {},
) {
  const getMany = overrides.getMany ?? jest.fn();
  const getCount = overrides.getCount ?? jest.fn();
  const getManyAndCount = overrides.getManyAndCount ?? jest.fn();

  const qb: Record<string, jest.Mock> = {
    orderBy: jest.fn().mockReturnThis(),
    addOrderBy: jest.fn().mockReturnThis(),
    take: jest.fn().mockReturnThis(),
    andWhere: jest.fn().mockReturnThis(),
    orWhere: jest.fn().mockReturnThis(),
    where: jest.fn().mockReturnThis(),
    getMany,
    getCount,
    getManyAndCount,
  };

  // Los métodos que devuelven el mismo qb deben ser encadenables
  for (const key of Object.keys(qb)) {
    if (!['getMany', 'getCount', 'getManyAndCount'].includes(key)) {
      qb[key] = jest.fn(() => qb);
    }
  }
  // Restauramos los mocks reales que sí devuelven valores
  qb.getMany = getMany;
  qb.getCount = getCount;
  qb.getManyAndCount = getManyAndCount;

  return qb;
}

const BASE_ENTRY: AuditEntryInput = {
  action: AuditAction.UPDATE,
  entityType: 'Tenant',
  entityId: 'tenant-uuid-1',
  userId: 'sysadmin-uuid-1',
  ipAddress: '10.0.0.1',
  userAgent: 'Mozilla/5.0',
};

// ---------------------------------------------------------------------------
// Suite
// ---------------------------------------------------------------------------

describe('PlatformAuditService', () => {
  let service: PlatformAuditService;
  let save: jest.Mock;
  let create: jest.Mock;
  let findAndCount: jest.Mock;
  let find: jest.Mock;
  let resolver: jest.Mocked<AuditActorResolver>;

  beforeEach(async () => {
    const { dataSource, save: s, create: c, findAndCount: fc, find: f } = buildMockDataSource();
    save = s;
    create = c;
    findAndCount = fc;
    find = f;
    resolver = {
      resolveMany: jest.fn().mockResolvedValue(
        new Map([
          [
            'user-uuid-1',
            {
              id: 'user-uuid-1',
              type: 'platform',
              displayName: 'Admin Plataforma',
              role: 'SYSTEM_ADMIN',
              status: 'ACTIVE',
              isDeleted: false,
            },
          ],
        ]),
      ),
      systemActor: jest.fn().mockReturnValue({ id: null, type: 'system', displayName: 'Sistema' }),
      unknownActor: jest.fn((id: string) => ({ id, type: 'unknown', displayName: `Actor ${id}` })),
    } as unknown as jest.Mocked<AuditActorResolver>;

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        PlatformAuditService,
        { provide: DataSource, useValue: dataSource },
        { provide: AuditActorResolver, useValue: resolver },
      ],
    }).compile();

    service = module.get<PlatformAuditService>(PlatformAuditService);
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  // --------------------------------------------------------------------------
  // Caso 1: persiste en platform_audit_logs con los campos correctos
  // --------------------------------------------------------------------------

  it('persiste la entrada en platform_audit_logs con los campos correctos', async () => {
    await service.log(BASE_ENTRY);

    expect(create).toHaveBeenCalledWith(
      expect.objectContaining({
        userId: 'sysadmin-uuid-1',
        action: AuditAction.UPDATE,
        entityType: 'Tenant',
        entityId: 'tenant-uuid-1',
        ipAddress: '10.0.0.1',
        userAgent: 'Mozilla/5.0',
      }),
    );
    expect(save).toHaveBeenCalledTimes(1);
  });

  it('guarda el UUID de la entidad normalizado', async () => {
    const id = 'abcdef00-0000-4000-8000-00000000000a';
    const within = { create: jest.fn(), save: jest.fn() };
    const entry = { action: AuditAction.UPDATE, entityType: 'Party', entityId: id.toUpperCase() };

    await service.log(entry);
    await service.logWithin(entry, within as unknown as EntityManager);

    expect(create.mock.calls[0]![0].entityId).toBe(id);
    expect(within.create.mock.calls[0]![1].entityId).toBe(id);
  });

  // --------------------------------------------------------------------------
  // Caso 2: swallows el error de persistencia — nunca relanza
  // --------------------------------------------------------------------------

  it('swallows el error de save sin relanzar', async () => {
    save.mockRejectedValueOnce(new Error('DB connection lost'));

    await expect(service.log(BASE_ENTRY)).resolves.toBeUndefined();
    expect(save).toHaveBeenCalledTimes(1);
  });

  // --------------------------------------------------------------------------
  // Caso 3: userId null para acciones de sistema (jobs BullMQ)
  // --------------------------------------------------------------------------

  it('acepta userId null para acciones de sistema', async () => {
    await service.log({ ...BASE_ENTRY, userId: null });

    expect(create).toHaveBeenCalledWith(expect.objectContaining({ userId: null }));
  });

  // --------------------------------------------------------------------------
  // Caso 4: tenantId/schemaName en el input son ignorados (siempre schema público)
  // --------------------------------------------------------------------------

  it('ignora tenantId y schemaName del input — siempre escribe en schema público', async () => {
    // PlatformAuditLog usa @Entity({ schema: 'public' }) — no se pasa schema al repo
    await service.log({ ...BASE_ENTRY, tenantId: 'any-tenant', schemaName: 'any_schema' });

    // El servicio nunca usa tenantId/schemaName para enrutar — solo los campos de la entidad
    expect(save).toHaveBeenCalledTimes(1);
    expect(create).not.toHaveBeenCalledWith(
      expect.objectContaining({ tenantId: expect.anything() }),
    );
  });

  // --------------------------------------------------------------------------
  // Caso 5: oldValue y newValue opcionales
  // --------------------------------------------------------------------------

  it('persiste oldValue y newValue cuando se proveen', async () => {
    const oldValue = { status: 'ACTIVE' };
    const newValue = { status: 'SUSPENDED' };

    await service.log({ ...BASE_ENTRY, oldValue, newValue });

    expect(create).toHaveBeenCalledWith(
      expect.objectContaining({
        oldValue,
        newValue: { ...newValue, _auditChangedFields: ['status'] },
      }),
    );
  });

  it('SEC-P1 H-2: sanitiza PII en newValue antes de persistir', async () => {
    await service.log({
      ...BASE_ENTRY,
      newValue: {
        id: 'brand-1',
        email: 'admin@ejemplo.invalid',
        fullName: 'Persona Ficticia',
        latitude: 4.71,
        status: 'ok',
      },
    });

    const payload = create.mock.calls[0]![0] as { newValue: Record<string, unknown> };
    expect(payload.newValue).toEqual({ id: 'brand-1', status: 'ok' });
  });

  it('persiste null para oldValue y newValue cuando no se proveen', async () => {
    await service.log(BASE_ENTRY);

    expect(create).toHaveBeenCalledWith(
      expect.objectContaining({ oldValue: null, newValue: null }),
    );
  });

  describe('query', () => {
    const mockEntry = {
      id: 'entry-uuid-1',
      userId: 'user-uuid-1',
      action: 'CREATE',
      entityType: 'PlatformUser',
      entityId: 'pu-uuid-1',
      oldValue: null,
      newValue: { email: 'admin@iwana.co' },
      ipAddress: '10.0.0.1',
      userAgent: 'Mozilla/5.0',
      requestId: null,
      createdAt: new Date(),
    };

    let qbMock: Record<string, jest.Mock>;
    let getManyMock: jest.Mock;
    let getCountMock: jest.Mock;

    beforeEach(() => {
      getManyMock = jest.fn().mockResolvedValue([mockEntry]);
      getCountMock = jest.fn().mockResolvedValue(1);
      qbMock = buildMockQueryBuilder({ getMany: getManyMock, getCount: getCountMock });

      // Mock de createQueryBuilder — el servicio lo llama dos veces
      // (una para datos, otra para count)
      const dataSource = service['dataSource'] as unknown as {
        createQueryBuilder: jest.Mock;
        getRepository: jest.Mock;
      };
      dataSource.createQueryBuilder = jest.fn().mockReturnValue(qbMock);
      // Para exportCsv que usa getRepository().find()
      (dataSource.getRepository as jest.Mock).mockReturnValue({ save, create, findAndCount, find });
    });

    it('retorna datos y nextCursor=null cuando hay resultados', async () => {
      const result = await service.query({ limit: 50 });
      expect(result.data).toHaveLength(1);
      expect(result.data[0]?.actor).toEqual({
        id: 'user-uuid-1',
        type: 'platform',
        displayName: 'Admin Plataforma',
        role: 'SYSTEM_ADMIN',
        status: 'ACTIVE',
        isDeleted: false,
      });
      expect(result.nextCursor).toBeNull();
      expect(resolver.resolveMany).toHaveBeenCalledWith(['user-uuid-1'], { source: 'platform' });
      // Verifica que se llamó a orderBy y take en la query builder
      expect(qbMock.orderBy).toHaveBeenCalledWith('audit.createdAt', 'DESC');
      expect(qbMock.addOrderBy).toHaveBeenCalledWith('audit.id', 'DESC');
      expect(qbMock.take).toHaveBeenCalledWith(51);
    });

    it('excludeSessionEvents=true filtra AUDIT_SESSION_ACTIONS en datos y total', async () => {
      await service.query({ limit: 5, excludeSessionEvents: true });
      const calls = qbMock['andWhere']!.mock.calls.filter(
        ([sql]) => sql === 'audit.action NOT IN (:...sessionActions)',
      );
      expect(calls).toHaveLength(2);
      for (const [, params] of calls) {
        expect(params).toEqual({ sessionActions: ['LOGIN', 'LOGOUT', 'LOGIN_FAILED', 'REFRESH'] });
      }
    });

    it('excludeAccessEvents=true saca las lecturas auditadas (ADR-114) en datos y total', async () => {
      await service.query({ limit: 5, excludeAccessEvents: true });
      const calls = qbMock['andWhere']!.mock.calls.filter(
        ([sql]) => sql === 'audit.action NOT IN (:...accessActions)',
      );
      expect(calls).toHaveLength(2);
      for (const [, params] of calls) {
        expect(params).toEqual({ accessActions: ['LIST_ACCESS', 'RECORD_ACCESS'] });
      }
    });

    it('sin excludeSessionEvents no filtra acciones de sesión', async () => {
      await service.query({ limit: 5 });
      expect(
        qbMock['andWhere']!.mock.calls.some(([sql]) => String(sql).includes('sessionActions')),
      ).toBe(false);
    });

    it('retorna nextCursor cuando hay mas resultados que el limite', async () => {
      getManyMock.mockResolvedValue([
        mockEntry,
        { ...mockEntry, id: 'entry-uuid-2' },
        { ...mockEntry, id: 'entry-uuid-3' },
      ]);
      const result = await service.query({ limit: 2 });
      expect(result.data).toHaveLength(2);
      expect(result.nextCursor).toBeTruthy();
    });

    it('sanea al leer las filas anteriores a la política', async () => {
      getManyMock.mockResolvedValue([
        {
          ...mockEntry,
          oldValue: { password: 'hash-antiguo', email: 'antiguo@example.invalid', role: 'NOC' },
          newValue: { apiToken: 'token-antiguo', firstName: 'Sintético', status: 'ACTIVE' },
        },
      ]);

      const [row] = (await service.query({ limit: 50 })).data;

      expect(row?.oldValue).toEqual({ role: 'NOC' });
      expect(row?.newValue).toEqual({ status: 'ACTIVE' });
    });

    it('no devuelve costos de inventario: la plataforma no tiene ese permiso', async () => {
      getManyMock.mockResolvedValue([
        {
          ...mockEntry,
          entityType: 'Inventory',
          newValue: { name: 'Conector', averageCost: '4.00' },
        },
      ]);

      const [row] = (await service.query({ limit: 50 })).data;

      expect(row?.newValue).toEqual({ name: 'Conector' });
    });

    it('aplica filtro de action cuando se provee', async () => {
      await service.query({ limit: 50, action: AuditAction.CREATE });
      expect(qbMock.andWhere).toHaveBeenCalledWith(
        'audit.action = :action',
        expect.objectContaining({ action: AuditAction.CREATE }),
      );
    });

    it('aplica filtro de entityType cuando se provee', async () => {
      await service.query({ limit: 50, entityType: 'PlatformUser' });
      expect(qbMock.andWhere).toHaveBeenCalledWith(
        'audit.entityType = :entityType',
        expect.objectContaining({ entityType: 'PlatformUser' }),
      );
    });

    it('aplica filtro de cursor cuando se provee', async () => {
      // El cursor usa encodeAuditCursor. Necesitamos un cursor válido.
      const cursor = Buffer.from(
        JSON.stringify({
          d: '2026-01-01T00:00:00.000Z',
          i: 'entry-uuid-5',
        }),
        'utf8',
      ).toString('base64url');
      await service.query({ limit: 50, cursor });
      expect(qbMock.andWhere).toHaveBeenCalledWith(
        expect.stringContaining('(audit.created_at, audit.id) <'),
        { invCursorDate: '2026-01-01T00:00:00.000Z', invCursorId: 'entry-uuid-5' },
      );
    });

    it('aplica filtro fromDate/toDate como BETWEEN en query', async () => {
      await service.query({
        limit: 50,
        fromDate: '2026-01-01T00:00:00.000Z',
        toDate: '2026-06-30T23:59:59.999Z',
      });
      // applyCreatedAtFilter emite BETWEEN con parámetros escalares
      expect(qbMock.andWhere).toHaveBeenCalledWith(
        'audit.createdAt BETWEEN :fromDate AND :toDate',
        expect.objectContaining({
          fromDate: expect.any(Date),
          toDate: expect.any(Date),
        }),
      );
    });

    it('aplica solo fromDate con >= en query', async () => {
      await service.query({ limit: 50, fromDate: '2026-01-01T00:00:00.000Z' });
      expect(qbMock.andWhere).toHaveBeenCalledWith(
        'audit.createdAt >= :fromDate',
        expect.objectContaining({
          fromDate: expect.any(Date),
        }),
      );
    });

    it('aplica solo toDate con <= en query', async () => {
      await service.query({ limit: 50, toDate: '2026-06-30T23:59:59.999Z' });
      expect(qbMock.andWhere).toHaveBeenCalledWith(
        'audit.createdAt <= :toDate',
        expect.objectContaining({
          toDate: expect.any(Date),
        }),
      );
    });
  });

  describe('countEntityLifecycleByMonth', () => {
    it('una consulta parametrizada; baja distinta por entidad; numérico', async () => {
      const dataSource = service['dataSource'] as unknown as { query: jest.Mock };
      dataSource.query = jest
        .fn()
        .mockResolvedValue([{ month: '2026-11', created: '2', removed: '1' }]);
      const asOf = new Date('2026-11-21T12:00:00.000Z');

      const result = await service.countEntityLifecycleByMonth('Tenant', asOf);

      expect(result).toEqual([{ month: '2026-11', created: 2, removed: 1 }]);
      expect(dataSource.query).toHaveBeenCalledTimes(1);
      const [sql, params] = dataSource.query.mock.calls[0] as [string, unknown[]];
      // v1.2: el largo de la serie viaja por parámetro (12 por defecto).
      expect(params).toEqual(['Tenant', asOf.toISOString(), 12]);
      expect(sql).toMatch(/COUNT\(DISTINCT l\.entity_id\) FILTER \(WHERE l\.action = 'DELETE'\)/);
      expect(sql).toMatch(/America\/Bogota/);
      expect(sql).toMatch(/make_interval\(months => \$3::int - 1\)/);
    });

    it('v1.2: pide 6 o 24 meses por parámetro y rechaza otro largo sin consultar', async () => {
      const dataSource = service['dataSource'] as unknown as { query: jest.Mock };
      dataSource.query = jest.fn().mockResolvedValue([]);
      const asOf = new Date('2026-11-21T12:00:00.000Z');

      await service.countEntityLifecycleByMonth('Tenant', asOf, 24);
      await service.countEntityLifecycleByMonth('Tenant', asOf, 6);

      expect(dataSource.query.mock.calls.map(([, params]) => params[2])).toEqual([24, 6]);
      await expect(
        service.countEntityLifecycleByMonth('Tenant', asOf, 13 as never),
      ).rejects.toThrow(RangeError);
      expect(dataSource.query).toHaveBeenCalledTimes(2);
    });

    it('v1.2: el alta es el primer CREATE de cada entidad (un CREATE posterior no es otra alta)', async () => {
      const dataSource = service['dataSource'] as unknown as { query: jest.Mock };
      dataSource.query = jest.fn().mockResolvedValue([]);

      await service.countEntityLifecycleByMonth('Tenant', new Date('2026-11-21T12:00:00.000Z'));

      const [sql] = dataSource.query.mock.calls[0] as [string];
      expect(sql).toMatch(/MIN\(l\.created_at\)/);
      expect(sql).not.toMatch(/COUNT\(\*\) FILTER \(WHERE l\.action = 'CREATE'\)/);
    });

    it('propaga el error de la base (no es fire-and-forget)', async () => {
      const dataSource = service['dataSource'] as unknown as { query: jest.Mock };
      dataSource.query = jest.fn().mockRejectedValue(new Error('connection lost'));
      await expect(service.countEntityLifecycleByMonth('Tenant')).rejects.toThrow(
        'connection lost',
      );
    });
  });

  describe('listEntityStatusEvents', () => {
    it('una consulta parametrizada: último evento previo a la ventana + los de la ventana, hasta asOf', async () => {
      const dataSource = service['dataSource'] as unknown as { query: jest.Mock };
      dataSource.query = jest.fn().mockResolvedValue([
        {
          entity_id: 'e1',
          action: 'CREATE',
          status: 'PROVISIONING',
          created_at: new Date('2026-01-02T00:00:00.000Z'),
        },
        { entity_id: 'e1', action: 'DELETE', status: null, created_at: '2026-11-02T00:00:00.000Z' },
      ]);
      const asOf = new Date('2026-11-21T12:00:00.000Z');

      const result = await service.listEntityStatusEvents('Tenant', ['CREATE', 'DELETE'], asOf, 24);

      expect(result).toEqual([
        {
          entityId: 'e1',
          action: 'CREATE',
          status: 'PROVISIONING',
          at: new Date('2026-01-02T00:00:00.000Z'),
        },
        {
          entityId: 'e1',
          action: 'DELETE',
          status: null,
          at: new Date('2026-11-02T00:00:00.000Z'),
        },
      ]);
      expect(dataSource.query).toHaveBeenCalledTimes(1);
      const [sql, params] = dataSource.query.mock.calls[0] as [string, unknown[]];
      expect(params).toEqual(['Tenant', asOf.toISOString(), 24, ['CREATE', 'DELETE']]);
      expect(sql).toMatch(/DISTINCT ON \(e\.entity_id\)/);
      expect(sql).toMatch(/l\.created_at <= \$2::timestamptz/);
      expect(sql).toMatch(/America\/Bogota/);
    });

    it('rechaza un largo fuera de 6/12/24 sin consultar', async () => {
      const dataSource = service['dataSource'] as unknown as { query: jest.Mock };
      dataSource.query = jest.fn();
      await expect(
        service.listEntityStatusEvents('Tenant', ['CREATE'], new Date(), 0 as never),
      ).rejects.toThrow(RangeError);
      expect(dataSource.query).not.toHaveBeenCalled();
    });
  });

  describe('exportCsv', () => {
    let exportQb: Record<string, jest.Mock>;
    let exportGetMany: jest.Mock;

    beforeEach(() => {
      exportGetMany = jest.fn().mockResolvedValue([]);
      exportQb = buildMockQueryBuilder({ getMany: exportGetMany });
      const dataSource = service['dataSource'] as unknown as { createQueryBuilder: jest.Mock };
      dataSource.createQueryBuilder = jest.fn().mockReturnValue(exportQb);
    });

    it('F2-D5: aplica excludeSessionEvents y excludeAccessEvents igual que el listado', async () => {
      await service.exportCsv({ excludeSessionEvents: true, excludeAccessEvents: true });

      expect(exportQb.andWhere).toHaveBeenCalledWith('audit.action NOT IN (:...sessionActions)', {
        sessionActions: ['LOGIN', 'LOGOUT', 'LOGIN_FAILED', 'REFRESH'],
      });
      expect(exportQb.andWhere).toHaveBeenCalledWith('audit.action NOT IN (:...accessActions)', {
        accessActions: ['LIST_ACCESS', 'RECORD_ACCESS'],
      });
    });

    const mockEntry = {
      id: 'entry-uuid-1',
      userId: 'user-uuid-1',
      action: 'CREATE',
      entityType: 'PlatformUser',
      entityId: 'pu-uuid-1',
      oldValue: null,
      newValue: null,
      ipAddress: '10.0.0.1',
      userAgent: 'Mozilla/5.0',
      requestId: 'req-1',
      createdAt: new Date('2026-04-30T12:00:00.000Z'),
    };

    it('genera CSV con headers en español y actor displayName', async () => {
      exportGetMany.mockResolvedValueOnce([mockEntry]);

      const result = await service.exportCsv({ action: AuditAction.CREATE });

      expect(result.truncated).toBe(false);
      expect(result.rowCount).toBe(1);
      expect(result.csv).toContain('Fecha');
      expect(result.csv).toContain('Acción');
      expect(result.csv).toContain('Admin Plataforma');
      expect(result.csv).toContain('CREATE');
      expect(result.csv).not.toContain('Export limitado');
      expect(exportQb.andWhere).toHaveBeenCalledWith('audit.action = :action', {
        action: AuditAction.CREATE,
      });
      expect(exportQb.orderBy).toHaveBeenCalledWith('audit.createdAt', 'DESC');
      expect(exportQb.addOrderBy).toHaveBeenCalledWith('audit.id', 'DESC');
      expect(exportQb.take).toHaveBeenCalledWith(5001);
    });

    it('marca truncated y añade comentario cuando hay más de 5000 filas', async () => {
      const rows = Array.from({ length: 5001 }, (_, i) => ({
        ...mockEntry,
        id: `entry-uuid-${i}`,
      }));
      exportGetMany.mockResolvedValueOnce(rows);

      const result = await service.exportCsv({});

      expect(result.truncated).toBe(true);
      expect(result.rowCount).toBe(5000);
      expect(result.csv.startsWith('"Export limitado a 5000 registros"')).toBe(true);
    });

    it('aplica filtros de fecha en export sin cursor', async () => {
      await service.exportCsv({
        fromDate: '2026-01-01T00:00:00.000Z',
        toDate: '2026-06-30T23:59:59.999Z',
        cursor: 'should-be-ignored',
      });
      expect(exportQb.andWhere).toHaveBeenCalledWith(
        'audit.createdAt BETWEEN :fromDate AND :toDate',
        expect.objectContaining({ fromDate: expect.any(Date), toDate: expect.any(Date) }),
      );
      // El cursor no se aplica en la exportación.
      expect(exportQb['andWhere']!.mock.calls.some(([sql]) => String(sql).includes('cursor'))).toBe(
        false,
      );
    });
  });
});
