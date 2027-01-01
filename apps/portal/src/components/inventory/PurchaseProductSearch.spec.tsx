import { useState } from 'react';
import { act, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { InventoryItemCategory, InventoryItemKind } from '@iwana/shared';
import type { InventoryCatalogOptionRecord } from '@/lib/api-client';
import { PurchaseProductSearch } from './PurchaseProductSearch';

const catalogOptions: InventoryCatalogOptionRecord[] = [
  {
    id: 'item-ont',
    sku: 'ONT-001',
    name: 'ONT WiFi 6',
    categoryId: 'cat-cpe',
    categoryName: 'CPE',
    categoryCode: 'CPE',
    category: InventoryItemCategory.CPE,
    itemKind: InventoryItemKind.SERIALIZED,
    unitOfMeasure: 'unidad',
    purchaseUnitOfMeasure: 'caja',
    standardCost: '120000',
    preferredSupplierRefId: 'supplier-1',
    preferredSupplierName: 'Proveedor Alfa',
    supplierSku: 'SUP-ONT',
  },
  {
    id: 'item-router',
    sku: 'RTR-002',
    name: 'Router WiFi 6',
    categoryId: 'cat-cpe',
    categoryName: 'CPE',
    categoryCode: 'CPE',
    category: InventoryItemCategory.CPE,
    itemKind: InventoryItemKind.SERIALIZED,
    unitOfMeasure: 'unidad',
    purchaseUnitOfMeasure: 'unidad',
    standardCost: '90000',
    preferredSupplierRefId: null,
    preferredSupplierName: null,
    supplierSku: null,
  },
];

/** Panel de mensaje: la superficie abierta sin opciones (DS §3.41.1). */
const PANEL = { name: 'Resultados de Buscar producto' } as const;

describe('PurchaseProductSearch', () => {
  it('no muestra resultados hasta que se escribe una búsqueda', () => {
    render(<PurchaseProductSearch catalogOptions={catalogOptions} onSelect={jest.fn()} />);

    expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
    expect(screen.queryByRole('group', PANEL)).not.toBeInTheDocument();
  });

  it('filtra por nombre y muestra los resultados coincidentes', async () => {
    const user = userEvent.setup();
    render(<PurchaseProductSearch catalogOptions={catalogOptions} onSelect={jest.fn()} />);

    await user.type(screen.getByRole('combobox', { name: /Buscar producto/i }), 'router');

    expect(screen.getByRole('option', { name: /RTR-002 - Router WiFi 6/i })).toBeInTheDocument();
    expect(screen.queryByRole('option', { name: /ONT-001/i })).not.toBeInTheDocument();
  });

  it('selecciona un resultado, dispara onSelect y limpia el input', async () => {
    const user = userEvent.setup();
    const onSelect = jest.fn();
    render(<PurchaseProductSearch catalogOptions={catalogOptions} onSelect={onSelect} />);

    const input = screen.getByRole('combobox', { name: /Buscar producto/i });
    await user.type(input, 'ONT');
    await user.click(screen.getByRole('option', { name: /ONT-001 - ONT WiFi 6/i }));

    expect(onSelect).toHaveBeenCalledWith(catalogOptions[0]);
    expect(input).toHaveValue('');
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
    expect(screen.queryByRole('group', PANEL)).not.toBeInTheDocument();
  });

  it('permite seleccionar con teclado (flecha abajo + Enter)', async () => {
    const user = userEvent.setup();
    const onSelect = jest.fn();
    render(<PurchaseProductSearch catalogOptions={catalogOptions} onSelect={onSelect} />);

    const input = screen.getByRole('combobox', { name: /Buscar producto/i });
    await user.type(input, 'wifi 6');
    await user.keyboard('{ArrowDown}{Enter}');

    expect(onSelect).toHaveBeenCalledWith(catalogOptions[1]);
  });

  it('muestra estado vacío cuando no hay coincidencias', async () => {
    const user = userEvent.setup();
    render(<PurchaseProductSearch catalogOptions={catalogOptions} onSelect={jest.fn()} />);

    await user.type(screen.getByRole('combobox', { name: /Buscar producto/i }), 'no-existe');

    expect(screen.getByText(/No hay productos que coincidan/i)).toBeInTheDocument();
  });

  describe('con onSearch (catálogo del servidor)', () => {
    const extra: InventoryCatalogOptionRecord = {
      ...catalogOptions[1]!,
      id: 'item-router-pro',
      sku: 'RTR-003',
      name: 'Router WiFi 7',
    };
    const box = () => screen.getByRole('combobox', { name: /Buscar producto/i });
    const advance = (ms: number) =>
      act(async () => {
        await jest.advanceTimersByTimeAsync(ms);
      });

    beforeEach(() => jest.useFakeTimers());
    afterEach(() => jest.useRealTimers());

    it('una respuesta lenta (más de 1,5 s) no muestra «No hay productos» en falso', async () => {
      const onSearch = jest.fn(
        (search: string) =>
          new Promise<InventoryCatalogOptionRecord[]>((resolve) => {
            setTimeout(() => resolve(search ? [...catalogOptions, extra] : catalogOptions), 3000);
          }),
      );
      const user = userEvent.setup({ delay: null, advanceTimers: jest.advanceTimersByTime });
      render(
        <PurchaseProductSearch catalogOptions={[]} onSelect={jest.fn()} onSearch={onSearch} />,
      );

      await user.type(box(), 'router');
      await advance(300);
      await advance(2500);

      expect(screen.queryByText(/No hay productos que coincidan/i)).not.toBeInTheDocument();
      expect(screen.getByRole('group', PANEL)).toHaveAttribute('aria-busy', 'true');

      await advance(600);

      expect(screen.getByRole('option', { name: /RTR-003 - Router WiFi 7/i })).toBeInTheDocument();
      expect(onSearch).toHaveBeenCalledTimes(1);
      expect(onSearch).toHaveBeenCalledWith('router');
    });

    it('al vaciar el texto y al elegir, pide el catálogo completo', async () => {
      const onSearch = jest.fn().mockResolvedValue(catalogOptions);
      const onSelect = jest.fn();
      const user = userEvent.setup({ delay: null, advanceTimers: jest.advanceTimersByTime });
      render(
        <PurchaseProductSearch
          catalogOptions={catalogOptions}
          onSelect={onSelect}
          onSearch={onSearch}
        />,
      );

      await user.type(box(), 'ont');
      await advance(300);
      expect(onSearch).toHaveBeenLastCalledWith('ont');
      expect(onSearch).not.toHaveBeenCalledWith('');

      await user.clear(box());
      expect(onSearch).toHaveBeenLastCalledWith('');

      onSearch.mockClear();
      await user.type(box(), 'ont');
      await advance(300);
      await user.click(screen.getByRole('option', { name: /ONT-001 - ONT WiFi 6/i }));

      expect(onSelect).toHaveBeenCalledWith(catalogOptions[0]);
      expect(onSearch).toHaveBeenLastCalledWith('');
    });

    it('la respuesta de una búsqueda anterior no pisa la de la nueva', async () => {
      const pending: Record<string, (options: InventoryCatalogOptionRecord[]) => void> = {};
      const onSearch = jest.fn(
        (search: string) =>
          new Promise<InventoryCatalogOptionRecord[]>((resolve) => {
            pending[search] = resolve;
          }),
      );
      const user = userEvent.setup({ delay: null, advanceTimers: jest.advanceTimersByTime });
      render(
        <PurchaseProductSearch catalogOptions={[]} onSelect={jest.fn()} onSearch={onSearch} />,
      );

      await user.type(box(), 'ro');
      await advance(300);
      await user.type(box(), 'u');
      await advance(300);
      expect(Object.keys(pending)).toEqual(['ro', 'rou']);

      await act(async () => pending['rou']!([extra]));
      await act(async () => pending['ro']!(catalogOptions));

      expect(screen.getAllByRole('option')).toHaveLength(1);
      expect(screen.getByRole('option', { name: /RTR-003/i })).toBeInTheDocument();
    });

    it('si la búsqueda falla muestra el error y «Reintentar» vuelve a pedirla', async () => {
      const onSearch = jest
        .fn<Promise<InventoryCatalogOptionRecord[]>, [string]>()
        .mockRejectedValueOnce(new Error('red'))
        .mockResolvedValue(catalogOptions);
      const user = userEvent.setup({ delay: null, advanceTimers: jest.advanceTimersByTime });
      render(
        <PurchaseProductSearch catalogOptions={[]} onSelect={jest.fn()} onSearch={onSearch} />,
      );

      await user.type(box(), 'router');
      await advance(300);

      expect(
        within(screen.getByRole('group', PANEL)).getByText('No fue posible buscar en el catálogo.'),
      ).toBeInTheDocument();
      await user.click(screen.getByRole('button', { name: 'Reintentar' }));
      await advance(0);

      expect(onSearch).toHaveBeenCalledTimes(2);
      expect(screen.getByRole('option', { name: /RTR-002 - Router WiFi 6/i })).toBeInTheDocument();
    });

    it('no relanza la búsqueda cuando el padre recrea onSearch en cada render (regresión)', async () => {
      const onSearch = jest.fn();

      // Padre real: cada búsqueda actualiza su estado y recrea la prop.
      function Harness() {
        const [renders, setRenders] = useState(0);
        return (
          <PurchaseProductSearch
            catalogOptions={catalogOptions}
            onSelect={jest.fn()}
            onSearch={async (search) => {
              onSearch(search, renders);
              setRenders((value) => value + 1);
              return catalogOptions;
            }}
          />
        );
      }
      const user = userEvent.setup({ delay: null, advanceTimers: jest.advanceTimersByTime });
      render(<Harness />);

      await user.type(box(), 'router');
      await advance(300);
      await advance(2000);

      expect(onSearch).toHaveBeenCalledTimes(1);
    });
  });
});
