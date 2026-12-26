import { Test, TestingModule } from '@nestjs/testing';
import { DataSource } from 'typeorm';
import { CustomerSegment, PersonType, TaxType } from '@iwana/shared';
import { TaxCatalogReadPort } from '../ports/tax-catalog-read.port';
import { TaxApplicationService } from '../services/tax-application.service';
import { ITaxApplicationReadPort } from '../ports/tax-application-read.port';
import { encodeDateIdCursor } from '../../../common/pagination';
import { requestChangedFields } from '../../audit/audit-changed-fields';

// ─── Mocks de módulos ────────────────────────────────────────────────────────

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

// ─── Helpers ─────────────────────────────────────────────────────────────────

/** Crea un mock de QueryBuilder encadenable con getOne() configurable. */
function createMockQueryBuilder(getOneResult: unknown) {
  return {
    where: jest.fn().mockReturnThis(),
    andWhere: jest.fn().mockReturnThis(),
    orderBy: jest.fn().mockReturnThis(),
    addOrderBy: jest.fn().mockReturnThis(),
    getOne: jest.fn().mockResolvedValue(getOneResult),
  };
}

/** Snapshot mínimo de TaxDefinition del catálogo. */
function makeTaxDefSnapshot(overrides: Record<string, unknown> = {}) {
  return {
    id: 'tax-def-id',
    code: 'IVA_19',
    name: 'IVA 19%',
    category: 'VAT',
    jurisdictionLevel: 'NATIONAL',
    municipalityCode: null,
    baseRate: '19.0000',
    treatment: 'STANDARD',
    context: 'BOTH',
    origin: 'SYSTEM',
    isActive: true,
    notes: null,
    ...overrides,
  };
}

// ─── Suite ───────────────────────────────────────────────────────────────────

