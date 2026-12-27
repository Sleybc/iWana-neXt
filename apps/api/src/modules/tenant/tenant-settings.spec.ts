import { EventEmitter2 } from '@nestjs/event-emitter';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { BadRequestException, NotFoundException } from '@nestjs/common';
import { getRepositoryToken } from '@nestjs/typeorm';
import { Test, TestingModule } from '@nestjs/testing';
import { Tenant } from '@iwana/db';
import { DataSource, Repository } from 'typeorm';
import { AuditService } from '../audit/audit.service';
import { MediaService } from '../media/media.service';
import { REDIS_CLIENT } from '../redis/redis.module';
import { SearchQueueService } from '../search/search-queue.service';
import { PlatformAuditService } from '../audit/platform-audit.service';
import { TenantService } from './tenant.service';
import { UpdateTenantSelfSettingsDto } from './dto/tenant-self-update.dto';
import { TENANT_PQR_OPERATOR_CODE_SET_EVENT } from './events/tenant-settings.events';

function buildTenant(overrides: Partial<Tenant> = {}): Tenant {
  return {
    id: '9f6e39ec-d756-4447-ad8f-bf6b768feefe',
    name: 'ISP Test',
    slug: 'isp-test',
    schemaName: 'tenant_isp_test',
    status: 'ACTIVE' as never,
    settings: {},
    contactEmail: 'ops@example.test',
    adminEmail: null,
    principalAdminUserId: null,
    maxSubscribers: 100,
    // Campos de empresa (todos null por defecto)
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
    // Branding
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
    createdAt: new Date('2026-03-01T00:00:00.000Z'),
    updatedAt: new Date('2026-03-01T00:00:00.000Z'),
    deletedAt: null,
    ...overrides,
  };
}

