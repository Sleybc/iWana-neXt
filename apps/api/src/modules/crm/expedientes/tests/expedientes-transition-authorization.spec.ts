import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { ConsentStatus, ConsentType, ExpedienteStatus } from '@iwana/shared';
import { encryptAes256Gcm, parseEncryptionKeyHex } from '../../../../common/crypto/aes-gcm.util';
import { CompletenessCalculator } from '../completeness-calculator.service';
import { INSTALLATION_STAGE_SYSTEM_ACTOR } from '../crm-system-actor';
import { ConsentRecord } from '../entities/consent-record-v2.entity';
import { ExpedienteRecord } from '../entities/expediente-record.entity';
import { ExpedienteSectionCompletenessService } from '../expediente-section-completeness.service';
import { ExpedienteService } from '../expediente.service';
import { ExpedientesController } from '../expedientes.controller';
import { StatusTransitionService } from '../status-transition.service';

const mockRunInTenantSchema = jest.fn();

jest.mock('@iwana/db', () => {
  const actual = jest.requireActual('@iwana/db') as Record<string, unknown>;
  return {
    ...actual,
    runInTenantSchema: (...args: unknown[]) => mockRunInTenantSchema(...args),
    TenantContext: {
      getOrThrow: () => ({ tenantId: 'ten-1', schemaName: 'tenant_test', tenantSlug: 'test' }),
    },
  };
});

