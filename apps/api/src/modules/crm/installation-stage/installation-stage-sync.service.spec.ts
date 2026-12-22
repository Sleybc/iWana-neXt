import {
  ConflictException,
  InternalServerErrorException,
  UnprocessableEntityException,
} from '@nestjs/common';
import type { DataSource } from 'typeorm';
import { ExpedienteStatus } from '@iwana/shared';
import type { ExpedienteService } from '../expedientes/expediente.service';
import type {
  InstallationVisitProgress,
  WfmInstallationVisitReadPort,
} from '../../wfm/ports/wfm-installation-visit-read.port';
import {
  InstallationStageSyncService,
  decideInstallationStage,
} from './installation-stage-sync.service';

const query = jest.fn();
jest.mock('@iwana/db', () => ({
  ...jest.requireActual('@iwana/db'),
  runInTenantSchema: (_ds: unknown, _schema: string, fn: (qr: unknown) => unknown) => fn({ query }),
  TenantContext: { getOrThrow: () => ({ tenantId: 'ten-1', schemaName: 'tenant_test' }) },
}));

const S = ExpedienteStatus;
type Outcome = InstallationVisitProgress['lastOutcome'];
const executed: Outcome = { result: 'EXECUTED', causeCode: null, causeLabel: null };
const cancelled: Outcome = { result: 'CANCELLED', causeCode: null, causeLabel: null };
const notPerformed: Outcome = {
  result: 'NOT_PERFORMED',
  causeCode: 'CLIENTE_AUSENTE',
  causeLabel: 'Cliente ausente',
};
const active = (lastOutcome: Outcome = null): InstallationVisitProgress => ({
  state: 'ACTIVE',
  lastOutcome,
});
const none = (lastOutcome: Outcome): InstallationVisitProgress => ({ state: 'NONE', lastOutcome });

const SCHEDULED = {
  targetStatus: S.INSTALACION_AGENDADA,
  reason: 'Visita de instalación agendada.',
};
const returned = (reason: string) => ({ targetStatus: S.LISTO_PARA_INSTALACION, reason });

describe('decideInstallationStage', () => {
  it.each<[string, ExpedienteStatus, InstallationVisitProgress, unknown]>([
    ['lista con visita vigente', S.LISTO_PARA_INSTALACION, active(), SCHEDULED],
    [
      'lista con visita nueva tras cancelar',
      S.LISTO_PARA_INSTALACION,
      active(cancelled),
      SCHEDULED,
    ],
    ['lista sin visita', S.LISTO_PARA_INSTALACION, none(cancelled), null],
    ['agendada con visita vigente', S.INSTALACION_AGENDADA, active(notPerformed), null],
    [
      'agendada y cancelada',
      S.INSTALACION_AGENDADA,
      none(cancelled),
      returned('Visita cancelada.'),
    ],
    [
      'agendada y no realizada con causa',
      S.INSTALACION_AGENDADA,
      none(notPerformed),
      returned('Instalación no realizada: Cliente ausente.'),
    ],
    [
      'cancelada con causa de catálogo',
      S.INSTALACION_AGENDADA,
      none({ ...notPerformed!, result: 'CANCELLED' }),
      returned('Instalación no realizada: Cliente ausente.'),
    ],
    [
      'agendada y no realizada sin causa de catálogo',
      S.INSTALACION_AGENDADA,
      none({ result: 'NOT_PERFORMED', causeCode: null, causeLabel: null }),
      returned('Instalación no realizada.'),
    ],
    ['agendada y ejecutada', S.INSTALACION_AGENDADA, none(executed), null],
    ['agendada sin ningún desenlace', S.INSTALACION_AGENDADA, none(null), null],
  ])('%s', (_name, status, visit, expected) => {
    expect(decideInstallationStage(status, visit)).toEqual(expected);
  });

  const untouched = Object.values(S).filter(
    (status) => status !== S.LISTO_PARA_INSTALACION && status !== S.INSTALACION_AGENDADA,
  );
  it.each(untouched)('no mueve %s', (status) => {
    for (const visit of [active(), none(cancelled), none(notPerformed), none(executed)]) {
      expect(decideInstallationStage(status, visit)).toBeNull();
    }
  });
});

