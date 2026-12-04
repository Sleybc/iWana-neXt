/**
 * Importación masiva con estado, roles de empresa y despacho contra PostgreSQL real
 * (spec 2026-11-28-mod04-importacion-usuarios-estado-roles-despacho §5, plan Tarea 6).
 *
 * Ejercita `UsersService.executeBulkCreateJob` con el `AccessControlService` real: el alta
 * inactiva, la asignación en `user_access_profiles` (índice único parcial por fila activa)
 * y las dos auditorías solo se ven con la base; con mocks no.
 *
 * Fuera de alcance: la cola BullMQ (el job se invoca directo, como lo hace el worker), la
 * cola de búsqueda y el correo, que son dobles. Redis es un doble en memoria: aquí solo
 * guarda la idempotencia por fila y el resultado del lote.
 *
 * SEGURIDAD: correos sintéticos de dominio `.test` y claves de laboratorio; ninguna
 * contraseña temporal se imprime ni se compara por valor.
 */
import { randomUUID } from 'node:crypto';
import { ConfigService } from '@nestjs/config';
import * as bcrypt from 'bcryptjs';
import { DataSource } from 'typeorm';
import { dataSourceOptions, runInTenantSchema, TenantContext } from '@iwana/db';
import {
  UserRole,
  UserStatus,
  type UsersBulkCreateJobPayload,
  type UsersBulkCreateSucceededItem,
} from '@iwana/shared';
import type { Redis } from 'ioredis';
import { hashEmail } from '../../common/crypto/hash-email.util';
import { AccessControlService } from '../access-control/access-control.service';
import { CreateAccessProfileDto } from '../access-control/dto/access-control.dto';
import { AccessEscalationService } from '../access-control/services/access-escalation.service';
import { AccessGovernanceService } from '../access-control/services/access-governance.service';
import { EffectivePermissionsService } from '../access-control/services/effective-permissions.service';
import { AuditService } from '../audit/audit.service';
import { PlatformAuditService } from '../audit/platform-audit.service';
import { UsersService } from './users.service';
import {
  applyTenantMigrationsInOrder,
  createTenantDataSource,
} from '../../../../../packages/database/src/migrations/tenant/runner';
import { ephemeralSchemaName } from '../../../../../packages/database/test/ephemeral-schema';

const describeWithDb =
  process.env['IWANA_DB_INTEGRATION_AVAILABLE'] === 'true' ? describe : describe.skip;

const PII_KEY = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
const ENC_KEY = 'fedcba9876543210fedcba9876543210fedcba9876543210fedcba9876543210';

/** Doble en memoria de las órdenes de Redis que usan la idempotencia y el resultado del lote. */
class MemoryRedis {
  private readonly values = new Map<string, string>();
  async get(key: string): Promise<string | null> {
    return this.values.get(key) ?? null;
  }
  async set(key: string, value: string, ...options: unknown[]): Promise<'OK' | null> {
    if (options.includes('NX') && this.values.has(key)) return null;
    this.values.set(key, value);
    return 'OK';
  }
  async del(...keys: string[]): Promise<number> {
    return keys.filter((key) => this.values.delete(key)).length;
  }
}

type BulkResultStore = {
  summary: { total: number; succeeded: number; failed: number };
  succeeded: UsersBulkCreateSucceededItem[];
  failed: Array<{ rowIndex: number; email: string; reason: string }>;
};

