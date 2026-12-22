import { createHmac } from 'node:crypto';
import { ConfigService } from '@nestjs/config';
import { Job, UnrecoverableError } from 'bullmq';
import { TenantContext } from '@iwana/db';
import {
  CRM_INSTALLATION_VISIT_JOB_NAME,
  TenantStatus,
  canonicalizeBillingInstallationClosedEvent,
  canonicalizeCrmInstallationVisitEvent,
  type CrmInstallationVisitEvent,
} from '@iwana/shared';
import type { TenantLifecycleReadPort } from '../../tenant/ports/tenant-lifecycle-read.port';
import type { InstallationStageSyncService } from './installation-stage-sync.service';
import {
  InstallationVisitEventsProcessor,
  verifySignedInstallationVisitEvent,
} from './installation-visit-events.processor';

const TENANT_ID = '10000000-0000-4000-8000-000000000001';
const EXPEDIENTE_ID = 'b0000000-0000-4000-8000-000000000001';
const ACTIVE_KEY = Buffer.alloc(32, 3).toString('base64');
const PREVIOUS_KEY = Buffer.alloc(32, 4).toString('base64');

const event: CrmInstallationVisitEvent = {
  eventId: 'e0000000-0000-4000-8000-000000000001',
  eventType: 'VisitScheduledV1',
  executionOrderId: 'a0000000-0000-4000-8000-000000000001',
  expedienteId: EXPEDIENTE_ID,
  aggregateVersion: 3,
  occurredAt: '2026-12-21T15:00:00.000Z',
};

function sign(key = ACTIVE_KEY, tenantId = TENANT_ID, envelope = event): string {
  return createHmac('sha256', Buffer.from(key, 'base64'))
    .update(canonicalizeCrmInstallationVisitEvent(tenantId, envelope))
    .digest('hex');
}

const config = (values: Record<string, string> = { INTERNAL_QUEUE_SIGNING_KEY: ACTIVE_KEY }) =>
  ({ get: (key: string) => values[key] }) as unknown as ConfigService;
const signed = () => ({ tenantId: TENANT_ID, envelope: event, signature: sign() });

describe('verifySignedInstallationVisitEvent', () => {
  it('acepta la firma con la clave activa o con la anterior', () => {
    const cfg = config({
      INTERNAL_QUEUE_SIGNING_KEY: ACTIVE_KEY,
      INTERNAL_QUEUE_SIGNING_KEY_PREVIOUS: PREVIOUS_KEY,
    });
    for (const key of [ACTIVE_KEY, PREVIOUS_KEY]) {
      const message = { ...signed(), signature: sign(key) };
      expect(verifySignedInstallationVisitEvent(message, cfg)).toEqual(message);
    }
  });

  it('no acepta una firma del mismo contenido sin la audiencia de esta cola', () => {
    const signature = createHmac('sha256', Buffer.from(ACTIVE_KEY, 'base64'))
      .update(JSON.stringify({ envelope: event, tenantId: TENANT_ID }))
      .digest('hex');
    expect(() => verifySignedInstallationVisitEvent({ ...signed(), signature }, config())).toThrow(
      UnrecoverableError,
    );
  });

  it('falla sin clave o con una clave corta', () => {
    expect(() => verifySignedInstallationVisitEvent(signed(), config({}))).toThrow(
      'INTERNAL_QUEUE_SIGNING_KEY ausente.',
    );
    expect(() =>
      verifySignedInstallationVisitEvent(
        signed(),
        config({ INTERNAL_QUEUE_SIGNING_KEY: Buffer.alloc(8).toString('base64') }),
      ),
    ).toThrow('INTERNAL_QUEUE_SIGNING_KEY inválida.');
  });
});

