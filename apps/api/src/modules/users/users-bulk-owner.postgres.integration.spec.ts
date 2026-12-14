/**
 * Dueño del lote de importación masiva contra PostgreSQL real: el estado y las contraseñas
 * temporales solo los ve quien lanzó el lote, no otro ADMIN de la misma empresa.
 *
 * Recorre el camino completo del servicio: `bulkCreate` firma y encola, el job se verifica y
 * se ejecuta como lo hace `UsersBulkCreateProcessor`, y luego cada admin consulta y reclama.
 * La cola es un doble que guarda el job serializado en JSON, como BullMQ; Redis es un doble en
 * memoria (la CI de integración de la API no provisiona Redis).
 *
 * SEGURIDAD: correos sintéticos de dominio `.test`/`.invalid` y claves de laboratorio; ninguna
 * contraseña temporal se imprime ni se compara por valor.
 */
import { randomUUID } from 'node:crypto';
import { NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import * as bcrypt from 'bcryptjs';
import { DataSource } from 'typeorm';
import { dataSourceOptions, runInTenantSchema, TenantContext } from '@iwana/db';
import {
  UserRole,
  UserStatus,
  UsersBulkCreateJobPayloadSchema,
  type SignedUsersBulkCreateJob,
} from '@iwana/shared';
import type { Redis } from 'ioredis';
import { hashEmail } from '../../common/crypto/hash-email.util';
import { AccessControlService } from '../access-control/access-control.service';
import { AccessEscalationService } from '../access-control/services/access-escalation.service';
import { AccessGovernanceService } from '../access-control/services/access-governance.service';
import { EffectivePermissionsService } from '../access-control/services/effective-permissions.service';
import { AuditService } from '../audit/audit.service';
import { PlatformAuditService } from '../audit/platform-audit.service';
import { verifySignedUsersBulkCreateJob } from './users-bulk-create-signature';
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
const SIGNING_KEY = Buffer.alloc(32, 11).toString('base64');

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

type JobState = 'waiting' | 'completed';
interface StoredJob {
  id: string;
  name: string;
  data: SignedUsersBulkCreateJob;
  state: JobState;
  getState: () => Promise<JobState>;
}

/** Doble de la cola: deduplica por `jobId` y guarda los datos serializados, como BullMQ. */
class JsonQueue {
  readonly jobs = new Map<string, StoredJob>();
  async add(name: string, data: SignedUsersBulkCreateJob, opts: { jobId: string }) {
    const existing = this.jobs.get(opts.jobId);
    if (existing) return existing;
    const job: StoredJob = {
      id: opts.jobId,
      name,
      data: JSON.parse(JSON.stringify(data)) as SignedUsersBulkCreateJob,
      state: 'waiting',
      getState: async () => job.state,
    };
    this.jobs.set(opts.jobId, job);
    return job;
  }
  async getJob(jobId: string): Promise<StoredJob | null> {
    return this.jobs.get(jobId) ?? null;
  }
}

describeWithDb(
  'Importación masiva: solo quien lanza el lote ve su resultado (PostgreSQL real)',
  () => {
    const previousHashKey = process.env['PII_HASH_KEY'];
    let dataSource: DataSource;
    let usersService: UsersService;
    let dueñoId: string;
    let otroAdminId: string;
    const redis = new MemoryRedis();
    const queue = new JsonQueue();
    const tenantId = randomUUID();
    const schemaName = ephemeralSchemaName('tenant_bulkown_');
    const tenantSlug = `bulk-owner-${tenantId.slice(0, 8)}`;
    const context = { tenantId, schemaName, tenantSlug };

    const config = {
      get: (key: string, fallback?: unknown) =>
        (
          ({
            PII_HASH_KEY: PII_KEY,
            MFA_ENCRYPTION_KEY: ENC_KEY,
            PII_ENCRYPTION_KEY: ENC_KEY,
            INTERNAL_QUEUE_SIGNING_KEY: SIGNING_KEY,
          }) as Record<string, unknown>
        )[key] ?? fallback,
      getOrThrow: (key: string) => (key === 'PII_HASH_KEY' ? PII_KEY : ENC_KEY),
    } as unknown as ConfigService;
    const platformAudit = {
      log: jest.fn().mockResolvedValue(undefined),
      logWithin: jest.fn().mockResolvedValue(undefined),
    } as unknown as PlatformAuditService;

    const sql = (text: string, params: unknown[] = []) =>
      runInTenantSchema(dataSource, schemaName, (qr) => qr.query(text, params));

    async function provisionTenant(): Promise<void> {
      await dataSource.query(
        `INSERT INTO public.tenants (id, name, slug, schema_name, status, contact_email)
       VALUES ($1, $2, $3, $4, 'ACTIVE', $5)`,
        [tenantId, 'Dueño de lote sintético', tenantSlug, schemaName, 'bulk@example.invalid'],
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

    /** Lo que hace `UsersBulkCreateProcessor`: verifica la firma, valida y ejecuta el lote. */
    async function procesar(jobId: string): Promise<void> {
      const job = queue.jobs.get(jobId)!;
      const payload = UsersBulkCreateJobPayloadSchema.parse(
        verifySignedUsersBulkCreateJob(job.data, config),
      );
      await usersService.executeBulkCreateJob(payload, jobId);
      job.state = 'completed';
    }

    const comoTenant = <T>(fn: () => Promise<T>): Promise<T> => TenantContext.run(context, fn);

    beforeAll(async () => {
      process.env['PII_HASH_KEY'] = PII_KEY;
      dataSource = new DataSource({ ...dataSourceOptions, migrations: [], logging: false });
      await dataSource.initialize();
      await provisionTenant();

      const tenants = {
        findById: async (id: string) =>
          id === tenantId ? { id: tenantId, schemaName, slug: tenantSlug } : null,
        getPrincipalAdminUserId: async () => null,
      } as never;
      const audit = new AuditService(dataSource, platformAudit);
      const effectivePermissions = new EffectivePermissionsService(
        dataSource,
        redis as unknown as Redis,
      );
      const accessControl = new AccessControlService(
        dataSource,
        audit,
        new AccessGovernanceService(),
        effectivePermissions,
        new AccessEscalationService(effectivePermissions),
      );
      usersService = new UsersService(
        dataSource,
        audit,
        { log: async () => undefined, logWithin: async () => undefined } as never,
        tenants,
        { enqueueUserUpsert: async () => undefined } as never,
        effectivePermissions,
        { sendMail: async () => undefined } as never,
        config,
        redis as unknown as Redis,
        queue as never,
        accessControl,
      );
      dueñoId = await seedAdmin();
      otroAdminId = await seedAdmin();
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

    it('otro admin recibe «no encontrada» en estado y reclamo; el dueño recibe sus contraseñas', async () => {
      const { jobId } = await comoTenant(() =>
        usersService.bulkCreate(
          [{ email: 'importado@b.test', role: UserRole.TECHNICIAN }],
          { sub: dueñoId, role: UserRole.ADMIN, type: 'tenant' },
          '10.0.0.1',
          'lote-dueno',
        ),
      );
      await procesar(jobId);

      const estadoAjeno = comoTenant(() => usersService.getBulkJobStatus(jobId, otroAdminId));
      await expect(estadoAjeno).rejects.toThrow(NotFoundException);
      await expect(estadoAjeno).rejects.toThrow('Importación no encontrada.');

      const reclamoAjeno = comoTenant(() => usersService.claimBulkJobResult(jobId, otroAdminId));
      await expect(reclamoAjeno).rejects.toThrow(NotFoundException);
      await expect(reclamoAjeno).rejects.toThrow('Importación no encontrada.');

      // La misma respuesta que un lote que no existe: sin oráculo de existencia.
      await expect(
        comoTenant(() => usersService.claimBulkJobResult(`${jobId}-inexistente`, otroAdminId)),
      ).rejects.toThrow('Importación no encontrada.');

      await expect(
        comoTenant(() => usersService.getBulkJobStatus(jobId, dueñoId)),
      ).resolves.toMatchObject({ status: 'completed', credentialsClaimed: false });

      const resultado = await comoTenant(() => usersService.claimBulkJobResult(jobId, dueñoId));
      expect(resultado.summary).toEqual({ total: 1, succeeded: 1, failed: 0 });
      expect(Boolean(resultado.succeeded[0]?.temporaryPassword)).toBe(true);

      // El reclamo queda en la auditoría del tenant solo con conteos; los tres intentos ajenos
      // (estado, reclamo y lote inexistente) como denegados, sin distinguir cuál existía.
      const auditados = (await sql(
        `SELECT user_id, tenant_id, entity_id, new_value FROM audit_logs
          WHERE action = 'RECORD_ACCESS' AND entity_type = 'UserBulkImportCredentials'
          ORDER BY created_at, id`,
      )) as Array<Record<string, unknown>>;
      const denegado = (operation: string, entityId: string) => ({
        user_id: otroAdminId,
        tenant_id: tenantId,
        entity_id: entityId,
        new_value: { operation, outcome: 'DENIED' },
      });
      expect(auditados).toEqual(
        expect.arrayContaining([
          denegado('STATUS', jobId),
          denegado('CLAIM', jobId),
          denegado('CLAIM', `${jobId}-inexistente`),
          {
            user_id: dueñoId,
            tenant_id: tenantId,
            entity_id: jobId,
            new_value: { credentialsDelivered: 1, alreadyClaimed: false, succeeded: 1, failed: 0 },
          },
        ]),
      );
      expect(auditados).toHaveLength(4);
      const registro = JSON.stringify(auditados);
      expect(registro).not.toContain(resultado.succeeded[0]!.temporaryPassword!);
      expect(registro).not.toContain('importado@b.test');
    });
  },
);