/** Paso a «Listo para instalación» por el controlador, con el validador y el avance reales. */
describe('ExpedientesController: autorización al pasar a Listo para instalación', () => {
  const authorization = {
    consentType: ConsentType.TRATAMIENTO_DATOS,
    status: ConsentStatus.ACEPTADO,
    obtainedAt: new Date('2026-12-01T00:00:00Z'),
    revokedAt: null,
  };
  const encrypted = (value: string) =>
    encryptAes256Gcm(value, parseEncryptionKeyHex('0123456789abcdef'.repeat(4)));
  const enoughProgress = {
    documentNumberEncrypted: encrypted('1000000001'),
    phonePrimaryEncrypted: encrypted('3000000001'),
    fullName: 'Oportunidad sintética',
    personType: 'PERSONA_NATURAL',
    documentType: 'CC',
    identityVerified: 'VERIFIED',
    address: 'Dirección sintética',
    municipality: 'Municipio sintético',
    department: 'Departamento sintético',
    postalCode: '00000',
    stratum: 2,
    neighborhood: 'Sector sintético',
    latitude: 4.5,
    longitude: -74,
    feasibility: 'VIABLE',
    candidateTechnologies: ['FIBER'],
    evaluationSource: 'MAP',
    technicalConfidence: 'HIGH',
    acquisitionChannel: 'WEB',
    interestedPlanId: 'plan-sintetico',
    documentSupports: {
      identity_document: { versions: [{ id: 'v1' }] },
      utility_bill: { versions: [{ id: 'v2' }] },
    },
  };

  function setup(
    data: Record<string, unknown>,
    consents: unknown[],
    lockedData: () => Record<string, unknown> = () => ({}),
  ) {
    const expediente = {
      id: 'exp-1',
      status: ExpedienteStatus.EN_COTIZACION,
      createdBy: 'user-1',
      ...data,
    } as unknown as ExpedienteRecord;
    const save = jest.fn(async (_entity: unknown, value: unknown) => value);
    const manager = {
      findOne: async (_entity: unknown, options?: { lock?: unknown }) => ({
        ...expediente,
        ...(options?.lock ? lockedData() : {}),
      }),
      find: async (entity: unknown) => (entity === ConsentRecord ? consents : []),
      create: (_entity: unknown, value: unknown) => value,
      save,
      update: jest.fn(),
    };
    mockRunInTenantSchema.mockImplementation(async (_ds, _schema, callback) =>
      callback({ manager }),
    );

    const calculator = new CompletenessCalculator(
      {} as never,
      new ExpedienteSectionCompletenessService(),
      { findByExpedienteId: async () => [] } as never,
    );
    const service = new ExpedienteService(
      {} as never,
      { getOrThrow: () => '0123456789abcdef'.repeat(4) } as never,
      { log: jest.fn() } as never,
      calculator,
      { findById: async () => null } as never,
      { emitAsync: async () => [] } as never,
      { findSummaryByExpedienteId: async () => null } as never,
    );
    const controller = new ExpedientesController(
      service,
      new StatusTransitionService({} as never, calculator, {} as never),
      calculator,
      { getRecommendation: async () => null } as never,
      {} as never,
      {} as never,
      {} as never,
    );
    const advance = (targetStatus = ExpedienteStatus.LISTO_PARA_INSTALACION) =>
      controller.transitionStatus('exp-1', { targetStatus }, { sub: 'user-1' } as never);

    return { advance, save, service };
  }

  it.each([
    ['y sin los requisitos', {}],
    ['aunque el resto de datos alcance', enoughProgress],
  ])('sin autorización %s responde 422 y no guarda', async (_caso, data) => {
    const { advance, save } = setup(data, []);

    await expect(advance()).rejects.toMatchObject({
      constructor: UnprocessableEntityException,
      response: { code: 'EXPEDIENTE_DATA_AUTHORIZATION_REQUIRED' },
    });
    expect(save).not.toHaveBeenCalled();
  });

  it.each([ExpedienteStatus.DESCARTADO, ExpedienteStatus.CLIENTE_ACTIVO])(
    'desde %s responde 409 aun con avance y autorización, y sin ellos',
    async (status) => {
      for (const [data, consents] of [
        [enoughProgress, [authorization]],
        [{}, []],
      ] as const) {
        const { advance, save } = setup({ ...data, status }, [...consents]);

        await expect(advance()).rejects.toMatchObject({
          constructor: ConflictException,
          response: { code: 'EXPEDIENTE_STAGE_CLOSED' },
        });
        expect(save).not.toHaveBeenCalled();
      }
    },
  );

  it('el cierre sin permiso sigue respondiendo 403 sobre una descartada', async () => {
    const { advance } = setup({ status: ExpedienteStatus.DESCARTADO }, []);

    await expect(advance(ExpedienteStatus.CLIENTE_ACTIVO)).rejects.toMatchObject({
      constructor: ForbiddenException,
      response: { code: 'EXPEDIENTE_CLOSE_EXCEPTION_FORBIDDEN' },
    });
  });

  it('con autorización y sin los requisitos conserva el rechazo del pipeline', async () => {
    const { advance, save } = setup({}, [authorization]);

    await expect(advance()).rejects.toMatchObject({
      constructor: BadRequestException,
      response: { code: 'INVALID_STATUS_TRANSITION' },
    });
    expect(save).not.toHaveBeenCalled();
  });

  it('con autorización y los requisitos pasa', async () => {
    const { advance, save } = setup(enoughProgress, [authorization]);

    await expect(advance()).resolves.toEqual(
      expect.objectContaining({
        installationReadiness: expect.objectContaining({ canTransition: true }),
      }),
    );
    expect(save).toHaveBeenCalledWith(
      ExpedienteRecord,
      expect.objectContaining({ status: ExpedienteStatus.LISTO_PARA_INSTALACION }),
    );
  });

  it('si un requisito falta al guardar responde 400 y no cambia la etapa (CA-7)', async () => {
    let removed = false;
    const { advance, save } = setup(enoughProgress, [authorization], () =>
      removed ? { address: null } : {},
    );
    const validate = StatusTransitionService.prototype.validateTransition;
    const spy = jest
      .spyOn(StatusTransitionService.prototype, 'validateTransition')
      .mockImplementation(async function (this: StatusTransitionService, id, target) {
        const result = await validate.call(this, id, target);
        removed = true;
        return result;
      });

    await expect(advance()).rejects.toMatchObject({
      constructor: BadRequestException,
      response: {
        code: 'INVALID_STATUS_TRANSITION',
        missingFields: ['Dirección: Dirección principal'],
      },
    });
    expect(save).not.toHaveBeenCalled();
    spy.mockRestore();
  });

  it('el retroceso automático por la visita no exige los requisitos del paso', async () => {
    const { save, service } = setup({ status: ExpedienteStatus.INSTALACION_AGENDADA }, [
      authorization,
    ]);

    await service.transitionStatus(
      'exp-1',
      { targetStatus: ExpedienteStatus.LISTO_PARA_INSTALACION, reason: 'Visita cancelada.' },
      INSTALLATION_STAGE_SYSTEM_ACTOR,
    );

    expect(save).toHaveBeenCalledWith(
      ExpedienteRecord,
      expect.objectContaining({ status: ExpedienteStatus.LISTO_PARA_INSTALACION }),
    );
  });
});
