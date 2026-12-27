/**
 * Escrituras de `public.tenants` contra PostgreSQL real: ninguna apaga «MFA obligatorio para todos»
 * como efecto lateral (HLD-MOD02-ARQUITECTURA DA-MOD02-03) ni revierte un estado cambiado a la vez.
 *
 * La carrera es determinista: el cambio rival se lanza justo después de la primera lectura del
 * servicio y se espera a que confirme o a que PostgreSQL lo declare en espera de la fila.
 * Las de caché usan un Redis en memoria con la semántica de `SET EX/NX` y reloj propio.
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
import { SECTION_CHANGED, TenantStatus } from '@iwana/shared';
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
  let slug: string;
  const assetId = randomUUID();

  const redisValues = new Map<string, { value: string; expiresAt: number }>();
  let redisNow = 0;
  /** Corre una vez, justo antes de la primera orden de escritura que llegue a la caché. */
  let beforeCacheWrite: (() => Promise<unknown>) | undefined;
  const runBeforeCacheWrite = async (): Promise<void> => {
    const hook = beforeCacheWrite;
    beforeCacheWrite = undefined;
    await hook?.();
  };
  const redis = {
    get: async (key: string) => {
      const entry = redisValues.get(key);
      return entry && entry.expiresAt > redisNow ? entry.value : null;
    },
    set: async (key: string, value: string, _ex: 'EX', ttl: number, nx?: 'NX') => {
      await runBeforeCacheWrite();
      // Una clave con valor vacío existe: `NX` también la respeta.
      if (nx && (await redis.get(key)) !== null) return null;
      redisValues.set(key, { value, expiresAt: redisNow + ttl });
      return 'OK';
    },
    multi: () => {
      const queued: Array<[string, string, 'EX', number]> = [];
      return {
        set(...command: [string, string, 'EX', number]) {
          queued.push(command);
          return this;
        },
        // Todas a la vez: ninguna otra orden puede colarse entre ellas.
        exec: async () => {
          await runBeforeCacheWrite();
          return queued.map(([key, value, , ttl]) => {
            redisValues.set(key, { value, expiresAt: redisNow + ttl });
            return [null, 'OK'];
          });
        },
      };
    },
    del: async (...keys: string[]) => {
      await runBeforeCacheWrite();
      return keys.filter((key) => redisValues.delete(key)).length;
    },
  };
  const audit = { log: jest.fn().mockResolvedValue(undefined) };
  const media = { findOne: jest.fn(), softDelete: jest.fn(), upload: jest.fn() };

  const row = async (): Promise<Tenant> =>
    dataSource.getRepository(Tenant).findOneByOrFail({ id: tenantId });
  /** Lo que ve la siguiente petición: la misma lectura que hace `TenantMiddleware`. */
  const nextRead = async (): Promise<Tenant> => (await service.findById(tenantId))!;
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
    beforeCacheWrite = undefined;
    tenantId = randomUUID();
    slug = `tenant-races-${tenantId.slice(0, 8)}`;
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
    // Caché caliente: una escritura que no invalide deja ver aquí el valor anterior.
    await service.findById(tenantId);
  });

  afterEach(async () => {
    await dataSource.query('DELETE FROM public.tenants WHERE id = $1', [tenantId]);
    await dataSource.query('DELETE FROM public.media_assets WHERE id = $1', [assetId]);
  });

  afterAll(async () => {
    if (dataSource?.isInitialized) await dataSource.destroy();
  });

  describe('edición simultánea de secciones (spec 2026-12-26 §15)', () => {
    const conflict = { status: 409, response: { code: SECTION_CHANGED } };
    const profile = (city: string) =>
      service.updateTenantSelfProfile(tenantId, { city, expected: { city: null } }, actorId);

    it('dos guardados simultáneos del mismo campo: uno gana y el otro 409 sin auditar', async () => {
      const results = await Promise.allSettled([profile('Cali'), profile('Tunja')]);

      expect(results.map((result) => result.status).sort()).toEqual(['fulfilled', 'rejected']);
      expect(results.find((result) => result.status === 'rejected')).toMatchObject({
        reason: conflict,
      });
      expect(audit.log).toHaveBeenCalledTimes(1);
    });

    it('un 409 no escribe ni audita y la relectura no sale de la caché vieja', async () => {
      await dataSource.query(`UPDATE public.tenants SET city = 'Pasto' WHERE id = $1`, [tenantId]);

      await expect(profile('Cali')).rejects.toMatchObject(conflict);

      expect((await row()).city).toBe('Pasto');
      expect(audit.log).not.toHaveBeenCalled();
      await expect(service.getTenantSelf(tenantId)).resolves.toMatchObject({ city: 'Pasto' });
    });

    it('cambiar otra sección de la misma fila no da 409', async () => {
      const loaded = await service.getTenantSelfSettings(tenantId);
      await profile('Cali');
      await service.updateTenantSelfBranding(tenantId, { brandingProductName: 'Marca' }, actorId);
      await service.updateTenantSelfSettings(
        tenantId,
        { features: { mfa_required_all: true } },
        actorId,
      );

      await expect(
        service.updateTenantSelfSettings(
          tenantId,
          { currency: 'USD', expected: { currency: loaded.currency } },
          actorId,
        ),
      ).resolves.toMatchObject({ currency: 'USD', features: { mfa_required_all: true } });
    });
  });

  describe('la política activada a mitad de otra escritura sigue activa', () => {
    const principal = randomUUID();
    const writes: Array<[string, () => Promise<unknown>, Partial<Tenant>]> = [
      [
        'perfil',
        () =>
          service.updateTenantSelfProfile(
            tenantId,
            { city: 'Cali', expected: { city: null } },
            actorId,
          ),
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

    it('logo: la subida no retiene la fila y la siguiente lectura lleva la política', async () => {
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
      expect(featuresOf(await nextRead())).toEqual({ billing: true, mfa_required_all: true });
    });

    it('suspender: la siguiente lectura lleva la política', async () => {
      await race(() => service.suspend(tenantId), activatePolicy);

      expect(await policy.isMfaRequiredForAll(tenantId)).toBe(true);
      expect(featuresOf(await nextRead())).toEqual({ billing: true, mfa_required_all: true });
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
      () =>
        service.updateTenantSelfSettings(
          tenantId,
          { currency: 'USD', expected: { currency: 'COP' } },
          actorId,
        ),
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
    expect((await nextRead()).settings).toEqual(expected);
    expect(await policy.isMfaRequiredForAll(tenantId)).toBe(true);
  });

  it.each([
    [
      'perfil',
      () =>
        service.updateTenantSelfProfile(
          tenantId,
          { city: 'Cali', expected: { city: null } },
          actorId,
        ),
    ],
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
  ])(
    '%s: la respuesta y la siguiente lectura llevan el updatedAt guardado',
    async (_name, write) => {
      const before = (await row()).updatedAt;

      const response = await write();

      const stored = (await row()).updatedAt;
      expect(stored.getTime()).toBeGreaterThan(before.getTime());
      expect(response.updatedAt).toEqual(stored);
      expect(new Date((await nextRead()).updatedAt)).toEqual(stored);
    },
  );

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

  describe('la caché no repone la empresa activa tras suspenderla o borrarla', () => {
    const rivals: Array<[string, () => Promise<unknown>, TenantStatus]> = [
      ['suspender', () => service.suspend(tenantId), TenantStatus.SUSPENDED],
      ['borrar', () => service.delete(tenantId), TenantStatus.MARKED_FOR_DELETION],
    ];

    /** Las dos claves de la caché, tal como las usa `TenantMiddleware`. */
    const nextStatuses = async (): Promise<unknown[]> => [
      (await service.findById(tenantId))?.status,
      (await service.findBySlug(slug))?.status,
    ];

    it.each(rivals)('otra escritura que confirmó antes de %s', async (_name, rival, status) => {
      beforeCacheWrite = rival;

      await service.updateTenantSelfProfile(
        tenantId,
        { city: 'Cali', expected: { city: null } },
        actorId,
      );

      expect(await row()).toMatchObject({ status, city: 'Cali' });
      expect(await nextStatuses()).toEqual([status, status]);
    });

    it.each(rivals)('una lectura por id que empezó antes de %s', async (_name, rival, status) => {
      redisValues.clear();

      await race(() => service.findById(tenantId), rival);

      expect(await nextStatuses()).toEqual([status, status]);
    });

    it.each(rivals)('una lectura por slug que empezó antes de %s', async (_name, rival, status) => {
      redisValues.clear();

      await race(() => service.findBySlug(slug), rival);

      expect(await nextStatuses()).toEqual([status, status]);
    });

    it('caducada la marca de la invalidación, la lectura vuelve a guardarse', async () => {
      await service.suspend(tenantId);
      await service.findById(tenantId);
      expect(await redis.get(`tenant:id:${tenantId}`)).toBe('');

      redisNow += 60;
      await service.findById(tenantId);

      for (const key of [`tenant:id:${tenantId}`, `tenant:slug:${slug}`]) {
        expect(JSON.parse((await redis.get(key))!)).toMatchObject({
          status: TenantStatus.SUSPENDED,
        });
      }
    });
  });

  it('fila retenida por otra conexión: 409 para reintentar, sin escribir ni esperar sin límite', async () => {
    const holder = dataSource.createQueryRunner();
    await holder.startTransaction();
    await holder.query('SELECT 1 FROM public.tenants WHERE id = $1 FOR UPDATE', [tenantId]);
    let released: Promise<void> | undefined;
    const release = (): Promise<void> => (released ??= holder.rollbackTransaction());
    // Red de seguridad: sin tope de espera, soltar la fila deja que la escritura termine.
    const safety = setTimeout(() => void release(), 10_000);
    try {
      await expect(
        service.updateTenantSelfProfile(
          tenantId,
          { city: 'Cali', expected: { city: null } },
          actorId,
        ),
      ).rejects.toMatchObject({
        status: 409,
        response: { code: 'TENANT_UPDATE_IN_PROGRESS', message: expect.any(String) },
      });
    } finally {
      clearTimeout(safety);
      await release();
      await holder.release();
    }

    expect((await row()).city).toBeNull();
    // El tope es de la transacción: la conexión vuelve al pool sin él.
    await service.updateTenantSelfProfile(
      tenantId,
      { city: 'Cali', expected: { city: null } },
      actorId,
    );
    expect((await row()).city).toBe('Cali');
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