describeWithDb('Importación masiva con estado y roles de empresa (PostgreSQL real)', () => {
  // hashEmail lee la clave del proceso, no de ConfigService.
  const previousHashKey = process.env['PII_HASH_KEY'];
  let dataSource: DataSource;
  let usersService: UsersService;
  let accessControl: AccessControlService;
  let adminId: string;
  const redis = new MemoryRedis();
  const tenantId = randomUUID();
  const schemaName = ephemeralSchemaName('tenant_bulkimp_');
  const tenantSlug = `bulk-import-${tenantId.slice(0, 8)}`;
  const context = { tenantId, schemaName, tenantSlug };

  const config = {
    get: (key: string, fallback?: unknown) =>
      ({ PII_HASH_KEY: PII_KEY, MFA_ENCRYPTION_KEY: ENC_KEY, PII_ENCRYPTION_KEY: ENC_KEY })[key] ??
      fallback,
    getOrThrow: (key: string) => (key === 'PII_HASH_KEY' ? PII_KEY : ENC_KEY),
  } as unknown as ConfigService;
  const platformAudit = {
    log: jest.fn().mockResolvedValue(undefined),
    logWithin: jest.fn().mockResolvedValue(undefined),
  } as unknown as PlatformAuditService;

  /** Consulta dentro del schema del tenant, con `SET LOCAL search_path`. */
  const sql = <T = Record<string, unknown>>(text: string, params: unknown[] = []): Promise<T[]> =>
    runInTenantSchema(dataSource, schemaName, async (qr) => (await qr.query(text, params)) as T[]);

  /**
   * La migración 092 exige un tenant canónico en public.tenants. El schema lo crea la cadena
   * de migraciones, con constraints, índices parciales y triggers reales.
   */
  async function provisionTenant(): Promise<void> {
    await dataSource.query(
      `INSERT INTO public.tenants (id, name, slug, schema_name, status, contact_email)
       VALUES ($1, $2, $3, $4, 'ACTIVE', $5)`,
      [tenantId, 'Importación masiva sintético', tenantSlug, schemaName, 'bulk@example.invalid'],
    );
    await dataSource.query(`CREATE SCHEMA "${schemaName}"`);
    const tenantDataSource = createTenantDataSource(dataSource, schemaName, tenantSlug);
    await tenantDataSource.initialize();
    try {
      await applyTenantMigrationsInOrder(tenantDataSource);
    } finally {
      await tenantDataSource.destroy();
    }
  }

  /** ADMIN que importa: actor del alta y de la asignación de roles. */
  async function seedAdmin(): Promise<string> {
    const id = randomUUID();
    const email = `admin-${id}@example.invalid`;
    const row: Record<string, unknown> = {
      id,
      email,
      email_hmac: hashEmail(email, Buffer.from(PII_KEY, 'hex')),
      password_hash: await bcrypt.hash('Laboratorio123!', 4),
      role: UserRole.ADMIN,
      status: UserStatus.ACTIVE,
      tenant_id: tenantId,
      mfa_enabled: false,
      mfa_required: false,
      is_operational_resource: false,
      password_reset_required: false,
      failed_login_attempts: 0,
      email_verified: true,
    };
    const names = Object.keys(row);
    await sql(
      `INSERT INTO users (${names.join(', ')}) VALUES (${names.map((_, n) => `$${n + 1}`).join(', ')})`,
      Object.values(row),
    );
    return id;
  }

  async function crearPerfilActivo(name: string, baseRoleConstraint: UserRole) {
    const dto = Object.assign(new CreateAccessProfileDto(), {
      name,
      baseRoleConstraint,
      permissionKeys: [],
    });
    return TenantContext.run(context, () =>
      accessControl.createProfile(dto, { userId: adminId, ipAddress: '10.0.0.1' }),
    );
  }

  /** Resultado guardado del lote; se lee con el mismo método del servicio, sin reclamarlo. */
  const leerResultado = (jobId: string): Promise<BulkResultStore | null> =>
    (
      usersService as unknown as {
        readBulkResultStore: (tenant: string, job: string) => Promise<BulkResultStore | null>;
      }
    ).readBulkResultStore(tenantId, jobId);

  const lote = (
    idempotencyKey: string,
    users: UsersBulkCreateJobPayload['users'],
  ): UsersBulkCreateJobPayload => ({
    tenantId,
    schemaName,
    tenantSlug,
    actorUserId: adminId,
    ipAddress: '10.0.0.1',
    idempotencyKey,
    users,
  });

  beforeAll(async () => {
    process.env['PII_HASH_KEY'] = PII_KEY;
    dataSource = new DataSource({
      ...dataSourceOptions,
      migrations: [],
      logging: false,
    });
    await dataSource.initialize();
    await provisionTenant();

    const audit = new AuditService(dataSource, platformAudit);
    const effectivePermissions = new EffectivePermissionsService(
      dataSource,
      redis as unknown as Redis,
    );
    accessControl = new AccessControlService(
      dataSource,
      audit,
      new AccessGovernanceService(),
      effectivePermissions,
      new AccessEscalationService(effectivePermissions),
    );
    // El job valida su contexto contra el registro del tenant: el doble responde solo por este.
    const tenants = {
      findById: async (id: string) =>
        id === tenantId ? { id: tenantId, schemaName, slug: tenantSlug } : null,
      getPrincipalAdminUserId: async () => null,
    } as never;
    const search = { enqueueUserUpsert: async () => undefined } as never;
    const mailer = { sendMail: async () => undefined } as never;
    // La cola no se usa: el job se invoca directo, como lo hace el worker.
    const queue = {} as never;
    usersService = new UsersService(
      dataSource,
      audit,
      { log: async () => undefined, logWithin: async () => undefined } as never,
      tenants,
      search,
      effectivePermissions,
      mailer,
      config,
      redis as unknown as Redis,
      queue,
      accessControl,
    );
    adminId = await seedAdmin();
  }, 180_000);

  afterAll(async () => {
    if (previousHashKey === undefined) delete process.env['PII_HASH_KEY'];
    else process.env['PII_HASH_KEY'] = previousHashKey;
    if (!dataSource?.isInitialized) return;
    try {
      await dataSource.query(`DROP SCHEMA IF EXISTS "${schemaName}" CASCADE`);
      await dataSource.query('DELETE FROM public.tenants WHERE id = $1', [tenantId]);
    } finally {
      await dataSource.destroy();
    }
  });

  it('un lote deja una cuenta inactiva con su rol de empresa y otra pendiente sin roles', async () => {
    const perfil = await crearPerfilActivo('Técnico importación', UserRole.TECHNICIAN);

    await usersService.executeBulkCreateJob(
      lote('lote-integracion', [
        {
          email: 'inactivo@b.test',
          role: UserRole.TECHNICIAN,
          status: 'INACTIVE',
          accessProfileIds: [perfil.id],
          isOperationalResource: false,
        },
        { email: 'pendiente@b.test', role: UserRole.ACCOUNTANT },
      ]),
      'job-integracion',
    );

    const [inactivo] = await sql<{ id: string; status: string; is_operational_resource: boolean }>(
      `SELECT id, status, is_operational_resource FROM users WHERE email = $1`,
      ['inactivo@b.test'],
    );
    expect(inactivo).toMatchObject({ status: 'INACTIVE', is_operational_resource: false });

    // RF-ACC-26: la plantilla estándar de la categoría nace con el usuario y el rol de empresa
    // del lote se suma a ella.
    const asignaciones = await sql(
      `SELECT a.profile_id, p.standard_template_role AS plantilla
         FROM user_access_profiles a JOIN access_profiles p ON p.id = a.profile_id
        WHERE a.user_id = $1 AND a.is_active
        ORDER BY p.standard_template_role NULLS LAST`,
      [inactivo!.id],
    );
    expect(asignaciones).toEqual([
      { profile_id: expect.any(String), plantilla: UserRole.TECHNICIAN },
      { profile_id: perfil.id, plantilla: null },
    ]);

    const [pendiente] = await sql<{ id: string; status: string }>(
      `SELECT id, status FROM users WHERE email = $1`,
      ['pendiente@b.test'],
    );
    expect(pendiente).toMatchObject({ status: 'PENDING_VERIFICATION' });
    // Sin roles de empresa en el lote: solo su plantilla estándar (RF-ACC-26).
    expect(
      await sql(
        `SELECT a.profile_id, p.standard_template_role AS plantilla
         FROM user_access_profiles a JOIN access_profiles p ON p.id = a.profile_id
        WHERE a.user_id = $1 AND a.is_active
        ORDER BY p.standard_template_role NULLS LAST`,
        [pendiente!.id],
      ),
    ).toEqual([{ profile_id: expect.any(String), plantilla: UserRole.ACCOUNTANT }]);

    // Las dos auditorías del alta inactiva, ambas a nombre de quien importa.
    const auditorias = await sql<{
      action: string;
      entity_type: string;
      user_id: string | null;
      new_value: Record<string, unknown> | null;
    }>(
      `SELECT action, entity_type, user_id, new_value FROM audit_logs
        WHERE entity_id = $1 ORDER BY created_at`,
      [inactivo!.id],
    );
    expect(auditorias).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          action: 'CREATE',
          entity_type: 'User',
          user_id: adminId,
          new_value: expect.objectContaining({ status: 'INACTIVE', isOperationalResource: false }),
        }),
        expect.objectContaining({
          action: 'UPDATE',
          entity_type: 'user_access_profiles',
          user_id: adminId,
          new_value: expect.objectContaining({ profileIds: expect.arrayContaining([perfil.id]) }),
        }),
      ]),
    );

    // §2.6: la cuenta inactiva no trae contraseña; la pendiente sí (sin leer su valor).
    const resultado = await leerResultado('job-integracion');
    expect(resultado?.summary).toEqual({ total: 2, succeeded: 2, failed: 0 });
    const filaInactiva = resultado?.succeeded.find((fila) => fila.email === 'inactivo@b.test');
    const filaPendiente = resultado?.succeeded.find((fila) => fila.email === 'pendiente@b.test');
    expect(filaInactiva).toMatchObject({ status: 'INACTIVE' });
    expect(filaInactiva).not.toHaveProperty('temporaryPassword');
    expect(filaInactiva).not.toHaveProperty('warning');
    expect(filaPendiente).toMatchObject({ status: 'PENDING_VERIFICATION' });
    expect(Boolean(filaPendiente?.temporaryPassword)).toBe(true);
  });

  it('el reintento del mismo lote no duplica la cuenta ni su rol de empresa activo', async () => {
    const perfil = await crearPerfilActivo('Técnico reintento', UserRole.TECHNICIAN);
    const payload = lote('lote-reintento', [
      {
        email: 'reintento@b.test',
        role: UserRole.TECHNICIAN,
        status: 'INACTIVE',
        accessProfileIds: [perfil.id],
      },
    ]);

    await usersService.executeBulkCreateJob(payload, 'job-reintento');
    await usersService.executeBulkCreateJob(payload, 'job-reintento');

    const cuentas = await sql<{ id: string; is_operational_resource: boolean }>(
      `SELECT id, is_operational_resource FROM users WHERE email = $1`,
      ['reintento@b.test'],
    );
    expect(cuentas).toHaveLength(1);
    // Sin la columna en el archivo, la cuenta inactiva nace fuera del despacho (§2.2).
    expect(cuentas[0]).toMatchObject({ is_operational_resource: false });

    // replaceUserProfiles desactiva la asignación previa antes de insertar: el índice único
    // parcial uq_user_access_profiles_active no se viola y queda una sola activa.
    const activas = await sql(
      `SELECT a.profile_id, p.standard_template_role AS plantilla
         FROM user_access_profiles a JOIN access_profiles p ON p.id = a.profile_id
        WHERE a.user_id = $1 AND a.is_active
        ORDER BY p.standard_template_role NULLS LAST`,
      [cuentas[0]!.id],
    );
    expect(activas).toEqual([
      { profile_id: expect.any(String), plantilla: UserRole.TECHNICIAN },
      { profile_id: perfil.id, plantilla: null },
    ]);

    const resultado = await leerResultado('job-reintento');
    expect(resultado?.summary).toEqual({ total: 1, succeeded: 1, failed: 0 });
    expect(resultado?.succeeded[0]).not.toHaveProperty('temporaryPassword');
    expect(resultado?.succeeded[0]).not.toHaveProperty('warning');
  });
});