describe('InstallationStageSyncService', () => {
  const getInstallationVisitProgress = jest.fn();
  const transitionStatus = jest.fn();
  const service = new InstallationStageSyncService(
    {} as DataSource,
    { getInstallationVisitProgress } as unknown as WfmInstallationVisitReadPort,
    { transitionStatus } as unknown as ExpedienteService,
  );
  const changed = () => new ConflictException({ code: 'EXPEDIENTE_CHANGED', message: 'cambió' });

  beforeEach(() => {
    jest.resetAllMocks();
    transitionStatus.mockResolvedValue({});
  });

  it('mueve con el actor de sistema y exige la etapa sobre la que decidió', async () => {
    query
      .mockResolvedValueOnce([{ status: S.LISTO_PARA_INSTALACION }])
      .mockResolvedValueOnce([{ status: S.INSTALACION_AGENDADA }]);
    getInstallationVisitProgress.mockResolvedValue(active());

    await expect(service.sync('exp-1')).resolves.toBe('SCHEDULED');

    expect(query).toHaveBeenCalledWith(expect.any(String), ['ten-1', 'exp-1']);
    expect(transitionStatus).toHaveBeenCalledTimes(1);
    expect(transitionStatus).toHaveBeenCalledWith('exp-1', SCHEDULED, 'installation-stage-sync', {
      expectedStatus: S.LISTO_PARA_INSTALACION,
    });
  });

  it('devuelve la etapa cuando la visita termina sin instalar', async () => {
    query
      .mockResolvedValueOnce([{ status: S.INSTALACION_AGENDADA }])
      .mockResolvedValueOnce([{ status: S.LISTO_PARA_INSTALACION }]);
    getInstallationVisitProgress.mockResolvedValue(none(notPerformed));
    await expect(service.sync('exp-1')).resolves.toBe('RETURNED');
    expect(transitionStatus).toHaveBeenCalledTimes(1);
  });

  it('si la visita se agenda entre la lectura y el cambio, comprueba de nuevo y la deja agendada', async () => {
    query
      .mockResolvedValueOnce([{ status: S.INSTALACION_AGENDADA }])
      .mockResolvedValueOnce([{ status: S.LISTO_PARA_INSTALACION }])
      .mockResolvedValueOnce([{ status: S.INSTALACION_AGENDADA }]);
    getInstallationVisitProgress.mockResolvedValueOnce(none(cancelled)).mockResolvedValue(active());

    await expect(service.sync('exp-1')).resolves.toBe('SCHEDULED');
    expect(transitionStatus.mock.calls.map(([, change]) => change)).toEqual([
      returned('Visita cancelada.'),
      SCHEDULED,
    ]);
  });

  it('si la comprobación posterior falla, el aviso se reintenta', async () => {
    query.mockResolvedValueOnce([{ status: S.INSTALACION_AGENDADA }]);
    query.mockRejectedValueOnce(new Error('conexión caída'));
    getInstallationVisitProgress.mockResolvedValue(none(cancelled));
    await expect(service.sync('exp-1')).rejects.toThrow('conexión caída');
  });

  it('termina sin consultar la agenda si no existe o está en otra etapa', async () => {
    query.mockResolvedValueOnce([]).mockResolvedValueOnce([{ status: S.CLIENTE_ACTIVO }]);
    await expect(service.sync('exp-1')).resolves.toBe('NOT_FOUND');
    await expect(service.sync('exp-1')).resolves.toBe('NO_CHANGE');
    expect(getInstallationVisitProgress).not.toHaveBeenCalled();
  });

  it('ante EXPEDIENTE_CHANGED relee y decide de nuevo', async () => {
    query
      .mockResolvedValueOnce([{ status: S.INSTALACION_AGENDADA }])
      .mockResolvedValueOnce([{ status: S.DESCARTADO }]);
    getInstallationVisitProgress.mockResolvedValue(none(cancelled));
    transitionStatus.mockRejectedValueOnce(changed());

    await expect(service.sync('exp-1')).resolves.toBe('NO_CHANGE');
    expect(transitionStatus).toHaveBeenCalledTimes(1);
  });

  it('si la etapa no deja de cambiar, falla para que la cola reintente', async () => {
    query.mockResolvedValue([{ status: S.INSTALACION_AGENDADA }]);
    getInstallationVisitProgress.mockResolvedValue(none(cancelled));
    transitionStatus.mockRejectedValue(changed());

    await expect(service.sync('exp-1')).rejects.toThrow('La etapa no se estabilizó');
    expect(transitionStatus).toHaveBeenCalledTimes(5);
  });

  it('una regla de CRM que lo impide termina sin reintentar', async () => {
    query.mockResolvedValue([{ status: S.INSTALACION_AGENDADA }]);
    getInstallationVisitProgress.mockResolvedValue(none(cancelled));
    transitionStatus.mockRejectedValue(
      new UnprocessableEntityException({ code: 'EXPEDIENTE_DATA_AUTHORIZATION_REQUIRED' }),
    );
    await expect(service.sync('exp-1')).resolves.toBe('REJECTED');
    expect(transitionStatus).toHaveBeenCalledTimes(1);
  });

  it.each([new Error('conexión caída'), new InternalServerErrorException()])(
    'un fallo técnico se propaga',
    async (error) => {
      query.mockResolvedValue([{ status: S.INSTALACION_AGENDADA }]);
      getInstallationVisitProgress.mockResolvedValue(none(cancelled));
      transitionStatus.mockRejectedValue(error);
      await expect(service.sync('exp-1')).rejects.toBe(error);
    },
  );
});