describe('Tenant settings', () => {
  let service: TenantService;
  let repo: jest.Mocked<Repository<Tenant>>;
  let eventEmitter: { emitAsync: jest.Mock };

  const redisMock = {
    get: jest.fn().mockResolvedValue(null),
    set: jest.fn().mockResolvedValue('OK'),
    del: jest.fn().mockResolvedValue(1),
    multi: () => ({ set: jest.fn().mockReturnThis(), exec: async () => [] }),
  };

  const auditServiceMock = {
    log: jest.fn(),
  };

  const mediaServiceMock = {
    findOne: jest.fn(),
    softDelete: jest.fn(),
    upload: jest.fn(),
  };

  const searchQueueServiceMock = {
    enqueueTenantUpsert: jest.fn(),
    enqueueNavigationRebuild: jest.fn(),
  };

  beforeEach(async () => {
    const mockRepo = {
      findOne: jest.fn(),
      findAndCount: jest.fn(),
      create: jest.fn(),
      save: jest.fn(),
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
          useValue: {
            transaction: async (run: (manager: unknown) => Promise<unknown>) =>
              run({ getRepository: () => mockRepo, query: jest.fn() }),
          },
        },
        { provide: REDIS_CLIENT, useValue: redisMock },
        { provide: AuditService, useValue: auditServiceMock },
        { provide: MediaService, useValue: mediaServiceMock },
        { provide: SearchQueueService, useValue: searchQueueServiceMock },
        { provide: PlatformAuditService, useValue: { countEntityLifecycleByMonth: jest.fn() } },
      ],
    }).compile();

    service = module.get<TenantService>(TenantService);
    repo = module.get(getRepositoryToken(Tenant));
    eventEmitter = module.get(EventEmitter2);
    jest.clearAllMocks();
  });

  it('getSettings retorna defaults cuando JSONB está vacío', async () => {
    repo.findOne.mockResolvedValue(buildTenant({ settings: {}, maxSubscribers: 0 }));

    const data = await service.getSettings('9f6e39ec-d756-4447-ad8f-bf6b768feefe');

    expect(data.timezone).toBe('America/Bogota');
    expect(data.currency).toBe('COP');
    expect(data.features.billing).toBe(false);
    expect(data.fiberInstallationThresholdMeters).toBe(50);
  });

  it('getTenantSelfSettings retorna fiberInstallationThresholdMeters=50 cuando no existe en settings', async () => {
    repo.findOne.mockResolvedValue(buildTenant({ settings: {} }));

    const data = await service.getTenantSelfSettings('9f6e39ec-d756-4447-ad8f-bf6b768feefe');

    expect(data.fiberInstallationThresholdMeters).toBe(50);
  });

  it('getSettings retorna valores mergeados cuando JSONB tiene datos parciales', async () => {
    repo.findOne.mockResolvedValue(
      buildTenant({ settings: { timezone: 'America/Lima', features: { billing: true } } }),
    );

    const data = await service.getSettings('9f6e39ec-d756-4447-ad8f-bf6b768feefe');

    expect(data.timezone).toBe('America/Lima');
    expect(data.currency).toBe('COP');
    expect(data.features.billing).toBe(true);
    expect(data.features.mfa_required_all).toBe(false);
  });

  it('updateSettings actualiza solo campos enviados', async () => {
    const tenant = buildTenant({
      settings: { timezone: 'America/Bogota', currency: 'COP', features: { billing: false } },
      maxSubscribers: 100,
    });
    repo.findOne.mockResolvedValue(tenant);
    repo.save.mockImplementation(async (entity) => entity as Tenant);

    const data = await service.updateSettings(tenant.id, {
      currency: 'USD',
      features: { billing: true },
    });

    expect(data.currency).toBe('USD');
    expect(data.timezone).toBe('America/Bogota');
    expect(data.features.billing).toBe(true);
  });

  it('updateSettings persiste fiberInstallationThresholdMeters cuando viene en dto', async () => {
    const tenant = buildTenant({
      settings: { timezone: 'America/Bogota', fiberInstallationThresholdMeters: 80 },
    });
    repo.findOne.mockResolvedValue(tenant);
    repo.save.mockImplementation(async (entity) => entity as Tenant);

    const data = await service.updateSettings(tenant.id, {
      fiberInstallationThresholdMeters: 120,
    });

    expect(data.fiberInstallationThresholdMeters).toBe(120);
    expect((tenant.settings as Record<string, unknown>)['fiberInstallationThresholdMeters']).toBe(
      120,
    );
  });

  it('updateSettings registra auditoría con oldValue/newValue', async () => {
    const tenant = buildTenant({ settings: {} });
    repo.findOne.mockResolvedValue(tenant);
    repo.save.mockImplementation(async (entity) => entity as Tenant);

    await service.updateSettings(tenant.id, { country: 'MX' }, 'actor-1');

    expect(auditServiceMock.log).toHaveBeenCalledWith(
      expect.objectContaining({
        entityType: 'TenantSettings',
        oldValue: expect.any(Object),
        newValue: expect.any(Object),
      }),
    );
  });

  it('getSettings retorna 404 si tenant no existe', async () => {
    repo.findOne.mockResolvedValue(null);

    await expect(service.getSettings('missing')).rejects.toThrow(NotFoundException);
  });

  it('updateSettings valida timezone IANA', async () => {
    const tenant = buildTenant({ settings: {} });
    repo.findOne.mockResolvedValue(tenant);

    await expect(service.updateSettings(tenant.id, { timezone: 'zona-invalida' })).rejects.toThrow(
      BadRequestException,
    );
  });

  it('updateTenantSelfSettings solo modifica campos tenant-managed', async () => {
    const tenant = buildTenant({
      settings: {
        timezone: 'America/Bogota',
        currency: 'COP',
        language: 'es-CO',
        country: 'CO',
        features: { billing: true, mfa_required_all: false },
      },
      maxSubscribers: 100,
    });
    repo.findOne.mockResolvedValue(tenant);
    repo.save.mockImplementation(async (entity) => entity as Tenant);

    const data = await service.updateTenantSelfSettings(tenant.id, {
      timezone: 'America/Guayaquil',
      features: { mfa_required_all: true },
      expected: { timezone: 'America/Bogota' },
    });

    expect(data.timezone).toBe('America/Guayaquil');
    expect(data.features.mfa_required_all).toBe(true);
    expect(data.features.billing).toBe(true);
    expect(tenant.maxSubscribers).toBe(100);
    expect(auditServiceMock.log).toHaveBeenCalledWith(
      expect.objectContaining({ entityType: 'TenantSettings' }),
    );
  });

  it('updateTenantSelfProfile actualiza solo campos permitidos y audita el cambio', async () => {
    const tenant = buildTenant({
      contactEmail: 'ops@example.test',
      legalName: 'ISP Test SAS',
      city: 'Bogotá',
      department: 'Cundinamarca',
      phone: '+573001112233',
      website: 'https://isp.example.test',
    });
    repo.findOne.mockResolvedValue(tenant);
    repo.save.mockImplementation(async (entity) => entity as Tenant);

    const data = await service.updateTenantSelfProfile(
      tenant.id,
      {
        contactEmail: 'nuevo@example.test',
        legalName: 'ISP Renovado SAS',
        city: 'Medellín',
        phone: '+573009998877',
        expected: {
          contactEmail: 'ops@example.test',
          legalName: 'ISP Test SAS',
          city: 'Bogotá',
          phone: '+573001112233',
        },
      },
      'actor-1',
    );

    expect(data.contactEmail).toBe('nuevo@example.test');
    expect(data.legalName).toBe('ISP Renovado SAS');
    expect(data.city).toBe('Medellín');
    expect(data.phone).toBe('+573009998877');
    expect(data.slug).toBe('isp-test');
    expect(auditServiceMock.log).toHaveBeenCalledWith(
      expect.objectContaining({ entityType: 'TenantProfile', userId: 'actor-1' }),
    );
  });

  it('updateTenantSelfBranding asigna URL externa y limpia assetId previo del slot', async () => {
    const tenant = buildTenant({
      logoLightUrl: 'https://cdn.example.test/logo-viejo.png',
      logoLightAssetId: '11111111-1111-4111-8111-111111111111',
    });
    repo.findOne.mockResolvedValue(tenant);
    repo.save.mockImplementation(async (entity) => entity as Tenant);

    const data = await service.updateTenantSelfBranding(
      tenant.id,
      {
        logoLightUrl: 'https://cdn.example.test/logo-nuevo.png',
      },
      'actor-1',
    );

    expect(data.logoLightUrl).toBe('https://cdn.example.test/logo-nuevo.png');
    expect(data.logoLightAssetId).toBeNull();
    expect(mediaServiceMock.softDelete).toHaveBeenCalledWith(
      '11111111-1111-4111-8111-111111111111',
      tenant.schemaName,
    );
    expect(auditServiceMock.log).toHaveBeenCalledWith(
      expect.objectContaining({ entityType: 'TenantBranding', userId: 'actor-1' }),
    );
  });

  it('updateTenantSelfBranding asigna assetId válido y persiste su URL pública', async () => {
    const tenant = buildTenant();
    repo.findOne.mockResolvedValue(tenant);
    repo.save.mockImplementation(async (entity) => entity as Tenant);
    mediaServiceMock.findOne.mockResolvedValue({
      id: '22222222-2222-4222-8222-222222222222',
      usage: 'logo',
      themeVariant: 'light',
      mimeType: 'image/png',
      sizeBytes: 1234,
      publicUrl: 'https://media.example.test/logo-light.png',
      createdAt: new Date('2026-04-30T00:00:00.000Z'),
    });

    const data = await service.updateTenantSelfBranding(
      tenant.id,
      {
        logoLightAssetId: '22222222-2222-4222-8222-222222222222',
      },
      'actor-2',
    );

    expect(data.logoLightAssetId).toBe('22222222-2222-4222-8222-222222222222');
    expect(data.logoLightUrl).toBe('https://media.example.test/logo-light.png');
    expect(mediaServiceMock.findOne).toHaveBeenCalledWith(
      '22222222-2222-4222-8222-222222222222',
      tenant.schemaName,
    );
  });

  describe('IO del CUN (spec 2026-11-29 §3.1.4)', () => {
    const actorId = '3a1c5f0e-6b0a-4b8e-9d55-0d1f3a7c2b11';

    it('guarda el IO, lo audita con su autor y emite el evento para componer los CUN pendientes', async () => {
      const tenant = buildTenant({ settings: {} });
      repo.findOne.mockResolvedValue(tenant);
      repo.save.mockImplementation(async (entity) => entity as Tenant);

      const result = await service.updateTenantSelfSettings(
        tenant.id,
        { pqrOperatorCode: '0042', expected: { pqrOperatorCode: null } },
        actorId,
      );

      expect(result.pqrOperatorCode).toBe('0042');
      expect(tenant.settings).toEqual(expect.objectContaining({ pqrOperatorCode: '0042' }));
      expect(auditServiceMock.log).toHaveBeenCalledWith(
        expect.objectContaining({
          entityType: 'TenantSettings',
          userId: actorId,
          oldValue: expect.objectContaining({ pqrOperatorCode: null }),
          newValue: expect.objectContaining({ pqrOperatorCode: '0042' }),
        }),
      );
      expect(eventEmitter.emitAsync).toHaveBeenCalledWith(TENANT_PQR_OPERATOR_CODE_SET_EVENT, {
        tenantId: tenant.id,
        schemaName: tenant.schemaName,
      });
    });

    it('no emite el evento si la actualización no toca el IO', async () => {
      const tenant = buildTenant({ settings: {} });
      repo.findOne.mockResolvedValue(tenant);
      repo.save.mockImplementation(async (entity) => entity as Tenant);

      await service.updateTenantSelfSettings(
        tenant.id,
        { currency: 'USD', expected: { currency: 'COP' } },
        actorId,
      );

      expect(eventEmitter.emitAsync).not.toHaveBeenCalled();
    });

    it('un fallo al componer los CUN pendientes no revierte el IO guardado', async () => {
      const tenant = buildTenant({ settings: {} });
      repo.findOne.mockResolvedValue(tenant);
      repo.save.mockImplementation(async (entity) => entity as Tenant);
      eventEmitter.emitAsync.mockRejectedValueOnce(new Error('fallo del oyente'));

      const result = await service.updateTenantSelfSettings(
        tenant.id,
        { pqrOperatorCode: '0042', expected: { pqrOperatorCode: null } },
        actorId,
      );

      expect(result.pqrOperatorCode).toBe('0042');
    });

    it('devuelve null si la empresa no ha configurado el IO', async () => {
      repo.findOne.mockResolvedValue(buildTenant({ settings: {} }));

      const data = await service.getTenantSelfSettings('9f6e39ec-d756-4447-ad8f-bf6b768feefe');

      expect(data.pqrOperatorCode).toBeNull();
    });

    it('el DTO rechaza un IO que no tenga 4 dígitos', async () => {
      const errors = await validate(
        plainToInstance(UpdateTenantSelfSettingsDto, { pqrOperatorCode: '123' }),
      );
      expect(errors[0]?.constraints).toEqual(
        expect.objectContaining({ matches: 'El código de operador del CUN son 4 dígitos.' }),
      );
      expect(
        await validate(plainToInstance(UpdateTenantSelfSettingsDto, { pqrOperatorCode: ' 0042 ' })),
      ).toEqual([]);
    });
  });
});
