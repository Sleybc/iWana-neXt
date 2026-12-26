import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ComponentProps } from 'react';
import { INSTALLATION_EQUIPMENT_CATEGORY_CODE, InventoryCategoryStatus } from '@iwana/shared';
import type { InventoryCategoryRecord } from '@/lib/api-client';
import { inventoryApi } from '@/lib/api-client';
import { InventoryCategoryDrawer } from './InventoryCategoryDrawer';

jest.mock('@/lib/api-client', () => {
  const actual = jest.requireActual<typeof import('@/lib/api-client')>('@/lib/api-client');
  return {
    ...actual,
    inventoryApi: {
      ...actual.inventoryApi,
      suggestCategoryPrefix: jest.fn(),
    },
  };
});

const inventoryApiMock = inventoryApi as jest.Mocked<typeof inventoryApi>;

function buildCategory(overrides: Partial<InventoryCategoryRecord> = {}): InventoryCategoryRecord {
  return {
    id: 'cat-001',
    tenantId: 'tenant-001',
    code: 'NETWORKING',
    codePrefix: 'NET',
    name: 'Networking',
    description: null,
    status: InventoryCategoryStatus.ACTIVE,
    sortOrder: 0,
    productCount: 0,
    createdAt: '2026-06-01T00:00:00.000Z',
    updatedAt: '2026-06-01T00:00:00.000Z',
    ...overrides,
  };
}

function renderDrawer(overrides: Partial<ComponentProps<typeof InventoryCategoryDrawer>> = {}) {
  const onCreate = jest.fn().mockResolvedValue(undefined);
  const onUpdate = jest.fn().mockResolvedValue(undefined);
  const onClose = jest.fn();

  render(
    <InventoryCategoryDrawer
      open={true}
      category={null}
      isSubmitting={false}
      error={null}
      onClose={onClose}
      onCreate={onCreate}
      onUpdate={onUpdate}
      {...overrides}
    />,
  );

  return { onCreate, onUpdate, onClose };
}

