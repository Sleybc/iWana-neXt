/**
 * Escrituras de `public.tenants` contra PostgreSQL real: ninguna apaga «MFA obligatorio para todos»
 * como efecto lateral (HLD-MOD02-ARQUITECTURA DA-MOD02-03) ni revierte un estado cambiado a la vez.
 *
 * La carrera es determinista: el cambio rival se lanza justo después de la primera lectura del
 * servicio y se espera a que confirme o a que PostgreSQL lo declare en espera de la fila.
 *
 * Requiere PostgreSQL alcanzable:
 *   DB_NAME=test pnpm --filter @iwana/api exec jest --config jest.integration.config.js \
 *     --runTestsByPath src/modules/tenant/tenant-write-races.postgres.integration.spec.ts --runInBand
 *
 * SEGURIDAD: datos sintéticos, sin PII.
 */
import { randomUUID } from 'node:crypto';
import { DataSource, Repository } from 'typeorm';
import type Redis from 'ioredis';
import { dataSourceOptions, MediaUsage, Tenant } from '@iwana/db';
import { TenantStatus } from '@iwana/shared';
import { TenantMfaPolicyReadAdapter } from './ports/tenant-mfa-policy-read.adapter';
import { TenantService } from './tenant.service';

const describeWithDb =
  process.env['IWANA_DB_INTEGRATION_AVAILABLE'] === 'true' ? describe : describe.skip;

type RivalOutcome = 'committed' | 'waiting';

