// «Reagendar visita» (spec 2026-12-17): CA-RG-04..07, 09, 10, 14..17, 20, 27, 30 y las filas de §4.
import type { ChangeEvent } from 'react';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ScheduleEventStatus, WfmWorkType } from '@iwana/shared';
import type { EligibleAssignee, WfmScheduleEvent } from '@/lib/api-client';
import { ApiError } from '@/lib/api-client';
import { RescheduleVisitDialog, buildReason, validateReschedule } from './RescheduleVisitDialog';

jest.mock('./agenda-zone', () => require('./agenda-zone.test-double').agendaZoneDouble());

let mockWindow: unknown = null;
jest.mock('./useOperatingWindow', () => ({
  useOperatingWindow: () => ({
    operatingWindow: mockWindow,
    isLoadingOperatingWindow: false,
    operatingWindowError: null,
  }),
  getOperatingWindowMessage: () => null,
}));

jest.mock('@iwana/ui', () => {
  const actual = jest.requireActual('@iwana/ui');
  return {
    ...actual,
    Select: ({
      id,
      label,
      value,
      onChange,
      options = [],
      placeholder,
      error,
    }: {
      error?: string;
      id?: string;
      label?: string;
      value?: string;
      onChange?: (event: ChangeEvent<HTMLSelectElement>) => void;
      options?: Array<{ value: string; label: string }>;
      placeholder?: string;
    }) => (
      <div>
        {label && <label htmlFor={id}>{label}</label>}
        <select id={id} aria-label={label} value={value} onChange={onChange}>
          <option value="">{placeholder ?? 'Selecciona'}</option>
          {options.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </select>
        {error && <p>{error}</p>}
      </div>
    ),
  };
});

// Bogotá es UTC-5. Las visitas viven en 2099 para que «hora pasada» solo salga cuando se pide.
const FUTURE = (hour: number) => new Date(`2099-03-10T${String(hour + 5).padStart(2, '0')}:00:00Z`);
const PAST = new Date('2020-03-10T14:00:00Z');

function buildEvent(over: Partial<WfmScheduleEvent> = {}): WfmScheduleEvent {
  return {
    id: 'evt-1',
    title: 'Mantenimiento de fibra',
    type: WfmWorkType.MAINTENANCE,
    status: ScheduleEventStatus.SCHEDULED,
    assignedUserId: 'tech-1',
    scheduledStartAt: FUTURE(9).toISOString(),
    scheduledEndAt: FUTURE(10).toISOString(),
    executionOrderId: null,
    updatedAt: '2026-12-16T10:00:00.000Z',
    ...over,
  } as WfmScheduleEvent;
}

const tech = (id: string, firstName: string): EligibleAssignee =>
  ({
    id,
    firstName,
    lastName: 'Campos',
    email: `${id}@example.com`,
    role: 'TECHNICIAN',
    status: 'ACTIVE',
  }) as never;
const TECHS = [tech('tech-1', 'Luisa'), tech('tech-2', 'Mario')];

function setup(
  props: Partial<React.ComponentProps<typeof RescheduleVisitDialog>> = {},
  event = buildEvent(),
) {
  const onSubmit = jest.fn().mockResolvedValue(undefined);
  const onOpenChange = jest.fn();
  const onRefreshEvent = jest.fn();
  const onDismissed = jest.fn();
  render(
    <RescheduleVisitDialog
      open
      event={event}
      technicians={TECHS}
      techniciansById={new Map(TECHS.map((t) => [t.id, t]))}
      knownEvents={[]}
      canReadPlanning
      onOpenChange={onOpenChange}
      onSubmit={onSubmit}
      onRefreshEvent={onRefreshEvent}
      onDismissed={onDismissed}
      proposal={{
        assignedUserId: 'tech-1',
        scheduledStartAt: FUTURE(14).toISOString(),
        scheduledEndAt: FUTURE(15).toISOString(),
      }}
      {...props}
    />,
  );
  return { onSubmit, onOpenChange, onRefreshEvent, onDismissed, user: userEvent.setup() };
}

const reagendar = () => screen.getByRole('button', { name: 'Reagendar' });
const pickReason = (user: ReturnType<typeof userEvent.setup>, label: string) =>
  user.selectOptions(screen.getByLabelText('Motivo'), label);

beforeEach(() => {
  mockWindow = null;
});

describe('RescheduleVisitDialog', () => {
  it('abre con el título y la nota fija sobre el aviso al cliente (CA-RG-04)', async () => {
    setup();
    expect(await screen.findByRole('heading', { name: 'Reagendar visita' })).toBeInTheDocument();
    expect(screen.getByText(/El cliente no recibe aviso: avísale tú\./)).toBeInTheDocument();
    expect(screen.getByLabelText('Motivo')).toBeInTheDocument();
  });

  it('sin motivo no envía y lo pide (CA-RG-05)', async () => {
    const { onSubmit, user } = setup();
    await user.click(reagendar());
    expect(await screen.findByText('Elige un motivo.')).toBeInTheDocument();
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it('con el valor propuesto envía el motivo visible, `expectedUpdatedAt` y no manda el responsable si no cambió (CA-RG-06)', async () => {
    const { onSubmit, user } = setup();
    await pickReason(user, 'El cliente pidió el cambio');
    await user.click(reagendar());
    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
    const request = onSubmit.mock.calls[0]![0];
    expect(request).toEqual({
      scheduledStartAt: FUTURE(14).toISOString(),
      scheduledEndAt: FUTURE(15).toISOString(),
      reason: 'El cliente pidió el cambio',
      expectedUpdatedAt: '2026-12-16T10:00:00.000Z',
    });
    expect(request).not.toHaveProperty('assignedUserId');
  });

  it('si cambia el responsable lo manda (CA-RG-07)', async () => {
    const { onSubmit, user } = setup();
    await user.selectOptions(screen.getByLabelText('Responsable de agenda'), 'tech-2');
    await pickReason(user, 'Cambió la prioridad de la visita');
    await user.click(reagendar());
    await waitFor(() => expect(onSubmit).toHaveBeenCalled());
    expect(onSubmit.mock.calls[0]![0]).toMatchObject({ assignedUserId: 'tech-2' });
  });

  it('«Otro motivo» pide el texto, lo recorta y viaja como `reason` (CA-RG-09)', async () => {
    const { onSubmit, user } = setup();
    await pickReason(user, 'Otro motivo');
    await user.click(reagendar());
    expect(await screen.findByText('Cuéntanos el motivo.')).toBeInTheDocument();
    expect(onSubmit).not.toHaveBeenCalled();
    await user.type(screen.getByLabelText(/Cuéntanos el motivo/), '   Lluvia fuerte   ');
    await user.click(reagendar());
    await waitFor(() => expect(onSubmit).toHaveBeenCalled());
    expect(onSubmit.mock.calls[0]![0].reason).toBe('Lluvia fuerte');
  });

  it('sin ningún cambio no llama al servidor (CA-RG-10)', async () => {
    const { onSubmit, user } = setup({ proposal: null });
    await pickReason(user, 'El cliente pidió el cambio');
    await user.click(reagendar());
    expect(
      await screen.findByText('No cambiaste el día, la hora, la duración ni el responsable.'),
    ).toBeInTheDocument();
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it('una hora que ya pasó no llama al servidor (CA-RG-14)', async () => {
    const { onSubmit, user } = setup({
      proposal: {
        assignedUserId: 'tech-1',
        scheduledStartAt: PAST.toISOString(),
        scheduledEndAt: new Date(PAST.getTime() + 3600000).toISOString(),
      },
    });
    await pickReason(user, 'El cliente pidió el cambio');
    await user.click(reagendar());
    expect(
      await screen.findAllByText('Elige una hora que todavía no haya pasado.'),
    ).not.toHaveLength(0);
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it('un choque conocido bloquea y no ofrece «Guardar igual» (CA-RG-17)', async () => {
    const other = buildEvent({
      id: 'evt-2',
      scheduledStartAt: FUTURE(14).toISOString(),
      scheduledEndAt: FUTURE(15).toISOString(),
    });
    const { onSubmit, user } = setup({ knownEvents: [other] });
    expect(
      await screen.findByText(/Choca con otra visita de Luisa Campos, de 14:00 a 15:00/),
    ).toBeInTheDocument();
    await pickReason(user, 'El cliente pidió el cambio');
    await user.click(reagendar());
    expect(onSubmit).not.toHaveBeenCalled();
    expect(screen.queryByRole('button', { name: 'Guardar igual' })).not.toBeInTheDocument();
  });

  it('fuera de horario avisa y deja guardar igual si es una visita que no es instalación (CA-RG-15)', async () => {
    mockWindow = {
      status: 'OPEN',
      source: 'COMPANY_HOURS',
      startTime: '08:00:00',
      endTime: '12:00:00',
      reason: null,
    };
    const { onSubmit, user } = setup();
    expect(await screen.findByText('Revisa el horario')).toBeInTheDocument();
    await pickReason(user, 'El cliente pidió el cambio');
    await user.click(reagendar());
    expect(await screen.findByText('¿Guardar de todas formas?')).toBeInTheDocument();
    expect(onSubmit).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: 'Guardar igual' }));
    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
  });

  it('en una instalación la ventana es un límite: bloquea y no ofrece «Guardar igual» (CA-RG-16)', async () => {
    mockWindow = {
      status: 'OPEN',
      source: 'COMPANY_HOURS',
      startTime: '08:00:00',
      endTime: '12:00:00',
      reason: null,
    };
    const { onSubmit, user } = setup({}, buildEvent({ type: WfmWorkType.INSTALLATION }));
    await pickReason(user, 'El cliente pidió el cambio');
    await user.click(reagendar());
    expect(
      await screen.findAllByText(/Las instalaciones se hacen de 08:00 a 12:00/),
    ).not.toHaveLength(0);
    expect(onSubmit).not.toHaveBeenCalled();
    expect(screen.queryByRole('button', { name: 'Guardar igual' })).not.toBeInTheDocument();
  });

  it('el rechazo se lee del `code`, no del mensaje del servidor (CA-RG-20)', async () => {
    const { onSubmit, user } = setup();
    onSubmit.mockRejectedValueOnce(new ApiError(409, 'SCHEDULE_EVENT_CONFLICT', 'MENSAJE CRUDO'));
    await pickReason(user, 'El cliente pidió el cambio');
    await user.click(reagendar());
    expect(
      await screen.findByText(/Luisa Campos ya tiene otra visita en ese horario/),
    ).toBeInTheDocument();
    expect(screen.queryByText(/MENSAJE CRUDO/)).not.toBeInTheDocument();
  });

  it('responsable no elegible: el error queda en el campo, con el foco allí', async () => {
    const { onSubmit, user } = setup();
    onSubmit.mockRejectedValueOnce(new ApiError(400, 'SCHEDULE_ASSIGNEE_NOT_ELIGIBLE', 'x'));
    await pickReason(user, 'El cliente pidió el cambio');
    await user.click(reagendar());
    expect(
      await screen.findByText('Luisa Campos no puede recibir visitas. Elige otro responsable.'),
    ).toBeInTheDocument();
    await waitFor(() => expect(screen.getByLabelText('Responsable de agenda')).toHaveFocus());
  });

  it('«cambiada por otra persona» ofrece «Actualizar visita» y la recarga (CA-RG-27)', async () => {
    const { onSubmit, onRefreshEvent, user } = setup();
    onSubmit.mockRejectedValueOnce(new ApiError(409, 'SCHEDULE_EVENT_CHANGED', 'x'));
    onRefreshEvent.mockResolvedValue(buildEvent({ updatedAt: '2026-12-16T11:00:00.000Z' }));
    await pickReason(user, 'El cliente pidió el cambio');
    await user.click(reagendar());
    await user.click(await screen.findByRole('button', { name: 'Actualizar visita' }));
    await waitFor(() => expect(onRefreshEvent).toHaveBeenCalled());
    await waitFor(() =>
      expect(screen.queryByRole('button', { name: 'Actualizar visita' })).not.toBeInTheDocument(),
    );
    await user.click(reagendar());
    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(2));
    expect(onSubmit.mock.calls[1]![0].expectedUpdatedAt).toBe('2026-12-16T11:00:00.000Z');
  });

  it('si el servidor dice que la visita ya se cerró, queda solo «Cerrar» (CA-RG-30)', async () => {
    const { onSubmit, user } = setup();
    onSubmit.mockRejectedValueOnce(
      new ApiError(409, 'SCHEDULE_EVENT_NOT_RESCHEDULABLE', 'x', {
        status: ScheduleEventStatus.COMPLETED,
      }),
    );
    await pickReason(user, 'El cliente pidió el cambio');
    await user.click(reagendar());
    expect(
      await screen.findByText('Esta visita ya se cerró y no se puede reagendar.'),
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Reagendar' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Cerrar' })).toBeInTheDocument();
  });
});

describe('validateReschedule y buildReason', () => {
  const base = {
    date: '2099-03-10',
    time: '09:00',
    duration: '60',
    assigneeId: 'tech-1',
    reasonKey: 'CLIENT_REQUEST',
    reasonText: '',
  };
  const ctx = {
    current: buildEvent(),
    timeZone: 'America/Bogota',
    now: new Date('2026-12-17T12:00:00Z'),
    installationWindow: null,
  };

  it('el orden es: sin cambios, pasado, motivo y texto', () => {
    expect(validateReschedule(base, ctx).date).toMatch(/No cambiaste/);
    expect(validateReschedule({ ...base, time: '10:00' }, ctx)).toEqual({});
    expect(validateReschedule({ ...base, time: '10:00', reasonKey: '' }, ctx).reasonKey).toBe(
      'Elige un motivo.',
    );
    expect(
      validateReschedule({ ...base, time: '10:00', reasonKey: 'OTHER', reasonText: ' ' }, ctx)
        .reasonText,
    ).toBe('Cuéntanos el motivo.');
    expect(
      validateReschedule(
        { ...base, time: '10:00', reasonKey: 'OTHER', reasonText: 'a'.repeat(121) },
        ctx,
      ).reasonText,
    ).toBe('Cuéntanos el motivo.');
    expect(validateReschedule({ ...base, date: '2020-01-01', time: '10:00' }, ctx).time).toBe(
      'Elige una hora que todavía no haya pasado.',
    );
  });

  it('buildReason usa el texto visible o lo escrito, recortado', () => {
    expect(buildReason({ reasonKey: 'MISSING_MATERIALS', reasonText: '' })).toBe(
      'Faltan materiales o equipo',
    );
    expect(buildReason({ reasonKey: 'OTHER', reasonText: '  hola ' })).toBe('hola');
  });
});