describe('InventoryCategoryDrawer', () => {
  it('no deja cambiar el código de la categoría que usan las instalaciones', async () => {
    const { onUpdate } = renderDrawer({
      category: buildCategory({
        code: INSTALLATION_EQUIPMENT_CATEGORY_CODE,
        name: 'Equipos de cliente',
      }),
    });

    expect(screen.getByLabelText('Código')).toBeDisabled();
    const explanation = screen.getByText(
      'Las órdenes de instalación usan esta categoría, por eso su código no se puede cambiar.',
    );
    expect(explanation).toBeInTheDocument();

    await userEvent.setup().click(screen.getByRole('button', { name: 'Guardar cambios' }));
    expect(onUpdate).toHaveBeenCalledWith(
      'cat-001',
      expect.objectContaining({ code: INSTALLATION_EQUIPMENT_CATEGORY_CODE }),
    );
  });

  it('no ofrece desactivar la categoría que usan las instalaciones', () => {
    renderDrawer({
      category: buildCategory({
        code: INSTALLATION_EQUIPMENT_CATEGORY_CODE,
        productCount: 2,
      }),
    });

    expect(screen.getByLabelText('Estado')).toBeDisabled();
    expect(
      screen.getByText(
        'Las órdenes de instalación usan esta categoría, por eso no se puede desactivar.',
      ),
    ).toBeInTheDocument();
    expect(screen.queryByText(/inactivarla/)).toBeNull();
  });

  it('las demás categorías sin productos conservan el código editable', () => {
    renderDrawer({ category: buildCategory() });

    expect(screen.getByLabelText('Código')).toBeEnabled();
    expect(screen.queryByText(/órdenes de instalación/)).toBeNull();
  });

  beforeEach(() => {
    jest.clearAllMocks();
    inventoryApiMock.suggestCategoryPrefix.mockResolvedValue({
      code: 'CONSUMIBLESFO',
      codePrefix: 'CFO',
      sortOrder: 2,
    });
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('suggests the next sort order when opening a new category drawer', async () => {
    renderDrawer({
      existingCategories: [
        buildCategory({ id: 'cat-1', sortOrder: 0 }),
        buildCategory({ id: 'cat-2', sortOrder: 1 }),
      ],
    });

    await screen.findByRole('dialog', { name: 'Nueva categoría' });

    expect(screen.getByLabelText('Orden')).toHaveValue(2);
  });

  it('autocompletes legible product prefix when typing the name', async () => {
    renderDrawer();

    await screen.findByRole('dialog', { name: 'Nueva categoría' });

    fireEvent.change(screen.getByLabelText('Nombre'), {
      target: { value: 'Consumibles FO' },
    });

    expect(screen.getByLabelText('Prefijo de código')).toHaveValue('CFO');
    expect(screen.queryByLabelText('Código')).not.toBeInTheDocument();
  });

  it('uses server suggestion when available', async () => {
    // Reloj simulado: con el real, un hilo bloqueado consume el plazo de waitFor antes del debounce.
    jest.useFakeTimers();
    inventoryApiMock.suggestCategoryPrefix.mockResolvedValue({
      code: 'CONSUMIBLESRD',
      codePrefix: 'CRD',
      sortOrder: 3,
    });

    renderDrawer({
      existingCategories: [buildCategory({ id: 'cat-existing', codePrefix: 'CFO', sortOrder: 1 })],
    });

    expect(screen.getByRole('dialog', { name: 'Nueva categoría' })).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('Nombre'), {
      target: { value: 'Consumibles RD' },
    });

    act(() => {
      jest.advanceTimersByTime(299);
    });
    expect(inventoryApiMock.suggestCategoryPrefix).not.toHaveBeenCalled();

    act(() => {
      jest.advanceTimersByTime(1);
    });
    expect(inventoryApiMock.suggestCategoryPrefix).toHaveBeenCalledTimes(1);
    expect(inventoryApiMock.suggestCategoryPrefix).toHaveBeenCalledWith({
      name: 'Consumibles RD',
      codePrefix: undefined,
    });

    // Vacía la promesa de la sugerencia antes de leer el formulario.
    await act(async () => {
      await Promise.resolve();
    });
    expect(screen.getByLabelText('Prefijo de código')).toHaveValue('CRD');
    expect(screen.getByLabelText('Orden')).toHaveValue(3);
  });

  it('pide la sugerencia una sola vez: aplicarla no dispara otra consulta', async () => {
    jest.useFakeTimers();
    inventoryApiMock.suggestCategoryPrefix.mockResolvedValue({
      code: 'CONSUMIBLESRD',
      codePrefix: 'ZQX',
      sortOrder: 3,
    });

    renderDrawer({
      existingCategories: [buildCategory({ id: 'cat-existing', codePrefix: 'CFO', sortOrder: 1 })],
    });
    fireEvent.change(screen.getByLabelText('Nombre'), { target: { value: 'Consumibles RD' } });

    // Un `act` por tramo: React aplica la respuesta al salir de cada uno y recién entonces
    // programa el siguiente efecto.
    for (let step = 0; step < 4; step += 1) {
      await act(async () => {
        await jest.advanceTimersByTimeAsync(400);
      });
    }

    expect(screen.getByLabelText('Prefijo de código')).toHaveValue('ZQX');
    expect(inventoryApiMock.suggestCategoryPrefix).toHaveBeenCalledTimes(1);
  });

  describe('sugerencias en vuelo', () => {
    type Suggestion = Awaited<ReturnType<typeof inventoryApi.suggestCategoryPrefix>>;
    let pending: Array<{ resolve: (value: Suggestion) => void; reject: (error: Error) => void }>;

    function suggestion(codePrefix: string, sortOrder: number): Suggestion {
      return { code: codePrefix, codePrefix, sortOrder };
    }

    async function settle(action: () => void, ms = 0) {
      await act(async () => {
        action();
        await jest.advanceTimersByTimeAsync(ms);
      });
    }

    function changeName(value: string, ms = 300) {
      return settle(
        () => fireEvent.change(screen.getByLabelText('Nombre'), { target: { value } }),
        ms,
      );
    }

    beforeEach(() => {
      jest.useFakeTimers();
      pending = [];
      inventoryApiMock.suggestCategoryPrefix.mockImplementation(
        () => new Promise((resolve, reject) => pending.push({ resolve, reject })),
      );
      renderDrawer({ existingCategories: [buildCategory()] });
    });

    it('descarta la sugerencia anterior que llega después de la nueva', async () => {
      await changeName('Consumibles FO');
      await changeName('Antenas RD');
      expect(pending).toHaveLength(2);

      await settle(() => pending[1]!.resolve(suggestion('NVO', 7)));
      await settle(() => pending[0]!.resolve(suggestion('VJO', 3)));

      expect(screen.getByLabelText('Prefijo de código')).toHaveValue('NVO');
      expect(screen.getByLabelText('Orden')).toHaveValue(7);
    });

    it('descarta la sugerencia anterior durante la espera del nombre nuevo', async () => {
      await changeName('Consumibles FO');
      await changeName('Antenas RD', 299);
      expect(pending).toHaveLength(1);
      const localPrefix = (screen.getByLabelText('Prefijo de código') as HTMLInputElement).value;

      await settle(() => pending[0]!.resolve(suggestion('VJO', 3)));
      expect(screen.getByLabelText('Prefijo de código')).toHaveValue(localPrefix);

      // La respuesta descartada no reinicia la espera: la llamada sale a los 300 ms.
      await settle(() => undefined, 1);
      expect(inventoryApiMock.suggestCategoryPrefix).toHaveBeenCalledTimes(2);
    });

    it('descarta el fallo de una sugerencia anterior', async () => {
      await changeName('Consumibles FO');
      await changeName('Antenas RD');

      await settle(() => pending[1]!.resolve(suggestion('NVO', 7)));
      await settle(() => pending[0]!.reject(new Error('fallo viejo')));

      expect(screen.getByLabelText('Prefijo de código')).toHaveValue('NVO');
    });

    it('no pisa un prefijo escrito a mano con una sugerencia en vuelo', async () => {
      await changeName('Consumibles FO');
      await settle(() =>
        fireEvent.change(screen.getByLabelText('Prefijo de código'), { target: { value: 'XYZ' } }),
      );

      await settle(() => pending[0]!.resolve(suggestion('VJO', 3)));

      expect(screen.getByLabelText('Prefijo de código')).toHaveValue('XYZ');
    });
  });

  it('stops autocompleting product prefix after manual edit', async () => {
    renderDrawer();

    await screen.findByRole('dialog', { name: 'Nueva categoría' });

    fireEvent.change(screen.getByLabelText('Nombre'), {
      target: { value: 'Consumibles FO' },
    });
    fireEvent.change(screen.getByLabelText('Prefijo de código'), {
      target: { value: 'XYZ' },
    });
    fireEvent.change(screen.getByLabelText('Nombre'), {
      target: { value: 'Consumibles RD' },
    });

    expect(screen.getByLabelText('Prefijo de código')).toHaveValue('XYZ');
  });

  it('creates category with legible derived prefix', async () => {
    const { onCreate } = renderDrawer();

    await screen.findByRole('dialog', { name: 'Nueva categoría' });

    fireEvent.change(screen.getByLabelText('Nombre'), {
      target: { value: 'Consumibles FO' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Crear categoría' }));

    await waitFor(() => {
      expect(onCreate).toHaveBeenCalledWith(
        expect.objectContaining({
          code: 'CONSUMIBLESFO',
          codePrefix: 'CFO',
          name: 'Consumibles FO',
        }),
      );
    });
  });

  it('includes codePrefix in create payload and excludes it on update', async () => {
    const category = buildCategory();
    const { onCreate, onUpdate } = renderDrawer({ category });

    await screen.findByRole('dialog', { name: 'Editar categoría' });

    expect(screen.getByLabelText('Prefijo de código')).toBeDisabled();
    expect(screen.getByLabelText('Código')).toHaveValue('NETWORKING');

    fireEvent.change(screen.getByLabelText('Nombre'), {
      target: { value: 'Networking actualizado' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Guardar cambios' }));

    await waitFor(() => {
      expect(onUpdate).toHaveBeenCalledWith(
        'cat-001',
        expect.objectContaining({
          name: 'Networking actualizado',
        }),
      );
    });
    expect(onUpdate.mock.calls[0][1]).not.toHaveProperty('codePrefix');
    expect(onCreate).not.toHaveBeenCalled();
  });

  it('blocks submit when product prefix format is invalid', async () => {
    const { onCreate } = renderDrawer();

    await screen.findByRole('dialog', { name: 'Nueva categoría' });

    fireEvent.change(screen.getByLabelText('Nombre'), {
      target: { value: 'A' },
    });
    fireEvent.change(screen.getByLabelText('Prefijo de código'), {
      target: { value: 'A' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Crear categoría' }));

    expect(
      await screen.findByText(
        'El prefijo de producto debe tener entre 2 y 3 caracteres alfanuméricos en mayúscula.',
      ),
    ).toBeInTheDocument();
    expect(onCreate).not.toHaveBeenCalled();
  });

  it('pide confirmación antes de descartar cambios sin guardar', async () => {
    renderDrawer();

    await screen.findByRole('dialog', { name: 'Nueva categoría' });

    fireEvent.change(screen.getByLabelText('Nombre'), {
      target: { value: 'Consumibles FO' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Cancelar' }));

    expect(
      await screen.findByRole('alertdialog', { name: '¿Salir sin guardar?' }),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Seguir editando' })).toBeInTheDocument();
  });

  it('el velo cierra sin cambios y queda inerte si se cambia un Select del DS (§3.16 req. 5)', async () => {
    const { onClose } = renderDrawer();
    await screen.findByRole('dialog', { name: 'Nueva categoría' });
    const veil = () => document.querySelector<HTMLElement>('[data-portal-veil]') as HTMLElement;

    fireEvent.mouseDown(veil());
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
    onClose.mockClear();

    fireEvent.click(screen.getByRole('combobox', { name: 'Estado' }));
    fireEvent.click(await screen.findByRole('option', { name: 'Inactiva' }));
    fireEvent.mouseDown(veil());

    expect(onClose).not.toHaveBeenCalled();
    expect(
      screen.queryByRole('alertdialog', { name: '¿Salir sin guardar?' }),
    ).not.toBeInTheDocument();
  });

  it('el × se llama «Cerrar Nueva categoría» y no choca con «Cancelar» del pie', async () => {
    renderDrawer();
    await screen.findByRole('dialog', { name: 'Nueva categoría' });

    expect(screen.getByRole('button', { name: 'Cerrar Nueva categoría' })).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: /^Cancelar$/ })).toHaveLength(1);
  });

  it('con el diálogo de descarte encima, Escape cierra solo la capa superior', async () => {
    const { onClose } = renderDrawer();
    await screen.findByRole('dialog', { name: 'Nueva categoría' });

    fireEvent.change(screen.getByLabelText('Nombre'), { target: { value: 'Consumibles FO' } });
    fireEvent.click(screen.getByRole('button', { name: 'Cancelar' }));
    await screen.findByRole('alertdialog', { name: '¿Salir sin guardar?' });

    fireEvent.keyDown(document, { key: 'Escape' });

    await waitFor(() =>
      expect(
        screen.queryByRole('alertdialog', { name: '¿Salir sin guardar?' }),
      ).not.toBeInTheDocument(),
    );
    expect(screen.getByRole('dialog', { name: 'Nueva categoría' })).toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();
  });

  it('«Seguir editando» cierra el diálogo de descarte y devuelve el foco a «Cancelar» (§3.16, req. 4)', async () => {
    const user = userEvent.setup();
    const { onClose } = renderDrawer();
    await screen.findByRole('dialog', { name: 'Nueva categoría' });

    await user.type(screen.getByLabelText('Nombre'), 'Consumibles FO');
    const cancel = screen.getByRole('button', { name: 'Cancelar' });
    await user.click(cancel);
    await user.click(await screen.findByRole('button', { name: 'Seguir editando' }));

    await waitFor(() =>
      expect(
        screen.queryByRole('alertdialog', { name: '¿Salir sin guardar?' }),
      ).not.toBeInTheDocument(),
    );
    expect(screen.getByRole('dialog', { name: 'Nueva categoría' })).toBeInTheDocument();
    expect(cancel).toHaveFocus();
    expect(onClose).not.toHaveBeenCalled();
  });
});

describe('InventoryCategoryDrawer · sin permiso de gestión', () => {
  it.each([
    ['al editar', buildCategory(), 'Guardar cambios'],
    ['al crear', null, 'Crear categoría'],
  ])('no ofrece guardar %s', (_case, category, name) => {
    renderDrawer({ category, canManage: false });

    expect(screen.getByRole('button', { name: 'Cancelar' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name })).not.toBeInTheDocument();
  });
});
