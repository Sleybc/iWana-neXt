import { ConflictException } from '@nestjs/common';
import { TenantContext } from '@iwana/db';
import {
  ExpedienteStatus,
  PersonType,
  SUBSCRIBER_FISCAL_DATA_INCOMPLETE,
  SubscriberStatus,
  VatResponsibility,
} from '@iwana/shared';
import { NetworkActivationListenerError } from '../../../network/events/network-activation-listener.error';
import { ServiceProvisioningActivatedEvent } from '../../../network/events/service-provisioning-activated.event';
import { ServiceProvisioningActivationListener } from './service-provisioning-activation.listener';

/** Suscriptor con contacto real y datos fiscales completos (persona natural no responsable de IVA). */
const readySubscriber = (status: SubscriberStatus) => ({
  status,
  emailEncrypted: 'fixture-ciphertext',
  phoneEncrypted: null,
  personType: PersonType.NATURAL,
  vatResponsibility: VatResponsibility.NO_RESPONSABLE,
});

describe('ServiceProvisioningActivationListener', () => {
  const context = {
    tenantId: '11111111-1111-4111-8111-111111111111',
    tenantSlug: 'mod13-crm-test',
    schemaName: 'tenant_mod13_crm_test',
  };
  const event = () =>
    new ServiceProvisioningActivatedEvent(
      context.tenantId,
      context.schemaName,
      '22222222-2222-4222-8222-222222222222',
      '33333333-3333-4333-8333-333333333333',
      '44444444-4444-4444-8444-444444444444',
      null,
      '55555555-5555-4555-8555-555555555555',
      null,
    );

  let expedienteService: { transitionStatus: jest.Mock; findById: jest.Mock };
  let subscribersService: { findByExpedienteId: jest.Mock };
  let commercialStatusPort: { record: jest.Mock };
  let listener: ServiceProvisioningActivationListener;

  beforeEach(() => {
    jest.spyOn(TenantContext, 'getOrThrow').mockReturnValue(context);
    expedienteService = {
      transitionStatus: jest.fn().mockResolvedValue(undefined),
      findById: jest.fn(),
    };
    subscribersService = { findByExpedienteId: jest.fn() };
    commercialStatusPort = { record: jest.fn().mockResolvedValue(undefined) };
    listener = new ServiceProvisioningActivationListener(
      expedienteService as never,
      subscribersService as never,
      commercialStatusPort as never,
    );
  });

  afterEach(() => jest.restoreAllMocks());

  it('registra el motivo NO_EXPEDIENTE cuando el evento no tiene expediente', async () => {
    const withoutExpediente = new ServiceProvisioningActivatedEvent(
      context.tenantId,
      context.schemaName,
      '22222222-2222-4222-8222-222222222222',
      '33333333-3333-4333-8333-333333333333',
      null,
      null,
      '55555555-5555-4555-8555-555555555555',
      null,
    );

    await listener.handle(withoutExpediente);

    expect(commercialStatusPort.record).toHaveBeenCalledWith(
      withoutExpediente.serviceProvisioningId,
      'BLOCKED',
      'NO_EXPEDIENTE',
    );
    expect(expedienteService.transitionStatus).not.toHaveBeenCalled();
  });

  it('cierra el expediente y registra DONE cuando el suscriptor queda activo', async () => {
    const activation = event();
    subscribersService.findByExpedienteId
      .mockResolvedValueOnce(readySubscriber(SubscriberStatus.PROSPECT))
      .mockResolvedValueOnce(readySubscriber(SubscriberStatus.ACTIVE));

    await listener.handle(activation);

    expect(expedienteService.transitionStatus).toHaveBeenCalledWith(
      activation.expedienteId,
      { targetStatus: ExpedienteStatus.CLIENTE_ACTIVO },
      'network-worker',
    );
    expect(commercialStatusPort.record).toHaveBeenCalledWith(
      activation.serviceProvisioningId,
      'DONE',
      null,
    );
  });

  // ADR-027, enmienda 2026-12-21 (R1, CA1): sin datos el expediente no se mueve.
  it.each([
    ['sin suscriptor', null, 'CONTACT_REQUIRED'],
    [
      'sin contacto real',
      { ...readySubscriber(SubscriberStatus.PROSPECT), emailEncrypted: null },
      'CONTACT_REQUIRED',
    ],
    [
      'sin datos fiscales',
      { ...readySubscriber(SubscriberStatus.PROSPECT), vatResponsibility: null },
      'FISCAL_INCOMPLETE',
    ],
  ])(
    'registra BLOCKED sin mover el expediente cuando queda %s',
    async (_label, subscriber, detail) => {
      const activation = event();
      subscribersService.findByExpedienteId.mockResolvedValue(subscriber);

      await listener.handle(activation);

      expect(expedienteService.transitionStatus).not.toHaveBeenCalled();
      expect(commercialStatusPort.record).toHaveBeenCalledTimes(1);
      expect(commercialStatusPort.record).toHaveBeenCalledWith(
        activation.serviceProvisioningId,
        'BLOCKED',
        detail,
      );
    },
  );

  it('no vuelve a exigir la guarda fiscal a un suscriptor ya activo (otro servicio del expediente)', async () => {
    const activation = event();
    subscribersService.findByExpedienteId.mockResolvedValue({
      ...readySubscriber(SubscriberStatus.ACTIVE),
      vatResponsibility: null,
    });

    await listener.handle(activation);

    expect(commercialStatusPort.record).toHaveBeenCalledWith(
      activation.serviceProvisioningId,
      'DONE',
      null,
    );
  });

  it.each([
    ['EXPEDIENTE_SUBSCRIBER_CONTACT_REQUIRED', 'CONTACT_REQUIRED'],
    [SUBSCRIBER_FISCAL_DATA_INCOMPLETE, 'FISCAL_INCOMPLETE'],
  ])('convierte la guarda %s de una carrera en BLOCKED %s', async (code, detail) => {
    const activation = event();
    subscribersService.findByExpedienteId.mockResolvedValue(
      readySubscriber(SubscriberStatus.PROSPECT),
    );
    expedienteService.transitionStatus.mockRejectedValue({ response: { code } });

    await listener.handle(activation);

    expect(commercialStatusPort.record).toHaveBeenCalledWith(
      activation.serviceProvisioningId,
      'BLOCKED',
      detail,
    );
  });

  it('deja PENDING si la etapa 2 falla por otra causa tras cerrar el expediente', async () => {
    const activation = event();
    subscribersService.findByExpedienteId.mockResolvedValue(
      readySubscriber(SubscriberStatus.PROSPECT),
    );

    await listener.handle(activation);

    expect(commercialStatusPort.record).toHaveBeenCalledWith(
      activation.serviceProvisioningId,
      'PENDING',
      null,
    );
  });

  it('propaga el código de activación al fallar un puerto comercial', async () => {
    const activation = new ServiceProvisioningActivatedEvent(
      context.tenantId,
      context.schemaName,
      '22222222-2222-4222-8222-222222222222',
      '33333333-3333-4333-8333-333333333333',
      null,
      null,
      '55555555-5555-4555-8555-555555555555',
      null,
    );
    commercialStatusPort.record.mockRejectedValue(new Error('fixture failure'));

    await expect(listener.handle(activation)).rejects.toMatchObject({
      code: 'CRM_LISTENER_FAILED',
    });
  });

  it.each([
    ['ya cerrado: sigue al estado comercial sin reintentar', ExpedienteStatus.CLIENTE_ACTIVO, 1],
    ['aún abierto: reintenta el cierre una vez', ExpedienteStatus.INSTALACION_AGENDADA, 2],
  ])('F3: con EXPEDIENTE_CHANGED relee el expediente %s', async (_label, status, attempts) => {
    const activation = event();
    subscribersService.findByExpedienteId
      .mockResolvedValueOnce(readySubscriber(SubscriberStatus.PROSPECT))
      .mockResolvedValue(readySubscriber(SubscriberStatus.ACTIVE));
    expedienteService.transitionStatus.mockRejectedValueOnce(
      new ConflictException({ code: 'EXPEDIENTE_CHANGED', message: 'cambió' }),
    );
    expedienteService.findById.mockResolvedValue({ status });

    await listener.handle(activation);

    expect(expedienteService.findById).toHaveBeenCalledWith(activation.expedienteId);
    expect(expedienteService.transitionStatus).toHaveBeenCalledTimes(attempts);
    expect(commercialStatusPort.record).toHaveBeenCalledWith(
      activation.serviceProvisioningId,
      'DONE',
      null,
    );
  });

  it('envuelve en CRM_LISTENER_FAILED una transición no clasificada', async () => {
    subscribersService.findByExpedienteId.mockResolvedValue(
      readySubscriber(SubscriberStatus.PROSPECT),
    );
    expedienteService.transitionStatus.mockRejectedValue(new Error('fixture failure'));

    await expect(listener.handle(event())).rejects.toMatchObject({ code: 'CRM_LISTENER_FAILED' });
  });
});
