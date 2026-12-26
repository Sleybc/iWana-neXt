import { VisitRequestStatus, WorkOrderSourceContext } from '@iwana/shared';
import type { WfmVisitRequest } from '@/lib/api-client';
import {
  filterActionablePendingVisitRequests,
  formatVisitRequestLocationLabel,
  formatVisitRequestTerritory,
  getVisitRequestOriginLabel,
  getVisitRequestMissingFields,
  getVisitRequestRetryChip,
  getVisitRequestTitle,
  hydratePendingVisitFiltersFromSearchParams,
  requiresAttemptDecision,
} from './pending-visits-ui';

describe('getVisitRequestOriginLabel', () => {
  it('renders a friendly label for task-originated visit requests', () => {
    expect(getVisitRequestOriginLabel(WorkOrderSourceContext.TASKS)).toBe('Tareas');
  });

  it('renders a product label for commercial-origin visit requests', () => {
    expect(getVisitRequestOriginLabel(WorkOrderSourceContext.CRM)).toBe('Oportunidades');
  });
});

describe('pending-visits-ui territory formatting', () => {
  it('should format municipality codes using business labels', () => {
    expect(formatVisitRequestLocationLabel('EL_COLEGIO')).toBe('El Colegio');
    expect(formatVisitRequestLocationLabel('SAN_ANTONIO_DEL_TEQUENDAMA')).toBe(
      'San Antonio del Tequendama',
    );
  });

  it('should format unknown snake case sectors with sentence case', () => {
    expect(formatVisitRequestLocationLabel('LOS_MANGOS_DEL_SUR')).toBe('Los Mangos del Sur');
  });

  it('should compose municipality and sector for the inbox and detail panel', () => {
    expect(formatVisitRequestTerritory('EL_COLEGIO', 'LOS_MANGOS_DEL_SUR')).toBe(
      'El Colegio · Los Mangos del Sur',
    );
    expect(formatVisitRequestTerritory('', '')).toBe('Municipio no definido');
  });
});

describe('filterActionablePendingVisitRequests', () => {
  it('incluye solo estados programables: excluye agendadas, en ejecución y cerradas', () => {
    const visitRequests = [
      { id: 'pending', status: VisitRequestStatus.PENDING },
      { id: 'ready', status: VisitRequestStatus.READY_TO_SCHEDULE },
      { id: 'reschedule', status: VisitRequestStatus.REQUIRES_RESCHEDULE },
      { id: 'scheduled', status: VisitRequestStatus.SCHEDULED },
      { id: 'in-execution', status: VisitRequestStatus.IN_EXECUTION },
      { id: 'closed', status: VisitRequestStatus.CLOSED },
      { id: 'cancelled', status: VisitRequestStatus.CANCELLED },
      { id: 'rejected', status: VisitRequestStatus.REJECTED },
      { id: 'expired', status: VisitRequestStatus.EXPIRED },
    ] as const;

    expect(filterActionablePendingVisitRequests([...visitRequests] as WfmVisitRequest[])).toEqual([
      expect.objectContaining({ id: 'pending' }),
      expect.objectContaining({ id: 'ready' }),
      expect.objectContaining({ id: 'reschedule' }),
    ]);
  });
});

describe('hydratePendingVisitFiltersFromSearchParams (CA-V2-05 / I-2)', () => {
  it('acepta «OPEN», los tres estados que cuenta «Por agendar»', () => {
    expect(
      hydratePendingVisitFiltersFromSearchParams(new URLSearchParams('status=OPEN')).status,
    ).toBe('OPEN');
  });

  it('inicializa status desde la dirección y descarta inválidos', () => {
    expect(
      hydratePendingVisitFiltersFromSearchParams(new URLSearchParams('status=READY_TO_SCHEDULE'))
        .status,
    ).toBe(VisitRequestStatus.READY_TO_SCHEDULE);

    expect(
      hydratePendingVisitFiltersFromSearchParams(new URLSearchParams('status=NOPE')).status,
    ).toBe('');
  });
});

describe('getVisitRequestRetryChip / requiresAttemptDecision', () => {
  it('emite chip de intento con status REQUIRES_RESCHEDULE del contrato', () => {
    const chip = getVisitRequestRetryChip({
      status: VisitRequestStatus.REQUIRES_RESCHEDULE,
      retryCount: 2,
      lastNonRealizationCauseLabel: 'El cliente no estaba',
    } as WfmVisitRequest);

    expect(chip).toEqual(
      expect.objectContaining({
        label: 'Intento 2 de 3',
        variant: 'warning',
      }),
    );
  });

  it('emite Requiere decisión solo con REQUIRES_RESCHEDULE y 3 intentos', () => {
    const exhausted = {
      status: VisitRequestStatus.REQUIRES_RESCHEDULE,
      retryCount: 3,
    } as WfmVisitRequest;

    expect(getVisitRequestRetryChip(exhausted)?.label).toBe('Requiere decisión');
    expect(requiresAttemptDecision(exhausted)).toBe(true);

    expect(
      requiresAttemptDecision({
        status: VisitRequestStatus.READY_TO_SCHEDULE,
        retryCount: 3,
      } as WfmVisitRequest),
    ).toBe(false);
  });
});

describe('ADR-120 D2: título y dirección restringidos', () => {
  const base = { workType: 'INSTALLATION', address: null, municipality: 'Bogotá' };

  it('el título null cae al tipo de trabajo, no a un vacío', () => {
    expect(getVisitRequestTitle({ title: null, workType: 'INSTALLATION' } as never)).toBe(
      'Instalación',
    );
    expect(getVisitRequestTitle({ title: 'Visita norte', workType: 'INSTALLATION' } as never)).toBe(
      'Visita norte',
    );
  });

  it('una dirección restringida no cuenta como dato faltante; una vacía sí', () => {
    expect(getVisitRequestMissingFields(base as never)).toEqual(['Dirección operativa']);
    expect(getVisitRequestMissingFields(base as never, { addressRestricted: true })).toEqual([]);
  });
});
