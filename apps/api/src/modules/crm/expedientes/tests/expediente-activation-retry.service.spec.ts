import { ConflictException } from '@nestjs/common';
import { runInTenantSchema, TenantContext } from '@iwana/db';
import { ExpedienteStatus, PersonType, SubscriberStatus, VatResponsibility } from '@iwana/shared';
import { ExpedienteActivationRetryService } from '../expediente-activation-retry.service';
import type { PendingCommercialActivation } from '../../ports/service-provisioning-commercial-status.port';

jest.mock('@iwana/db', () => ({
  ...jest.requireActual('@iwana/db'),
  runInTenantSchema: jest.fn(),
}));

const runInTenant = runInTenantSchema as jest.MockedFunction<typeof runInTenantSchema>;
const context = {
  tenantId: '11111111-1111-4111-8111-111111111111',
  tenantSlug: 'retry-test',
  schemaName: 'tenant_retry_test',
};
const EXPEDIENTE_ID = 'exp-1';
const USER_ID = '6e2eb956-c266-4c14-b00d-0eea857f66cc';

const subscriber = (status: SubscriberStatus, overrides: Record<string, unknown> = {}) => ({
  id: 'sub-1',
  status,
  emailEncrypted: 'cifrado',
  phoneEncrypted: null,
  personType: PersonType.NATURAL,
  vatResponsibility: VatResponsibility.NO_RESPONSABLE,
  ...overrides,
});

const blocked = (overrides: Partial<PendingCommercialActivation> = {}) => ({
  serviceProvisioningId: 'sp-1',
  expedienteId: EXPEDIENTE_ID,
  contractId: null,
  status: 'BLOCKED' as const,
  detail: 'FISCAL_INCOMPLETE' as const,
  ...overrides,
});

