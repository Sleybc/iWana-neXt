import { useState } from 'react';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { WfmWorkType, WorkOrderSourceContext } from '@iwana/shared';
import { pressVeil } from '@/test-utils/layer-veil';
import { ScheduleVisitRequestConfirmDialog } from './ScheduleVisitRequestConfirmDialog';

import { setTestAgendaTimeZone } from './agenda-zone.test-double';

jest.mock('./agenda-zone', () => require('./agenda-zone.test-double').agendaZoneDouble());

const visitRequest = {
  id: 'vr-1',
  title: 'Instalación Ana Pérez',
  originLabel: 'Cliente Ana Pérez',
  originContext: WorkOrderSourceContext.CRM,
  workType: WfmWorkType.INSTALLATION,
} as never;

const manualSelectionDraft = {
  technicianId: 'tech-1',
  date: '2026-07-15',
  dayLabel: 'Miércoles 15',
  availabilityLabel: 'Disponible',
  riskMessages: [],
  startTime: '09:00',
  duration: '60',
  source: 'manual' as const,
};

function renderDialog(
  overrides: Partial<Parameters<typeof ScheduleVisitRequestConfirmDialog>[0]> = {},
) {
  const props = {
    open: true,
    visitRequest,
    recommendation: null,
    manualSelectionDraft,
    techniciansById: new Map(),
    isSubmitting: false,
    createWorkOrder: true,
    workOrderNotes: '',
    onOpenChange: jest.fn(),
    onCreateWorkOrderChange: jest.fn(),
    onWorkOrderNotesChange: jest.fn(),
    onConfirm: jest.fn().mockResolvedValue(undefined),
    ...overrides,
  };
  render(<ScheduleVisitRequestConfirmDialog {...props} />);
  return props;
}

