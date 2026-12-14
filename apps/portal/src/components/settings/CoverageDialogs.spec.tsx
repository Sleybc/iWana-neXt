import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { pressVeil } from '@/test-utils/layer-veil';
import { CoverageNodeDialog } from './CoverageNodeDialog';
import { CoverageZoneDialog } from './CoverageZoneDialog';

describe('Diálogos de cobertura', () => {
  it('nodo: sin cambios el velo cierra y con un campo tocado no', async () => {
    const onOpenChange = jest.fn();
    const user = userEvent.setup();
    render(
      <CoverageNodeDialog
        open
        canEdit
        isSubmitting={false}
        node={null}
        defaultCoordinates={null}
        onOpenChange={onOpenChange}
        onSubmit={jest.fn()}
      />,
    );
    expect(await screen.findByRole('dialog', { name: 'Nuevo nodo' })).toBeInTheDocument();

    pressVeil();
    expect(onOpenChange).toHaveBeenCalledWith(false);

    onOpenChange.mockClear();
    await user.type(screen.getByLabelText('Nombre'), 'Nodo norte');
    pressVeil();
    expect(onOpenChange).not.toHaveBeenCalled();
  });

  it('nodo: envía los valores con la casilla «Nodo activo»', async () => {
    const onSubmit = jest.fn().mockResolvedValue(undefined);
    const user = userEvent.setup();
    render(
      <CoverageNodeDialog
        open
        canEdit
        isSubmitting={false}
        node={null}
        defaultCoordinates={null}
        onOpenChange={jest.fn()}
        onSubmit={onSubmit}
      />,
    );

    await user.type(await screen.findByLabelText('Nombre'), 'Nodo norte');
    await user.click(screen.getByRole('checkbox', { name: 'Nodo activo' }));
    await user.click(screen.getByRole('button', { name: 'Crear nodo' }));

    await waitFor(() =>
      expect(onSubmit).toHaveBeenCalledWith(
        expect.objectContaining({ name: 'Nodo norte', isActive: false }),
      ),
    );
  });

  it('zona: con un campo tocado el velo no cierra', async () => {
    const onOpenChange = jest.fn();
    const user = userEvent.setup();
    render(
      <CoverageZoneDialog
        open
        canEdit
        isSubmitting={false}
        zone={null}
        onOpenChange={onOpenChange}
        onSubmit={jest.fn()}
      />,
    );
    expect(await screen.findByRole('dialog', { name: 'Nueva zona' })).toBeInTheDocument();

    await user.type(screen.getByLabelText('Nombre'), 'Zona sur');
    pressVeil();
    expect(onOpenChange).not.toHaveBeenCalled();
  });
});