describe('ExpedienteActivationRetryService (ADR-027, enmienda 2026-12-21, R2)', () => {
  let expedienteStatus: ExpedienteStatus | null;
  let pendingFailure: boolean;
  let current: ReturnType<typeof subscriber> | null;
  const expedienteService = { transitionStatus: jest.fn(), findById: jest.fn() };
  const subscribersService = { findByExpedienteId: jest.fn(), activateFromExpediente: jest.fn() };
  const auditService = { log: jest.fn() };
  const port = { record: jest.fn(), listPendingActivation: jest.fn() };
  const pendingSignature = { isContractUnsigned: jest.fn() };
  let service: ExpedienteActivationRetryService;

  beforeEach(() => {
    jest.clearAllMocks();
    jest.spyOn(TenantContext, 'getOrThrow').mockReturnValue(context);
    expedienteStatus = ExpedienteStatus.INSTALACION_AGENDADA;
    pendingFailure = false;
    current = subscriber(SubscriberStatus.PROSPECT);
    runInTenant.mockImplementation(async (_ds, schema, operation) => {
      expect(schema).toBe(context.schemaName);
      return operation({
        query: async (sql: string) => {
          if (sql.includes('FROM expediente_records')) {
            return expedienteStatus ? [{ status: expedienteStatus }] : [];
          }
          return pendingFailure ? [{ '?column?': 1 }] : [];
        },
      } as never);
    });
    subscribersService.findByExpedienteId.mockImplementation(async () => current);
    const activate = async () => {
      if (current) current = { ...current, status: SubscriberStatus.ACTIVE };
    };
    expedienteService.transitionStatus.mockImplementation(async () => {
      expedienteStatus = ExpedienteStatus.CLIENTE_ACTIVO;
      await activate();
    });
    subscribersService.activateFromExpediente.mockImplementation(activate);
    expedienteService.findById.mockImplementation(async () => ({ status: expedienteStatus }));
    port.listPendingActivation.mockResolvedValue([blocked()]);
    port.record.mockResolvedValue(undefined);
    pendingSignature.isContractUnsigned.mockResolvedValue(false);
    service = new ExpedienteActivationRetryService(
      {} as never,
      expedienteService as never,
      subscribersService as never,
      auditService as never,
      port,
      pendingSignature as never,
    );
  });

  afterEach(() => jest.restoreAllMocks());

  it('pendiente 1: cierra el expediente a nombre de quien lo disparó, marca DONE y audita (F7)', async () => {
    await service.retryPendingActivation(EXPEDIENTE_ID, USER_ID);

    expect(expedienteService.transitionStatus).toHaveBeenCalledWith(
      EXPEDIENTE_ID,
      { targetStatus: ExpedienteStatus.CLIENTE_ACTIVO },
      USER_ID,
    );
    expect(port.record).toHaveBeenCalledWith('sp-1', 'DONE', null);
    expect(auditService.log).toHaveBeenCalledWith({
      action: 'ACTIVATION_RETRY',
      entityType: 'Expediente',
      entityId: EXPEDIENTE_ID,
      userId: USER_ID,
      newValue: { outcome: 'EXPEDIENTE_CLOSED' },
    });
  });

  it('ADR-109 D3: con contrato sin firma deja CONTRACT_UNSIGNED', async () => {
    port.listPendingActivation.mockResolvedValue([blocked({ contractId: 'contract-1' })]);
    pendingSignature.isContractUnsigned.mockResolvedValue(true);

    await service.retryPendingActivation(EXPEDIENTE_ID, USER_ID);

    expect(port.record).toHaveBeenCalledWith('sp-1', 'BLOCKED', 'CONTRACT_UNSIGNED');
  });

  it('pendiente 2: expediente ya cerrado con fallo heredado activa al suscriptor', async () => {
    expedienteStatus = ExpedienteStatus.CLIENTE_ACTIVO;
    pendingFailure = true;
    port.listPendingActivation.mockResolvedValue([]);

    await service.retryPendingActivation(EXPEDIENTE_ID, USER_ID);

    expect(subscribersService.activateFromExpediente).toHaveBeenCalledWith(EXPEDIENTE_ID, USER_ID);
    expect(expedienteService.transitionStatus).not.toHaveBeenCalled();
    expect(auditService.log).toHaveBeenCalledWith(
      expect.objectContaining({ newValue: { outcome: 'SUBSCRIBER_ACTIVATED' } }),
    );
  });

  it('pendiente 2 con servicio bloqueado: activa y actualiza también el estado comercial', async () => {
    expedienteStatus = ExpedienteStatus.CLIENTE_ACTIVO;
    pendingFailure = true;

    await service.retryPendingActivation(EXPEDIENTE_ID, USER_ID);

    expect(subscribersService.activateFromExpediente).toHaveBeenCalled();
    expect(port.record).toHaveBeenCalledWith('sp-1', 'DONE', null);
  });

  it('suscriptor activado desde su ficha: cierra el expediente con servicio bloqueado', async () => {
    current = subscriber(SubscriberStatus.ACTIVE);

    await service.retryPendingActivation(EXPEDIENTE_ID, USER_ID);

    expect(expedienteService.transitionStatus).toHaveBeenCalled();
    expect(port.record).toHaveBeenCalledWith('sp-1', 'DONE', null);
  });

  it('F1: suscriptor ya activo sin datos fiscales también cierra el expediente', async () => {
    current = subscriber(SubscriberStatus.ACTIVE, { vatResponsibility: null });

    await service.retryPendingActivation(EXPEDIENTE_ID, USER_ID);

    expect(expedienteService.transitionStatus).toHaveBeenCalledTimes(1);
    expect(port.record).toHaveBeenCalledWith('sp-1', 'DONE', null);
  });

  it('suscriptor activo sin contacto: no intenta cerrar y deja la causa vigente', async () => {
    current = subscriber(SubscriberStatus.ACTIVE, { emailEncrypted: null });

    await service.retryPendingActivation(EXPEDIENTE_ID, USER_ID);

    expect(expedienteService.transitionStatus).not.toHaveBeenCalled();
    expect(port.record).toHaveBeenCalledWith('sp-1', 'BLOCKED', 'CONTACT_REQUIRED');
    expect(auditService.log).not.toHaveBeenCalled();
  });

  it('F3: EXPEDIENTE_CHANGED con el expediente ya cerrado sigue al estado comercial', async () => {
    expedienteService.transitionStatus.mockImplementationOnce(async () => {
      expedienteStatus = ExpedienteStatus.CLIENTE_ACTIVO;
      if (current) current = { ...current, status: SubscriberStatus.ACTIVE };
      throw new ConflictException({ code: 'EXPEDIENTE_CHANGED', message: 'cambió' });
    });

    await service.retryPendingActivation(EXPEDIENTE_ID, USER_ID);

    expect(expedienteService.findById).toHaveBeenCalledWith(EXPEDIENTE_ID);
    expect(expedienteService.transitionStatus).toHaveBeenCalledTimes(1);
    expect(port.record).toHaveBeenCalledWith('sp-1', 'DONE', null);
  });

  it('F3: EXPEDIENTE_CHANGED con el expediente aún abierto reintenta el cierre una vez', async () => {
    expedienteService.transitionStatus.mockRejectedValueOnce(
      new ConflictException({ code: 'EXPEDIENTE_CHANGED', message: 'cambió' }),
    );

    await service.retryPendingActivation(EXPEDIENTE_ID, USER_ID);

    expect(expedienteService.transitionStatus).toHaveBeenCalledTimes(2);
    expect(port.record).toHaveBeenCalledWith('sp-1', 'DONE', null);
  });

  it.each([
    ['contacto', { emailEncrypted: null }, 'CONTACT_REQUIRED' as const],
    ['datos fiscales', { vatResponsibility: null }, 'FISCAL_INCOMPLETE' as const],
  ])('no reintenta mientras falte %s ni audita', async (_label, overrides, detail) => {
    port.listPendingActivation.mockResolvedValue([blocked({ detail })]);
    current = subscriber(SubscriberStatus.PROSPECT, overrides);

    await service.retryPendingActivation(EXPEDIENTE_ID, USER_ID);

    expect(expedienteService.transitionStatus).not.toHaveBeenCalled();
    expect(port.record).not.toHaveBeenCalled();
    expect(auditService.log).not.toHaveBeenCalled();
  });

  it('con datos aún pendientes actualiza la causa del bloqueo si cambió', async () => {
    port.listPendingActivation.mockResolvedValue([blocked({ detail: 'CONTACT_REQUIRED' })]);
    current = subscriber(SubscriberStatus.PROSPECT, { vatResponsibility: null });

    await service.retryPendingActivation(EXPEDIENTE_ID, USER_ID);

    expect(port.record).toHaveBeenCalledTimes(1);
    expect(port.record).toHaveBeenCalledWith('sp-1', 'BLOCKED', 'FISCAL_INCOMPLETE');
    expect(expedienteService.transitionStatus).not.toHaveBeenCalled();
  });

  it('nunca reintenta con el expediente DESCARTADO', async () => {
    expedienteStatus = ExpedienteStatus.DESCARTADO;

    await service.retryPendingActivation(EXPEDIENTE_ID, USER_ID);

    expect(port.listPendingActivation).not.toHaveBeenCalled();
    expect(expedienteService.transitionStatus).not.toHaveBeenCalled();
  });

  it('sin pendiente no hace nada: ni servicio bloqueado ni fallo', async () => {
    port.listPendingActivation.mockResolvedValue([]);

    await service.retryPendingActivation(EXPEDIENTE_ID, USER_ID);

    expect(expedienteService.transitionStatus).not.toHaveBeenCalled();
    expect(subscribersService.activateFromExpediente).not.toHaveBeenCalled();
    expect(auditService.log).not.toHaveBeenCalled();
  });

  it('ignora los servicios de otro expediente del mismo suscriptor', async () => {
    port.listPendingActivation.mockResolvedValue([blocked({ expedienteId: 'exp-otro' })]);

    await service.retryPendingActivation(EXPEDIENTE_ID, USER_ID);

    expect(expedienteService.transitionStatus).not.toHaveBeenCalled();
  });

  it('es idempotente: el segundo guardado no vuelve a cerrar ni a activar', async () => {
    await service.retryPendingActivation(EXPEDIENTE_ID, USER_ID);
    port.listPendingActivation.mockResolvedValue([]);
    await service.retryPendingActivation(EXPEDIENTE_ID, USER_ID);

    expect(expedienteService.transitionStatus).toHaveBeenCalledTimes(1);
    expect(subscribersService.activateFromExpediente).not.toHaveBeenCalled();
    expect(auditService.log).toHaveBeenCalledTimes(1);
  });

  it('si la etapa 2 no activa al suscriptor, deja el estado comercial pendiente', async () => {
    expedienteService.transitionStatus.mockResolvedValue(undefined);

    await service.retryPendingActivation(EXPEDIENTE_ID, USER_ID);

    expect(port.record).not.toHaveBeenCalled();
    expect(auditService.log).toHaveBeenCalledWith(
      expect.objectContaining({ newValue: { outcome: 'NOT_ACTIVATED' } }),
    );
  });

  it('un fallo del reintento no se propaga y se registra sin PII', async () => {
    const warn = jest
      .spyOn((service as unknown as { logger: { warn: jest.Mock } }).logger, 'warn')
      .mockImplementation(() => undefined);
    expedienteService.transitionStatus.mockRejectedValue(new Error('carrera sintética'));

    await expect(service.retryPendingActivation(EXPEDIENTE_ID, USER_ID)).resolves.toBeUndefined();

    expect(warn).toHaveBeenCalledWith(expect.stringContaining(`expediente=${EXPEDIENTE_ID}`));
    expect(port.record).not.toHaveBeenCalled();
  });
});
