import { randomUUID } from 'node:crypto';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import {
  InventoryTrackingMode,
  SerializedAssetStatus,
  WriteOffReason,
  WriteOffStatus,
} from '@iwana/shared';
import {
  ApiError,
  inventoryApi,
  type ReturnAssetDto,
  type SaleMovementDto,
} from '@/lib/api-client';
import { InventoryClient } from './InventoryClient';

jest.mock('next/navigation', () => {
  const router = { push: jest.fn(), replace: jest.fn() };
  const params = new URLSearchParams();
  return {
    usePathname: () => '/dashboard/inventory',
    useRouter: () => router,
    useSearchParams: () => params,
  };
});

jest.mock('@/components/auth/AuthProvider', () => {
  const auth = {
    user: { id: 'user-1', role: 'ADMIN', type: 'tenant', tenantId: 'tenant-1' },
    isAuthenticated: true,
    isLoading: false,
  };
  return { useAuth: () => auth };
});

jest.mock('@/components/access-control/permissions-context', () => {
  const permissions = {
    status: 'ready',
    effectivePermissions: new Set<string>(),
    hasPermission: () => true,
    hasAnyPermission: () => true,
  };
  return { usePermissions: () => permissions };
});

jest.mock('@/lib/api-client', () => {
  const emptyPage = { data: [], meta: { nextCursor: null, total: 0 } };
  const stub = (overrides: Record<string, unknown>) =>
    new Proxy(overrides, {
      get: (target, key: string) => (target[key] ??= jest.fn().mockResolvedValue(emptyPage)),
    });
  return {
    ...jest.requireActual('@/lib/api-client'),
    inventoryApi: stub({
      getItem: jest.fn(),
      writeOffs: { list: jest.fn(), approve: jest.fn() },
      getAsset: jest.fn(),
      dashboard: jest.fn().mockResolvedValue({
        stockIndicators: {},
        balancesByLocation: [],
        balancesByCategory: [],
        serializedAssetsByStatus: [],
        serializedAssetsByResponsibleType: [],
      }),
    }),
    purchasingApi: stub({}),
    usersApi: stub({}),
  };
});

jest.mock('./InventoryItemPicker', () => ({
  InventoryItemPicker: ({ id, onChange }: { id: string; onChange: (value: string) => void }) => (
    <>
      <button type="button" onClick={() => onChange(id)}>
        Elegir {id}
      </button>
      <button type="button" onClick={() => onChange(`${id}-2`)}>
        Otro {id}
      </button>
    </>
  ),
}));
jest.mock('./InventoryAssetPicker', () => ({
  InventoryAssetPicker: ({
    label,
    itemId,
    locationId,
    value,
    onChange,
  }: {
    label: string;
    itemId?: string;
    locationId?: string;
    value: string | null;
    onChange: (value: string, item: { label: string }) => void;
  }) => (
    <button
      type="button"
      data-item-id={itemId}
      data-location-id={locationId}
      data-value={value ?? ''}
      onClick={() => onChange('asset-1', { label: 'SN-001' })}
    >
      {label}
    </button>
  ),
}));
jest.mock('./InventoryLocationPicker', () => ({
  InventoryLocationPicker: ({
    id,
    onChange,
  }: {
    id: string;
    onChange: (value: string) => void;
  }) => (
    <>
      <button type="button" onClick={() => onChange(id)}>
        Elegir {id}
      </button>
      <button type="button" onClick={() => onChange(`${id}-2`)}>
        Otra {id}
      </button>
    </>
  ),
}));

type Payload = SaleMovementDto | ReturnAssetDto;

const SERIAL_NOT_FOUND = 'No encontramos un equipo con ese serial. Revisa cómo está escrito.';
const STATUS_NOT_ADMITTED =
  'Este equipo no se puede dar de baja por este motivo en su estado actual. Registra primero su devolución o traslado a bodega.';

const getItemMock = inventoryApi.getItem as jest.Mock;
const item = (id: string, trackingMode: InventoryTrackingMode) => ({ id, trackingMode });
const saleMock = inventoryApi.sale as jest.Mock;
const returnMock = inventoryApi.registerReturn as jest.Mock;
const sent = (mock: jest.Mock) => mock.mock.calls.map(([payload]) => payload as Payload);
const registered = (movementNumber: string, created = true) => ({
  movement: { movementNumber },
  lines: [],
  created,
});

