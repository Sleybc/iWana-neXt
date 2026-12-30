import { NotFoundException } from '@nestjs/common';
import {
  ConsentStatus,
  ConsentType,
  ExpedienteStatus,
  TechnicalViabilityResult,
} from '@iwana/shared';
import type { EntityManager } from 'typeorm';
import { ExpedienteRecord } from '../entities/expediente-record.entity';
import { InstallationSchedulingReadAdapter } from '../installation-scheduling-read.adapter';

describe('Puerto CRM: coordinar la instalación de una oportunidad (MOD05 §5.1)', () => {
  const adapter = new InstallationSchedulingReadAdapter();
  const complete = {
    status: ExpedienteStatus.LISTO_PARA_INSTALACION,
    personType: 'NATURAL',
    customerSegment: 'RESIDENCIAL',
    fullName: 'Persona sintética',
    documentType: 'CC',
    documentNumberEncrypted: 'valor-sintetico',
    phonePrimaryEncrypted: 'valor-sintetico',
    address: 'Dirección sintética',
    municipality: 'Municipio sintético',
    stratum: 3,
    interestedPlanId: 'plan-sintetico',
    feasibility: TechnicalViabilityResult.VIABLE,
  };
  const managerFor = (expediente: object | null) => ({
    findOne: jest
      .fn()
      .mockResolvedValue(expediente && Object.assign(new ExpedienteRecord(), expediente)),
    find: jest.fn().mockResolvedValue([
      {
        consentType: ConsentType.TRATAMIENTO_DATOS,
        status: ConsentStatus.ACEPTADO,
        obtainedAt: new Date('2026-01-01T00:00:00Z'),
      },
    ]),
  });
  const run = (manager: ReturnType<typeof managerFor>) =>
    adapter.assertCanScheduleInstallation(
      manager as unknown as EntityManager,
      'tenant-1',
      'expediente-1',
    );

  it.each([ExpedienteStatus.LISTO_PARA_INSTALACION, ExpedienteStatus.INSTALACION_AGENDADA])(
    'en %s con los requisitos completos pasa',
    async (status) => {
      const manager = managerFor({ ...complete, status });
      await expect(run(manager)).resolves.toBeUndefined();
      expect(manager.findOne).toHaveBeenCalledWith(ExpedienteRecord, {
        where: { id: 'expediente-1', tenantId: 'tenant-1' },
      });
      expect(manager.find).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({
          where: { expedienteId: 'expediente-1', tenantId: 'tenant-1' },
        }),
      );
    },
  );

  it('un cliente activo pasa sin comprobar datos', async () => {
    const manager = managerFor({ status: ExpedienteStatus.CLIENTE_ACTIVO });
    await expect(run(manager)).resolves.toBeUndefined();
    expect(manager.find).not.toHaveBeenCalled();
  });

  it('responde 404 si la oportunidad no existe en la empresa', async () => {
    await expect(run(managerFor(null))).rejects.toThrow(NotFoundException);
  });

  it.each([
    [
      'etapa anterior sin faltantes',
      { status: ExpedienteStatus.PRECALIFICADO },
      'Para coordinar la visita, la oportunidad debe pasar a Listo para instalación.',
    ],
    [
      'descartada con faltantes',
      { status: ExpedienteStatus.DESCARTADO, interestedPlanId: null },
      'Para coordinar la visita, la oportunidad debe pasar a Listo para instalación. Falta: plan de interés.',
    ],
    [
      'agendada a la que le faltan datos',
      {
        status: ExpedienteStatus.INSTALACION_AGENDADA,
        phonePrimaryEncrypted: null,
        interestedPlanId: null,
      },
      'Para coordinar la visita falta: teléfono o correo y plan de interés.',
    ],
    [
      'no viable y con otro faltante',
      { feasibility: TechnicalViabilityResult.NOT_VIABLE, municipality: null },
      'La viabilidad técnica es «No viable». Corrige la evaluación o descarta la oportunidad. Además falta: municipio.',
    ],
  ])('rechaza %s', async (_label, overrides, message) => {
    await expect(run(managerFor({ ...complete, ...overrides }))).rejects.toMatchObject({
      status: 400,
      response: { code: 'INSTALLATION_REQUIREMENTS_NOT_MET', message },
    });
  });
});