describeWithDb('Escrituras concurrentes de empresa (PostgreSQL real)', () => {
  const applicationName = `tenant-races-${randomUUID().slice(0, 8)}`;
  const actorId = randomUUID();
  let dataSource: DataSource;
  let service: TenantService;
  let policy: TenantMfaPolicyReadAdapter;
  let tenantId: string;
  const assetId = randomUUID();

  const redisValues = new Map<string, string>();
  const redis = {
    get: async (key: string) => redisValues.get(key) ?? null,
    set: async (key: string, value: string) => (redisValues.set(key, value), 'OK'),
    del: async (...keys: string[]) => keys.filter((key) => redisValues.delete(key)).length,
  };
  const audit = { log: jest.fn().mockResolvedValue(undefined) };
  const media = { findOne: jest.fn(), softDelete: jest.fn(), upload: jest.fn() };

  const row = async (): Promise<Tenant> =>
    dataSource.getRepository(Tenant).findOneByOrFail({ id: tenantId });
  const cached = (): Tenant => JSON.parse(redisValues.get(`tenant:id:${tenantId}`)!) as Tenant;
  const featuresOf = (tenant: Tenant): unknown => tenant.settings['features'];

  const activatePolicy = (): Promise<unknown> =>
    dataSource.query(
      `UPDATE public.tenants
          SET settings = jsonb_set(settings, '{features,mfa_required_all}', 'true') WHERE id = $1`,
      [tenantId],
    );
  const setStatus = (status: TenantStatus): Promise<unknown> =>
    dataSource.query('UPDATE public.tenants SET status = $2 WHERE id = $1', [tenantId, status]);

  /** Espera a que el rival confirme o a que PostgreSQL lo muestre esperando un bloqueo. */
  async function committedOrWaiting(rival: Promise<unknown>): Promise<RivalOutcome> {
    let settled = false;
    const mark = (): void => void (settled = true);
    rival.then(mark, mark);
    for (;;) {
      const blocked = (await dataSource.query(
        `SELECT 1 FROM pg_stat_activity WHERE application_name = $1 AND wait_event_type = 'Lock'`,
        [applicationName],
      )) as unknown[];
      if (settled) return 'committed';
      if (blocked.length > 0) return 'waiting';
    }
  }

  /** Lanza `rival` tras la primera lectura del servicio y devuelve cuando ambos terminan. */
  async function race(operation: () => Promise<unknown>, rival: () => Promise<unknown>) {
    const original = Repository.prototype.findOne;
    let started: Promise<unknown> | undefined;
    const spy = jest.spyOn(Repository.prototype, 'findOne').mockImplementation(async function (
      this: Repository<Tenant>,
      options,
    ) {
      const found = (await original.call(this, options)) as Tenant | null;
      if (!started) {
        started = rival();
        await committedOrWaiting(started);
      }
      return found;
    });
    try {
      const [result] = await Promise.allSettled([operation()]);
      await started;
      return result!;
    } finally {
      spy.mockRestore();
    }
  }

  beforeAll(async () => {
    dataSource = new DataSource({
      ...dataSourceOptions,
      entities: [Tenant],
      migrations: [],
      logging: false,
      applicationName,
      extra: { ...(dataSourceOptions.extra ?? {}), max: 6, min: 1 },
    } as typeof dataSourceOptions);
    await dataSource.initialize();
    const search = { enqueueTenantUpsert: jest.fn(), enqueueNavigationRebuild: jest.fn() };
    service = new TenantService(
      dataSource.getRepository(Tenant),
      dataSource,
      redis as unknown as Redis,
      audit as never,
      media as never,
      search as never,
      {} as never,
    );
    policy = new TenantMfaPolicyReadAdapter(dataSource.getRepository(Tenant));
  });

  beforeEach(async () => {
    jest.clearAllMocks();
    redisValues.clear();
    tenantId = randomUUID();
    const slug = `tenant-races-${tenantId.slice(0, 8)}`;
    await dataSource.query(
      `INSERT INTO public.tenants (id, name, slug, schema_name, status, contact_email, settings)
       VALUES ($1, 'Carreras sintético', $2, $3, 'ACTIVE', 'races@example.invalid', $4)`,
      [
        tenantId,
        slug,
        `tenant_${slug.replace(/-/g, '_')}`,
        JSON.stringify({
          timezone: 'America/Bogota',
          currency: 'COP',
          pqrOperatorCode: '0042',
          features: { billing: true, mfa_required_all: false },
        }),
      ],
    );
  });

  afterEach(async () => {
    await dataSource.query('DELETE FROM public.tenants WHERE id = $1', [tenantId]);
    await dataSource.query('DELETE FROM public.media_assets WHERE id = $1', [assetId]);
  });

  afterAll(async () => {
    if (dataSource?.isInitialized) await dataSource.destroy();
  });

  describe('la política activada a mitad de otra escritura sigue activa', () => {
    const principal = randomUUID();
    const writes: Array<[string, () => Promise<unknown>, Partial<Tenant>]> = [
      [
        'perfil',
        () => service.updateTenantSelfProfile(tenantId, { city: 'Cali' }, actorId),
        { city: 'Cali' },
      ],
      [
        'marca',
        () => service.updateTenantSelfBranding(tenantId, { brandingProductName: 'Marca' }, actorId),
        { brandingProductName: 'Marca' },
      ],
      [
        'administrador principal',
        () => service.setPrincipalAdminUserId(tenantId, principal, actorId),
        { principalAdminUserId: principal },
      ],
      ['PATCH de datos', () => service.update(tenantId, { name: 'Nuevo' }), { name: 'Nuevo' }],
      [
        'PATCH con settings',
        () => service.update(tenantId, { settings: { currency: 'USD' } }),
        { settings: expect.objectContaining({ currency: 'USD' }) },
      ],
      [
        'PATCH con estado y settings',
        () =>
          service.update(tenantId, {
            status: TenantStatus.SUSPENDED,
            settings: { currency: 'USD' },
          }),
        {
          status: TenantStatus.SUSPENDED,
          settings: expect.objectContaining({ currency: 'USD' }),
        },
      ],
      ['borrado', () => service.delete(tenantId), { status: TenantStatus.MARKED_FOR_DELETION }],
    ];

    it.each(writes)('%s', async (_name, write, expected) => {
      const result = await race(write, activatePolicy);

      expect(result.status).toBe('fulfilled');
      expect(await row()).toMatchObject(expected);
      expect(await policy.isMfaRequiredForAll(tenantId)).toBe(true);
    });

    it('logo: la subida no retiene la fila y la caché queda con la política', async () => {
      let outcome: RivalOutcome | undefined;
      media.upload.mockImplementation(async () => {
        outcome = await committedOrWaiting(activatePolicy());
        await dataSource.query(
          `INSERT INTO public.media_assets
             (id, tenant_schema, usage, theme_variant, original_filename, mime_type, ext, size_bytes, object_key)
           VALUES ($1, 'tenant_races', 'logo', 'light', 'logo.png', 'image/png', 'png', 1, $2)`,
          [assetId, `tenant-races/${assetId}.png`],
        );
        return { id: assetId, publicUrl: 'https://cdn.example.invalid/logo.png' };
      });

      await service.uploadTenantBrandingAsset(
        tenantId,
        { usage: MediaUsage.LOGO, themeVariant: 'light' },
        {} as Express.Multer.File,
        actorId,
      );

      expect(outcome).toBe('committed');
      expect(await row()).toMatchObject({ logoLightUrl: 'https://cdn.example.invalid/logo.png' });
      expect(await policy.isMfaRequiredForAll(tenantId)).toBe(true);
      expect(featuresOf(cached())).toEqual({ billing: true, mfa_required_all: true });
    });

    it('suspender: la caché queda con la política', async () => {
      await race(() => service.suspend(tenantId), activatePolicy);

      expect(await policy.isMfaRequiredForAll(tenantId)).toBe(true);
      expect(featuresOf(cached())).toEqual({ billing: true, mfa_required_all: true });
    });
  });

  it.each([
    [
      'plataforma primero',
      () => service.updateSettings(tenantId, { currency: 'USD' }, actorId),
      () =>
        service.updateTenantSelfSettings(
          tenantId,
          { features: { mfa_required_all: true } },
          actorId,
        ),
    ],
    [
      'empresa primero',
      () => service.updateTenantSelfSettings(tenantId, { currency: 'USD' }, actorId),
      () => service.updateSettings(tenantId, { features: { mfa_required_all: true } }, actorId),
    ],
  ])('dos cambios de settings simultáneos se conservan (%s)', async (_name, first, second) => {
    expect((await race(first, second)).status).toBe('fulfilled');

    expect((await row()).settings).toEqual({
      timezone: 'America/Bogota',
      currency: 'USD',
      pqrOperatorCode: '0042',
      features: { billing: true, mfa_required_all: true },
    });
    expect(await policy.isMfaRequiredForAll(tenantId)).toBe(true);
  });

  it.each([
    ['sin estado', {}],
    ['con cambio de estado', { status: TenantStatus.SUSPENDED }],
  ])('PATCH con settings parcial conserva lo guardado (%s)', async (_name, extra) => {
    await activatePolicy();

    const response = await service.update(tenantId, {
      ...extra,
      settings: { currency: 'USD', features: { billing: false } },
    });

    const expected = {
      timezone: 'America/Bogota',
      currency: 'USD',
      pqrOperatorCode: '0042',
      features: { billing: false, mfa_required_all: true },
    };
    expect((await row()).settings).toEqual(expected);
    expect(response.settings).toEqual(expected);
    expect(cached().settings).toEqual(expected);
    expect(await policy.isMfaRequiredForAll(tenantId)).toBe(true);
  });

  it.each([
    ['perfil', () => service.updateTenantSelfProfile(tenantId, { city: 'Cali' }, actorId)],
    [
      'marca',
      () => service.updateTenantSelfBranding(tenantId, { brandingProductName: 'Marca' }, actorId),
    ],
  ])('%s no revierte una suspensión simultánea', async (_name, write) => {
    await race(write, () => setStatus(TenantStatus.SUSPENDED));

    expect((await row()).status).toBe(TenantStatus.SUSPENDED);
  });

  it.each([
    ['suspender', () => service.suspend(tenantId)],
    ['PATCH con estado', () => service.update(tenantId, { status: TenantStatus.INACTIVE })],
  ])('%s: la respuesta y la caché llevan el updatedAt guardado', async (_name, write) => {
    const before = (await row()).updatedAt;

    const response = await write();

    const stored = (await row()).updatedAt;
    expect(stored.getTime()).toBeGreaterThan(before.getTime());
    expect(response.updatedAt).toEqual(stored);
    expect(new Date(cached().updatedAt as unknown as string)).toEqual(stored);
  });

  it('PATCH con estado cuyo estado cambió tras la lectura → 409 y no escribe nada', async () => {
    const result = await race(
      () => service.update(tenantId, { status: TenantStatus.INACTIVE, name: 'Otro' }),
      () => setStatus(TenantStatus.SUSPENDED),
    );

    expect(result).toMatchObject({
      status: 'rejected',
      reason: { response: { code: 'TENANT_STATUS_TRANSITION_NOT_ALLOWED' } },
    });
    expect(await row()).toMatchObject({
      status: TenantStatus.SUSPENDED,
      name: 'Carreras sintético',
    });
  });

  it('dos borrados simultáneos: un solo asiento DELETE y se conserva la primera fecha', async () => {
    let firstDeletion: Date | null = null;
    await race(
      () => service.delete(tenantId),
      () =>
        service.delete(tenantId).then(async () => {
          firstDeletion = (await row()).deletedAt;
        }),
    );

    expect((await row()).status).toBe(TenantStatus.MARKED_FOR_DELETION);
    expect((await row()).deletedAt).toEqual(firstDeletion);
    expect(audit.log).toHaveBeenCalledTimes(1);
  });
});
