import { EventEmitter2 } from '@nestjs/event-emitter';
import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { getRepositoryToken } from '@nestjs/typeorm';
import { Test, TestingModule } from '@nestjs/testing';
import { DataSource, QueryFailedError, Repository } from 'typeorm';
import { Tenant } from '@iwana/db';
import { CompanyType, TenantStatus } from '@iwana/shared';
import { REDIS_CLIENT } from '../redis/redis.module';
import { AuditService } from '../audit/audit.service';
import { MediaService } from '../media/media.service';
import { SearchQueueService } from '../search/search-queue.service';
import { PlatformAuditService } from '../audit/platform-audit.service';
import { TenantService } from './tenant.service';
import { CreateTenantDto, UpdateTenantDto } from './dto/tenant.dto';
import { requestChangedFields } from '../audit/audit-changed-fields';

/**
 * Tests unitarios para TenantService.
 * Cubre CRUD completo, validacion de unicidad y derivacion de schema_name.
 *
 * testing-patterns skill — Jest unitario con mock de Repository<Tenant>.
 */

// Factory para crear un tenant de prueba sin PII real
function buildTenant(overrides: Partial<Tenant> = {}): Tenant {
  const base: Tenant = {
    id: 'tenant-uuid-001',
    name: 'ISP Test Colombia',
    slug: 'isp-test',
    schemaName: 'tenant_isp_test',
    status: TenantStatus.PROVISIONING,
    settings: { timezone: 'America/Bogota', currency: 'COP' },
    contactEmail: 'admin@isptest.co',
    adminEmail: null,
    principalAdminUserId: null,
    maxSubscribers: 100,
    // Campos de datos de empresa (nullable)
    legalName: null,
    nit: null,
    nitDv: null,
    companyType: null,
    address: null,
    city: null,
    department: null,
    countryCode: 'CO',
    postalCode: null,
    coordinates: null,
    phone: null,
    website: null,
    economicSector: null,
    // Branding — null por defecto
    logoLightUrl: null,
    logoDarkUrl: null,
    sealLightUrl: null,
    sealDarkUrl: null,
    faviconLightUrl: null,
    faviconDarkUrl: null,
    loginBackgroundLightUrl: null,
    loginBackgroundDarkUrl: null,
    logoLightAssetId: null,
    logoDarkAssetId: null,
    sealLightAssetId: null,
    sealDarkAssetId: null,
    faviconLightAssetId: null,
    faviconDarkAssetId: null,
    loginBackgroundLightAssetId: null,
    loginBackgroundDarkAssetId: null,
    showTenantName: true,
    brandingProductName: null,
    brandingSurfaceName: null,
    brandingMetadataTitle: null,
    brandingMetadataDescription: null,
    createdAt: new Date('2026-03-12T00:00:00Z'),
    updatedAt: new Date('2026-03-12T00:00:00Z'),
    deletedAt: null,
  };
  return { ...base, ...overrides };
}

