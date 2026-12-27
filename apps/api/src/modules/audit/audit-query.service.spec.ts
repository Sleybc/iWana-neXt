import { DataSource } from 'typeorm';
import { AccessPermissionKey, AuditAction } from '@iwana/shared';
import { AuditQueryService } from './audit-query.service';
import { AuditActorResolver } from './audit-actor.resolver';

const mockRunInTenantSchema = jest.fn();
const mockTenantContextGetOrThrow = jest.fn();

jest.mock('@iwana/db', () => {
  const actual = jest.requireActual('@iwana/db') as Record<string, unknown>;
  return {
    ...actual,
    runInTenantSchema: (...args: Parameters<typeof mockRunInTenantSchema>) =>
      mockRunInTenantSchema(...args),
    TenantContext: {
      getOrThrow: () => mockTenantContextGetOrThrow(),
    },
  };
});

/** Crea un mock chaineable de query builder con los métodos usados por el servicio. */
function createMockQueryBuilder(returnData: unknown[] = []) {
  const qb = {
    where: jest.fn().mockReturnThis(),
    andWhere: jest.fn().mockReturnThis(),
    orderBy: jest.fn().mockReturnThis(),
    addOrderBy: jest.fn().mockReturnThis(),
    take: jest.fn().mockReturnThis(),
    skip: jest.fn().mockReturnThis(),
    addSelect: jest.fn().mockReturnThis(),
    getMany: jest.fn().mockResolvedValue(returnData),
    getCount: jest.fn().mockResolvedValue(returnData.length),
    getRawAndEntities: jest.fn().mockResolvedValue({
      entities: returnData,
      raw: returnData.map(() => ({ sla_breach_status: 'NOT_APPLICABLE' })),
    }),
  };
  return qb;
}

type MockQueryBuilder = ReturnType<typeof createMockQueryBuilder>;

