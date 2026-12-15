import { useState } from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { WfmWorkType } from '@iwana/shared';
import { pressVeil } from '@/test-utils/layer-veil';
import { MoveEventToPendingDialog } from './MoveEventToPendingDialog';

jest.mock('./agenda-zone', () => require('./agenda-zone.test-double').agendaZoneDouble());

function buildEvent() {
  return {
    id: 'evt-001',
    type: WfmWorkType.INSTALLATION,
    status: 'SCHEDULED',
    title: 'Alta fibra barrio sur',
    // 08:00 a 10:00 de Bogotá (UTC−5).
    scheduledStartAt: '2026-07-15T13:00:00.000Z',
    scheduledEndAt: '2026-07-15T15:00:00.000Z',
  } as never;
}

function renderDialog(overrides: Partial<Parameters<typeof MoveEventToPendingDialog>[0]> = {}) {
  const props = {
    open: true,
    event: buildEvent(),
    error: null,
    isSubmitting: false,
    onOpenChange: jest.fn(),
    onConfirm: jest.fn().mockResolvedValue(undefined),
    ...overrides,
  };
  render(<MoveEventToPendingDialog {...props} />);
  return props;
}

describe('MoveEventToPendingDialog', () => {
  it('envía el motivo recortado al confirmar', async () => {
    const { onConfirm } = renderDialog();

    fireEvent.change(screen.getByLabelText('Motivo opcional'), {
      target: { value: '  Cliente pidió otra ventana  ' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Confirmar movimiento' }));

    await waitFor(() => expect(onConfirm).toHaveBeenCalledWith('Cliente pidió otra ventana'));
  });

  it('envía null si no hay motivo', async () => {
    const { onConfirm } = renderDialog();

    fireEvent.click(screen.getByRole('button', { name: 'Confirmar movimiento' }));

    await waitFor(() => expect(onConfirm).toHaveBeenCalledWith(null));
  });

  it('con el motivo escrito, el velo no cierra y conserva el texto', () => {
    const { onOpenChange } = renderDialog();

    fireEvent.change(screen.getByLabelText('Motivo opcional'), {
      target: { value: 'Falta validar acceso' },
    });
    pressVeil();

    expect(onOpenChange).not.toHaveBeenCalled();
    expect(screen.getByLabelText('Motivo opcional')).toHaveValue('Falta validar acceso');
  });

  it('sin cambios, el velo cierra', () => {
    const { onOpenChange } = renderDialog();

    pressVeil();

    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it('la × no colisiona por prefijo con la acción «Mover a pendientes»', () => {
    renderDialog();

    expect(
      screen.getByRole('button', { name: 'Cerrar movimiento a pendientes' }),
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /mover a pendientes/i })).not.toBeInTheDocument();
  });

  it('en envío bloquea el velo y deja inerte el cuerpo', () => {
    const { onOpenChange } = renderDialog({ isSubmitting: true });

    pressVeil();

    expect(onOpenChange).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Cancelar' })).toBeDisabled();
  });

  it('al cerrar con Escape, el foco vuelve al botón que lo abrió', () => {
    function Harness() {
      const [open, setOpen] = useState(false);
      return (
        <>
          <button type="button" onClick={() => setOpen(true)}>
            Mover a pendientes
          </button>
          <MoveEventToPendingDialog
            open={open}
            event={buildEvent()}
            error={null}
            isSubmitting={false}
            onOpenChange={setOpen}
            onConfirm={jest.fn()}
          />
        </>
      );
    }
    render(<Harness />);
    const trigger = screen.getByRole('button', { name: 'Mover a pendientes' });

    fireEvent.click(trigger);
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    fireEvent.keyDown(document, { key: 'Escape' });

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(trigger).toHaveFocus();
  });
});
