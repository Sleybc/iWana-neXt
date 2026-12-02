/**
 * Ola E de MOD04 — consumidor BullMQ del alta masiva.
 *
 * El procesador es la frontera donde el contexto de tenant deja de ser ambiente
 * (`AsyncLocalStorage` no propaga a BullMQ) y pasa a viajar en `job.data`. Lo
 * que se fija aqui es que el procesador delega ese payload validado con Zod, sin
 * completarlo desde ningun contexto de la peticion, y que el tipo del actor no se cree
 * por venir en la cola (ADR-120 SEC-1).
 *
 * SEGURIDAD: sin PII real.
 */

import { UnrecoverableError, type Job } from 'bullmq';
import { USERS_BULK_CREATE_JOB, UserRole, type UsersBulkCreateJobPayload } from '@iwana/shared';
import type { PlatformActorAuthorityPort } from '../../platform-users/ports/platform-actor-authority.port';
import { UsersBulkCreateProcessor } from '../users-bulk-create.processor';
import { UsersService } from '../users.service';

const PAYLOAD: UsersBulkCreateJobPayload = {
  tenantId: '00000000-0000-4000-a000-00000000000a',
  schemaName: 'tenant_alfa',
  tenantSlug: 'alfa',
  actorUserId: '00000000-0000-4000-a000-000000000099',
  ipAddress: '10.0.0.1',
  idempotencyKey: 'lote-2026-07-22-001',
  users: [{ email: 'tecnico.uno@empresa-demo.test', role: UserRole.TECHNICIAN }],
};

function buildJob(name: string, data: unknown): Job<unknown> {
  return { id: 'users-bulk-1', name, data } as unknown as Job<unknown>;
}

describe('UsersBulkCreateProcessor.process', () => {
  let usersService: { executeBulkCreateJob: jest.Mock };
  let platformActors: { isActiveSystemAdmin: jest.Mock };
  let processor: UsersBulkCreateProcessor;

  beforeEach(() => {
    usersService = { executeBulkCreateJob: jest.fn().mockResolvedValue(undefined) };
    platformActors = { isActiveSystemAdmin: jest.fn().mockResolvedValue(false) };
    processor = new UsersBulkCreateProcessor(
      usersService as unknown as UsersService,
      platformActors as unknown as PlatformActorAuthorityPort,
    );
  });

  const delegated = (): UsersBulkCreateJobPayload =>
    usersService.executeBulkCreateJob.mock.calls[0]![0] as UsersBulkCreateJobPayload;

  it('INVARIANTE: delega el tenant del payload, no un contexto ambiente', async () => {
    await processor.process(buildJob(USERS_BULK_CREATE_JOB, PAYLOAD));

    expect(usersService.executeBulkCreateJob).toHaveBeenCalledTimes(1);
    const [payload, jobId] = usersService.executeBulkCreateJob.mock.calls[0]!;
    // Job anterior a ADR-120, sin actorType: se trata como actor del tenant.
    expect(payload).toEqual({ ...PAYLOAD, actorType: 'tenant' });
    expect(payload.schemaName).toBe('tenant_alfa');
    expect(jobId).toBe('users-bulk-1');
    expect(platformActors.isActiveSystemAdmin).not.toHaveBeenCalled();
  });

  it('SEC-1: un actor de plataforma vale solo si la plataforma confirma un SYSTEM_ADMIN activo', async () => {
    platformActors.isActiveSystemAdmin.mockResolvedValue(true);

    await processor.process(buildJob(USERS_BULK_CREATE_JOB, { ...PAYLOAD, actorType: 'platform' }));

    expect(platformActors.isActiveSystemAdmin).toHaveBeenCalledWith(PAYLOAD.actorUserId);
    expect(delegated().actorType).toBe('platform');
  });

  it('SEC-1: un actor de plataforma forjado se degrada a actor del tenant, que se comprueba en la base', async () => {
    await processor.process(buildJob(USERS_BULK_CREATE_JOB, { ...PAYLOAD, actorType: 'platform' }));

    expect(delegated().actorType).toBe('tenant');
  });

  it('SEC-1: un payload fuera del contrato no se procesa ni se reintenta', async () => {
    for (const forged of [
      { ...PAYLOAD, actorType: 'root' },
      { ...PAYLOAD, users: [{ email: 'x@empresa-demo.test', role: 'SYSTEM_ADMIN' }] },
      { ...PAYLOAD, actorRole: 'ADMIN' },
    ]) {
      await expect(
        processor.process(buildJob(USERS_BULK_CREATE_JOB, forged)),
      ).rejects.toBeInstanceOf(UnrecoverableError);
    }
    expect(usersService.executeBulkCreateJob).not.toHaveBeenCalled();
  });

  it('INVARIANTE: un job con otro nombre en la misma cola no ejecuta altas', async () => {
    await processor.process(buildJob('otro.job.desconocido', PAYLOAD));

    expect(usersService.executeBulkCreateJob).not.toHaveBeenCalled();
  });

  it('propaga un fallo resumido para que BullMQ reintente sin persistir su mensaje', async () => {
    usersService.executeBulkCreateJob.mockRejectedValue(new Error('Redis no disponible'));

    await expect(processor.process(buildJob(USERS_BULK_CREATE_JOB, PAYLOAD))).rejects.toMatchObject(
      { message: 'class=Error sqlstate=none' },
    );
    expect(usersService.executeBulkCreateJob).toHaveBeenCalledTimes(1);
  });
});