describe('TaxApplicationService', () => {
  let service: TaxApplicationService;

  const tenantCtx = { tenantId: 'ten-test', schemaName: 'tenant_test' };

  const mockTaxCatalogPort = {
    findById: jest.fn(),
    findActiveByCode: jest.fn(),
    listByContext: jest.fn(),
    resolveSystemPreset: jest.fn(),
  };

  beforeEach(async () => {
    mockTenantContextGetOrThrow.mockReturnValue(tenantCtx);
    jest.clearAllMocks();

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        TaxApplicationService,
        { provide: DataSource, useValue: {} },
        { provide: TaxCatalogReadPort, useValue: mockTaxCatalogPort },
      ],
    }).compile();

    service = module.get<TaxApplicationService>(TaxApplicationService);
  });

  // ─── Test 1: Residencial estrato 2 → IVA EXEMPT ─────────────────────────

  describe('resolve — Residencial estrato 2 (IVA exento)', () => {
    it('retorna TaxApplicationSnapshot con treatment=EXEMPT y effectiveRate=null', async () => {
      const mockRule = {
        id: 'rule-residential-id',
        priority: 10,
        customerSegment: CustomerSegment.RESIDENTIAL,
        tenantId: tenantCtx.tenantId,
        isActive: true,
      };
      const mockApplication = {
        taxRuleId: 'rule-residential-id',
        taxDefinitionId: 'td-iva-exento',
        treatment: 'EXEMPT' as const,
        rateOverride: null,
        isActive: true,
      };
      const mockTaxDef = makeTaxDefSnapshot({
        id: 'td-iva-exento',
        code: 'IVA_EXENTO',
        name: 'IVA exento (0%)',
        baseRate: '0.0000',
        treatment: 'EXEMPT',
      });

      mockRunInTenantSchema.mockImplementation(async (_ds, _schema, cb) =>
        cb({
          manager: {
            createQueryBuilder: () => createMockQueryBuilder(mockRule),
            find: jest.fn().mockResolvedValue([mockApplication]),
          },
        }),
      );
      mockTaxCatalogPort.findById.mockResolvedValue(mockTaxDef);

      const result = await service.resolve({
        personType: PersonType.NATURAL,
        segment: CustomerSegment.RESIDENTIAL,
        stratum: 2,
      });

      expect(result).toHaveLength(1);
      expect(result[0]).toMatchObject({
        taxDefinitionId: 'td-iva-exento',
        treatment: 'EXEMPT',
        effectiveRate: null,
        ruleId: 'rule-residential-id',
        priorityMatched: 10,
      });
      expect(mockTaxCatalogPort.findById).toHaveBeenCalledWith('td-iva-exento');
    });
  });

  // ─── Test 2: SOHO estrato 3 → IVA STANDARD 19% ──────────────────────────

  describe('resolve — SOHO estrato 3 (IVA standard)', () => {
    it('retorna TaxApplicationSnapshot con treatment=STANDARD y effectiveRate=19', async () => {
      const mockRule = {
        id: 'rule-soho-id',
        priority: 5,
        customerSegment: CustomerSegment.SOHO,
        tenantId: tenantCtx.tenantId,
        isActive: true,
      };
      const mockApplication = {
        taxRuleId: 'rule-soho-id',
        taxDefinitionId: 'td-iva-19',
        treatment: 'STANDARD' as const,
        rateOverride: null,
        isActive: true,
      };
      const mockTaxDef = makeTaxDefSnapshot({
        id: 'td-iva-19',
        baseRate: '19.0000',
        treatment: 'STANDARD',
      });

      mockRunInTenantSchema.mockImplementation(async (_ds, _schema, cb) =>
        cb({
          manager: {
            createQueryBuilder: () => createMockQueryBuilder(mockRule),
            find: jest.fn().mockResolvedValue([mockApplication]),
          },
        }),
      );
      mockTaxCatalogPort.findById.mockResolvedValue(mockTaxDef);

      const result = await service.resolve({
        personType: PersonType.NATURAL,
        segment: CustomerSegment.SOHO,
        stratum: 3,
      });

      expect(result).toHaveLength(1);
      expect(result[0]).toMatchObject({
        taxDefinitionId: 'td-iva-19',
        treatment: 'STANDARD',
        effectiveRate: 19,
        ruleId: 'rule-soho-id',
        priorityMatched: 5,
      });
    });
  });

  // ─── Test 3: Gobierno → IVA + Retefuente + ICA municipal ────────────────

  describe('resolve — Gobierno con municipalityCode (IVA + RFTE + ICA)', () => {
    it('retorna 3 snapshots: IVA, Retefuente e ICA para el municipio', async () => {
      const mockRule = {
        id: 'rule-govt-id',
        priority: 8,
        customerSegment: CustomerSegment.GOVERNMENT,
        tenantId: tenantCtx.tenantId,
        isActive: true,
      };
      const mockApplications = [
        {
          taxRuleId: 'rule-govt-id',
          taxDefinitionId: 'td-iva',
          treatment: 'STANDARD' as const,
          rateOverride: null,
          isActive: true,
        },
        {
          taxRuleId: 'rule-govt-id',
          taxDefinitionId: 'td-rfte',
          treatment: 'STANDARD' as const,
          rateOverride: null,
          isActive: true,
        },
        {
          taxRuleId: 'rule-govt-id',
          taxDefinitionId: 'td-ica',
          treatment: 'STANDARD' as const,
          rateOverride: null,
          isActive: true,
        },
      ];

      mockRunInTenantSchema.mockImplementation(async (_ds, _schema, cb) =>
        cb({
          manager: {
            createQueryBuilder: () => createMockQueryBuilder(mockRule),
            find: jest.fn().mockResolvedValue(mockApplications),
          },
        }),
      );

      mockTaxCatalogPort.findById
        .mockResolvedValueOnce(
          makeTaxDefSnapshot({ id: 'td-iva', baseRate: '19.0000', treatment: 'STANDARD' }),
        )
        .mockResolvedValueOnce(
          makeTaxDefSnapshot({
            id: 'td-rfte',
            code: 'RETE_FUENTE_SERVICIOS',
            baseRate: '4.0000',
            treatment: 'STANDARD',
          }),
        )
        .mockResolvedValueOnce(
          makeTaxDefSnapshot({
            id: 'td-ica',
            code: 'RETE_ICA',
            baseRate: '0.4140',
            treatment: 'STANDARD',
          }),
        );

      const result = await service.resolve({
        personType: PersonType.JURIDICA,
        segment: CustomerSegment.GOVERNMENT,
        municipalityCode: '11001',
      });

      expect(result).toHaveLength(3);
      expect(result[0]).toMatchObject({
        taxDefinitionId: 'td-iva',
        treatment: 'STANDARD',
        effectiveRate: 19,
      });
      expect(result[1]).toMatchObject({
        taxDefinitionId: 'td-rfte',
        treatment: 'STANDARD',
        effectiveRate: 4,
      });
      expect(result[2]).toMatchObject({
        taxDefinitionId: 'td-ica',
        treatment: 'STANDARD',
        effectiveRate: expect.closeTo(0.414, 2),
      });
      expect(result.every((s) => s.ruleId === 'rule-govt-id')).toBe(true);
      expect(result.every((s) => s.priorityMatched === 8)).toBe(true);
    });
  });

  // ─── Test 4: Aislamiento de tenant ──────────────────────────────────────

  describe('resolve — aislamiento de tenant', () => {
    it('usa schemaName del contexto del request y filtra por tenantId correcto', async () => {
      const tenantA = { tenantId: 'ten-A', schemaName: 'tenant_a' };
      mockTenantContextGetOrThrow.mockReturnValue(tenantA);

      let capturedTenantId: string | undefined;
      let capturedSchema: string | undefined;

      mockRunInTenantSchema.mockImplementation(
        async (_ds: unknown, schema: string, cb: (m: unknown) => unknown) => {
          capturedSchema = schema;
          let qb!: {
            where: jest.Mock;
            andWhere: jest.Mock;
            orderBy: jest.Mock;
            addOrderBy: jest.Mock;
            getOne: jest.Mock;
          };
          qb = {
            where: jest.fn((_q: string, params: Record<string, string>) => {
              if (params?.tenantId) capturedTenantId = params.tenantId;
              return qb;
            }),
            andWhere: jest.fn().mockReturnThis(),
            orderBy: jest.fn().mockReturnThis(),
            addOrderBy: jest.fn().mockReturnThis(),
            getOne: jest.fn().mockResolvedValue(null),
          };
          return cb({
            manager: { createQueryBuilder: () => qb, find: jest.fn().mockResolvedValue([]) },
          });
        },
      );

      const result = await service.resolve({
        personType: PersonType.JURIDICA,
        segment: CustomerSegment.RESIDENTIAL,
      });

      expect(result).toEqual([]);
      expect(capturedSchema).toBe('tenant_a');
      expect(capturedTenantId).toBe('ten-A');
    });
  });

  // ─── Test 5: Simulador ───────────────────────────────────────────────────

  describe('simulate', () => {
    it('retorna winnerRuleId y reason con las aplicaciones resueltas', async () => {
      const mockRule = {
        id: 'rule-sim-id',
        priority: 7,
        customerSegment: CustomerSegment.PYME,
        tenantId: tenantCtx.tenantId,
        isActive: true,
      };
      const mockApplication = {
        taxRuleId: 'rule-sim-id',
        taxDefinitionId: 'td-iva-std',
        treatment: 'STANDARD' as const,
        rateOverride: null,
        isActive: true,
      };

      mockRunInTenantSchema.mockImplementation(async (_ds, _schema, cb) =>
        cb({
          manager: {
            createQueryBuilder: () => createMockQueryBuilder(mockRule),
            find: jest.fn().mockResolvedValue([mockApplication]),
          },
        }),
      );
      mockTaxCatalogPort.findById.mockResolvedValue(
        makeTaxDefSnapshot({ id: 'td-iva-std', baseRate: '19.0000', treatment: 'STANDARD' }),
      );

      const result = await service.simulate({
        personType: PersonType.NATURAL,
        segment: CustomerSegment.PYME,
        stratum: 4,
      });

      expect(result.winnerRuleId).toBe('rule-sim-id');
      expect(result.applications).toHaveLength(1);
      const firstApp = result.applications[0];
      expect(firstApp).toBeDefined();
      expect(firstApp?.effectiveRate).toBe(19);
      expect(result.reason).toContain('prioridad 7');
    });

    it('retorna reason explicativo cuando no hay regla', async () => {
      mockRunInTenantSchema.mockImplementation(async (_ds, _schema, cb) =>
        cb({
          manager: {
            createQueryBuilder: () => createMockQueryBuilder(null),
            find: jest.fn().mockResolvedValue([]),
          },
        }),
      );

      const result = await service.simulate({
        personType: PersonType.JURIDICA,
        segment: CustomerSegment.WHOLESALE,
      });

      expect(result.winnerRuleId).toBeNull();
      expect(result.applications).toEqual([]);
      expect(result.reason).toContain('No se encontró');
    });

    it('explica una regla activa que todavía no tiene aplicaciones de catálogo', async () => {
      const rule = { id: 'rule-without-apps', priority: 3 };
      mockRunInTenantSchema.mockImplementation(async (_ds, _schema, cb) =>
        cb({
          manager: {
            createQueryBuilder: () => createMockQueryBuilder(rule),
            find: jest.fn().mockResolvedValue([]),
          },
        }),
      );

      const result = await service.simulate({
        personType: PersonType.JURIDICA,
        segment: CustomerSegment.PYME,
      });

      expect(result).toEqual({
        applications: [],
        winnerRuleId: 'rule-without-apps',
        reason:
          'Regla de prioridad 3 encontrada pero sin aplicaciones en catálogo. Configure aplicaciones tributarias para esta regla.',
      });
    });

    it('omite del resultado las aplicaciones cuya definición no está en el catálogo', async () => {
      const rule = { id: 'rule-orphaned-app', priority: 2 };
      mockRunInTenantSchema.mockImplementation(async (_ds, _schema, cb) =>
        cb({
          manager: {
            createQueryBuilder: () => createMockQueryBuilder(rule),
            find: jest.fn().mockResolvedValue([
              {
                taxRuleId: rule.id,
                taxDefinitionId: 'missing-tax-definition',
                treatment: 'STANDARD',
                rateOverride: null,
                isActive: true,
              },
            ]),
          },
        }),
      );
      mockTaxCatalogPort.findById.mockResolvedValue(null);

      const result = await service.simulate({
        personType: PersonType.JURIDICA,
        segment: CustomerSegment.PYME,
      });

      expect(result.winnerRuleId).toBe(rule.id);
      expect(result.applications).toEqual([]);
      expect(result.reason).toContain('0 impuesto(s) aplicable(s)');
    });
  });

  // ─── Test 6: Puerto correcto vía DI ─────────────────────────────────────

  describe('vigencia del motor tributario', () => {
    it('no casa reglas fuera de vigencia ni reglas de estrato si se omite', async () => {
      const qb = createMockQueryBuilder(null);
      mockRunInTenantSchema.mockImplementation(async (_ds, _schema, cb) =>
        cb({
          manager: {
            createQueryBuilder: () => qb,
            find: jest.fn().mockResolvedValue([]),
          },
        }),
      );

      const result = await service.resolve({
        personType: PersonType.JURIDICA,
        segment: CustomerSegment.RESIDENTIAL,
      });
      expect(result).toEqual([]);
      expect(qb.andWhere).toHaveBeenCalledWith('tr.validFrom <= :now', expect.any(Object));
      expect(qb.andWhere).toHaveBeenCalledWith(
        '(tr.validTo IS NULL OR tr.validTo >= :now)',
        expect.any(Object),
      );
      expect(qb.andWhere).toHaveBeenCalledWith('tr.stratumFrom IS NULL AND tr.stratumTo IS NULL');
      expect(qb.andWhere).toHaveBeenCalledWith('tr.municipalityCode IS NULL');
    });
  });

  describe('ITaxApplicationReadPort token', () => {
    it('TaxApplicationService es inyectable como ITaxApplicationReadPort', () => {
      expect(service).toBeInstanceOf(ITaxApplicationReadPort);
      expect(typeof service.resolve).toBe('function');
    });

    it('rechaza persona natural sin estrato', async () => {
      await expect(
        service.resolve({
          personType: PersonType.NATURAL,
          segment: CustomerSegment.RESIDENTIAL,
        }),
      ).rejects.toThrow('Estrato es obligatorio para persona natural');
    });
  });

  describe('CRUD reglas y aplicaciones', () => {
    it('listRules filtra por tenant_id y pagina', async () => {
      const qb = {
        where: jest.fn().mockReturnThis(),
        andWhere: jest.fn().mockReturnThis(),
        orderBy: jest.fn().mockReturnThis(),
        addOrderBy: jest.fn().mockReturnThis(),
        take: jest.fn().mockReturnThis(),
        clone: jest.fn(),
        getCount: jest.fn().mockResolvedValue(1),
        getMany: jest
          .fn()
          .mockResolvedValue([
            { id: 'rule-1', tenantId: tenantCtx.tenantId, createdAt: new Date() },
          ]),
      };
      qb.clone.mockReturnValue(qb);

      mockRunInTenantSchema.mockImplementation(async (_ds, _schema, cb) =>
        cb({ manager: { createQueryBuilder: () => qb } }),
      );

      const result = await service.listRules({ limit: 20 });
      expect(qb.where).toHaveBeenCalledWith('rule.tenant_id = :tenantId', {
        tenantId: tenantCtx.tenantId,
      });
      expect(result.data).toHaveLength(1);
      expect(result.meta.total).toBe(1);
    });

    it('aplica el cursor de fecha e id al listar reglas y aplicaciones', async () => {
      const cursor = encodeDateIdCursor('2026-10-10T00:00:00.000Z', 'rule-cursor');
      const makeQb = () => {
        const qb = {
          where: jest.fn().mockReturnThis(),
          andWhere: jest.fn().mockReturnThis(),
          orderBy: jest.fn().mockReturnThis(),
          addOrderBy: jest.fn().mockReturnThis(),
          take: jest.fn().mockReturnThis(),
          clone: jest.fn(),
          getCount: jest.fn().mockResolvedValue(2),
          getMany: jest.fn().mockResolvedValue([]),
        };
        qb.clone.mockReturnValue(qb);
        return qb;
      };
      const ruleQb = makeQb();
      const applicationQb = makeQb();
      const createQueryBuilder = jest
        .fn()
        .mockReturnValueOnce(ruleQb)
        .mockReturnValueOnce(applicationQb);
      mockRunInTenantSchema.mockImplementation(async (_ds, _schema, cb) =>
        cb({ manager: { createQueryBuilder } }),
      );

      await service.listRules({ cursor, limit: 10 });
      await service.listApplications({ cursor, limit: 10 });

      expect(ruleQb.andWhere).toHaveBeenCalledWith(
        expect.stringContaining('(rule.created_at, rule.id) <'),
        { invCursorDate: '2026-10-10T00:00:00.000Z', invCursorId: 'rule-cursor' },
      );
      expect(applicationQb.andWhere).toHaveBeenCalledWith(
        expect.stringContaining('(app.created_at, app.id) <'),
        { invCursorDate: '2026-10-10T00:00:00.000Z', invCursorId: 'rule-cursor' },
      );
    });

    it('createRule persiste tenantId y createdBy', async () => {
      const save = jest.fn().mockImplementation(async (_e, data) => ({ id: 'rule-new', ...data }));
      mockRunInTenantSchema.mockImplementation(async (_ds, _schema, cb) =>
        cb({
          manager: {
            create: (_e: unknown, data: Record<string, unknown>) => data,
            save,
          },
        }),
      );

      const result = await service.createRule(
        { taxType: TaxType.IVA, ratePercentage: '19.00', priority: 10 },
        'usr-accountant',
      );
      expect(result.tenantId).toBe(tenantCtx.tenantId);
      expect(result.createdBy).toBe('usr-accountant');
    });

    it('persiste los criterios opcionales de una regla y su vigencia explícita', async () => {
      const save = jest.fn().mockImplementation(async (_entity, data) => data);
      const create = jest.fn((_entity: unknown, data: Record<string, unknown>) => data);
      mockRunInTenantSchema.mockImplementation(async (_ds, _schema, cb) =>
        cb({ manager: { create, save } }),
      );
      const validFrom = '2026-01-01T00:00:00.000Z';
      const validTo = '2026-12-31T23:59:59.000Z';

      const result = await service.createRule(
        {
          taxClassificationId: 'classification-1',
          customerSegment: CustomerSegment.PYME,
          stratumFrom: 2,
          stratumTo: 4,
          priority: 7,
          municipalityCode: '11001',
          taxType: TaxType.IVA,
          ratePercentage: '19.00',
          validFrom,
          validTo,
        },
        'usr-accountant',
      );

      expect(result).toMatchObject({
        taxClassificationId: 'classification-1',
        customerSegment: CustomerSegment.PYME,
        stratumFrom: 2,
        stratumTo: 4,
        priority: 7,
        municipalityCode: '11001',
        validFrom: new Date(validFrom),
        validTo: new Date(validTo),
      });
    });

    it('listApplications pagina aplicaciones', async () => {
      const qb = {
        where: jest.fn().mockReturnThis(),
        andWhere: jest.fn().mockReturnThis(),
        orderBy: jest.fn().mockReturnThis(),
        addOrderBy: jest.fn().mockReturnThis(),
        take: jest.fn().mockReturnThis(),
        clone: jest.fn(),
        getCount: jest.fn().mockResolvedValue(0),
        getMany: jest.fn().mockResolvedValue([]),
      };
      qb.clone.mockReturnValue(qb);

      mockRunInTenantSchema.mockImplementation(async (_ds, _schema, cb) =>
        cb({ manager: { createQueryBuilder: () => qb } }),
      );

      const result = await service.listApplications();
      expect(result.data).toEqual([]);
      expect(result.meta.total).toBe(0);
    });

    it('createApplication guarda el puente con tenantId', async () => {
      const save = jest.fn().mockImplementation(async (_e, data) => ({ id: 'app-1', ...data }));
      mockRunInTenantSchema.mockImplementation(async (_ds, _schema, cb) =>
        cb({
          manager: {
            create: (_e: unknown, data: Record<string, unknown>) => data,
            save,
          },
        }),
      );

      const result = await service.createApplication({
        taxRuleId: '11111111-1111-4111-8111-111111111111',
        taxDefinitionId: '22222222-2222-4222-8222-222222222222',
        treatment: 'STANDARD',
      });
      expect(result.tenantId).toBe(tenantCtx.tenantId);
      expect(result.taxRuleId).toBe('11111111-1111-4111-8111-111111111111');
    });

    it('guarda tasa override y prioridad de aplicación explícitas', async () => {
      const save = jest.fn().mockImplementation(async (_entity, data) => data);
      mockRunInTenantSchema.mockImplementation(async (_ds, _schema, cb) =>
        cb({
          manager: {
            create: (_entity: unknown, data: Record<string, unknown>) => data,
            save,
          },
        }),
      );

      const result = await service.createApplication({
        taxRuleId: '11111111-1111-4111-8111-111111111111',
        taxDefinitionId: '22222222-2222-4222-8222-222222222222',
        treatment: 'STANDARD',
        rateOverride: 0,
        priority: 5,
      });

      expect(result.rateOverride).toBe('0');
      expect(result.priority).toBe(5);
    });

    it('actualiza los campos proporcionados y permite limpiar el rate override', async () => {
      const existing = {
        treatment: 'STANDARD',
        rateOverride: '19',
        priority: 0,
        isActive: true,
      };
      const save = jest.fn().mockImplementation(async (_entity, data) => data);
      mockRunInTenantSchema.mockImplementation(async (_ds, _schema, cb) =>
        cb({
          manager: {
            findOne: jest.fn().mockResolvedValue(existing),
            save,
          },
        }),
      );

      const result = await service.updateApplication('application-1', {
        treatment: 'EXEMPT',
        rateOverride: null,
        priority: 4,
        isActive: false,
      });

      expect(result).toMatchObject({
        treatment: 'EXEMPT',
        rateOverride: null,
        priority: 4,
        isActive: false,
      });
      expect(save).toHaveBeenCalled();
    });

    it('updateApplication lanza NotFoundException si no existe', async () => {
      mockRunInTenantSchema.mockImplementation(async (_ds, _schema, cb) =>
        cb({ manager: { findOne: async () => null } }),
      );

      await expect(
        service.updateApplication('11111111-1111-4111-8111-111111111111', { isActive: false }),
      ).rejects.toThrow('TaxRuleApplication');
    });

    it('deleteApplication elimina por id', async () => {
      const del = jest.fn().mockResolvedValue({ affected: 1 });
      mockRunInTenantSchema.mockImplementation(async (_ds, _schema, cb) =>
        cb({ manager: { delete: del } }),
      );

      await service.deleteApplication('11111111-1111-4111-8111-111111111111');
      expect(del).toHaveBeenCalled();
    });
  });

  describe('auditoría: campos cambiados', () => {
    it.each([
      ['campo ordinario', { priority: 2 }, ['priority']],
      ['desactivar', { isActive: false }, ['isActive']],
      [
        'mismo valor, con la tarifa como número',
        { priority: 1, isActive: true, rateOverride: 19 },
        [],
      ],
    ])('%s', async (_name, dto, expected) => {
      mockRunInTenantSchema.mockImplementation(async (_ds, _schema, cb) =>
        cb({
          manager: {
            findOne: async () => ({
              id: 'app-1',
              priority: 1,
              isActive: true,
              rateOverride: '19.00',
            }),
            save: async (_entity: unknown, value: unknown) => value,
          },
        }),
      );
      const result = await service.updateApplication('app-1', dto as any);

      expect(requestChangedFields(dto, result)).toEqual(expected);
    });
  });
});