const FORMS = [
  {
    form: 'venta',
    mock: saleMock,
    pickers: ['sale-item', 'sale-location'],
    reference: 'OT-1',
    notesIndex: 0,
    button: 'Registrar venta',
    done: /Venta registrada/,
    repeated: 'Esta venta ya estaba registrada: MOV-000123.',
  },
  {
    form: 'devolución',
    mock: returnMock,
    pickers: ['return-item', 'return-source', 'return-destination'],
    reference: null,
    notesIndex: 1,
    button: 'Registrar devolución',
    done: /Devolución registrada/,
    repeated: 'Esta devolución ya estaba registrada: MOV-000123.',
  },
];

describe('InventoryClient · venta, devolución y baja', () => {
  const originalUuid = Object.getOwnPropertyDescriptor(globalThis.crypto, 'randomUUID');

  beforeAll(() => {
    // jsdom no trae `crypto.randomUUID`.
    Object.defineProperty(globalThis.crypto, 'randomUUID', {
      configurable: true,
      value: randomUUID,
    });
    Object.defineProperty(window, 'matchMedia', {
      configurable: true,
      value: () => ({
        matches: true,
        addEventListener: jest.fn(),
        removeEventListener: jest.fn(),
      }),
    });
  });
  afterAll(() => {
    if (originalUuid) Object.defineProperty(globalThis.crypto, 'randomUUID', originalUuid);
    else delete (globalThis.crypto as { randomUUID?: unknown }).randomUUID;
  });
  beforeEach(() => {
    saleMock.mockReset();
    returnMock.mockReset();
    getItemMock.mockReset().mockRejectedValue(new Error('sin detalle'));
  });

  type Form = (typeof FORMS)[number];
  type User = ReturnType<typeof userEvent.setup>;

  async function fill(user: User, { pickers, reference }: Form) {
    for (const id of pickers) {
      await user.click(screen.getByRole('button', { name: `Elegir ${id}` }));
    }
    if (reference) await user.type(screen.getByLabelText('Referencia comercial'), reference);
  }

  async function renderForm(form: Form) {
    const user = userEvent.setup();
    render(<InventoryClient initialTab="movements" />);
    await screen.findByTestId('movements-workspace');
    await fill(user, form);
    const submit = screen.getByRole('button', { name: form.button });
    const notes = () => screen.getAllByRole('textbox', { name: 'Notas' })[form.notesIndex]!;
    const sendWith = async (text: string) => {
      await user.clear(notes());
      await user.type(notes(), text);
      await user.click(submit);
    };
    return { user, submit, notes, sendWith };
  }

  describe.each(FORMS)('$form', (form) => {
    it('repite la clave de unos datos ya enviados y estrena otra tras un 409', async () => {
      const conflict = new ApiError(409, 'CONFLICT', 'Ya se registró con otros datos.');
      form.mock
        .mockRejectedValueOnce(new TypeError('Failed to fetch'))
        .mockRejectedValueOnce(new ApiError(400, 'BAD_REQUEST', 'Revisa la cantidad.'))
        .mockRejectedValueOnce(conflict)
        .mockRejectedValueOnce(conflict)
        .mockRejectedValueOnce(new TypeError('Failed to fetch'))
        .mockResolvedValueOnce(registered('MOV-000123', false))
        .mockResolvedValue(registered('MOV-000124'));
      const { user, submit, notes, sendWith } = await renderForm(form);

      await sendWith('A');
      await user.click(submit);
      expect(await screen.findByText('Revisa la cantidad.')).toBeInTheDocument();
      await sendWith('B');
      expect(await screen.findByText('Ya se registró con otros datos.')).toBeInTheDocument();
      expect(notes()).toHaveValue('B');
      await user.click(submit);
      await sendWith('C');
      await sendWith('A');
      expect(await screen.findByText(form.repeated)).toBeInTheDocument();
      expect(screen.queryByText(form.done)).not.toBeInTheDocument();

      await fill(user, form);
      await sendWith('A');
      expect(await screen.findByText(form.done)).toBeInTheDocument();

      const [first, retry, changed, unchanged, other, back, afterSuccess] = sent(form.mock).map(
        (payload) => payload.idempotencyKey,
      );
      expect(first).toEqual(expect.any(String));
      expect([retry, changed, unchanged, back]).toEqual([first, first, first, first]);
      expect(other).not.toBe(first);
      expect([first, other]).not.toContain(afterSuccess);
    });

    it('dos clics en el mismo instante hacen una sola petición', async () => {
      form.mock.mockReturnValue(new Promise(() => undefined));
      const { submit } = await renderForm(form);

      act(() => {
        submit.click();
        submit.click();
      });

      expect(form.mock).toHaveBeenCalledTimes(1);
    });
  });

  describe.each(FORMS)('rechazos de la API en la $form', (form) => {
    it.each([
      [403, 'No puedes sacar material de una unidad que integras o apoyas.'],
      [404, SERIAL_NOT_FOUND],
      [400, 'Este equipo está reservado en la salida SAL-000001. Despáchala o cancélala primero.'],
      [400, 'Este equipo está instalado en un cliente. Registra su devolución en Movimientos.'],
      [400, 'La cantidad admite hasta dos decimales.'],
    ])('con %i muestra «%s» sin perder lo escrito', async (status, message) => {
      form.mock.mockRejectedValue(new ApiError(status, 'BAD_REQUEST', message));
      const { user, submit, notes } = await renderForm(form);
      await user.type(notes(), 'Equipo retirado');

      await user.click(submit);

      expect(await screen.findByText(message)).toBeInTheDocument();
      expect(notes()).toHaveValue('Equipo retirado');
    });

    it('cualquier otro 404 conserva el aviso genérico', async () => {
      form.mock.mockRejectedValue(new ApiError(404, 'NOT_FOUND', 'La ubicación origen no existe.'));
      const { user, submit } = await renderForm(form);

      await user.click(submit);

      expect(
        await screen.findByText('El recurso solicitado ya no está disponible.'),
      ).toBeInTheDocument();
    });
  });

  it('el estado de llegada solo viaja cuando la devolución tiene serial', async () => {
    returnMock.mockResolvedValue(registered('MOV-000125'));
    const form = FORMS[1]!;
    const { user, submit } = await renderForm(form);

    await user.click(submit);
    await screen.findByText(form.done);
    await fill(user, form);
    await user.type(screen.getAllByLabelText('Serial (opcional)')[1]!, 'SN-001');
    await user.click(submit);
    await waitFor(() => expect(returnMock).toHaveBeenCalledTimes(2));

    const [withoutSerial, withSerial] = sent(returnMock);
    expect(withoutSerial).not.toHaveProperty('targetStatus');
    expect(withSerial).toMatchObject({
      serialNumber: 'SN-001',
      targetStatus: SerializedAssetStatus.IN_TRANSIT,
    });
  });

  describe.each([
    { ...FORMS[0]!, serialIndex: 0, help: /Indica el serial del equipo\.$/ },
    { ...FORMS[1]!, serialIndex: 1, help: /serial del equipo que devuelves/ },
  ])('serial según el producto de la $form', (form) => {
    const isReturn = form.mock === returnMock;
    const serials = () => screen.getAllByRole('textbox', { name: /^Serial/ });
    const serial = () => serials()[form.serialIndex]!;
    const quantity = () =>
      screen.getAllByRole('spinbutton', { name: 'Cantidad' })[form.serialIndex]!;
    const status = () => screen.queryByRole('combobox', { name: 'Estado del activo al llegar' });
    const chooseOther = () => screen.getByRole('button', { name: `Otro ${form.pickers[0]}` });
    const productsOf = (trackingMode: InventoryTrackingMode) =>
      getItemMock.mockImplementation((id: string) => Promise.resolve(item(id, trackingMode)));

    it.each([InventoryTrackingMode.SERIALIZED, InventoryTrackingMode.FIXED_ASSET])(
      'con %s exige el serial y fija la cantidad en una unidad',
      async (trackingMode) => {
        productsOf(trackingMode);
        form.mock.mockResolvedValue(registered('MOV-000126'));
        const { user, submit } = await renderForm(form);

        await waitFor(() => expect(serial()).toBeRequired());
        expect(serial()).toHaveAccessibleName('Serial');
        expect(serial()).toHaveAccessibleDescription(form.help);
        expect(quantity()).toHaveValue(1);
        expect(quantity()).toHaveAttribute('readonly');
        expect(submit).toBeDisabled();

        await user.type(serial(), 'SN-001');
        await user.click(submit);
        await screen.findByText(form.done);

        expect(sent(form.mock)[0]).toMatchObject({
          serialNumber: 'SN-001',
          quantity: 1,
          ...(isReturn ? { targetStatus: SerializedAssetStatus.IN_TRANSIT } : {}),
        });
      },
    );

    it('en un consumible oculta serial y estado, y no envía un serial ya escrito', async () => {
      productsOf(InventoryTrackingMode.CONSUMABLE);
      form.mock.mockResolvedValue(registered('MOV-000127'));
      const user = userEvent.setup();
      render(<InventoryClient initialTab="movements" />);
      await screen.findByTestId('movements-workspace');
      // El serial se escribe antes de elegir el producto.
      await user.type(serial(), 'SN-VIEJO');
      await fill(user, form);

      // Queda solo el serial del otro formulario.
      await waitFor(() => expect(serials()).toHaveLength(1));
      expect(status()).not.toBeInTheDocument();
      expect(quantity()).not.toHaveAttribute('readonly');
      await user.click(screen.getByRole('button', { name: form.button }));
      await screen.findByText(form.done);

      expect(sent(form.mock)[0]).toMatchObject({ serialNumber: null });
      expect(sent(form.mock)[0]).not.toHaveProperty('targetStatus');
    });

    it('si no puede saber el control, deja el campo y muestra el rechazo de la API', async () => {
      const message = 'Este producto se controla por serial. Indica el serial del equipo.';
      form.mock.mockRejectedValue(new ApiError(400, 'BAD_REQUEST', message));
      const { user, submit, notes } = await renderForm(form);
      await user.type(notes(), 'Equipo retirado');

      expect(serial()).not.toBeRequired();
      expect(submit).toBeEnabled();
      await user.click(submit);

      expect(await screen.findByText(message)).toBeInTheDocument();
      expect(notes()).toHaveValue('Equipo retirado');
    });

    it('al cambiar de producto borra el serial del anterior', async () => {
      const { user } = await renderForm(form);
      await user.type(serial(), 'SN-001');

      await user.click(chooseOther());

      expect(serial()).toHaveValue('');
    });

    it('la respuesta tardía de un producto anterior no afecta al actual', async () => {
      let answerFirst: () => void = () => undefined;
      getItemMock.mockImplementation((id: string) =>
        id === form.pickers[0]
          ? new Promise((resolve) => {
              answerFirst = () => resolve(item(id, InventoryTrackingMode.SERIALIZED));
            })
          : Promise.resolve(item(id, InventoryTrackingMode.CONSUMABLE)),
      );
      const { user } = await renderForm(form);
      await user.click(chooseOther());
      await waitFor(() => expect(serials()).toHaveLength(1));

      await act(async () => answerFirst());

      expect(serials()).toHaveLength(1);
      expect(status()).not.toBeInTheDocument();
    });
  });

  describe('serial según el producto de la baja', () => {
    const writeOffMock = inventoryApi.writeOff as jest.Mock;
    const listMock = inventoryApi.writeOffs.list as jest.Mock;
    const approveMock = inventoryApi.writeOffs.approve as jest.Mock;
    const hint = () => screen.queryByText(/solo puedes dar de baja unidades que no tienen uno/);
    const quantity = () => screen.getByRole('spinbutton', { name: 'Cantidad' });
    const notes = () => screen.getByRole('textbox', { name: 'Notas' });
    const submit = () => screen.getByRole('button', { name: 'Solicitar baja' });
    const equipment = () => screen.queryByRole('button', { name: /^Equipo con serial/ });

    beforeEach(() => {
      writeOffMock.mockReset().mockResolvedValue({});
      listMock.mockReset().mockResolvedValue({ data: [], meta: { total: 0, page: 1, limit: 20 } });
      approveMock.mockReset();
      Element.prototype.scrollIntoView = jest.fn();
    });

    async function renderWriteOff(trackingMode?: InventoryTrackingMode) {
      if (trackingMode) {
        getItemMock.mockImplementation((id: string) => Promise.resolve(item(id, trackingMode)));
      }
      const user = userEvent.setup();
      render(<InventoryClient initialTab="writeoffs" />);
      await screen.findByTestId('write-offs-panel');
      await user.click(screen.getByRole('button', { name: 'Elegir write-off-item' }));
      await user.click(screen.getByRole('button', { name: 'Elegir write-off-location' }));
      return user;
    }

    it.each([InventoryTrackingMode.SERIALIZED, InventoryTrackingMode.FIXED_ASSET])(
      'con %s pide el equipo del producto y con él la cantidad es una',
      async (trackingMode) => {
        const user = await renderWriteOff(trackingMode);
        await waitFor(() => expect(equipment()).toHaveTextContent(/^Equipo con serial$/));
        expect(hint()).toBeInTheDocument();
        expect(equipment()).toHaveAttribute('data-item-id', 'write-off-item');
        await user.clear(quantity());
        await user.type(quantity(), '3');

        await user.click(equipment()!);
        expect(quantity()).toHaveValue(1);
        expect(quantity()).toHaveAttribute('readonly');
        await user.click(submit());

        await waitFor(() => expect(writeOffMock).toHaveBeenCalledTimes(1));
        expect(writeOffMock.mock.calls[0]![0]).toMatchObject({
          serializedAssetId: 'asset-1',
          quantity: 1,
          reason: WriteOffReason.DAMAGED,
        });
      },
    );

    it('sin equipo deja editar la cantidad y muestra el rechazo sin perder lo escrito', async () => {
      const message =
        'Este producto se controla por serial. Indica el serial del equipo que das de baja.';
      writeOffMock.mockRejectedValue(new ApiError(400, 'BAD_REQUEST', message));
      const user = await renderWriteOff(InventoryTrackingMode.SERIALIZED);
      await waitFor(() => expect(hint()).toBeInTheDocument());
      await user.clear(quantity());
      await user.type(quantity(), '2');
      await user.type(notes(), 'Caja mojada');

      expect(submit()).toBeEnabled();
      await user.click(submit());

      expect(await screen.findByText(message)).toBeInTheDocument();
      expect(writeOffMock.mock.calls[0]![0]).toMatchObject({
        serializedAssetId: null,
        quantity: 2,
      });
      expect(quantity()).toHaveValue(2);
      expect(notes()).toHaveValue('Caja mojada');
    });

    it.each([
      [new ApiError(404, 'NOT_FOUND', SERIAL_NOT_FOUND), SERIAL_NOT_FOUND],
      [new ApiError(400, 'BAD_REQUEST', STATUS_NOT_ADMITTED), STATUS_NOT_ADMITTED],
      [
        new ApiError(400, 'VALIDATION_ERROR', 'Los datos enviados no cumplen.', {
          fieldErrors: { quantity: ['La cantidad admite hasta dos decimales.'] },
        }),
        'La cantidad admite hasta dos decimales.',
      ],
    ])('muestra el rechazo (%s) sin perder lo escrito', async (error, message) => {
      writeOffMock.mockRejectedValue(error);
      const user = await renderWriteOff();
      await user.type(notes(), 'Caja mojada');

      await user.click(submit());

      expect(await screen.findByText(message)).toBeInTheDocument();
      expect(notes()).toHaveValue('Caja mojada');
    });

    it('en un equipo en tránsito muestra el 400 sin perder lo escrito y reenvía con la fecha', async () => {
      const message = 'Indica la fecha del hecho: el equipo salió de una unidad móvil.';
      (inventoryApi.getAsset as jest.Mock).mockResolvedValue({
        id: 'asset-1',
        currentStatus: SerializedAssetStatus.IN_TRANSIT,
      });
      writeOffMock.mockRejectedValueOnce(new ApiError(400, 'BAD_REQUEST', message));
      const user = userEvent.setup();
      render(<InventoryClient initialTab="writeoffs" />);
      await screen.findByTestId('write-offs-panel');
      await user.click(equipment()!);
      const date = await screen.findByLabelText('Fecha');
      expect(date).not.toBeRequired();
      expect(date).toHaveAccessibleDescription(/Obligatoria si el equipo salió/);
      await user.type(notes(), 'Caja mojada');

      await user.click(submit());

      expect(await screen.findByText(message)).toBeInTheDocument();
      expect(notes()).toHaveValue('Caja mojada');
      expect(writeOffMock.mock.calls[0]![0]).not.toHaveProperty('occurredOn');

      await user.type(date, '2026-01-05');
      await user.type(screen.getByLabelText('Hora (opcional)'), '14:30');
      await user.click(submit());

      await waitFor(() => expect(writeOffMock).toHaveBeenCalledTimes(2));
      expect(writeOffMock.mock.calls[1]![0]).toMatchObject({
        serializedAssetId: 'asset-1',
        locationId: null,
        occurredOn: '2026-01-05',
        occurredTime: '14:30',
        notes: 'Caja mojada',
      });
    });

    it('en un consumible no ofrece equipo ni lo envía', async () => {
      const user = userEvent.setup();
      getItemMock.mockImplementation((id: string) =>
        Promise.resolve(item(id, InventoryTrackingMode.CONSUMABLE)),
      );
      render(<InventoryClient initialTab="writeoffs" />);
      await screen.findByTestId('write-offs-panel');
      // El equipo se elige antes que el producto.
      await user.click(equipment()!);
      await user.click(screen.getByRole('button', { name: 'Elegir write-off-item' }));
      await user.click(screen.getByRole('button', { name: 'Elegir write-off-location' }));

      await waitFor(() => expect(equipment()).not.toBeInTheDocument());
      expect(hint()).not.toBeInTheDocument();
      expect(quantity()).not.toHaveAttribute('readonly');
      await user.click(submit());

      await waitFor(() => expect(writeOffMock).toHaveBeenCalledTimes(1));
      expect(writeOffMock.mock.calls[0]![0]).toMatchObject({ serializedAssetId: null });
    });

    it('si no puede saber el control, el equipo sigue opcional', async () => {
      await renderWriteOff();

      expect(equipment()).toHaveTextContent('Equipo con serial (opcional)');
      expect(hint()).not.toBeInTheDocument();
      expect(submit()).toBeEnabled();
    });

    it('al cambiar de producto suelta el equipo del anterior', async () => {
      const user = await renderWriteOff(InventoryTrackingMode.SERIALIZED);
      await user.click(equipment()!);
      expect(equipment()).toHaveAttribute('data-value', 'asset-1');

      await user.click(screen.getByRole('button', { name: 'Otro write-off-item' }));

      expect(equipment()).toHaveAttribute('data-value', '');
    });

    it('pide la ubicación antes que el equipo', async () => {
      await renderWriteOff(InventoryTrackingMode.SERIALIZED);
      const location = screen.getByRole('button', { name: 'Elegir write-off-location' });

      expect(location.compareDocumentPosition(equipment()!)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    });

    it('acota el equipo a la ubicación y lo suelta al cambiarla por otra', async () => {
      const user = await renderWriteOff(InventoryTrackingMode.SERIALIZED);
      expect(equipment()).toHaveAttribute('data-location-id', 'write-off-location');
      await user.click(equipment()!);

      await user.click(screen.getByRole('button', { name: 'Elegir write-off-location' }));
      expect(equipment()).toHaveAttribute('data-value', 'asset-1');

      await user.click(screen.getByRole('button', { name: 'Otra write-off-location' }));
      expect(equipment()).toHaveAttribute('data-value', '');
      expect(equipment()).toHaveAttribute('data-location-id', 'write-off-location-2');
    });

    it('solo con el equipo, sin producto, registra una unidad', async () => {
      const user = userEvent.setup();
      render(<InventoryClient initialTab="writeoffs" />);
      await screen.findByTestId('write-offs-panel');
      await user.click(screen.getByRole('button', { name: 'Elegir write-off-location' }));
      await user.clear(quantity());
      await user.type(quantity(), '4');

      await user.click(equipment()!);
      expect(quantity()).toHaveValue(1);
      expect(quantity()).toHaveAttribute('readonly');
      await user.click(submit());

      await waitFor(() => expect(writeOffMock).toHaveBeenCalledTimes(1));
      expect(writeOffMock.mock.calls[0]![0]).toMatchObject({
        itemId: null,
        serializedAssetId: 'asset-1',
        locationId: 'write-off-location',
        quantity: 1,
      });
    });

    it('tras perder la respuesta reintenta con la misma clave y estrena otra al registrar', async () => {
      writeOffMock
        .mockRejectedValueOnce(new TypeError('Failed to fetch'))
        .mockResolvedValue({ status: WriteOffStatus.PENDING_APPROVAL });
      const user = await renderWriteOff();
      await user.type(notes(), 'Caja mojada');

      await user.click(submit());
      await waitFor(() => expect(submit()).toBeEnabled());
      await user.click(submit());
      expect(await screen.findByText(/pendiente de aprobación$/)).toBeInTheDocument();
      await user.click(screen.getByRole('button', { name: 'Elegir write-off-item' }));
      await user.click(screen.getByRole('button', { name: 'Elegir write-off-location' }));
      await user.type(notes(), 'Caja mojada');
      await user.click(submit());

      await waitFor(() => expect(writeOffMock).toHaveBeenCalledTimes(3));
      const [first, retry, next] = writeOffMock.mock.calls.map(([body]) => body.idempotencyKey);
      expect(first).toEqual(expect.any(String));
      expect(retry).toBe(first);
      expect(next).not.toBe(first);
    });

    it('dos clics en el mismo instante hacen una sola petición', async () => {
      writeOffMock.mockReturnValue(new Promise(() => undefined));
      await renderWriteOff();

      act(() => {
        submit().click();
        submit().click();
      });

      expect(writeOffMock).toHaveBeenCalledTimes(1);
    });

    it('si ya se registró con otros datos lo dice, recarga las bajas y conserva lo escrito', async () => {
      const message =
        'Esta baja ya se registró con otros datos. Ciérrala y revisa la lista de Bajas antes de solicitar otra.';
      writeOffMock.mockRejectedValue(new ApiError(409, 'CONFLICT', message));
      const user = await renderWriteOff();
      await user.type(notes(), 'Caja mojada');
      const loads = listMock.mock.calls.length;

      await user.click(submit());

      expect(await screen.findByText(message)).toBeInTheDocument();
      expect(listMock.mock.calls.length).toBeGreaterThan(loads);
      expect(notes()).toHaveValue('Caja mojada');

      await user.type(notes(), ' en bodega');
      await user.click(submit());
      await waitFor(() => expect(writeOffMock).toHaveBeenCalledTimes(2));
      const [first, next] = writeOffMock.mock.calls.map(([body]) => body.idempotencyKey);
      expect(next).not.toBe(first);
    });

    it('si el reintento devuelve una baja ya aprobada no la anuncia como pendiente', async () => {
      writeOffMock.mockResolvedValue({ status: WriteOffStatus.COMPLETED });
      const user = await renderWriteOff();

      await user.click(submit());

      expect(
        await screen.findByText('Esta baja ya estaba registrada y aprobada'),
      ).toBeInTheDocument();
      expect(screen.queryByText(/pendiente de aprobación$/)).not.toBeInTheDocument();
    });

    it('el rechazo al aprobar se ve y la solicitud escrita se conserva', async () => {
      const message = 'El serial indicado no corresponde al ítem seleccionado.';
      approveMock.mockRejectedValue(new ApiError(400, 'BAD_REQUEST', message));
      listMock.mockResolvedValue({
        data: [
          {
            id: 'wo-1',
            itemId: 'item-1',
            serializedAssetId: null,
            locationId: 'loc-1',
            quantity: '1',
            reason: WriteOffReason.DAMAGED,
            status: WriteOffStatus.PENDING_APPROVAL,
            requestedByUserId: 'user-2',
            createdAt: '2026-06-01T10:00:00.000Z',
          },
        ],
        meta: { total: 1, page: 1, limit: 20 },
      });
      const user = await renderWriteOff();
      await user.type(notes(), 'Otra solicitud');
      const pending = await screen.findByRole('table', {
        name: 'Solicitudes de baja pendientes de aprobación',
      });

      await user.click(within(pending).getByRole('button', { name: 'Aprobar' }));

      expect(await screen.findByText(message)).toBeInTheDocument();
      expect(notes()).toHaveValue('Otra solicitud');
    });
  });
});