describe('TenantService', () => {
  let service: TenantService;
  let repo: jest.Mocked<Repository<Tenant>>;
  let dataSource: {
    transaction: jest.Mock;
    createQueryRunner: jest.Mock;
  };
  let queryRunner: {
    connect: jest.Mock;
    startTransaction: jest.Mock;
    query: jest.Mock;
    commitTransaction: jest.Mock;
    rollbackTransaction: jest.Mock;
    release: jest.Mock;
    manager: {
      find: jest.Mock;
      findOne: jest.Mock;
      create: jest.Mock;
      save: jest.Mock;
    };
  };
  let redis: { get: jest.Mock; set: jest.Mock; del: jest.Mock; multi: jest.Mock };
  /** Transacción de Redis con la que se invalidan las dos claves a la vez. */
  let redisMulti: { set: jest.Mock; exec: jest.Mock };
  let auditServiceMock: {
    log: jest.Mock;
  };
  let mediaServiceMock: {
    findOne: jest.Mock;
    softDelete: jest.Mock;
    upload: jest.Mock;
  };
  const platformAuditServiceMock = {
    countEntityLifecycleByMonth: jest.fn(),
    listEntityStatusEvents: jest.fn(),
  };
  let searchQueueServiceMock: {
    enqueueTenantUpsert: jest.Mock;
    enqueueNavigationRebuild: jest.Mock;
  };
  let queryBuilder: {
    orderBy: jest.Mock;
    addOrderBy: jest.Mock;
    take: jest.Mock;
    skip: jest.Mock;
    andWhere: jest.Mock;
    getManyAndCount: jest.Mock;
    // DT-4 v1.1: UPDATE condicional (compare-and-set) de updateStatus/update.
    update: jest.Mock;
    set: jest.Mock;
    where: jest.Mock;
    returning: jest.Mock;
    execute: jest.Mock;
  };

  beforeEach(async () => {
    queryBuilder = {
      orderBy: jest.fn().mockReturnThis(),
      addOrderBy: jest.fn().mockReturnThis(),
      take: jest.fn().mockReturnThis(),
      skip: jest.fn().mockReturnThis(),
      andWhere: jest.fn().mockReturnThis(),
      getManyAndCount: jest.fn(),
      update: jest.fn().mockReturnThis(),
      set: jest.fn().mockReturnThis(),
      where: jest.fn().mockReturnThis(),
      returning: jest.fn().mockReturnThis(),
      execute: jest.fn().mockResolvedValue({ raw: [{ updated_at: new Date() }] }),
    };
    const mockRepo = {
      create: jest.fn(),
      save: jest.fn(),
      findOne: jest.fn(),
      findAndCount: jest.fn(),
      createQueryBuilder: jest.fn().mockReturnValue(queryBuilder),
    };
    queryRunner = {
      connect: jest.fn().mockResolvedValue(undefined),
      startTransaction: jest.fn().mockResolvedValue(undefined),
      query: jest.fn().mockResolvedValue(undefined),
      commitTransaction: jest.fn().mockResolvedValue(undefined),
      rollbackTransaction: jest.fn().mockResolvedValue(undefined),
      release: jest.fn().mockResolvedValue(undefined),
      manager: {
        find: jest.fn(),
        findOne: jest.fn(),
        create: jest.fn(),
        save: jest.fn(),
      },
    };
    dataSource = {
      transaction: jest.fn(async (run: (manager: unknown) => Promise<unknown>) =>
        run({ getRepository: () => mockRepo, query: jest.fn() }),
      ),
      createQueryRunner: jest.fn().mockReturnValue(queryRunner),
    };
    redisMulti = {
      set: jest.fn().mockReturnThis(),
      exec: jest.fn().mockResolvedValue([
        [null, 'OK'],
        [null, 'OK'],
      ]),
    };
    redis = {
      get: jest.fn().mockResolvedValue(null),
      set: jest.fn().mockResolvedValue('OK'),
      del: jest.fn().mockResolvedValue(1),
      multi: jest.fn(() => redisMulti),
    };
    auditServiceMock = {
      log: jest.fn().mockResolvedValue(undefined),
    };
    mediaServiceMock = {
      findOne: jest.fn(),
      softDelete: jest.fn(),
      upload: jest.fn(),
    };
    searchQueueServiceMock = {
      enqueueTenantUpsert: jest.fn(),
      enqueueNavigationRebuild: jest.fn(),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        TenantService,
        { provide: EventEmitter2, useValue: { emitAsync: jest.fn().mockResolvedValue([]) } },
        {
          provide: getRepositoryToken(Tenant),
          useValue: mockRepo,
        },
        {
          provide: DataSource,
          useValue: dataSource,
        },
        {
          provide: REDIS_CLIENT,
          useValue: redis,
        },
        {
          provide: AuditService,
          useValue: auditServiceMock,
        },
        {
          provide: MediaService,
          useValue: mediaServiceMock,
        },
        {
          provide: SearchQueueService,
          useValue: searchQueueServiceMock,
        },
        { provide: PlatformAuditService, useValue: platformAuditServiceMock },
      ],
    }).compile();

    service = module.get<TenantService>(TenantService);
    repo = module.get(getRepositoryToken(Tenant));
  });

  afterEach(() => jest.clearAllMocks());

  /** La escritura deja solo la marca de invalidación: no guarda la copia que acaba de escribir. */
  const expectOnlyInvalidated = (): void => {
    expect(redisMulti.set.mock.calls).toEqual([
      ['tenant:id:tenant-uuid-001', '', 'EX', 60],
      ['tenant:slug:isp-test', '', 'EX', 60],
    ]);
    expect(redisMulti.exec).toHaveBeenCalledTimes(1);
    expect(redis.set).not.toHaveBeenCalled();
    expect(redis.del).not.toHaveBeenCalled();
  };
  /** La lectura guarda sin pisar una marca de invalidación más reciente. */
  const expectCached = (tenant: Tenant): void => {
    expect(redis.set.mock.calls).toEqual([
      ['tenant:id:tenant-uuid-001', JSON.stringify(tenant), 'EX', 300, 'NX'],
      ['tenant:slug:isp-test', JSON.stringify(tenant), 'EX', 300, 'NX'],
    ]);
  };

  // ---------------------------------------------------------------------------
  // buildSchemaName
  // ---------------------------------------------------------------------------
  describe('buildSchemaName', () => {
    it('convierte slug con guiones a schema con guiones_bajos y prefijo tenant_', () => {
      expect(service.buildSchemaName('mi-isp-colombia')).toBe('tenant_mi_isp_colombia');
    });

    it('deja guiones_bajos sin cambio', () => {
      expect(service.buildSchemaName('mi_isp')).toBe('tenant_mi_isp');
    });

    it('preserva minusculas y numeros', () => {
      expect(service.buildSchemaName('isp123')).toBe('tenant_isp123');
    });
  });

  // ---------------------------------------------------------------------------
  // create
  // ---------------------------------------------------------------------------
  describe('create', () => {
    const dto: CreateTenantDto = {
      name: 'ISP Test Colombia',
      slug: 'isp-test',
      contactEmail: 'admin@isptest.co',
      adminEmail: 'admin@isptest.co',
      maxSubscribers: 100,
    };

    it('crea un tenant y retorna el DTO de respuesta', async () => {
      const savedTenant = buildTenant();
      repo.findOne.mockResolvedValue(null); // no duplicado
      repo.create.mockReturnValue(savedTenant);
      repo.save.mockResolvedValue(savedTenant);

      const result = await service.create(dto);

      expect(repo.findOne).toHaveBeenCalledTimes(1);
      expect(repo.create).toHaveBeenCalledWith(
        expect.objectContaining({
          slug: 'isp-test',
          schemaName: 'tenant_isp_test',
          status: TenantStatus.PROVISIONING,
          // sec-eng C-2: el email del ADMIN se guarda en la fila; el worker lo lee de ahí.
          adminEmail: dto.adminEmail,
        }),
      );
      expect(result.id).toBe('tenant-uuid-001');
      expect(result.schemaName).toBe('tenant_isp_test');
      expect(redis.set).not.toHaveBeenCalled();
    });

    it('asigna settings por defecto si no se proporcionan', async () => {
      const savedTenant = buildTenant();
      repo.findOne.mockResolvedValue(null);
      repo.create.mockReturnValue(savedTenant);
      repo.save.mockResolvedValue(savedTenant);

      // Sin el campo settings (optional) para verificar que el servicio pone el default
      const dtoSinSettings: CreateTenantDto = {
        name: 'ISP Test Colombia',
        slug: 'isp-test',
        contactEmail: 'admin@isptest.co',
        adminEmail: 'admin@isptest.co',
      };
      await service.create(dtoSinSettings);

      expect(repo.create).toHaveBeenCalledWith(
        expect.objectContaining({
          maxSubscribers: null,
          settings: {
            timezone: 'America/Bogota',
            currency: 'COP',
            language: 'es-CO',
            country: 'CO',
            features: { billing: false, mfa_required_all: false },
          },
        }),
      );
    });

    it('rechaza una zona horaria inválida al crear, sin guardar nada', async () => {
      repo.findOne.mockResolvedValue(null);

      await expect(
        service.create({ ...dto, settings: { timezone: 'Marte/Olympus' } }),
      ).rejects.toThrow(BadRequestException);
      expect(repo.save).not.toHaveBeenCalled();
    });

    it('guarda la zona horaria válida que llega al crear', async () => {
      const savedTenant = buildTenant();
      repo.findOne.mockResolvedValue(null);
      repo.create.mockReturnValue(savedTenant);
      repo.save.mockResolvedValue(savedTenant);

      await service.create({ ...dto, settings: { timezone: 'America/New_York' } });

      expect(repo.create).toHaveBeenCalledWith(
        expect.objectContaining({
          settings: expect.objectContaining({ timezone: 'America/New_York' }),
        }),
      );
    });

    it('lanza ConflictException si ya existe el slug', async () => {
      repo.findOne.mockResolvedValue(buildTenant()); // duplicado encontrado

      await expect(service.create(dto)).rejects.toThrow(ConflictException);
    });

    it('persiste campos legales opcionales cuando se proporcionan', async () => {
      const savedTenant = buildTenant({
        legalName: 'ISP Test SAS',
        nit: '900123456',
        nitDv: '7',
        companyType: CompanyType.SAS,
      });
      repo.findOne.mockResolvedValue(null);
      repo.create.mockReturnValue(savedTenant);
      repo.save.mockResolvedValue(savedTenant);

      const dtoConDatosLegales: CreateTenantDto = {
        ...dto,
        legalName: 'ISP Test SAS',
        nit: '900123456',
        nitDv: '7',
        companyType: CompanyType.SAS,
        city: 'Bogotá',
        department: 'Cundinamarca',
      };
      await service.create(dtoConDatosLegales);

      expect(repo.create).toHaveBeenCalledWith(
        expect.objectContaining({
          legalName: 'ISP Test SAS',
          nit: '900123456',
          companyType: CompanyType.SAS,
        }),
      );
    });

    it('toResponseDto retorna null para campos de empresa no asignados', async () => {
      const savedTenant = buildTenant(); // todos los campos de empresa son null
      repo.findOne.mockResolvedValue(null);
      repo.create.mockReturnValue(savedTenant);
      repo.save.mockResolvedValue(savedTenant);

      const result = await service.create(dto);

      expect(result.legalName).toBeNull();
      expect(result.nit).toBeNull();
      expect(result.companyType).toBeNull();
      expect(result.countryCode).toBe('CO'); // default
    });

    it('el tenant creado queda en estado PROVISIONING', async () => {
      const savedTenant = buildTenant({ status: TenantStatus.PROVISIONING });
      repo.findOne.mockResolvedValue(null);
      repo.create.mockReturnValue(savedTenant);
      repo.save.mockResolvedValue(savedTenant);

      const result = await service.create(dto);

      expect(result.status).toBe(TenantStatus.PROVISIONING);
    });
  });

  // ---------------------------------------------------------------------------
  // findAll
  // ---------------------------------------------------------------------------
  describe('findAll', () => {
    it('retorna lista de tenants y total', async () => {
      const tenants = [buildTenant(), buildTenant({ id: 'tenant-uuid-002', slug: 'isp-b' })];
      repo.findAndCount.mockResolvedValue([tenants, 2]);

      const result = await service.findAll();

      expect(result.data).toHaveLength(2);
      expect(result.total).toBe(2);
    });

    it('respeta los parametros de paginacion', async () => {
      repo.findAndCount.mockResolvedValue([[], 0]);

      await service.findAll(10, 20);

      expect(repo.findAndCount).toHaveBeenCalledWith(
        expect.objectContaining({
          take: 10,
          skip: 20,
          order: { createdAt: 'DESC', id: 'DESC' },
        }),
      );
    });

    it('aplica filtros operativos de status y busqueda cuando se proporcionan', async () => {
      const tenant = buildTenant({ status: TenantStatus.ACTIVE });
      queryBuilder.getManyAndCount.mockResolvedValue([[tenant], 1]);

      const result = await service.findAll(25, 0, {
        status: TenantStatus.ACTIVE,
        search: 'isp-test',
      });

      expect(repo.createQueryBuilder).toHaveBeenCalledWith('tenant');
      expect(queryBuilder.andWhere).toHaveBeenCalledWith('tenant.status = :status', {
        status: TenantStatus.ACTIVE,
      });
      expect(queryBuilder.andWhere).toHaveBeenCalledWith(
        '(tenant.name ILIKE :search OR tenant.slug ILIKE :search OR tenant.contactEmail ILIKE :search)',
        { search: '%isp-test%' },
      );
      expect(result.total).toBe(1);
      expect(result.data[0]?.status).toBe(TenantStatus.ACTIVE);
    });
  });

  // ---------------------------------------------------------------------------
  // findOne
  // ---------------------------------------------------------------------------
  describe('findOne', () => {
    it('retorna el tenant por id', async () => {
      const tenant = buildTenant({ status: TenantStatus.ACTIVE });
      repo.findOne.mockResolvedValue(tenant);

      const result = await service.findOne('tenant-uuid-001');

      expect(result.id).toBe('tenant-uuid-001');
      expectCached(tenant);
    });

    it('lanza NotFoundException si no existe el tenant', async () => {
      repo.findOne.mockResolvedValue(null);

      await expect(service.findOne('no-existe')).rejects.toThrow(NotFoundException);
    });

    it('usa el cache por id cuando el tenant ya fue resuelto previamente', async () => {
      redis.get.mockResolvedValueOnce(JSON.stringify(buildTenant({ status: TenantStatus.ACTIVE })));

      const result = await service.findOne('tenant-uuid-001');

      expect(result.id).toBe('tenant-uuid-001');
      expect(repo.findOne).not.toHaveBeenCalled();
    });
  });

  // ---------------------------------------------------------------------------
  // findBySlug
  // ---------------------------------------------------------------------------
  describe('findBySlug', () => {
    it('retorna el tenant por slug', async () => {
      const tenant = buildTenant({ status: TenantStatus.ACTIVE });
      repo.findOne.mockResolvedValue(tenant);

      const result = await service.findBySlug('isp-test');

      expect(result?.slug).toBe('isp-test');
      expectCached(tenant);
    });

    it('no guarda en caché una empresa en aprovisionamiento: el worker la activa sin invalidar', async () => {
      repo.findOne.mockResolvedValue(buildTenant({ status: TenantStatus.PROVISIONING }));

      await service.findBySlug('isp-test');
      await service.findById('tenant-uuid-001');

      expect(redis.set).not.toHaveBeenCalled();
    });

    it('retorna null si no existe el slug', async () => {
      repo.findOne.mockResolvedValue(null);

      const result = await service.findBySlug('no-existe');

      expect(result).toBeNull();
    });

    it('usa el cache por slug para resolver el tenant sin ir a la base', async () => {
      redis.get.mockResolvedValueOnce(JSON.stringify(buildTenant()));

      const result = await service.findBySlug('isp-test');

      expect(result?.slug).toBe('isp-test');
      expect(repo.findOne).not.toHaveBeenCalled();
    });
  });

  describe('branding', () => {
    it('getTenantPublicBranding retorna branding público para un tenant activo', async () => {
      redis.get.mockResolvedValueOnce(null);
      repo.findOne.mockResolvedValue(
        buildTenant({
          status: TenantStatus.ACTIVE,
          logoLightUrl: 'https://cdn.demo.co/logo-light.svg',
          sealLightUrl: 'https://cdn.demo.co/seal-light.svg',
          faviconLightUrl: 'https://cdn.demo.co/favicon-light.svg',
        }),
      );

      const result = await service.getTenantPublicBranding('isp-test');

      expect(result).toEqual(
        expect.objectContaining({
          displayName: 'ISP Test Colombia',
          productName: 'ISP Test Colombia',
          surfaceName: 'Portal empresarial',
          metadataTitle: 'ISP Test Colombia — Portal empresarial',
          metadataDescription:
            'Portal empresarial para la operación de ISP Test Colombia en iWana neXt.',
          logoLightUrl: 'https://cdn.demo.co/logo-light.svg',
          sealLightUrl: 'https://cdn.demo.co/seal-light.svg',
          faviconLightUrl: 'https://cdn.demo.co/favicon-light.svg',
        }),
      );
    });

    it('getTenantPublicBranding lanza NotFoundException si el tenant no existe o no está activo', async () => {
      redis.get.mockResolvedValueOnce(null);
      repo.findOne.mockResolvedValue(buildTenant({ status: TenantStatus.SUSPENDED }));

      await expect(service.getTenantPublicBranding('isp-test')).rejects.toThrow(NotFoundException);
    });

    it('updateTenantSelfBranding y updateTenantBranding reutilizan el estado híbrido y mapean el DTO correcto', async () => {
      repo.findOne.mockImplementation(async () =>
        buildTenant({
          status: TenantStatus.ACTIVE,
          logoLightUrl: 'https://cdn.demo.co/logo-light.svg',
        }),
      );
      repo.save.mockImplementation(async (value) => value as Tenant);

      const brandingUpdate = {
        logoLightUrl: 'https://cdn.demo.co/logo-light-actualizado.svg',
        showTenantName: false,
        brandingProductName: 'ISP Test Pro',
        brandingSurfaceName: 'Portal empresarial',
        brandingMetadataTitle: 'ISP Test Pro — Portal empresarial',
        brandingMetadataDescription:
          'Portal empresarial para la operación de ISP Test Pro en iWana neXt.',
      };

      const selfResult = await service.updateTenantSelfBranding(
        'tenant-uuid-001',
        brandingUpdate,
        'actor-1',
      );
      const platformResult = await service.updateTenantBranding(
        'tenant-uuid-001',
        brandingUpdate,
        'actor-1',
      );

      expect(repo.save).toHaveBeenCalledTimes(2);
      expect(repo.save).toHaveBeenNthCalledWith(
        1,
        expect.objectContaining({
          logoLightUrl: 'https://cdn.demo.co/logo-light-actualizado.svg',
          showTenantName: false,
          brandingProductName: 'ISP Test Pro',
          brandingSurfaceName: 'Portal empresarial',
          brandingMetadataTitle: 'ISP Test Pro — Portal empresarial',
          brandingMetadataDescription:
            'Portal empresarial para la operación de ISP Test Pro en iWana neXt.',
        }),
      );
      expect(repo.save).toHaveBeenNthCalledWith(
        2,
        expect.objectContaining({
          logoLightUrl: 'https://cdn.demo.co/logo-light-actualizado.svg',
          showTenantName: false,
          brandingProductName: 'ISP Test Pro',
          brandingSurfaceName: 'Portal empresarial',
          brandingMetadataTitle: 'ISP Test Pro — Portal empresarial',
          brandingMetadataDescription:
            'Portal empresarial para la operación de ISP Test Pro en iWana neXt.',
        }),
      );
      expect(auditServiceMock.log).toHaveBeenCalledTimes(2);
      expect(selfResult).toEqual(
        expect.objectContaining({
          slug: 'isp-test',
          logoLightUrl: 'https://cdn.demo.co/logo-light-actualizado.svg',
          showTenantName: false,
          brandingProductName: 'ISP Test Pro',
          brandingSurfaceName: 'Portal empresarial',
          brandingMetadataTitle: 'ISP Test Pro — Portal empresarial',
          brandingMetadataDescription:
            'Portal empresarial para la operación de ISP Test Pro en iWana neXt.',
        }),
      );
      expect(platformResult).toEqual(
        expect.objectContaining({
          schemaName: 'tenant_isp_test',
          logoLightUrl: 'https://cdn.demo.co/logo-light-actualizado.svg',
          showTenantName: false,
          brandingProductName: 'ISP Test Pro',
          brandingSurfaceName: 'Portal empresarial',
          brandingMetadataTitle: 'ISP Test Pro — Portal empresarial',
          brandingMetadataDescription:
            'Portal empresarial para la operación de ISP Test Pro en iWana neXt.',
        }),
      );
    });

    it('updateTenantSelfBranding conserva una URL externa cuando llega con assetId null', async () => {
      repo.findOne.mockResolvedValue(
        buildTenant({
          status: TenantStatus.ACTIVE,
          loginBackgroundLightUrl: 'https://cdn.demo.co/login-bg-uploaded.png',
          loginBackgroundLightAssetId: '55555555-5555-4555-8555-555555555555',
        }),
      );
      repo.save.mockImplementation(async (value) => value as Tenant);

      const result = await service.updateTenantSelfBranding(
        'tenant-uuid-001',
        {
          loginBackgroundLightUrl: 'https://cdn.demo.co/login-bg-external.png',
          loginBackgroundLightAssetId: null,
        },
        'actor-1',
      );

      expect(repo.save).toHaveBeenCalledWith(
        expect.objectContaining({
          loginBackgroundLightUrl: 'https://cdn.demo.co/login-bg-external.png',
          loginBackgroundLightAssetId: null,
        }),
      );
      expect(result).toEqual(
        expect.objectContaining({
          loginBackgroundLightUrl: 'https://cdn.demo.co/login-bg-external.png',
          loginBackgroundLightAssetId: null,
        }),
      );
    });

    it('getTenantPublicBranding resuelve metadata efectiva cuando los campos branding* están vacíos', async () => {
      redis.get.mockResolvedValueOnce(null);
      repo.findOne.mockResolvedValue(
        buildTenant({
          status: TenantStatus.ACTIVE,
          legalName: 'Empresa Demo SAS',
          brandingProductName: null,
          brandingSurfaceName: null,
          brandingMetadataTitle: null,
          brandingMetadataDescription: null,
        }),
      );

      const result = await service.getTenantPublicBranding('isp-test');

      expect(result).toEqual(
        expect.objectContaining({
          displayName: 'Empresa Demo SAS',
          productName: 'Empresa Demo SAS',
          surfaceName: 'Portal empresarial',
          metadataTitle: 'Empresa Demo SAS — Portal empresarial',
          metadataDescription:
            'Portal empresarial para la operación de Empresa Demo SAS en iWana neXt.',
        }),
      );
    });

    it('uploadTenantBrandingAsset sube, asigna el slot y audita el cambio', async () => {
      const tenant = buildTenant({ status: TenantStatus.ACTIVE });
      const asset = {
        id: 'asset-1',
        usage: 'seal',
        themeVariant: 'light',
        mimeType: 'image/svg+xml',
        sizeBytes: 24831,
        publicUrl: 'https://cdn.demo.co/branding/seal-light.svg',
        createdAt: new Date('2026-04-30T12:00:00Z'),
      };

      repo.findOne.mockResolvedValue(tenant);
      repo.save.mockImplementation(async (value) => value as Tenant);
      mediaServiceMock.upload.mockResolvedValue(asset);

      const result = await service.uploadTenantBrandingAsset(
        tenant.id,
        { usage: 'seal' as never, themeVariant: 'light' },
        {
          fieldname: 'file',
          originalname: 'seal-light.svg',
          encoding: '7bit',
          mimetype: 'image/svg+xml',
          size: 24831,
          buffer: Buffer.from('<svg></svg>'),
          stream: undefined as never,
          destination: '',
          filename: '',
          path: '',
        },
        'actor-1',
      );

      expect(mediaServiceMock.upload).toHaveBeenCalledWith(
        tenant.schemaName,
        { usage: 'seal', themeVariant: 'light' },
        expect.objectContaining({ originalname: 'seal-light.svg' }),
        'actor-1',
      );
      expect(repo.save).toHaveBeenCalledWith(
        expect.objectContaining({
          sealLightUrl: 'https://cdn.demo.co/branding/seal-light.svg',
          sealLightAssetId: 'asset-1',
        }),
      );
      expect(mediaServiceMock.softDelete).not.toHaveBeenCalled();
      expect(auditServiceMock.log).toHaveBeenCalledWith(
        expect.objectContaining({ entityType: 'TenantBranding', entityId: tenant.id }),
      );
      expect(result).toBe(asset);
    });
  });

  // ---------------------------------------------------------------------------
  // update
  // ---------------------------------------------------------------------------
  describe('update', () => {
    it('declara solo lo que cambió aunque el formulario reenvíe el estado', async () => {
      const tenant = buildTenant({ status: TenantStatus.ACTIVE });
      repo.findOne.mockResolvedValue({ ...tenant });
      repo.save.mockImplementation(async (saved) => saved as Tenant);
      const dto: UpdateTenantDto = { name: 'ISP Renombrado', status: TenantStatus.ACTIVE };

      const result = await service.update('tenant-uuid-001', dto);

      expect(requestChangedFields(dto, result)).toEqual(['name']);
    });

    it('actualiza solo los campos presentes en el DTO', async () => {
      // DT-4 v1.1 §8.4: PATCH solo cambia el estado entre ACTIVE/SUSPENDED/INACTIVE;
      // el origen del fixture deja de ser PROVISIONING (buildTenant por defecto).
      const tenant = buildTenant({ status: TenantStatus.INACTIVE });
      const updatedTenant = { ...tenant, name: 'ISP Actualizado', status: TenantStatus.ACTIVE };
      repo.findOne.mockResolvedValue({ ...tenant });
      repo.save.mockResolvedValue(updatedTenant);

      const dto: UpdateTenantDto = { name: 'ISP Actualizado', status: TenantStatus.ACTIVE };
      const result = await service.update('tenant-uuid-001', dto);

      expect(result.name).toBe('ISP Actualizado');
      expect(result.status).toBe(TenantStatus.ACTIVE);
      expectOnlyInvalidated();
    });

    it('no modifica slug ni schemaName (inmutabilidad)', async () => {
      const tenant = buildTenant();
      repo.findOne.mockResolvedValue({ ...tenant });
      repo.save.mockResolvedValue(tenant);

      await service.update('tenant-uuid-001', { name: 'Otro Nombre' });

      // El objeto guardado debe preservar slug y schemaName originales
      const savedArg = repo.save.mock.calls[0]?.[0] as Tenant;
      expect(savedArg.slug).toBe('isp-test');
      expect(savedArg.schemaName).toBe('tenant_isp_test');
    });

    it('lanza NotFoundException si el tenant no existe', async () => {
      repo.findOne.mockResolvedValue(null);

      await expect(service.update('no-existe', {})).rejects.toThrow(NotFoundException);
    });
  });

  describe('update — settings', () => {
    it.each([
      ['sin estado', {}],
      ['con cambio de estado', { status: TenantStatus.SUSPENDED }],
    ])('fusiona con lo guardado, también dentro de features (%s)', async (_name, extra) => {
      const state = useStatefulRow(
        buildTenant({
          status: TenantStatus.ACTIVE,
          settings: { currency: 'COP', features: { billing: true, mfa_required_all: true } },
        }),
      );

      await service.update('tenant-uuid-001', {
        ...extra,
        settings: { timezone: 'America/Lima', features: { billing: false } },
      });

      expect(state.row.settings).toEqual({
        currency: 'COP',
        timezone: 'America/Lima',
        features: { billing: false, mfa_required_all: true },
      });
    });

    describe('auditoría de la política de dos pasos', () => {
      const off = { features: { mfa_required_all: false } };
      const same = { features: { mfa_required_all: true } };
      const required = () =>
        buildTenant({
          status: TenantStatus.ACTIVE,
          settings: { features: { billing: true, mfa_required_all: true } },
        });
      const explicit = () =>
        auditServiceMock.log.mock.calls.at(-1)?.[0] as { changedFields: string[] };

      it.each([
        ['apagarla', off, true],
        ['reenviarla sin cambiar', same, false],
      ])('PATCH /tenants/:id: %s', async (_name, settings, listed) => {
        useStatefulRow(required());

        const result = await service.update('tenant-uuid-001', { settings });
        const changed = requestChangedFields({ settings }, result);

        // Suelta y sin el contenedor: es lo que la consola sabe nombrar.
        expect(changed?.includes('mfa_required_all')).toBe(listed);
        expect(changed).not.toContain('settings');
      });

      it.each(['true', null])(
        'con %p guardado la política exige: apagarla cuenta como cambio',
        async (stored) => {
          useStatefulRow(
            buildTenant({
              status: TenantStatus.ACTIVE,
              settings: { features: { mfa_required_all: stored } },
            }),
          );

          const result = await service.update('tenant-uuid-001', { settings: off });

          expect(requestChangedFields({ settings: off }, result)).toContain('mfa_required_all');
        },
      );

      it.each(['updateSettings', 'updateTenantSelfSettings'] as const)(
        '%s: declara la clave anidada en la fila explícita y en la de la ruta',
        async (route) => {
          useStatefulRow(required());

          const result = await service[route]('tenant-uuid-001', off);

          expect(explicit().changedFields).toContain('mfa_required_all');
          expect(requestChangedFields(off, result)).toEqual(['mfa_required_all']);
          expect(explicit().changedFields).not.toContain('features');

          await service[route]('tenant-uuid-001', off);
          expect(explicit().changedFields).not.toContain('mfa_required_all');
        },
      );
    });

    it('features malformado exige MFA: fusionar otra clave no lo apaga', async () => {
      const state = useStatefulRow(buildTenant({ settings: { features: null } }));

      await service.update('tenant-uuid-001', { settings: { features: { billing: true } } });

      expect(state.row.settings).toEqual({ features: { billing: true, mfa_required_all: true } });
    });

    it('rechaza una zona horaria que no es IANA sin escribir', async () => {
      useStatefulRow(buildTenant());

      await expect(
        service.update('tenant-uuid-001', { settings: { timezone: 'zona-invalida' } }),
      ).rejects.toThrow(BadRequestException);
      expect(repo.save).not.toHaveBeenCalled();
    });
  });

  it('updateTenantSelfProfile: un fallo de Redis tras el commit no pierde el asiento TenantProfile', async () => {
    const tenant = buildTenant({ status: TenantStatus.ACTIVE });
    repo.findOne.mockResolvedValue(tenant);
    repo.save.mockImplementation(async (updated) => updated as Tenant);
    redisMulti.exec.mockRejectedValue(new Error('Redis caído'));

    await expect(
      service.updateTenantSelfProfile(
        'tenant-uuid-001',
        { city: 'Cali', expected: { city: tenant.city ?? null } },
        'usr-1',
      ),
    ).rejects.toThrow('Redis caído');

    expect(auditServiceMock.log).toHaveBeenCalledWith(
      expect.objectContaining({
        entityType: 'TenantProfile',
        newValue: expect.objectContaining({ city: 'Cali' }),
      }),
    );
  });

  it('updateTenantSelfProfile guarda el dígito de verificación del NIT', async () => {
    repo.findOne.mockResolvedValue(buildTenant({ status: TenantStatus.ACTIVE, nitDv: null }));
    repo.save.mockImplementation(async (updated) => updated as Tenant);

    const result = await service.updateTenantSelfProfile('tenant-uuid-001', {
      nitDv: '7',
      expected: { nitDv: null },
    });

    expect(result.nitDv).toBe('7');
    expect(repo.save).toHaveBeenCalledWith(expect.objectContaining({ nitDv: '7' }));
  });

  describe('fila de la empresa ocupada', () => {
    const queryError = (code: string): QueryFailedError =>
      new QueryFailedError('SELECT 1', [], Object.assign(new Error('fallo sintético'), { code }));

    it('agotada la espera (55P03) → 409 que invita a reintentar', async () => {
      dataSource.transaction.mockRejectedValueOnce(queryError('55P03'));

      await expect(service.update('tenant-uuid-001', { name: 'Otro' })).rejects.toMatchObject({
        status: 409,
        response: {
          code: 'TENANT_UPDATE_IN_PROGRESS',
          message:
            'Hay otro cambio en curso en los datos de la empresa. Espera unos segundos e inténtalo de nuevo.',
        },
      });
      expect(redis.multi).not.toHaveBeenCalled();
    });

    it('cualquier otro fallo de la base pasa intacto', async () => {
      const error = queryError('40001');
      dataSource.transaction.mockRejectedValueOnce(error);

      await expect(service.update('tenant-uuid-001', { name: 'Otro' })).rejects.toBe(error);
    });
  });

  describe('suspend()', () => {
    it('marca el tenant como SUSPENDED e invalida el cache', async () => {
      const tenant = buildTenant({ status: TenantStatus.ACTIVE });
      repo.findOne.mockResolvedValue(tenant);
      repo.save.mockResolvedValue({ ...tenant, status: TenantStatus.SUSPENDED });

      const result = await service.suspend('tenant-uuid-001');

      expect(result.status).toBe(TenantStatus.SUSPENDED);
      expectOnlyInvalidated();
      // La ruta no lleva cuerpo: la auditoría recibe el campo del servicio.
      expect(requestChangedFields(undefined, result)).toEqual(['status']);
    });

    it('un comando fallido de la invalidación no pasa por correcto', async () => {
      repo.findOne.mockResolvedValue(buildTenant({ status: TenantStatus.ACTIVE }));
      repo.save.mockImplementation(async (updated) => updated as Tenant);
      const error = new Error('OOM command not allowed');
      redisMulti.exec.mockResolvedValue([
        [null, 'OK'],
        [error, undefined],
      ]);

      await expect(service.suspend('tenant-uuid-001')).rejects.toBe(error);
    });
  });

  describe('activate()', () => {
    it('marca el tenant como ACTIVE e invalida el cache', async () => {
      const tenant = buildTenant({
        status: TenantStatus.MARKED_FOR_DELETION,
        deletedAt: new Date(),
      });
      repo.findOne.mockResolvedValue(tenant);
      repo.save.mockResolvedValue({ ...tenant, status: TenantStatus.ACTIVE, deletedAt: null });

      const result = await service.activate('tenant-uuid-001');

      expect(result.status).toBe(TenantStatus.ACTIVE);
      // DT-4 v1.1: el estado se escribe con UPDATE condicional, no con save().
      expect(queryBuilder.set).toHaveBeenCalledWith({
        status: TenantStatus.ACTIVE,
        deletedAt: null,
      });
      expect(queryBuilder.where).toHaveBeenCalledWith('id = :id AND status = :expectedStatus', {
        id: 'tenant-uuid-001',
        expectedStatus: TenantStatus.MARKED_FOR_DELETION,
      });
      expect(repo.save).not.toHaveBeenCalled();
      expectOnlyInvalidated();
    });
  });

  describe('delete()', () => {
    it('marca el tenant como MARKED_FOR_DELETION con deletedAt e invalida cache', async () => {
      const tenant = buildTenant({ status: TenantStatus.PROVISIONING_FAILED });
      repo.findOne.mockResolvedValue({ ...tenant });
      repo.save.mockImplementation(async (updated) => updated as Tenant);

      await service.delete(tenant.id);

      expect(repo.save).toHaveBeenCalledWith(
        expect.objectContaining({
          status: TenantStatus.MARKED_FOR_DELETION,
          deletedAt: expect.any(Date),
        }),
      );
      // Solo escribe la fila de la empresa: el schema queda retenido hasta la purga.
      expect(dataSource.createQueryRunner).not.toHaveBeenCalled();
      expectOnlyInvalidated();
      expect(auditServiceMock.log).toHaveBeenCalledWith(
        expect.objectContaining({ action: 'DELETE', entityType: 'Tenant' }),
      );
    });

    it('lanza NotFoundException si el tenant no existe', async () => {
      repo.findOne.mockResolvedValue(null);

      await expect(service.delete('tenant-missing')).rejects.toThrow(NotFoundException);
      expect(repo.save).not.toHaveBeenCalled();
    });
  });

  // ---------------------------------------------------------------------------
  // DT-4 v1.1 (spec 2026-11-09-plat-ops-dt4 §8.3-§8.4)
  // Códigos comparados contra los literales de la spec, no contra la constante.
  // ---------------------------------------------------------------------------
  const TRANSITION_CONFLICT = { response: { code: 'TENANT_STATUS_TRANSITION_NOT_ALLOWED' } };
  const ALL_STATUSES = Object.values(TenantStatus) as TenantStatus[];

  /**
   * Fila fake con estado: `findOne` devuelve una copia de `row`, y el UPDATE
   * condicional (`where ... status = :expectedStatus` + `execute`) solo la escribe
   * si su estado sigue siendo el esperado, como haría PostgreSQL.
   */
  function useStatefulRow(initial: Tenant): { row: Tenant } {
    const state = { row: { ...initial } };
    let pendingSet: Partial<Tenant> = {};
    let pendingParams: { id?: string; expectedStatus?: TenantStatus } = {};
    repo.findOne.mockImplementation(async () => ({ ...state.row }));
    queryBuilder.set.mockImplementation((patch: Partial<Tenant>) => {
      pendingSet = patch;
      return queryBuilder;
    });
    queryBuilder.where.mockImplementation((_sql: string, params: typeof pendingParams) => {
      pendingParams = params;
      return queryBuilder;
    });
    queryBuilder.execute.mockImplementation(async () => {
      if (pendingParams.id !== state.row.id || pendingParams.expectedStatus !== state.row.status) {
        return { raw: [] };
      }
      Object.assign(state.row, pendingSet);
      return { raw: [{ updated_at: new Date() }] };
    });
    repo.save.mockImplementation(async (updated) => {
      Object.assign(state.row, updated);
      return { ...state.row } as Tenant;
    });
    return state;
  }

  describe('DT-4 v1.1 — R1 delete() idempotente', () => {
    it('S1: borrar de nuevo un tenant marcado no guarda, no audita, no reinicia deletedAt e invalida la caché', async () => {
      const firstDeletion = new Date('2026-10-01T00:00:00.000Z');
      const tenant = buildTenant({
        status: TenantStatus.MARKED_FOR_DELETION,
        deletedAt: firstDeletion,
      });
      repo.findOne.mockResolvedValue(tenant);

      await expect(service.delete(tenant.id)).resolves.toBeUndefined();

      expect(repo.save).not.toHaveBeenCalled();
      expect(queryBuilder.execute).not.toHaveBeenCalled();
      expect(auditServiceMock.log).not.toHaveBeenCalled();
      expect(tenant.deletedAt).toBe(firstDeletion);
      expect(tenant.status).toBe(TenantStatus.MARKED_FOR_DELETION);
      expectOnlyInvalidated();
    });

    it('S2: el primer borrado marca, fija deletedAt nuevo y audita DELETE', async () => {
      const tenant = buildTenant({ status: TenantStatus.ACTIVE, deletedAt: null });
      repo.findOne.mockResolvedValue({ ...tenant });
      repo.save.mockImplementation(async (updated) => updated as Tenant);

      await service.delete(tenant.id);

      expect(repo.save).toHaveBeenCalledWith(
        expect.objectContaining({
          status: TenantStatus.MARKED_FOR_DELETION,
          deletedAt: expect.any(Date),
        }),
      );
      expect(auditServiceMock.log).toHaveBeenCalledWith(
        expect.objectContaining({
          action: 'DELETE',
          entityType: 'Tenant',
          oldValue: expect.objectContaining({ status: TenantStatus.ACTIVE }),
          newValue: expect.objectContaining({ status: TenantStatus.MARKED_FOR_DELETION }),
        }),
      );
    });
  });

  describe('DT-4 v1.1 — R2 transiciones de estado explícitas', () => {
    // Oráculos literales de la tabla de §8.4 (no derivados del código).
    const PATCH_ALLOWED = ['ACTIVE', 'SUSPENDED', 'INACTIVE'];
    const ACTIVATE_ALLOWED_FROM = ['ACTIVE', 'SUSPENDED', 'INACTIVE', 'MARKED_FOR_DELETION'];
    const SUSPEND_ALLOWED_FROM = ['ACTIVE', 'SUSPENDED'];

    const patchCases = ALL_STATUSES.flatMap((from) =>
      ALL_STATUSES.map(
        (to) => [from, to, PATCH_ALLOWED.includes(from) && PATCH_ALLOWED.includes(to)] as const,
      ),
    );

    it.each(patchCases)('T1: PATCH status %s → %s (permitida=%s)', async (from, to, allowed) => {
      const state = useStatefulRow(buildTenant({ status: from, deletedAt: null }));

      if (allowed) {
        const result = await service.update('tenant-uuid-001', { status: to });
        expect(result.status).toBe(to);
        expect(state.row.status).toBe(to);
        expect(queryBuilder.where).toHaveBeenCalledWith('id = :id AND status = :expectedStatus', {
          id: 'tenant-uuid-001',
          expectedStatus: from,
        });
      } else {
        await expect(service.update('tenant-uuid-001', { status: to })).rejects.toMatchObject(
          TRANSITION_CONFLICT,
        );
        expect(queryBuilder.execute).not.toHaveBeenCalled();
        expect(repo.save).not.toHaveBeenCalled();
        expect(state.row.status).toBe(from);
      }
    });

    it('T1-CAS: PATCH con status cuyo estado cambia entre la lectura y la escritura → 409 sin caché', async () => {
      const state = useStatefulRow(buildTenant({ status: TenantStatus.ACTIVE }));
      // Un DELETE concurrente marca la fila justo después de la lectura.
      repo.findOne.mockImplementationOnce(async () => {
        const snapshot = { ...state.row };
        state.row.status = TenantStatus.MARKED_FOR_DELETION;
        return snapshot;
      });

      await expect(
        service.update('tenant-uuid-001', { status: TenantStatus.INACTIVE, name: 'Otro' }),
      ).rejects.toMatchObject(TRANSITION_CONFLICT);

      expect(state.row.status).toBe(TenantStatus.MARKED_FOR_DELETION);
      expect(state.row.name).toBe('ISP Test Colombia');
      expect(redis.multi).not.toHaveBeenCalled();
      expect(redis.set).not.toHaveBeenCalled();
      expect(searchQueueServiceMock.enqueueTenantUpsert).not.toHaveBeenCalled();
    });

    it('T2: PATCH sin status sobre un tenant marcado actualiza otros campos sin tocar estado ni deletedAt', async () => {
      const deletedAt = new Date('2026-10-01T00:00:00.000Z');
      const state = useStatefulRow(
        buildTenant({ status: TenantStatus.MARKED_FOR_DELETION, deletedAt }),
      );

      const result = await service.update('tenant-uuid-001', { name: 'Nombre nuevo' });

      expect(result.name).toBe('Nombre nuevo');
      expect(state.row.status).toBe(TenantStatus.MARKED_FOR_DELETION);
      expect(state.row.deletedAt).toBe(deletedAt);
    });

    it.each(ALL_STATUSES.map((from) => [from, SUSPEND_ALLOWED_FROM.includes(from)] as const))(
      'T3: suspend desde %s (permitida=%s)',
      async (from, allowed) => {
        const state = useStatefulRow(buildTenant({ status: from }));

        if (allowed) {
          await expect(service.suspend('tenant-uuid-001')).resolves.toMatchObject({
            status: 'SUSPENDED',
          });
          expect(state.row.status).toBe('SUSPENDED');
        } else {
          await expect(service.suspend('tenant-uuid-001')).rejects.toMatchObject(
            TRANSITION_CONFLICT,
          );
          expect(queryBuilder.execute).not.toHaveBeenCalled();
          expect(state.row.status).toBe(from);
        }
      },
    );

    it.each(ALL_STATUSES.map((from) => [from, ACTIVATE_ALLOWED_FROM.includes(from)] as const))(
      'T4: activate desde %s (permitida=%s)',
      async (from, allowed) => {
        const state = useStatefulRow(
          buildTenant({ status: from, deletedAt: new Date('2026-10-01T00:00:00.000Z') }),
        );

        if (allowed) {
          await expect(service.activate('tenant-uuid-001')).resolves.toMatchObject({
            status: 'ACTIVE',
          });
          expect(state.row.status).toBe('ACTIVE');
          expect(state.row.deletedAt).toBeNull();
        } else {
          await expect(service.activate('tenant-uuid-001')).rejects.toMatchObject(
            TRANSITION_CONFLICT,
          );
          expect(queryBuilder.execute).not.toHaveBeenCalled();
          expect(state.row.status).toBe(from);
          expect(auditServiceMock.log).not.toHaveBeenCalled();
        }
      },
    );

    it('T4-CAS: activate cuyo estado cambia entre la lectura y la escritura → 409 sin caché ni auditoría', async () => {
      const state = useStatefulRow(buildTenant({ status: TenantStatus.MARKED_FOR_DELETION }));
      repo.findOne.mockImplementationOnce(async () => {
        const snapshot = { ...state.row };
        state.row.status = TenantStatus.SUSPENDED;
        return snapshot;
      });

      await expect(service.activate('tenant-uuid-001')).rejects.toMatchObject(TRANSITION_CONFLICT);

      expect(state.row.status).toBe(TenantStatus.SUSPENDED);
      expect(redis.multi).not.toHaveBeenCalled();
      expect(auditServiceMock.log).not.toHaveBeenCalled();
    });

    it('K: marcar una empresa avisa a los módulos con repetibles (tenant.retired, solo ids)', async () => {
      const emitAsync = jest.fn().mockResolvedValue([]);
      (service as unknown as { eventEmitter: unknown }).eventEmitter = { emitAsync };
      const tenant = buildTenant({ status: TenantStatus.ACTIVE, deletedAt: null });
      repo.findOne.mockResolvedValue({ ...tenant });
      repo.save.mockImplementation(async (updated) => updated as Tenant);

      await service.delete(tenant.id);

      expect(emitAsync).toHaveBeenCalledWith('tenant.retired', {
        tenantId: tenant.id,
        schemaName: tenant.schemaName,
      });
    });

    it('K: un oyente que falla no revierte el marcado', async () => {
      const emitAsync = jest.fn().mockRejectedValue(new Error('redis caído'));
      (service as unknown as { eventEmitter: unknown }).eventEmitter = { emitAsync };
      const tenant = buildTenant({ status: TenantStatus.ACTIVE, deletedAt: null });
      repo.findOne.mockResolvedValue({ ...tenant });
      repo.save.mockImplementation(async (updated) => updated as Tenant);

      await expect(service.delete(tenant.id)).resolves.toBeUndefined();
      expect(repo.save).toHaveBeenCalled();
    });

    it('K: restaurar una empresa marcada avisa para volver a programar (tenant.restored)', async () => {
      const emitAsync = jest.fn().mockResolvedValue([]);
      (service as unknown as { eventEmitter: unknown }).eventEmitter = { emitAsync };
      useStatefulRow(
        buildTenant({
          status: TenantStatus.MARKED_FOR_DELETION,
          deletedAt: new Date('2026-10-01T00:00:00.000Z'),
        }),
      );

      await service.activate('tenant-uuid-001');

      expect(emitAsync).toHaveBeenCalledWith(
        'tenant.restored',
        expect.objectContaining({ tenantId: 'tenant-uuid-001' }),
      );
    });

    it('T5: activate desde MARKED_FOR_DELETION restaura, limpia deletedAt y audita el cambio', async () => {
      const state = useStatefulRow(
        buildTenant({
          status: TenantStatus.MARKED_FOR_DELETION,
          deletedAt: new Date('2026-10-01T00:00:00.000Z'),
        }),
      );

      const result = await service.activate('tenant-uuid-001');

      expect(result.status).toBe(TenantStatus.ACTIVE);
      expect(state.row).toMatchObject({ status: TenantStatus.ACTIVE, deletedAt: null });
      expect(auditServiceMock.log).toHaveBeenCalledTimes(1);
      expect(auditServiceMock.log).toHaveBeenCalledWith(
        expect.objectContaining({
          action: 'UPDATE',
          entityType: 'Tenant',
          entityId: 'tenant-uuid-001',
          oldValue: expect.objectContaining({ status: TenantStatus.MARKED_FOR_DELETION }),
          newValue: expect.objectContaining({ status: TenantStatus.ACTIVE }),
        }),
      );
    });

    it('activate desde SUSPENDED no registra auditoría de servicio (solo la restauración la exige)', async () => {
      useStatefulRow(buildTenant({ status: TenantStatus.SUSPENDED }));

      await expect(service.activate('tenant-uuid-001')).resolves.toMatchObject({
        status: TenantStatus.ACTIVE,
      });
      expect(auditServiceMock.log).not.toHaveBeenCalled();
    });

    // setProvisioningStatus ya no salta la tabla: tiene su propia fila (vía
    // `provisioning`) y pasa por el mismo compare-and-set.
    it.each([
      ['PROVISIONING', 'PROVISIONING', true],
      ['PROVISIONING_FAILED', 'PROVISIONING', true],
      ['PROVISIONING', 'PROVISIONING_FAILED', true],
      ['PROVISIONING_FAILED', 'PROVISIONING_FAILED', false],
      ['MARKED_FOR_DELETION', 'PROVISIONING', false],
      ['ACTIVE', 'PROVISIONING', false],
      ['SUSPENDED', 'PROVISIONING', false],
      ['INACTIVE', 'PROVISIONING', false],
      ['MARKED_FOR_DELETION', 'PROVISIONING_FAILED', false],
      ['ACTIVE', 'PROVISIONING_FAILED', false],
    ] as const)('setProvisioningStatus %s → %s (permitida=%s)', async (from, to, allowed) => {
      const state = useStatefulRow(buildTenant({ status: from as TenantStatus }));

      if (allowed) {
        await expect(
          service.setProvisioningStatus(
            'tenant-uuid-001',
            to as TenantStatus.PROVISIONING | TenantStatus.PROVISIONING_FAILED,
          ),
        ).resolves.toMatchObject({ status: to });
        expect(state.row.status).toBe(to);
      } else {
        await expect(
          service.setProvisioningStatus(
            'tenant-uuid-001',
            to as TenantStatus.PROVISIONING | TenantStatus.PROVISIONING_FAILED,
          ),
        ).rejects.toMatchObject(TRANSITION_CONFLICT);
        expect(state.row.status).toBe(from);
      }
    });

    it('setProvisioningStatus cuyo estado cambia tras la lectura (DELETE en medio) → 409', async () => {
      const state = useStatefulRow(buildTenant({ status: TenantStatus.PROVISIONING_FAILED }));
      repo.findOne.mockImplementationOnce(async () => {
        const snapshot = { ...state.row };
        state.row.status = TenantStatus.MARKED_FOR_DELETION;
        return snapshot;
      });

      await expect(
        service.setProvisioningStatus('tenant-uuid-001', TenantStatus.PROVISIONING),
      ).rejects.toMatchObject(TRANSITION_CONFLICT);
      expect(state.row.status).toBe(TenantStatus.MARKED_FOR_DELETION);
    });

    it('getCurrentStatus lee la base sin pasar por la caché', async () => {
      redis.get.mockResolvedValue(JSON.stringify(buildTenant({ status: TenantStatus.ACTIVE })));
      repo.findOne.mockResolvedValue(buildTenant({ status: TenantStatus.MARKED_FOR_DELETION }));

      await expect(service.getCurrentStatus('tenant-uuid-001')).resolves.toBe(
        'MARKED_FOR_DELETION',
      );
      expect(redis.get).not.toHaveBeenCalled();
    });
  });

  describe('commercial config compatibility fallback', () => {
    const tenantId = 'tenant-uuid-001';
    const schemaName = 'tenant_isp_test';

    it('getCoverageAdmin retorna configuracion vacia si el schema aun no tiene tablas comerciales', async () => {
      queryRunner.manager.find.mockRejectedValueOnce({
        driverError: { code: '42P01' },
      });

      const result = await service.getCoverageAdmin(tenantId, schemaName);

      expect(result).toEqual({ nodes: [], zones: [] });
    });

    it('getPlanCatalog retorna lista vacia si el error viene anidado en cause.driverError', async () => {
      queryRunner.manager.find.mockRejectedValueOnce({
        cause: {
          driverError: { code: '42P01' },
        },
      });

      const result = await service.getPlanCatalog(tenantId, schemaName);

      expect(result).toEqual([]);
    });
  });

  describe('coverage soft-delete', () => {
    const tenantId = 'tenant-uuid-001';
    const schemaName = 'tenant_isp_test';

    it('removeCoverageNode marca deletedAt, desactiva el nodo y retorna cobertura actualizada', async () => {
      const nodeEntity = {
        id: 'node-1',
        tenantId,
        name: 'Nodo Centro',
        latitude: 4.60971,
        longitude: -74.08175,
        isActive: true,
        deletedAt: null,
        createdAt: new Date('2026-03-20T10:00:00Z'),
        updatedAt: new Date('2026-03-20T10:00:00Z'),
      };

      queryRunner.manager.findOne.mockResolvedValue(nodeEntity);
      queryRunner.manager.save.mockImplementation(async (_entity, updated) => updated);
      queryRunner.manager.find
        .mockResolvedValueOnce([]) // nodes
        .mockResolvedValueOnce([]); // zones

      const result = await service.removeCoverageNode(tenantId, schemaName, 'node-1', 'actor-1');

      expect(queryRunner.manager.save).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({ isActive: false, deletedAt: expect.any(Date) }),
      );
      expect(auditServiceMock.log).toHaveBeenCalledWith(
        expect.objectContaining({ action: 'DELETE', entityType: 'CommercialNode' }),
      );
      expect(result).toEqual({ nodes: [], zones: [] });
    });

    it('removeCoverageNode no falla si el nodo ya estaba eliminado (idempotente)', async () => {
      queryRunner.manager.findOne.mockResolvedValue({
        id: 'node-1',
        tenantId,
        name: 'Nodo Centro',
        latitude: 4.60971,
        longitude: -74.08175,
        isActive: false,
        deletedAt: new Date('2026-03-22T10:00:00Z'),
        createdAt: new Date('2026-03-20T10:00:00Z'),
        updatedAt: new Date('2026-03-22T10:00:00Z'),
      });
      queryRunner.manager.find
        .mockResolvedValueOnce([]) // nodes
        .mockResolvedValueOnce([]); // zones

      const result = await service.removeCoverageNode(tenantId, schemaName, 'node-1', 'actor-1');

      expect(queryRunner.manager.save).not.toHaveBeenCalled();
      expect(result).toEqual({ nodes: [], zones: [] });
    });

    it('removeCoverageNode lanza NotFound si no existe para el tenant (aislamiento)', async () => {
      queryRunner.manager.findOne.mockResolvedValue(null);

      await expect(
        service.removeCoverageNode(tenantId, schemaName, 'node-x', 'actor-1'),
      ).rejects.toThrow(NotFoundException);
    });

    it('removeCoverageZone marca deletedAt, desactiva la zona y retorna cobertura actualizada', async () => {
      const zoneEntity = {
        id: 'zone-1',
        tenantId,
        name: 'Zona Norte',
        centerLatitude: 4.710989,
        centerLongitude: -74.07209,
        radiusKm: '12.00',
        isActive: true,
        deletedAt: null,
        createdAt: new Date('2026-03-20T10:00:00Z'),
        updatedAt: new Date('2026-03-20T10:00:00Z'),
      };

      queryRunner.manager.findOne.mockResolvedValue(zoneEntity);
      queryRunner.manager.save.mockImplementation(async (_entity, updated) => updated);
      queryRunner.manager.find
        .mockResolvedValueOnce([]) // nodes
        .mockResolvedValueOnce([]); // zones

      const result = await service.removeCoverageZone(tenantId, schemaName, 'zone-1', 'actor-1');

      expect(queryRunner.manager.save).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({ isActive: false, deletedAt: expect.any(Date) }),
      );
      expect(auditServiceMock.log).toHaveBeenCalledWith(
        expect.objectContaining({ action: 'DELETE', entityType: 'CoverageZone' }),
      );
      expect(result).toEqual({ nodes: [], zones: [] });
    });
  });

  describe('plan catalog', () => {
    const tenantId = 'tenant-uuid-001';
    const schemaName = 'tenant_isp_test';

    it('createPlanCatalogItem aplica regla NONE forzando installationFee=0 y mapea installationRule', async () => {
      const dto = {
        name: 'Plan 200',
        technology: 'GPON',
        downloadSpeedMbps: 200,
        uploadSpeedMbps: 100,
        basePrice: 89900,
        installationFee: 75000,
        installationRule: 'NONE',
      };

      queryRunner.manager.create.mockImplementation((_entity, payload) => payload);
      queryRunner.manager.save.mockResolvedValue({
        id: 'plan-1',
        ...dto,
        basePrice: '89900.00',
        installationFee: '0.00',
        validFrom: null,
        validTo: null,
        isActive: true,
        createdAt: new Date('2026-03-21T10:00:00Z'),
        updatedAt: new Date('2026-03-21T10:00:00Z'),
      });
      queryRunner.manager.find.mockResolvedValue([
        {
          id: 'plan-1',
          tenantId,
          name: 'Plan 200',
          technology: 'GPON',
          installationRule: 'NONE',
          downloadSpeedMbps: 200,
          uploadSpeedMbps: 100,
          basePrice: '89900.00',
          installationFee: '0.00',
          validFrom: null,
          validTo: null,
          isActive: true,
          createdAt: new Date('2026-03-21T10:00:00Z'),
          updatedAt: new Date('2026-03-21T10:00:00Z'),
        },
      ]);

      const result = await service.createPlanCatalogItem(tenantId, schemaName, dto);

      expect(queryRunner.manager.create).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({
          installationRule: 'NONE',
          installationFee: '0.00',
        }),
      );
      expect(result[0]?.installationRule).toBe('NONE');
      expect(result[0]?.installationFee).toBe(0);
    });

    it('createPlanCatalogItem usa ALWAYS por defecto cuando installationRule no viene', async () => {
      const dto = {
        name: 'Plan 100',
        technology: 'GPON',
        downloadSpeedMbps: 100,
        uploadSpeedMbps: 50,
        basePrice: 69900,
      };

      queryRunner.manager.create.mockImplementation((_entity, payload) => payload);
      queryRunner.manager.save.mockResolvedValue({
        id: 'plan-2',
        tenantId,
        ...dto,
        installationRule: 'ALWAYS',
        basePrice: '69900.00',
        installationFee: '0.00',
        validFrom: null,
        validTo: null,
        isActive: true,
        createdAt: new Date('2026-03-21T10:00:00Z'),
        updatedAt: new Date('2026-03-21T10:00:00Z'),
      });
      queryRunner.manager.find.mockResolvedValue([
        {
          id: 'plan-2',
          tenantId,
          ...dto,
          installationRule: 'ALWAYS',
          basePrice: '69900.00',
          installationFee: '0.00',
          validFrom: null,
          validTo: null,
          isActive: true,
          createdAt: new Date('2026-03-21T10:00:00Z'),
          updatedAt: new Date('2026-03-21T10:00:00Z'),
        },
      ]);

      await service.createPlanCatalogItem(tenantId, schemaName, dto as never);

      expect(queryRunner.manager.create).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({ installationRule: 'ALWAYS' }),
      );
    });

    it('updatePlanCatalogItem fuerza installationFee a 0.00 cuando la regla efectiva es NONE', async () => {
      const currentEntity = {
        id: 'plan-1',
        tenantId,
        name: 'Plan 200',
        technology: 'GPON',
        installationRule: 'ALWAYS',
        downloadSpeedMbps: 200,
        uploadSpeedMbps: 100,
        basePrice: '89900.00',
        installationFee: '50000.00',
        validFrom: null,
        validTo: null,
        isActive: true,
        createdAt: new Date('2026-03-21T10:00:00Z'),
        updatedAt: new Date('2026-03-21T10:00:00Z'),
      };

      queryRunner.manager.findOne.mockResolvedValue(currentEntity);
      queryRunner.manager.save.mockImplementation(async (_entity, updated) => updated);
      queryRunner.manager.find.mockResolvedValue([
        { ...currentEntity, installationRule: 'NONE', installationFee: '0.00' },
      ]);

      await service.updatePlanCatalogItem(
        tenantId,
        schemaName,
        'plan-1',
        { installationRule: 'NONE', installationFee: 95000 },
        'actor-1',
      );

      expect(queryRunner.manager.save).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({
          installationRule: 'NONE',
          installationFee: '0.00',
        }),
      );
    });

    it('updatePlanCatalogItem respeta installationFee enviado cuando la regla efectiva no es NONE', async () => {
      const currentEntity = {
        id: 'plan-3',
        tenantId,
        name: 'Plan 300',
        technology: 'GPON',
        installationRule: 'ALWAYS',
        downloadSpeedMbps: 300,
        uploadSpeedMbps: 150,
        basePrice: '109900.00',
        installationFee: '35000.00',
        validFrom: null,
        validTo: null,
        isActive: true,
        createdAt: new Date('2026-03-21T10:00:00Z'),
        updatedAt: new Date('2026-03-21T10:00:00Z'),
      };

      queryRunner.manager.findOne.mockResolvedValue(currentEntity);
      queryRunner.manager.save.mockImplementation(async (_entity, updated) => updated);
      queryRunner.manager.find.mockResolvedValue([
        { ...currentEntity, installationFee: '42000.00' },
      ]);

      await service.updatePlanCatalogItem(
        tenantId,
        schemaName,
        'plan-3',
        { installationFee: 42000 },
        'actor-1',
      );

      expect(queryRunner.manager.save).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({
          installationRule: 'ALWAYS',
          installationFee: '42000.00',
        }),
      );
    });
  });

  describe('getStatusSummary', () => {
    let query: jest.Mock;

    beforeEach(() => {
      // v1.2: tercera consulta (estado actual de cada empresa); sin filas por defecto.
      query = jest.fn().mockResolvedValue([]);
      (dataSource as unknown as { query: jest.Mock }).query = query;
      platformAuditServiceMock.countEntityLifecycleByMonth.mockReset().mockResolvedValue([]);
      platformAuditServiceMock.listEntityStatusEvents.mockReset().mockResolvedValue([]);
    });

    describe('v1.2 — periodo y activas al cierre', () => {
      const A = '00000000-0000-4000-8000-00000000000a';
      const B = '00000000-0000-4000-8000-00000000000b';
      const lifecycle = (months: string[]) =>
        months.map((month) => ({ month, created: 0, removed: 0 }));

      it('pide la serie y los eventos de estado con el periodo y el mismo instante', async () => {
        jest.useFakeTimers({ now: new Date('2026-11-22T11:26:47.480Z') });
        try {
          query
            .mockResolvedValueOnce([{ status: 'ACTIVE', count: '1', recent: '0' }])
            .mockResolvedValueOnce([]);

          const summary = await service.getStatusSummary(24);

          const now = new Date('2026-11-22T11:26:47.480Z');
          expect(summary.generatedAt).toBe(now.toISOString());
          expect(platformAuditServiceMock.countEntityLifecycleByMonth).toHaveBeenCalledWith(
            'Tenant',
            now,
            24,
          );
          expect(platformAuditServiceMock.listEntityStatusEvents).toHaveBeenCalledWith(
            'Tenant',
            expect.arrayContaining(['CREATE', 'UPDATE', 'DELETE', 'TENANT_PURGE_COMPLETED']),
            now,
            24,
          );
          // Estado actual de todas las empresas, en public.tenants y sin SQL de auditoría.
          expect(query).toHaveBeenCalledTimes(3);
          expect(query.mock.calls[2][0]).toMatch(
            /SELECT id, status, created_at\s+FROM public\.tenants/,
          );
          expect(
            query.mock.calls.some(([sql]) => String(sql).includes('platform_audit_logs')),
          ).toBe(false);
        } finally {
          jest.useRealTimers();
        }
      });

      it('sin periodo usa 12 meses', async () => {
        await service.getStatusSummary();

        expect(platformAuditServiceMock.countEntityLifecycleByMonth.mock.calls[0][2]).toBe(12);
        expect(platformAuditServiceMock.listEntityStatusEvents.mock.calls[0][3]).toBe(12);
      });

      it('cada punto lleva activeAtClose; el mes en curso es byStatus.ACTIVE y period es el último', async () => {
        query
          .mockResolvedValueOnce([
            { status: 'ACTIVE', count: '1', recent: '0' },
            { status: 'SUSPENDED', count: '1', recent: '0' },
          ])
          .mockResolvedValueOnce([])
          .mockResolvedValueOnce([
            { id: A, status: 'ACTIVE', created_at: new Date('2026-07-01T00:00:00.000Z') },
            { id: B, status: 'SUSPENDED', created_at: new Date('2026-07-01T00:00:00.000Z') },
          ]);
        platformAuditServiceMock.countEntityLifecycleByMonth.mockResolvedValue(
          lifecycle(['2026-08', '2026-09', '2026-10', '2026-11']),
        );
        platformAuditServiceMock.listEntityStatusEvents.mockResolvedValue([
          { entityId: A, action: 'UPDATE', status: 'ACTIVE', at: new Date('2026-07-02T00:00:00Z') },
          { entityId: B, action: 'UPDATE', status: 'ACTIVE', at: new Date('2026-07-02T00:00:00Z') },
          {
            entityId: B,
            action: 'UPDATE',
            status: 'SUSPENDED',
            at: new Date('2026-10-10T00:00:00Z'),
          },
        ]);

        const summary = await service.getStatusSummary(6);

        expect(summary.monthly.map((m) => m.activeAtClose)).toEqual([2, 2, 1, 1]);
        expect(summary.period).toEqual(summary.monthly[3]);
        expect(summary.period.activeAtClose).toBe(summary.byStatus.ACTIVE);
      });

      it('mes sin historia reconstruible → null, nunca 0', async () => {
        query
          .mockResolvedValueOnce([{ status: 'ACTIVE', count: '1', recent: '0' }])
          .mockResolvedValueOnce([])
          .mockResolvedValueOnce([
            { id: A, status: 'ACTIVE', created_at: new Date('2024-01-01T00:00:00.000Z') },
          ]);
        platformAuditServiceMock.countEntityLifecycleByMonth.mockResolvedValue(
          lifecycle(['2026-10', '2026-11']),
        );

        const summary = await service.getStatusSummary(6);

        expect(summary.monthly.map((m) => m.activeAtClose)).toEqual([null, 1]);
      });

      it('rechaza un periodo fuera de 6/12/24 sin consultar', async () => {
        await expect(service.getStatusSummary(13 as never)).rejects.toThrow(RangeError);
        expect(query).not.toHaveBeenCalled();
      });

      it('sin serie del módulo audit, period es el mes en curso del mismo instante con las activas de hoy', async () => {
        jest.useFakeTimers({ now: new Date('2026-12-01T04:59:59.000Z') });
        try {
          query
            .mockResolvedValueOnce([{ status: 'ACTIVE', count: '3', recent: '0' }])
            .mockResolvedValueOnce([]);

          const summary = await service.getStatusSummary();

          // 30-nov 23:59:59 en Bogotá.
          expect(summary.period).toEqual({
            month: '2026-11',
            created: 0,
            removed: 0,
            activeAtClose: 3,
          });
        } finally {
          jest.useRealTimers();
        }
      });
    });

    it('suma conteos por estado y rellena con 0 los estados sin empresas', async () => {
      query
        .mockResolvedValueOnce([
          { status: 'ACTIVE', count: '230', recent: '12' },
          { status: 'SUSPENDED', count: '2', recent: '1' },
          { status: 'PROVISIONING_FAILED', count: '1', recent: '1' },
        ])
        .mockResolvedValueOnce([
          {
            id: 'tenant-failed',
            name: 'Empresa A',
            status: TenantStatus.PROVISIONING_FAILED,
            updated_at: new Date('2026-11-20T10:00:00.000Z'),
          },
        ]);

      const summary = await service.getStatusSummary();

      expect(summary.total).toBe(233);
      expect(summary.updatedLast7Days).toBe(14);
      expect(summary.byStatus).toEqual({
        PROVISIONING: 0,
        ACTIVE: 230,
        SUSPENDED: 2,
        INACTIVE: 0,
        MARKED_FOR_DELETION: 0,
        PROVISIONING_FAILED: 1,
      });
      expect(summary.attention).toEqual([
        {
          id: 'tenant-failed',
          name: 'Empresa A',
          status: TenantStatus.PROVISIONING_FAILED,
          updatedAt: '2026-11-20T10:00:00.000Z',
        },
      ]);
      expect(Number.isNaN(Date.parse(summary.generatedAt))).toBe(false);
    });

    it('hace exactamente tres consultas: GROUP BY, atención con LIMIT 5 y estado actual (v1.2)', async () => {
      query.mockResolvedValueOnce([]).mockResolvedValueOnce([]);

      const summary = await service.getStatusSummary();

      expect(query).toHaveBeenCalledTimes(3);
      // v1.2: estado actual de cada empresa, anclado al mismo generatedAt.
      expect(query.mock.calls[2][1]).toEqual([summary.generatedAt]);
      // `recent` anclado al mismo generatedAt de JS, por parámetro.
      expect(query.mock.calls[0][1]).toEqual([summary.generatedAt]);
      expect(query.mock.calls[0][0]).toMatch(/GROUP BY status/);
      expect(query.mock.calls[0][0]).toMatch(
        /FILTER \(WHERE updated_at >= \$1::timestamptz - interval '7 days'\)/,
      );
      expect(query.mock.calls[1][0]).toMatch(/LIMIT 5/);
      expect(query.mock.calls[1][1]).toEqual([
        ['PROVISIONING_FAILED', 'SUSPENDED', 'MARKED_FOR_DELETION'],
      ]);
    });

    it('sin empresas devuelve total 0, todas las claves en 0 y atención vacía', async () => {
      query.mockResolvedValueOnce([]).mockResolvedValueOnce([]);

      const summary = await service.getStatusSummary();

      expect(summary.total).toBe(0);
      expect(summary.updatedLast7Days).toBe(0);
      expect(Object.values(summary.byStatus)).toEqual(Object.values(TenantStatus).map(() => 0));
      expect(summary.attention).toEqual([]);
    });

    it('v1.1: serie mensual numérica, period = último mes y alta más vieja en PROVISIONING', async () => {
      const months = Array.from({ length: 12 }, (_, i) => ({
        month: `2026-${String(i + 1).padStart(2, '0')}`,
        created: i === 11 ? 3 : 0,
        removed: i === 10 ? 1 : 0,
      }));
      query
        .mockResolvedValueOnce([
          {
            status: 'PROVISIONING',
            count: '2',
            recent: '2',
            oldest_created_at: new Date('2026-11-18T05:00:00.000Z'),
          },
          { status: 'ACTIVE', count: '5', recent: '0', oldest_created_at: new Date('2020-01-01') },
        ])
        .mockResolvedValueOnce([])
        // TCR H6: la consulta de empresas es coherente con el conteo (5 ACTIVE desde 2020 y 2 en
        // PROVISIONING desde el 18-nov). Sin eventos auditados, la historia no se conoce.
        .mockResolvedValueOnce([
          ...Array.from({ length: 5 }, (_, n) => ({
            id: `00000000-0000-4000-8000-00000000000${n}`,
            status: 'ACTIVE',
            created_at: new Date('2020-01-01T05:00:00.000Z'),
          })),
          ...Array.from({ length: 2 }, (_, n) => ({
            id: `00000000-0000-4000-8000-00000000001${n}`,
            status: 'PROVISIONING',
            created_at: new Date('2026-11-18T05:00:00.000Z'),
          })),
        ]);
      platformAuditServiceMock.countEntityLifecycleByMonth.mockResolvedValue(months);

      const summary = await service.getStatusSummary();

      expect(summary.monthly).toHaveLength(12);
      // v1.2: hay empresas sin eventos auditados al cierre de cada mes pasado: la historia no
      // se conoce (null), nunca 0. El mes en curso usa el conteo de hoy (5).
      expect(summary.monthly[0]).toEqual({
        month: '2026-01',
        created: 0,
        removed: 0,
        activeAtClose: null,
      });
      expect(summary.monthly[10]).toEqual({
        month: '2026-11',
        created: 0,
        removed: 1,
        activeAtClose: null,
      });
      expect(summary.period).toEqual({
        month: '2026-12',
        created: 3,
        removed: 0,
        activeAtClose: 5,
      });
      expect(summary.oldestProvisioningAt).toBe('2026-11-18T05:00:00.000Z');
    });

    it('C-D1: generatedAt es el mismo instante con el que se pide la serie mensual', async () => {
      jest.useFakeTimers({ now: new Date('2026-11-22T11:26:47.480Z') });
      try {
        query
          .mockResolvedValueOnce([
            { status: 'ACTIVE', count: '1', recent: '0', oldest_created_at: null },
          ])
          .mockResolvedValueOnce([]);
        platformAuditServiceMock.countEntityLifecycleByMonth.mockImplementationOnce(async () => {
          jest.advanceTimersByTime(5);
          return [];
        });

        const summary = await service.getStatusSummary();

        expect(summary.generatedAt).toBe('2026-11-22T11:26:47.480Z');
      } finally {
        jest.useRealTimers();
      }
    });

    it('v1.1: sin PROVISIONING oldestProvisioningAt es null; la serie se pide al módulo audit', async () => {
      query
        .mockResolvedValueOnce([
          { status: 'ACTIVE', count: '1', recent: '0', oldest_created_at: null },
        ])
        .mockResolvedValueOnce([]);

      const summary = await service.getStatusSummary();

      expect(summary.oldestProvisioningAt).toBeNull();
      expect(summary.period).toEqual({
        month: expect.stringMatching(/^\d{4}-\d{2}$/),
        created: 0,
        removed: 0,
        activeAtClose: 1,
      });
      expect(platformAuditServiceMock.countEntityLifecycleByMonth).toHaveBeenCalledWith(
        'Tenant',
        new Date(summary.generatedAt),
        12,
      );
      expect(query.mock.calls.some(([sql]) => String(sql).includes('platform_audit_logs'))).toBe(
        false,
      );
    });

    it('propaga el error de la base sin devolver un resumen parcial', async () => {
      query.mockRejectedValueOnce(new Error('connection lost'));

      await expect(service.getStatusSummary()).rejects.toThrow('connection lost');
    });
  });
});
