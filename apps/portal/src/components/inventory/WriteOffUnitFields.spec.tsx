import { useState } from 'react';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { WriteOffReason } from '@iwana/shared';
import { inventoryApi } from '@/lib/api-client';
import { WriteOffsPanel, type WriteOffRequestFormState } from './WriteOffsPanel';
import { WriteOffRespondersLine } from './write-off-responders';

jest.mock('next/navigation', () => {
  const router = { push: jest.fn(), replace: jest.fn() };
  const params = new URLSearchParams();
  return {
    useRouter: () => router,
    usePathname: () => '/dashboard/inventory',
    useSearchParams: () => params,
  };
});
jest.mock('@/lib/api-client', () => {
  const actual = jest.requireActual('@/lib/api-client');
  return {
    ...actual,
    inventoryApi: {
      listLocations: jest.fn(),
      getAsset: jest.fn(() => Promise.resolve(null)),
      mobileUnits: { responders: jest.fn() },
      writeOffs: {
        list: jest.fn(() => Promise.resolve({ data: [], meta: { nextCursor: null, total: 0 } })),
      },
    },
  };
});
jest.mock('./InventoryItemPicker', () => ({ InventoryItemPicker: () => <div /> }));
jest.mock('./InventoryAssetPicker', () => ({ InventoryAssetPicker: () => <div /> }));
jest.mock('./InventoryLocationPicker', () => ({ InventoryLocationPicker: () => <div /> }));

const listLocations = inventoryApi.listLocations as jest.Mock;
const responders = inventoryApi.mobileUnits.responders as jest.Mock;
const onSubmit = jest.fn();
let latest: WriteOffRequestFormState;

function Harness() {
  const [form, setForm] = useState<WriteOffRequestFormState>({
    itemId: 'item-1',
    serializedAssetId: '',
    locationId: 'unit-1',
    quantity: '1',
    reason: WriteOffReason.LOST,
    notes: '',
  });
  latest = form;
  return (
    <WriteOffsPanel
      pending={[]}
      requestForm={form}
      serialControl="none"
      onRequestFormChange={setForm}
      isSubmittingRequest={false}
      requestError={null}
      requestSuccess={null}
      onSubmitRequest={onSubmit}
      userLabelById={new Map()}
      isLoadingPending={false}
      pendingError={null}
      actionError={null}
      processingWriteOffId={null}
      onRefreshPending={jest.fn()}
      onApprove={jest.fn()}
      onReject={jest.fn()}
      onOpenMovement={jest.fn()}
    />
  );
}

const submit = () => screen.getByRole('button', { name: 'Solicitar baja' });
const person = {
  userId: 'user-1',
  displayName: 'Persona Uno',
  active: true,
  role: 'LEAD' as const,
  supportConfirmed: null,
  voided: false,
  voidReason: null,
  away: null,
  startedThatDay: false,
  endedThatDay: false,
};

describe('Baja desde una unidad móvil', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    listLocations.mockResolvedValue({
      data: [{ id: 'unit-1', name: 'Unidad 01' }],
      meta: { hasMore: false, nextCursor: null },
    });
  });

  it('una bodega no pide fecha', async () => {
    listLocations.mockResolvedValue({ data: [], meta: { hasMore: false, nextCursor: null } });
    render(<Harness />);

    await waitFor(() => expect(submit()).toBeEnabled());
    expect(screen.queryByLabelText(/^Fecha/)).not.toBeInTheDocument();
  });

  it('exige la fecha y lista quiénes estaban', async () => {
    const user = userEvent.setup();
    responders.mockResolvedValue({ choice: 'NONE', teams: [{ side: null, people: [person] }] });
    render(<Harness />);

    const date = await screen.findByLabelText(/^Fecha/);
    expect(submit()).toBeDisabled();
    await user.type(date, '2026-01-05');

    expect(await screen.findByText('Persona Uno (responsable)')).toBeInTheDocument();
    expect(responders).toHaveBeenCalledWith('unit-1', { occurredOn: '2026-01-05' });
    await waitFor(() => expect(submit()).toBeEnabled());
  });

  it('pide antes o después del relevo solo cuando la API lo pide, sin nombres sin permiso', async () => {
    const user = userEvent.setup();
    responders.mockResolvedValue({ choice: 'SIDE' });
    render(<Harness />);
    await user.type(await screen.findByLabelText(/^Fecha/), '2026-01-05');

    const after = await screen.findByRole('radio', { name: 'Los de después del relevo' });
    expect(submit()).toBeDisabled();
    await user.click(after);

    expect(latest.side).toBe('AFTER');
    expect(submit()).toBeEnabled();
  });

  it('con dos relevos pide la hora', async () => {
    const user = userEvent.setup();
    responders.mockResolvedValue({ choice: 'TIME', teams: [] });
    render(<Harness />);
    await user.type(await screen.findByLabelText(/^Fecha/), '2026-01-05');

    expect(await screen.findByText(/Ese día hubo más de un relevo/)).toBeInTheDocument();
    expect(submit()).toBeDisabled();
    expect(screen.queryByRole('radio', { name: /relevo/ })).not.toBeInTheDocument();
  });

  it('avisa cuando no hay registro de integrantes', async () => {
    const user = userEvent.setup();
    responders.mockResolvedValue({ choice: 'NONE', teams: [{ side: null, people: [] }] });
    render(<Harness />);
    await user.type(await screen.findByLabelText(/^Fecha/), '2026-01-05');

    expect(
      await screen.findByText('Sin registro de integrantes para esa fecha'),
    ).toBeInTheDocument();
  });

  it('solo muestra quiénes respondían si la clave existe', () => {
    const { container, rerender } = render(<WriteOffRespondersLine responders={undefined} />);
    expect(container).toBeEmptyDOMElement();

    rerender(
      <WriteOffRespondersLine
        responders={{ side: null, chosenBy: null, teams: [{ side: null, people: [person] }] }}
      />,
    );
    expect(container).toHaveTextContent('Integrantes ese día: Persona Uno (responsable)');
  });
});