describe('ScheduleVisitRequestConfirmDialog', () => {
  it('confirma la agenda desde el pie', async () => {
    const { onConfirm } = renderDialog();

    fireEvent.click(screen.getByRole('button', { name: 'Confirmar agenda' }));

    await waitFor(() => expect(onConfirm).toHaveBeenCalledTimes(1));
  });

  // La franja que se confirma es la de la pared de la empresa: ni la zona del navegador de la
  // prueba (Bogotá, Los Ángeles, Madrid) ni la del servidor la mueven.
  it('muestra la agenda manual en la hora de la empresa', () => {
    renderDialog();

    expect(screen.getByText('Franja:').parentElement).toHaveTextContent(/9:00.*10:00/);
  });

  it('muestra la franja recomendada (14:00Z a 16:00Z) como 9:00 a 11:00 de Bogotá', () => {
    renderDialog({
      manualSelectionDraft: null,
      recommendation: {
        technicianId: 'tech-1',
        scheduledStartAt: '2026-07-15T14:00:00.000Z',
        scheduledEndAt: '2026-07-15T16:00:00.000Z',
        score: 90,
      } as never,
    });

    expect(screen.getByText('Franja:').parentElement).toHaveTextContent(/9:00.*11:00/);
  });

  it('con la empresa en Nueva York, 09:00 del 14-mar-2027 dura 2 h sin correrse por el cambio de hora', () => {
    setTestAgendaTimeZone('America/New_York');
    try {
      renderDialog({
        manualSelectionDraft: {
          ...manualSelectionDraft,
          date: '2027-03-14',
          startTime: '09:00',
          duration: '120',
        },
      });

      expect(screen.getByText('Franja:').parentElement).toHaveTextContent(/9:00.*11:00/);
    } finally {
      setTestAgendaTimeZone(null);
    }
  });

  describe('Duración de la franja que viene del borrador de la agenda', () => {
    it('sin `onDurationChange` (recomendación y agenda manual desde Visitas pendientes) no hay campo', () => {
      renderDialog();

      expect(screen.queryByRole('combobox', { name: 'Duración' })).not.toBeInTheDocument();
    });

    it('con una recomendación no hay campo aunque llegue `onDurationChange`', () => {
      renderDialog({
        manualSelectionDraft: null,
        onDurationChange: jest.fn(),
        recommendation: {
          technicianId: 'tech-1',
          scheduledStartAt: '2026-07-15T14:00:00.000Z',
          scheduledEndAt: '2026-07-15T16:00:00.000Z',
          score: 90,
        } as never,
      });

      expect(screen.queryByRole('combobox', { name: 'Duración' })).not.toBeInTheDocument();
    });

    it('ofrece las duraciones de «Reagendar visita» más la actual y avisa al elegir otra', () => {
      const { onDurationChange } = renderDialog({
        onDurationChange: jest.fn(),
        manualSelectionDraft: { ...manualSelectionDraft, duration: '30' },
      });

      const field = screen.getByRole('combobox', { name: 'Duración' });
      expect(field).toHaveTextContent('30 min');
      fireEvent.click(field);
      expect(screen.getAllByRole('option').map((option) => option.textContent)).toEqual([
        '30 min',
        '45 min',
        '1 h',
        '1 h 30 min',
        '2 h',
        '2 h 30 min',
        '3 h',
      ]);
      fireEvent.click(screen.getByRole('option', { name: '1 h' }));

      expect(onDurationChange).toHaveBeenCalledWith(60);
    });

    it('la línea de la franja muestra la hora de fin de la duración elegida', () => {
      renderDialog({
        onDurationChange: jest.fn(),
        manualSelectionDraft: { ...manualSelectionDraft, duration: '45' },
      });

      expect(screen.getByText('Franja:').parentElement).toHaveTextContent(/9:00.*9:45/);
    });

    it('con un choque muestra el motivo junto al campo y no deja confirmar', () => {
      const { onConfirm } = renderDialog({
        onDurationChange: jest.fn(),
        durationProblem: 'Cruce con otra agenda',
      });

      expect(screen.getByRole('alert')).toHaveTextContent('Cruce con otra agenda');
      expect(screen.getByRole('combobox', { name: 'Duración' })).toHaveAccessibleDescription(
        /Cruce con otra agenda/,
      );
      const confirm = screen.getByRole('button', { name: 'Confirmar agenda' });
      expect(confirm).toBeDisabled();
      fireEvent.click(confirm);
      expect(onConfirm).not.toHaveBeenCalled();
    });
  });

  describe('error al agendar', () => {
    it('muestra el motivo dentro del diálogo, anunciado, y el botón sigue disponible para reintentar', () => {
      const { onConfirm } = renderDialog({
        error: 'La persona ya tiene otra visita en esa franja.',
      });

      const dialog = screen.getByRole('dialog');
      expect(within(dialog).getByRole('alert')).toHaveTextContent(
        'La persona ya tiene otra visita en esa franja.',
      );
      expect(screen.getAllByText(/ya tiene otra visita en esa franja/)).toHaveLength(1);
      fireEvent.click(within(dialog).getByRole('button', { name: 'Confirmar agenda' }));
      expect(onConfirm).toHaveBeenCalledTimes(1);
    });

    it('sin error no hay aviso', () => {
      renderDialog();

      expect(screen.queryByText('No se pudo agendar la visita')).not.toBeInTheDocument();
    });
  });

  it('con una nota escrita, el velo no cierra', () => {
    const { onOpenChange, onWorkOrderNotesChange } = renderDialog();

    fireEvent.change(screen.getByLabelText('Notas para la orden de trabajo'), {
      target: { value: 'Coordinar ingreso' },
    });
    pressVeil();

    expect(onWorkOrderNotesChange).toHaveBeenCalledWith('Coordinar ingreso');
    expect(onOpenChange).not.toHaveBeenCalled();
  });

  it('con la casilla de orden de trabajo cambiada, el velo no cierra', () => {
    const { onOpenChange } = renderDialog();

    fireEvent.click(screen.getByRole('checkbox'));
    pressVeil();

    expect(onOpenChange).not.toHaveBeenCalled();
  });

  it('sin cambios, el velo cierra', () => {
    const { onOpenChange } = renderDialog();

    pressVeil();

    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it('la × no colisiona por prefijo con «Confirmar agenda»', () => {
    renderDialog();

    expect(screen.getByRole('button', { name: 'Cerrar revisión del agendamiento' })).toBeVisible();
    expect(screen.getAllByRole('button', { name: /confirmar agenda/i })).toHaveLength(1);
  });

  it('al cerrar con Escape, el foco vuelve al botón que lo abrió', () => {
    function Harness() {
      const [open, setOpen] = useState(false);
      return (
        <>
          <button type="button" onClick={() => setOpen(true)}>
            Revisar franja
          </button>
          <ScheduleVisitRequestConfirmDialog
            open={open}
            visitRequest={visitRequest}
            recommendation={null}
            manualSelectionDraft={manualSelectionDraft}
            techniciansById={new Map()}
            isSubmitting={false}
            createWorkOrder
            workOrderNotes=""
            onOpenChange={setOpen}
            onCreateWorkOrderChange={jest.fn()}
            onWorkOrderNotesChange={jest.fn()}
            onConfirm={jest.fn()}
          />
        </>
      );
    }
    render(<Harness />);
    const trigger = screen.getByRole('button', { name: 'Revisar franja' });

    fireEvent.click(trigger);
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    fireEvent.keyDown(document, { key: 'Escape' });

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(trigger).toHaveFocus();
  });
});
