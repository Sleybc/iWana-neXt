import { useState, type ComponentProps } from 'react';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { CustomerSegment, PersonType, SubscriberStatus } from '@iwana/shared';
import { SubscriberMoreFilters } from './SubscriberMoreFilters';

const baseProps = {
  hasActiveFilters: false,
  status: '',
  personType: '',
  segment: '',
  stratum: '',
  activeFilters: [],
  onRemoveFilter: jest.fn(),
  onClearFilters: jest.fn(),
  showSort: true,
  sortValue: 'name:asc',
  sortOptions: [
    { value: '', label: 'Orden por defecto' },
    { value: 'name:asc', label: 'Nombre · ascendente' },
    { value: 'name:desc', label: 'Nombre · descendente' },
  ],
  sortDisabled: false,
  onApply: jest.fn(),
};

type HarnessProps = Omit<ComponentProps<typeof SubscriberMoreFilters>, 'open' | 'onOpenChange'>;

// El disparador es de `ListToolbar`: aquí se simula con un botón propio.
function Harness(props: HarnessProps) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" onClick={() => setOpen(true)}>
        Más filtros
      </button>
      <SubscriberMoreFilters {...props} open={open} onOpenChange={setOpen} />
    </>
  );
}

async function openPanel(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByRole('button', { name: 'Más filtros' }));
  return screen.getByRole('dialog', { name: 'Más filtros' });
}

async function choose(
  user: ReturnType<typeof userEvent.setup>,
  panel: HTMLElement,
  field: string,
  option: string,
) {
  await user.click(within(panel).getByRole('combobox', { name: field }));
  await user.click(screen.getByRole('option', { name: option }));
}

