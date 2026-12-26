import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { StockIssueStatus, StockIssueType } from '@iwana/shared';
import type { StockIssueDetailRecord } from '@/lib/api-client';
import { StockIssueDetailDrawer } from './StockIssueDetailDrawer';

const issue = {
  id: 'issue-0001',
  status: StockIssueStatus.REQUESTED,
  type: StockIssueType.TECHNICIAN_CUSTODY,
  originLocationId: 'loc-1',
  destinationLocationId: null,
  notes: null,
  createdAt: '2026-07-01T00:00:00.000Z',
  lines: [],
} as unknown as StockIssueDetailRecord;

describe('StockIssueDetailDrawer · acciones según permiso', () => {
  it.each([true, false])('ofrece despachar solo cuando recibe la acción (%s)', (canManage) => {
    render(
      <StockIssueDetailDrawer
        open
        issue={issue}
        itemsById={new Map()}
        locationsById={new Map()}
        onClose={jest.fn()}
        {...(canManage ? { onDispatch: jest.fn(), onEdit: jest.fn(), onCancel: jest.fn() } : {})}
      />,
    );

    expect(screen.queryByRole('heading', { name: 'Confirmar despacho' }) !== null).toBe(canManage);
    expect(screen.queryByRole('button', { name: 'Cancelar salida' }) !== null).toBe(canManage);
    expect(screen.queryByRole('button', { name: 'Editar' }) !== null).toBe(canManage);
  });
});

describe('StockIssueDetailDrawer · despacho rechazado', () => {
  it('muestra el mensaje del servidor, lo trae a la vista y deja editar y cancelar', async () => {
    const message = 'El equipo SN-001 está dañado: envíalo a reparación o solicita su baja.';
    const user = userEvent.setup();
    const onEdit = jest.fn();
    render(
      <StockIssueDetailDrawer
        open
        issue={issue}
        itemsById={new Map()}
        locationsById={new Map()}
        onClose={jest.fn()}
        onDispatch={jest.fn().mockRejectedValue(new Error(message))}
        onEdit={onEdit}
        onCancel={jest.fn()}
      />,
    );

    await user.click(screen.getByRole('button', { name: 'Confirmar despacho' }));

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent(message);
    expect(document.activeElement).toContainElement(alert);
    expect(screen.getByRole('button', { name: 'Cancelar salida' })).toBeEnabled();
    await user.click(screen.getByRole('button', { name: 'Editar' }));
    expect(onEdit).toHaveBeenCalledWith(issue);
  });
});

describe('StockIssueDetailDrawer · consumo interno', () => {
  const view = (patch: Partial<StockIssueDetailRecord>) =>
    render(
      <StockIssueDetailDrawer
        open
        issue={{ ...issue, ...patch }}
        itemsById={new Map()}
        locationsById={new Map()}
        onClose={jest.fn()}
      />,
    );

  it('muestra motivo y centro de costo cuando la salida los tiene', () => {
    view({ reason: 'Reposición de oficina', costCenter: 'CC-ADM' });
    expect(screen.getByText('Motivo')).toBeInTheDocument();
    expect(screen.getByText('Reposición de oficina')).toBeInTheDocument();
    expect(screen.getByText('Centro de costo')).toBeInTheDocument();
    expect(screen.getByText('CC-ADM')).toBeInTheDocument();
  });

  it('sin ellos no los anuncia', () => {
    view({ reason: null, costCenter: null });
    expect(screen.queryByText('Motivo')).not.toBeInTheDocument();
    expect(screen.queryByText('Centro de costo')).not.toBeInTheDocument();
  });
});