describe('AuditQueryService', () => {
  const dataSource = {} as DataSource;
  let resolver: jest.Mocked<AuditActorResolver>;
  let service: AuditQueryService;
  let logWithin: jest.Mock;
  let platformLogWithin: jest.Mock;
  let manager: unknown;
  let queryBuilder: MockQueryBuilder;
  let countBuilder: MockQueryBuilder;

  const baseEntry = {
    id: 'audit-1',
    tenantId: 'tenant-1',
    userId: 'user-1',
    action: AuditAction.UPDATE,
    entityType: 'User',
    entityId: 'entity-1',
    oldValue: null,
    newValue: { firstName: 'Ana' },
    ipAddress: '127.0.0.1',
    userAgent: 'UA',
    requestId: 'req-1',
    createdAt: new Date('2026-04-30T00:00:00.000Z'),
  };

  beforeEach(() => {
    jest.clearAllMocks();
    mockTenantContextGetOrThrow.mockReturnValue({
      tenantId: 'tenant-1',
      schemaName: 'tenant_demo',
    });

    queryBuilder = createMockQueryBuilder([baseEntry]);
    countBuilder = createMockQueryBuilder([]);
    countBuilder.getCount.mockResolvedValue(1);

    // Mock createQueryBuilder: primer llamado → query builder; segundo → count builder
    let callCount = 0;
    const mockCreateQueryBuilder = jest.fn().mockImplementation(() => {
      callCount++;
      return callCount === 1 ? queryBuilder : countBuilder;
    });

    logWithin = jest.fn().mockResolvedValue(undefined);
    platformLogWithin = jest.fn().mockResolvedValue(undefined);
    manager = { createQueryBuilder: mockCreateQueryBuilder };
    mockRunInTenantSchema.mockImplementation(
      async (_ds: DataSource, _schemaName: string, callback: (qr: unknown) => Promise<unknown>) =>
        callback({ manager }),
    );
    resolver = {
      resolveMany: jest.fn().mockResolvedValue(
        new Map([
          [
            'user-1',
            {
              id: 'user-1',
              type: 'tenant',
              displayName: 'Ana Operadora',
              role: 'ADMIN',
              status: 'ACTIVE',
              isDeleted: false,
            },
          ],
        ]),
      ),
      systemActor: jest.fn().mockReturnValue({ id: null, type: 'system', displayName: 'Sistema' }),
      unknownActor: jest.fn((id: string) => ({ id, type: 'unknown', displayName: `Actor ${id}` })),
    } as unknown as jest.Mocked<AuditActorResolver>;
    service = new AuditQueryService(
      dataSource,
      resolver,
      { logWithin } as never,
      {
        logWithin: platformLogWithin,
      } as never,
    );
  });

  it('enriquece cada audit log tenant con actor resuelto por lote', async () => {
    const result = await service.query({ limit: 50 });

    expect(mockRunInTenantSchema).toHaveBeenCalledWith(
      dataSource,
      'tenant_demo',
      expect.any(Function),
    );
    expect(resolver.resolveMany).toHaveBeenCalledWith(['user-1'], {
      source: 'tenant',
      queryRunner: expect.anything(),
    });
    expect(result.data[0]?.actor).toEqual({
      id: 'user-1',
      type: 'tenant',
      displayName: 'Ana Operadora',
      role: 'ADMIN',
      status: 'ACTIVE',
      isDeleted: false,
    });
  });

  it('usa actor de sistema cuando userId es null', async () => {
    (queryBuilder.getMany as jest.Mock).mockResolvedValueOnce([
      {
        id: 'audit-system',
        tenantId: 'tenant-1',
        userId: null,
        action: AuditAction.CREATE,
        entityType: 'Job',
        entityId: 'job-1',
        oldValue: null,
        newValue: null,
        ipAddress: null,
        userAgent: null,
        requestId: null,
        createdAt: new Date('2026-04-30T00:00:00.000Z'),
      },
    ]);
    countBuilder.getCount.mockResolvedValue(1);

    const result = await service.query({ limit: 50 });

    expect(result.data[0]?.actor).toEqual({ id: null, type: 'system', displayName: 'Sistema' });
  });

  it('aísla el schema solo desde TenantContext (JWT), no desde input externo', async () => {
    mockTenantContextGetOrThrow.mockReturnValue({
      tenantId: 'tenant-b',
      schemaName: 'tenant_b_schema',
    });

    await service.query({ limit: 10 });

    expect(mockRunInTenantSchema).toHaveBeenCalledWith(
      dataSource,
      'tenant_b_schema',
      expect.any(Function),
    );
    expect(mockTenantContextGetOrThrow).toHaveBeenCalled();
  });

  it('re-sanitiza oldValue/newValue en el path de lectura (legacy)', async () => {
    (queryBuilder.getMany as jest.Mock).mockResolvedValueOnce([
      {
        ...baseEntry,
        id: 'audit-legacy',
        oldValue: {
          id: 'usr-1',
          password: 'secret-legacy',
          email: 'user@example.test',
          status: 'ACTIVE',
        },
        newValue: {
          id: 'usr-1',
          firstName: 'Nombre',
          token: 'tok-legacy',
          status: 'ACTIVE',
        },
      },
    ]);
    countBuilder.getCount.mockResolvedValue(1);

    const result = await service.query({ limit: 50 });
    const dto = result.data[0];

    expect(dto?.oldValue).toEqual({ id: 'usr-1', status: 'ACTIVE' });
    expect(dto?.oldValue).not.toHaveProperty('password');
    expect(dto?.oldValue).not.toHaveProperty('email');
    expect(dto?.newValue).toEqual({ id: 'usr-1', status: 'ACTIVE' });
    expect(dto?.newValue).not.toHaveProperty('firstName');
    expect(dto?.newValue).not.toHaveProperty('token');
  });

  it.each([
    ['sin permisos resueltos', undefined, { name: 'Conector' }, ['name']],
    [
      'con inventory.costs.read',
      [AccessPermissionKey.INVENTORY_COSTS_READ],
      { name: 'Conector', averageCost: '4.00' },
      ['name', 'averageCost'],
    ],
  ])('%s: costos de inventario en el listado', async (_name, permissions, newValue, changed) => {
    (queryBuilder.getMany as jest.Mock).mockResolvedValueOnce([
      {
        ...baseEntry,
        entityType: 'Inventory',
        newValue: {
          name: 'Conector',
          averageCost: '4.00',
          _auditChangedFields: ['name', 'averageCost'],
        },
      },
    ]);

    const [row] = (await service.query({ limit: 50 }, permissions)).data;

    expect(row?.newValue).toEqual(newValue);
    expect(row?.changedFields).toEqual(changed);
  });

  it('aplica filtro fromDate/toDate como rango en query', async () => {
    await service.query({
      limit: 50,
      fromDate: '2026-01-01T00:00:00.000Z',
      toDate: '2026-06-30T23:59:59.999Z',
    });

    // applyCreatedAtFilter emite BETWEEN con parámetros escalares, no un FindOperator
    expect(queryBuilder.andWhere).toHaveBeenCalledWith(
      'audit.createdAt BETWEEN :fromDate AND :toDate',
      expect.objectContaining({
        fromDate: expect.any(Date),
        toDate: expect.any(Date),
      }),
    );
  });

  it('aplica filtro solo fromDate con >=', async () => {
    await service.query({
      limit: 50,
      fromDate: '2026-01-01T00:00:00.000Z',
    });

    expect(queryBuilder.andWhere).toHaveBeenCalledWith(
      'audit.createdAt >= :fromDate',
      expect.objectContaining({
        fromDate: expect.any(Date),
      }),
    );
  });

  it('aplica filtro solo toDate con <=', async () => {
    await service.query({
      limit: 50,
      toDate: '2026-06-30T23:59:59.999Z',
    });

    expect(queryBuilder.andWhere).toHaveBeenCalledWith(
      'audit.createdAt <= :toDate',
      expect.objectContaining({
        toDate: expect.any(Date),
      }),
    );
  });

  it('aplica filtro de rango también en la query de conteo', async () => {
    await service.query({
      limit: 50,
      fromDate: '2026-01-01T00:00:00.000Z',
      toDate: '2026-06-30T23:59:59.999Z',
    });

    // countBuilder (segundo llamado a createQueryBuilder) también recibe el BETWEEN
    expect(countBuilder.andWhere).toHaveBeenCalledWith(
      'audit.createdAt BETWEEN :fromDate AND :toDate',
      expect.objectContaining({
        fromDate: expect.any(Date),
        toDate: expect.any(Date),
      }),
    );
  });

  it('excludeAccessEvents saca las consultas a datos personales del listado y del total (riesgo 100)', async () => {
    await service.query({ limit: 5, excludeAccessEvents: true });

    for (const builder of [queryBuilder, countBuilder]) {
      expect(builder.andWhere).toHaveBeenCalledWith('audit.action NOT IN (:...accessActions)', {
        accessActions: [AuditAction.LIST_ACCESS, AuditAction.RECORD_ACCESS],
      });
    }
  });

  it('sin excludeAccessEvents no filtra las consultas', async () => {
    await service.query({ limit: 5 });

    expect(queryBuilder.andWhere).not.toHaveBeenCalledWith(
      'audit.action NOT IN (:...accessActions)',
      expect.anything(),
    );
  });

  it('nombra en el listado al personal de plataforma por su categoría, en una consulta', async () => {
    queryBuilder.getMany.mockResolvedValueOnce([
      { ...baseEntry, id: 'a', userId: 'platform-1' },
      { ...baseEntry, id: 'b', userId: 'platform-1' },
    ]);
    resolver.resolveMany
      .mockResolvedValueOnce(new Map())
      .mockResolvedValueOnce(
        new Map([
          ['platform-1', { role: 'SYSTEM_ADMIN', status: 'ACTIVE', displayName: 'Nombre Persona' }],
        ]) as never,
      );

    const { data } = await service.query({ limit: 50 });

    const actor = {
      id: 'platform-1',
      type: 'platform',
      displayName: 'Administrador de plataforma',
    };
    expect(data.map((entry) => entry.actor)).toEqual([actor, actor]);
    expect(resolver.resolveMany).toHaveBeenCalledTimes(2);
    expect(resolver.resolveMany).toHaveBeenLastCalledWith(['platform-1'], { source: 'platform' });
  });

  describe('exportCsv', () => {
    const baseEntry = {
      id: 'audit-1',
      tenantId: 'tenant-1',
      userId: 'user-1',
      action: AuditAction.UPDATE,
      entityType: 'User',
      entityId: 'entity-1',
      oldValue: null,
      newValue: null,
      ipAddress: '127.0.0.1',
      userAgent: 'UA',
      requestId: 'req-1',
      createdAt: new Date('2026-04-30T00:00:00.000Z'),
    };

    const actor = {
      id: 'actor-1',
      type: 'tenant' as const,
      ipAddress: '203.0.113.7',
      userAgent: 'Navegador sintético',
    };
    const exportCsv = (dto: Parameters<AuditQueryService['exportCsv']>[0], who = {}) =>
      service.exportCsv(dto, { ...actor, ...who });

    it('aplica el rango en hora de Colombia y audita la descarga sin PII', async () => {
      queryBuilder.getMany.mockResolvedValueOnce([baseEntry]);

      const result = await exportCsv({ fromDate: '2026-04-01', toDate: '2026-04-30' });

      expect(result.truncated).toBe(false);
      expect(result.rowCount).toBe(1);
      expect(result.csv).toContain('"Actualización","Usuario"');
      expect(result.csv).toContain('Ana Operadora');
      expect(result.csv).not.toContain('127.0.0.1');
      expect(queryBuilder.andWhere).toHaveBeenCalledWith('audit.createdAt >= :exportFrom', {
        exportFrom: new Date('2026-04-01T05:00:00.000Z'),
      });
      expect(queryBuilder.andWhere).toHaveBeenCalledWith('audit.createdAt < :exportTo', {
        exportTo: new Date('2026-05-01T05:00:00.000Z'),
      });
      expect(queryBuilder.take).toHaveBeenCalledWith(5001);
      expect(logWithin).toHaveBeenCalledWith(
        {
          action: AuditAction.LIST_ACCESS,
          entityType: 'AuditExport',
          entityId: 'N/A',
          userId: 'actor-1',
          ipAddress: '203.0.113.7',
          userAgent: 'Navegador sintético',
          tenantId: 'tenant-1',
          schemaName: 'tenant_demo',
          newValue: expect.objectContaining({
            actorType: 'tenant',
            totalServed: 1,
            truncated: false,
            fromDate: '2026-04-01T05:00:00.000Z',
            toDate: '2026-05-01T05:00:00.000Z',
          }),
        },
        manager,
      );
    });

    it.each([
      ['desde', { fromDate: '2026-04-01' }, 'audit.createdAt >= :exportFrom', ':exportTo'],
      ['hasta', { toDate: '2026-04-30' }, 'audit.createdAt < :exportTo', ':exportFrom'],
    ])('exporta solo con «%s», sin acotar el otro extremo', async (_name, dto, clause, absent) => {
      await exportCsv(dto);

      const clauses = queryBuilder.andWhere.mock.calls.map(([sql]) => String(sql));
      expect(clauses).toContain(clause);
      expect(clauses.join(' ')).not.toContain(absent);
      const [entry] = logWithin.mock.calls[0] as [{ newValue: Record<string, unknown> }];
      expect(entry.newValue).toMatchObject(
        'fromDate' in dto
          ? { fromDate: '2026-04-01T05:00:00.000Z', toDate: null }
          : { fromDate: null, toDate: '2026-05-01T05:00:00.000Z' },
      );
    });

    it('no guarda en la auditoría el texto libre de los filtros', async () => {
      await exportCsv({ entityType: 'texto libre', entityId: 'otro texto' });

      const [entry] = logWithin.mock.calls[0] as [{ newValue: Record<string, unknown> }];
      expect(entry.newValue).toMatchObject({
        entityTypeFilter: null,
        entityTypeApplied: true,
        entityIdApplied: true,
      });
      expect(JSON.stringify(entry)).not.toContain('texto');
    });

    it('la descarga de un usuario de la empresa no escribe en la auditoría de plataforma', async () => {
      await exportCsv({});

      expect(platformLogWithin).not.toHaveBeenCalled();
    });

    it('la descarga desde plataforma queda en las dos auditorías, en la misma transacción', async () => {
      const { csv } = await exportCsv({}, { type: 'platform' });

      expect(csv).not.toContain('203.0.113.7');
      // La fila de la empresa la lee quien tiene `audit.logs.read`: sin IP ni navegador.
      expect(logWithin).toHaveBeenCalledWith(
        expect.objectContaining({
          userId: 'actor-1',
          ipAddress: null,
          userAgent: null,
          newValue: expect.objectContaining({ actorType: 'platform' }),
        }),
        manager,
      );
      expect(platformLogWithin).toHaveBeenCalledWith(
        expect.objectContaining({
          action: AuditAction.LIST_ACCESS,
          entityType: 'AuditExport',
          entityId: 'tenant-1',
          userId: 'actor-1',
          ipAddress: '203.0.113.7',
          userAgent: 'Navegador sintético',
          newValue: expect.objectContaining({ actorType: 'platform' }),
        }),
        manager,
      );
    });

    it('si falla la auditoría de plataforma no entrega el archivo', async () => {
      platformLogWithin.mockRejectedValueOnce(new Error('auditoría de plataforma caída'));

      await expect(exportCsv({}, { type: 'platform' })).rejects.toThrow(
        'auditoría de plataforma caída',
      );
    });

    it('nombra al actor de plataforma por su categoría, no con un identificador', async () => {
      queryBuilder.getMany.mockResolvedValueOnce([{ ...baseEntry, userId: 'platform-1' }]);
      resolver.resolveMany
        .mockResolvedValueOnce(new Map())
        .mockResolvedValueOnce(
          new Map([
            ['platform-1', { role: 'IWANA_SUPPORT', displayName: 'Nombre Persona' }],
          ]) as never,
        );

      const { csv } = await exportCsv({});

      expect(resolver.resolveMany).toHaveBeenLastCalledWith(['platform-1'], { source: 'platform' });
      expect(csv).toContain('"Soporte iWana"');
      expect(csv).not.toContain('Nombre Persona');
    });

    it('si la auditoría falla no entrega el archivo', async () => {
      logWithin.mockRejectedValueOnce(new Error('auditoría caída'));

      await expect(exportCsv({})).rejects.toThrow('auditoría caída');
    });

    it('con fechas invertidas no consulta ni audita', async () => {
      await expect(exportCsv({ fromDate: '2026-05-02', toDate: '2026-05-01' })).rejects.toThrow(
        'La fecha inicial no puede ser posterior a la final.',
      );
      expect(mockRunInTenantSchema).not.toHaveBeenCalled();
      expect(logWithin).not.toHaveBeenCalled();
    });

    it('no muestra el identificador de un actor que no se resuelve', async () => {
      const userId = 'f0000000-aaaa-bbbb-cccc-000000000000';
      queryBuilder.getMany.mockResolvedValueOnce([{ ...baseEntry, userId }]);
      // El nombre corto lo arma el resolutor real: se mira lo que queda en el archivo.
      resolver.unknownActor.mockImplementationOnce(AuditActorResolver.prototype.unknownActor);

      const { csv } = await exportCsv({});

      expect(csv).toContain('"Actor f0000000"');
      expect(csv).not.toContain(userId);
    });

    it('marca truncated cuando hay más de 5000 filas, sin fila de aviso', async () => {
      queryBuilder.getMany.mockResolvedValueOnce(
        Array.from({ length: 5001 }, (_, i) => ({ ...baseEntry, id: `audit-${i}` })),
      );

      const result = await exportCsv({});

      expect(result.truncated).toBe(true);
      expect(result.rowCount).toBe(5000);
      expect(result.csv.split('\r\n')).toHaveLength(5001);
      expect(result.csv).not.toContain('Export limitado');
    });

    it('excludeAccessEvents también saca las consultas de la exportación', async () => {
      await exportCsv({ excludeAccessEvents: true });

      expect(queryBuilder.andWhere).toHaveBeenCalledWith(
        'audit.action NOT IN (:...accessActions)',
        { accessActions: [AuditAction.LIST_ACCESS, AuditAction.RECORD_ACCESS] },
      );
    });
  });
});