describe('SubscriberMoreFilters', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1024 });
  });

  it('no deja campos en línea: los filtros solo existen dentro del panel, en cualquier ancho', () => {
    render(<Harness {...baseProps} />);
    expect(screen.queryByRole('combobox')).not.toBeInTheDocument();
    expect(screen.queryByRole('group', { name: 'Filtros activos' })).not.toBeInTheDocument();
  });

  it('muestra los filtros seleccionados y permite retirar uno o limpiar varios', () => {
    const onRemoveFilter = jest.fn();
    const onClearFilters = jest.fn();
    render(
      <Harness
        {...baseProps}
        hasActiveFilters
        status={SubscriberStatus.ACTIVE}
        personType={PersonType.NATURAL}
        segment={CustomerSegment.RESIDENTIAL}
        stratum="3"
        activeFilters={[
          { key: 'status', label: 'Estado', value: 'Activo' },
          { key: 'personType', label: 'Tipo de persona', value: 'Persona natural' },
          { key: 'stratum', label: 'Estrato', value: 'Estrato 3' },
        ]}
        onRemoveFilter={onRemoveFilter}
        onClearFilters={onClearFilters}
      />,
    );

    expect(screen.getByRole('group', { name: 'Filtros activos' })).not.toHaveClass('md:hidden');
    expect(
      screen.getByRole('button', { name: 'Quitar filtro: Estado: Activo' }),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Quitar filtro: Estado: Activo' }));
    expect(onRemoveFilter).toHaveBeenCalledWith('status');
    fireEvent.click(screen.getByRole('button', { name: 'Limpiar filtros' }));
    expect(onClearFilters).toHaveBeenCalledTimes(1);
  });

  it('ofrece solamente Activo, Suspendido y Cancelado en Estado', async () => {
    const user = userEvent.setup();
    render(<Harness {...baseProps} />);
    const panel = await openPanel(user);
    await user.click(within(panel).getByRole('combobox', { name: 'Estado' }));
    const options = screen.getAllByRole('option').map((option) => option.textContent);
    expect(options).toEqual(['Todos los estados', 'Activo', 'Suspendido', 'Cancelado']);
  });

  it('entrega con Aplicar el valor elegido en cada filtro', async () => {
    const user = userEvent.setup();
    const onApply = jest.fn();
    render(<Harness {...baseProps} onApply={onApply} />);
    const panel = await openPanel(user);

    await choose(user, panel, 'Estado', 'Suspendido');
    await choose(user, panel, 'Tipo de persona', 'Persona jurídica');
    await choose(user, panel, 'Segmento', 'PyME');
    await choose(user, panel, 'Estrato', 'Estrato 4');
    await user.click(within(panel).getByRole('button', { name: 'Aplicar' }));

    expect(onApply).toHaveBeenCalledWith({
      status: SubscriberStatus.SUSPENDED,
      personType: PersonType.JURIDICA,
      segment: CustomerSegment.PYME,
      stratum: '4',
      tag: '',
      sortValue: 'name:asc',
    });
  });

  it('descarta el borrador al cerrar y al reabrir muestra los filtros vigentes', async () => {
    const user = userEvent.setup();
    const onApply = jest.fn();
    render(<Harness {...baseProps} status={SubscriberStatus.ACTIVE} onApply={onApply} />);
    const panel = await openPanel(user);
    await choose(user, panel, 'Estado', 'Suspendido');
    await user.click(within(panel).getByRole('button', { name: 'Cerrar filtros' }));

    const reopened = await openPanel(user);
    expect(within(reopened).getByRole('combobox', { name: 'Estado' })).toHaveTextContent('Activo');
    expect(onApply).not.toHaveBeenCalled();
  });

  it('permite retirar un filtro activo y limpiar todos incluso con uno solo', async () => {
    const user = userEvent.setup();
    const onRemoveFilter = jest.fn();
    render(
      <Harness
        {...baseProps}
        hasActiveFilters
        activeFilters={[{ key: 'status', label: 'Estado', value: 'Activo' }]}
        onRemoveFilter={onRemoveFilter}
      />,
    );

    expect(screen.getByRole('button', { name: 'Limpiar filtros' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Quitar filtro: Estado: Activo' }));
    expect(onRemoveFilter).toHaveBeenCalledWith('status');
  });

  it('abre el panel modal, contiene el foco y lo devuelve al cerrar', async () => {
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 375 });
    const user = userEvent.setup();
    render(<Harness {...baseProps} />);

    const trigger = screen.getByRole('button', { name: 'Más filtros' });
    await user.click(trigger);
    const dialog = screen.getByRole('dialog', { name: 'Más filtros' });

    expect(dialog).toHaveAttribute('aria-modal', 'true');
    expect(within(dialog).getByRole('button', { name: 'Cerrar filtros' })).toBeInTheDocument();
    expect(within(dialog).getByRole('combobox', { name: 'Ordenar por' })).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Aplicar' })).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Limpiar' })).toBeInTheDocument();

    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(trigger).toHaveFocus();
    expect(baseProps.onApply).not.toHaveBeenCalled();
  });

  it('aplica una sola vez los filtros y el orden como borrador', async () => {
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 375 });
    const user = userEvent.setup();
    const onApply = jest.fn();
    render(<Harness {...baseProps} onApply={onApply} />);

    await user.click(screen.getByRole('button', { name: 'Más filtros' }));
    const dialog = screen.getByRole('dialog', { name: 'Más filtros' });
    await user.click(within(dialog).getByRole('combobox', { name: 'Estado' }));
    await user.click(screen.getByRole('option', { name: 'Suspendido' }));
    await user.click(within(dialog).getByRole('combobox', { name: 'Ordenar por' }));
    await user.click(screen.getByRole('option', { name: 'Nombre · descendente' }));

    expect(onApply).not.toHaveBeenCalled();
    await user.click(within(dialog).getByRole('button', { name: 'Aplicar' }));

    expect(onApply).toHaveBeenCalledTimes(1);
    expect(onApply).toHaveBeenCalledWith({
      status: SubscriberStatus.SUSPENDED,
      personType: '',
      segment: '',
      stratum: '',
      tag: '',
      sortValue: 'name:desc',
    });
  });

  it('limpia únicamente el borrador y espera Aplicar para confirmarlo', async () => {
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 375 });
    const user = userEvent.setup();
    const onApply = jest.fn();
    render(
      <Harness
        {...baseProps}
        status={SubscriberStatus.ACTIVE}
        personType={PersonType.NATURAL}
        segment={CustomerSegment.RESIDENTIAL}
        stratum="3"
        hasActiveFilters
        activeFilters={[
          { key: 'status', label: 'Estado', value: 'Activo' },
          { key: 'personType', label: 'Tipo de persona', value: 'Persona natural' },
        ]}
        onApply={onApply}
      />,
    );

    await user.click(screen.getByRole('button', { name: 'Más filtros' }));
    const dialog = screen.getByRole('dialog', { name: 'Más filtros' });
    await user.click(within(dialog).getByRole('button', { name: 'Limpiar' }));

    expect(within(dialog).getByRole('combobox', { name: 'Estado' })).toHaveTextContent(
      'Todos los estados',
    );
    expect(within(dialog).getByRole('combobox', { name: 'Ordenar por' })).toHaveTextContent(
      'Orden por defecto',
    );
    expect(onApply).not.toHaveBeenCalled();
    // La franja queda detrás del panel modal: sigue ahí, sin cambios.
    expect(
      screen.getByRole('button', { name: /Quitar filtro: Estado: Activo/, hidden: true }),
    ).toBeInTheDocument();

    await user.click(within(dialog).getByRole('button', { name: 'Aplicar' }));
    expect(onApply).toHaveBeenCalledWith({
      status: '',
      personType: '',
      segment: '',
      stratum: '',
      tag: '',
      sortValue: '',
    });
  });

  it('omite el orden cuando el servidor no declara campos ordenables', async () => {
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 375 });
    const user = userEvent.setup();
    render(<Harness {...baseProps} showSort={false} sortOptions={[]} />);

    await user.click(screen.getByRole('button', { name: 'Más filtros' }));
    const dialog = screen.getByRole('dialog', { name: 'Más filtros' });
    expect(within(dialog).queryByRole('combobox', { name: 'Ordenar por' })).not.toBeInTheDocument();
  });

  describe('filtro por etiqueta (ADR-110 D8)', () => {
    const tagOptions = [
      { value: '00000000-0000-4000-8000-000000000001', label: 'VIP' },
      { value: '00000000-0000-4000-8000-000000000002', label: 'Moroso' },
    ];

    it('sin catálogo no muestra el filtro', async () => {
      const user = userEvent.setup();
      render(<Harness {...baseProps} />);
      const panel = await openPanel(user);
      expect(within(panel).queryByRole('combobox', { name: 'Etiqueta' })).not.toBeInTheDocument();
    });

    it('permite quitar una etiqueta de un enlace antiguo aunque ya no exista en el catálogo', async () => {
      const onApply = jest.fn();
      const user = userEvent.setup();
      render(<Harness {...baseProps} tag="etiqueta-anterior" onApply={onApply} />);
      const panel = await openPanel(user);
      expect(within(panel).getByRole('combobox', { name: 'Etiqueta' })).toHaveTextContent(
        'Etiqueta eliminada',
      );
      await choose(user, panel, 'Etiqueta', 'Todas las etiquetas');
      await user.click(within(panel).getByRole('button', { name: 'Aplicar' }));
      expect(onApply).toHaveBeenCalledWith(expect.objectContaining({ tag: '' }));
    });

    it('lista el catálogo y aplica la etiqueta junto con el resto del borrador', async () => {
      const onApply = jest.fn();
      const user = userEvent.setup();
      render(<Harness {...baseProps} tagOptions={tagOptions} onApply={onApply} />);
      const panel = await openPanel(user);
      expect(within(panel).getByRole('combobox', { name: 'Etiqueta' })).toHaveTextContent(
        'Todas las etiquetas',
      );
      await choose(user, panel, 'Etiqueta', 'Moroso');
      expect(onApply).not.toHaveBeenCalled();
      await user.click(within(panel).getByRole('button', { name: 'Aplicar' }));
      expect(onApply).toHaveBeenCalledWith(expect.objectContaining({ tag: tagOptions[1]?.value }));
    });
  });
});
