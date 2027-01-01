import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { PartyStatus } from '@iwana/shared';
import { purchasingApi } from '@/lib/api-client';
import { SupplierMultiPicker } from './SupplierMultiPicker';
import { SupplierPicker } from './SupplierPicker';

jest.mock('@/lib/api-client', () => ({
  purchasingApi: {
    searchSuppliers: jest.fn(),
  },
  mapPickerSearchResponse: ({
    data,
    total,
  }: {
    data: Array<{ id: string; label: string; sublabel?: string | null }>;
    total: number;
  }) => ({ items: data, total }),
}));

const purchasingApiMock = purchasingApi as jest.Mocked<typeof purchasingApi>;

describe('SupplierPicker', () => {
  beforeEach(() => {
    purchasingApiMock.searchSuppliers.mockResolvedValue({
      data: [
        {
          partyRefId: 'supplier-1',
          displayName: 'Proveedor Alfa',
          status: PartyStatus.ACTIVE,
          privacyRestricted: false,
          supplierCode: null,
        },
        {
          partyRefId: 'supplier-2',
          displayName: 'Proveedor Beta',
          status: PartyStatus.ACTIVE,
          privacyRestricted: false,
          supplierCode: null,
        },
      ],
      total: 2,
      page: 1,
      limit: 20,
    });
  });

  it('no busca con menos de 2 caracteres (umbral E-4)', async () => {
    render(<SupplierPicker label="Proveedor" value={null} onChange={jest.fn()} />);

    fireEvent.change(screen.getByRole('combobox', { name: 'Proveedor' }), {
      target: { value: 'A' },
    });

    await waitFor(() => {
      expect(
        within(screen.getByRole('group', { name: 'Resultados de proveedores' })).getByText(
          'Escribe al menos 2 caracteres',
        ),
      ).toBeInTheDocument();
    });
    expect(purchasingApiMock.searchSuppliers).not.toHaveBeenCalled();
  });

  it('muestra resultados y selecciona con clic', async () => {
    const onChange = jest.fn();

    render(<SupplierPicker label="Proveedor" value={null} onChange={onChange} />);

    const input = screen.getByRole('combobox', { name: 'Proveedor' });
    fireEvent.change(input, { target: { value: 'Alfa' } });

    await waitFor(() => {
      expect(purchasingApiMock.searchSuppliers).toHaveBeenCalledWith(
        { search: 'Alfa', page: 1 },
        undefined,
        expect.objectContaining({ signal: expect.any(AbortSignal) }),
      );
    });

    await waitFor(() => {
      expect(screen.getByRole('option', { name: /Proveedor Alfa/i })).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('option', { name: /Proveedor Alfa/i }));

    expect(onChange).toHaveBeenCalledWith('supplier-1', 'Proveedor Alfa');
  });

  it('selecciona la primera opción resaltada con Enter', async () => {
    const onChange = jest.fn();

    render(<SupplierPicker label="Proveedor" value={null} onChange={onChange} />);

    const input = screen.getByRole('combobox', { name: 'Proveedor' });
    fireEvent.change(input, { target: { value: 'Proveedor' } });

    await waitFor(
      () => {
        expect(screen.getByRole('option', { name: /Proveedor Alfa/i })).toBeInTheDocument();
      },
      { timeout: 5_000 },
    );

    fireEvent.keyDown(input, { key: 'Enter' });

    expect(onChange).toHaveBeenCalledWith('supplier-1', 'Proveedor Alfa');
  });

  it('en error de búsqueda muestra mensaje recuperable y Reintentar', async () => {
    purchasingApiMock.searchSuppliers.mockRejectedValueOnce(new Error('network'));

    render(<SupplierPicker label="Proveedor" value={null} onChange={jest.fn()} />);

    fireEvent.change(screen.getByRole('combobox', { name: 'Proveedor' }), {
      target: { value: 'macro' },
    });

    await waitFor(() => {
      expect(
        within(screen.getByRole('group', { name: 'Resultados de proveedores' })).getByText(
          /No fue posible cargar proveedores/i,
        ),
      ).toBeInTheDocument();
    });

    expect(screen.getByRole('button', { name: 'Reintentar' })).toBeInTheDocument();
  });
});

describe('selectores con proveedores bloqueados', () => {
  const restricted = (n: string) => ({
    partyRefId: `blocked-${n}`,
    displayName: 'Datos bloqueados',
    status: PartyStatus.ACTIVE,
    privacyRestricted: true,
    supplierCode: `PROV-${n}`,
  });

  beforeEach(() => {
    purchasingApiMock.searchSuppliers.mockResolvedValue({
      data: [restricted('002'), restricted('003')],
      total: 2,
      page: 1,
      limit: 20,
    });
  });

  it.each([
    ['individual', <SupplierPicker key="a" value={null} onChange={jest.fn()} />],
    ['múltiple', <SupplierMultiPicker key="b" value={[]} onChange={jest.fn()} />],
  ])('selector %s: el código distingue las opciones', async (_name, picker) => {
    const user = userEvent.setup();
    render(picker);
    await user.type(screen.getByRole('combobox'), 'Dat');

    for (const code of ['PROV-002', 'PROV-003']) {
      expect(
        await screen.findByRole('option', { name: new RegExp(`Datos bloqueados \\(${code}\\)`) }),
      ).toBeInTheDocument();
    }
  });
});

describe('proveedor bloqueado en una compra nueva', () => {
  beforeEach(() => {
    purchasingApiMock.searchSuppliers.mockResolvedValue({
      data: [
        {
          partyRefId: 'blocked-1',
          displayName: 'Datos bloqueados',
          status: PartyStatus.ACTIVE,
          privacyRestricted: true,
          supplierCode: 'PROV-002',
        },
      ],
      total: 1,
      page: 1,
      limit: 20,
    });
  });

  async function search(picker: React.ReactElement) {
    const user = userEvent.setup();
    render(picker);
    await user.type(screen.getByRole('combobox'), 'Dat');
    return { user, option: await screen.findByRole('option', { name: /PROV-002/ }) };
  }

  it.each([
    ['individual', (onChange: jest.Mock) => <SupplierPicker value={null} onChange={onChange} />],
    ['múltiple', (onChange: jest.Mock) => <SupplierMultiPicker value={[]} onChange={onChange} />],
  ])(
    'selector %s: se ve con el motivo y no se elige ni con clic ni con Enter',
    async (_n, make) => {
      const onChange = jest.fn();
      const { user, option } = await search(make(onChange));

      expect(option).toHaveAttribute('aria-disabled', 'true');
      expect(option).toHaveAccessibleName(/No disponible para compras nuevas/);

      await user.click(option);
      await user.keyboard('{Enter}');

      expect(onChange).not.toHaveBeenCalled();
      expect(screen.getByRole('option', { name: /PROV-002/ })).toBeInTheDocument();
    },
  );

  it('se elige cuando ya tiene adjudicación', async () => {
    const onChange = jest.fn();
    const { user, option } = await search(
      <SupplierPicker value={null} onChange={onChange} allowedRestrictedIds={['blocked-1']} />,
    );

    expect(option).not.toHaveAttribute('aria-disabled');
    await user.click(option);

    expect(onChange).toHaveBeenCalledWith('blocked-1', 'Datos bloqueados (PROV-002)');
  });
});