describe('InstallationVisitEventsProcessor', () => {
  const activeTenant = {
    id: TENANT_ID,
    slug: 'acme',
    schemaName: 'tenant_acme',
    status: TenantStatus.ACTIVE,
    deletedAt: null as Date | null,
  };
  const findTenantLifecycleById = jest.fn();
  const sync = jest.fn();
  const processor = new InstallationVisitEventsProcessor(
    config(),
    { findTenantLifecycleById } as unknown as TenantLifecycleReadPort,
    { sync } as unknown as InstallationStageSyncService,
  );
  const job = (data: unknown, name: string = CRM_INSTALLATION_VISIT_JOB_NAME) =>
    ({ name, data }) as unknown as Job<unknown>;

  beforeEach(() => {
    jest.resetAllMocks();
    findTenantLifecycleById.mockResolvedValue(activeTenant);
  });

  it('sincroniza dentro del contexto de la empresa firmada', async () => {
    let context: unknown;
    sync.mockImplementation(async () => {
      context = TenantContext.getOrThrow();
      return 'SCHEDULED';
    });

    await expect(processor.process(job(signed()))).resolves.toBe('SCHEDULED');

    expect(findTenantLifecycleById).toHaveBeenCalledWith(TENANT_ID);
    expect(sync).toHaveBeenCalledWith(EXPEDIENTE_ID);
    expect(context).toMatchObject({
      tenantId: TENANT_ID,
      schemaName: 'tenant_acme',
      tenantSlug: 'acme',
    });
  });

  it.each([
    ['firma de otra clave', { ...signed(), signature: sign(PREVIOUS_KEY) }],
    ['otra empresa', { ...signed(), tenantId: '20000000-0000-4000-8000-000000000002' }],
    [
      'otra oportunidad',
      {
        ...signed(),
        envelope: { ...event, expedienteId: 'b0000000-0000-4000-8000-000000000002' },
      },
    ],
    [
      'firma con la audiencia de facturación',
      {
        ...signed(),
        signature: createHmac('sha256', Buffer.from(ACTIVE_KEY, 'base64'))
          .update(canonicalizeBillingInstallationClosedEvent(TENANT_ID, event as never))
          .digest('hex'),
      },
    ],
    ['sin firma', { tenantId: TENANT_ID, envelope: event }],
    ['campo extra', { ...signed(), reason: 'texto' }],
    ['vacío', null],
  ])('rechaza sin efecto un mensaje alterado: %s', async (_name, data) => {
    await expect(processor.process(job(data))).rejects.toBeInstanceOf(UnrecoverableError);
    expect(findTenantLifecycleById).not.toHaveBeenCalled();
    expect(sync).not.toHaveBeenCalled();
  });

  it.each([
    ['inexistente', null],
    ['eliminada', { ...activeTenant, deletedAt: new Date('2026-12-01T00:00:00.000Z') }],
    ['marcada para borrado', { ...activeTenant, status: TenantStatus.MARKED_FOR_DELETION }],
    ['con schema inválido', { ...activeTenant, schemaName: 'public; drop' }],
  ])('rechaza sin efecto una empresa %s', async (_name, tenant) => {
    findTenantLifecycleById.mockResolvedValue(tenant);
    await expect(processor.process(job(signed()))).rejects.toBeInstanceOf(UnrecoverableError);
    expect(sync).not.toHaveBeenCalled();
  });

  it('procesa una empresa suspendida para no dejar la etapa atrasada', async () => {
    findTenantLifecycleById.mockResolvedValue({ ...activeTenant, status: TenantStatus.SUSPENDED });
    sync.mockResolvedValue('RETURNED');
    await expect(processor.process(job(signed()))).resolves.toBe('RETURNED');
  });

  it('rechaza un trabajo desconocido', async () => {
    await expect(processor.process(job(signed(), 'otro'))).rejects.toBeInstanceOf(
      UnrecoverableError,
    );
    expect(sync).not.toHaveBeenCalled();
  });

  it('deja que un fallo técnico se reintente', async () => {
    sync.mockRejectedValue(new Error('conexión caída'));
    const failure = processor.process(job(signed()));
    await expect(failure).rejects.toThrow();
    await expect(failure).rejects.not.toBeInstanceOf(UnrecoverableError);
  });
});
