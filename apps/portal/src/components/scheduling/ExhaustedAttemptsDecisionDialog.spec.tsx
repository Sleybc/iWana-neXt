import { useState } from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import {
  VisitRequestStatus,
  WorkOrderPriority,
  WorkOrderSourceContext,
  WfmWorkType,
} from '@iwana/shared';
import type { WfmVisitRequest } from '@/lib/api-client';
import { pressVeil } from '@/test-utils/layer-veil';
import { ExhaustedAttemptsDecisionDialog } from './ExhaustedAttemptsDecisionDialog';

function buildVisitRequest(overrides: Partial<WfmVisitRequest> = {}): WfmVisitRequest {
  return {
    id: 'vr-exhausted-1',
    tenantId: 'tenant-1',
    status: VisitRequestStatus.REQUIRES_RESCHEDULE,
    originContext: WorkOrderSourceContext.CRM,
    originRef: 'exp-1',
    originLabel: 'Cliente Ana Pérez',
    customerDisplayName: 'Ana Pérez',
    workType: WfmWorkType.INSTALLATION,
    priority: WorkOrderPriority.NORMAL,
    title: 'Instalación Ana Pérez',
    description: null,
    requestedWindowStartAt: null,
    requestedWindowEndAt: null,
    slaDueAt: null,
    address: 'Calle 1',
    municipality: 'EL_COLEGIO',
    sector: null,
    latitude: null,
    longitude: null,
    expedienteId: 'exp-1',
    subscriberId: null,
    ticketId: null,
    contractId: null,
    scheduleEventId: 'evt-1',
    workOrderId: null,
    requestedByUserId: 'user-1',
    scheduledByUserId: null,
    scheduledAt: null,
    cancelledAt: null,
    cancelledByUserId: null,
    cancelReason: null,
    createdAt: '2026-08-01T10:00:00.000Z',
    updatedAt: '2026-08-04T10:00:00.000Z',
    deletedAt: null,
    retryCount: 3,
    lastNonRealizationCauseLabel: 'El cliente no estaba',
    ...overrides,
  };
}

describe('ExhaustedAttemptsDecisionDialog', () => {
  it('con title y nombre null (sin identidad) muestra el tipo de trabajo, no un texto vacío', () => {
    render(
      <ExhaustedAttemptsDecisionDialog
        open
        visitRequest={buildVisitRequest({ title: null, customerDisplayName: null })}
        onOpenChange={jest.fn()}
        onConfirm={jest.fn()}
      />,
    );

    expect(screen.getAllByText('Instalación').length).toBeGreaterThan(0);
  });

  it('no preselecciona ninguna decisión y exige motivo para cerrar', async () => {
    const onConfirm = jest.fn();

    render(
      <ExhaustedAttemptsDecisionDialog
        open
        visitRequest={buildVisitRequest()}
        onOpenChange={jest.fn()}
        onConfirm={onConfirm}
      />,
    );

    expect(screen.getByText('Se agotaron los tres intentos')).toBeInTheDocument();
    expect(screen.getByText('Reagendar de todas formas')).toBeInTheDocument();
    expect(screen.getByText('Cerrar el caso')).toBeInTheDocument();

    const confirmButton = screen.getByRole('button', { name: 'Confirmar decisión' });
    expect(confirmButton).toBeDisabled();

    fireEvent.click(screen.getByLabelText(/Cerrar el caso/i));
    expect(confirmButton).toBeDisabled();

    fireEvent.change(screen.getByLabelText('Motivo del cierre'), {
      target: { value: 'El cliente desistió' },
    });

    expect(confirmButton).not.toBeDisabled();
    fireEvent.click(confirmButton);

    await waitFor(() => {
      expect(onConfirm).toHaveBeenCalledWith('CLOSE_CASE', 'El cliente desistió');
    });
  });

  it('avisa que cerrar el caso también cancela la orden de trabajo', () => {
    render(
      <ExhaustedAttemptsDecisionDialog
        open
        visitRequest={buildVisitRequest()}
        onOpenChange={jest.fn()}
        onConfirm={jest.fn()}
      />,
    );

    expect(screen.getByText(/Si tiene orden de trabajo, también se cancela\./)).toBeInTheDocument();
  });

  it('permite forzar el reagendamiento sin motivo', async () => {
    const onConfirm = jest.fn();

    render(
      <ExhaustedAttemptsDecisionDialog
        open
        visitRequest={buildVisitRequest()}
        onOpenChange={jest.fn()}
        onConfirm={onConfirm}
      />,
    );

    fireEvent.click(screen.getByLabelText(/Reagendar de todas formas/i));
    const confirmButton = screen.getByRole('button', { name: 'Confirmar decisión' });
    expect(confirmButton).not.toBeDisabled();
    fireEvent.click(confirmButton);

    await waitFor(() => {
      expect(onConfirm).toHaveBeenCalledWith('FORCE_RESCHEDULE', undefined);
    });
  });

  // Ola 4 · B1 (remate): diálogo estructurado; el velo respeta el campo tocado (§3.16 req. 5).
  describe('capa del DS', () => {
    it('con una decisión elegida, el velo no cierra y conserva la elección y el motivo', () => {
      const onOpenChange = jest.fn();
      render(
        <ExhaustedAttemptsDecisionDialog
          open
          visitRequest={buildVisitRequest()}
          onOpenChange={onOpenChange}
          onConfirm={jest.fn()}
        />,
      );

      fireEvent.click(screen.getByLabelText(/Cerrar el caso/i));
      fireEvent.change(screen.getByLabelText('Motivo del cierre'), {
        target: { value: 'El cliente desistió' },
      });
      pressVeil();

      expect(onOpenChange).not.toHaveBeenCalled();
      expect(screen.getByLabelText('Motivo del cierre')).toHaveValue('El cliente desistió');
    });

    it('sin cambios, el velo cierra', () => {
      const onOpenChange = jest.fn();
      render(
        <ExhaustedAttemptsDecisionDialog
          open
          visitRequest={buildVisitRequest()}
          onOpenChange={onOpenChange}
          onConfirm={jest.fn()}
        />,
      );

      pressVeil();

      expect(onOpenChange).toHaveBeenCalledWith(false);
    });

    it('al cerrar con Escape, el foco vuelve al botón que lo abrió', () => {
      function Harness() {
        const [open, setOpen] = useState(false);
        return (
          <>
            <button type="button" onClick={() => setOpen(true)}>
              Decidir
            </button>
            <ExhaustedAttemptsDecisionDialog
              open={open}
              visitRequest={buildVisitRequest()}
              onOpenChange={setOpen}
              onConfirm={jest.fn()}
            />
          </>
        );
      }
      render(<Harness />);
      const trigger = screen.getByRole('button', { name: 'Decidir' });

      fireEvent.click(trigger);
      expect(screen.getByRole('dialog')).toBeInTheDocument();
      fireEvent.keyDown(document, { key: 'Escape' });

      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
      expect(trigger).toHaveFocus();
    });
  });
});
