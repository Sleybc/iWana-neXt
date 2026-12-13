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
  onStatusChange: jest.fn(),
  onPersonTypeChange: jest.fn(),
  onSegmentChange: jest.fn(),
  onStratumChange: jest.fn(),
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

describe('SubscriberMoreFilters', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1024 });
  });

  it('muestra los desplegables de escritorio desde el inicio y reserva el botón para móvil', () => {
    render(<SubscriberMoreFilters {...baseProps} />);
    for (const name of ['Estado', 'Tipo de persona', 'Segmento', 'Estrato']) {
      expect(screen.getByRole('combobox', { name })).toBeInTheDocument();
    }
    expect(screen.getByRole('button', { name: 'Más filtros' })).toHaveClass('md:hidden');
  });

  it('muestra los filtros seleccionados y permite retirar uno o limpiar varios', () => {
    const onRemoveFilter = jest.fn();
    const onClearFilters = jest.fn();
    render(
      <SubscriberMoreFilters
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
    render(<SubscriberMoreFilters {...baseProps} />);
    await user.click(screen.getByRole('combobox', { name: 'Estado' }));
    const options = screen.getAllByRole('option').map((option) => option.textContent);
    expect(options).toEqual(['Todos los estados', 'Activo', 'Suspendido', 'Cancelado']);
  });

  it('envía el valor elegido en cada filtro de escritorio', async () => {
    const user = userEvent.setup();
    const onStatusChange = jest.fn();
    const onPersonTypeChange = jest.fn();
    const onSegmentChange = jest.fn();
    const onStratumChange = jest.fn();

    render(
      <SubscriberMoreFilters
        {...baseProps}
        onStatusChange={onStatusChange}
        onPersonTypeChange={onPersonTypeChange}
        onSegmentChange={onSegmentChange}
        onStratumChange={onStratumChange}
      />,
    );

    await user.click(screen.getByRole('combobox', { name: 'Estado' }));
    await user.click(screen.getByRole('option', { name: 'Suspendido' }));
    await user.click(screen.getByRole('combobox', { name: 'Tipo de persona' }));
    await user.click(screen.getByRole('option', { name: 'Persona jurídica' }));
    await user.click(screen.getByRole('combobox', { name: 'Segmento' }));
    await user.click(screen.getByRole('option', { name: 'PyME' }));
    await user.click(screen.getByRole('combobox', { name: 'Estrato' }));
    await user.click(screen.getByRole('option', { name: 'Estrato 4' }));

    expect(onStatusChange).toHaveBeenCalledWith(SubscriberStatus.SUSPENDED);
    expect(onPersonTypeChange).toHaveBeenCalledWith(PersonType.JURIDICA);
    expect(onSegmentChange).toHaveBeenCalledWith(CustomerSegment.PYME);
    expect(onStratumChange).toHaveBeenCalledWith('4');
  });

  it('permite retirar un filtro activo y limpiar todos incluso con uno solo', async () => {
    const user = userEvent.setup();
    const onRemoveFilter = jest.fn();
    render(
      <SubscriberMoreFilters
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

  it('abre el panel móvil modal, contiene el foco y lo devuelve al cerrar', async () => {
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 375 });
    const user = userEvent.setup();
    render(<SubscriberMoreFilters {...baseProps} />);

    const trigger = screen.getByRole('button', { name: 'Más filtros' });
    await user.click(trigger);
    const dialog = screen.getByRole('dialog', { name: 'Más filtros' });

    // El `Dialog` estructurado ya es hoja en móvil: no lleva clases de pantalla completa locales.
    expect(dialog).toHaveAttribute('aria-modal', 'true');
    expect(within(dialog).getByRole('button', { name: 'Cerrar Más filtros' })).toBeInTheDocument();
    expect(within(dialog).getByRole('combobox', { name: 'Ordenar por' })).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Aplicar' })).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Limpiar' })).toBeInTheDocument();

    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(trigger).toHaveFocus();
    expect(baseProps.onApply).not.toHaveBeenCalled();
  });

  it('aplica una sola vez los filtros y el orden móvil como borrador', async () => {
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 375 });
    const user = userEvent.setup();
    const onApply = jest.fn();
    const onStatusChange = jest.fn();
    render(
      <SubscriberMoreFilters {...baseProps} onApply={onApply} onStatusChange={onStatusChange} />,
    );

    await user.click(screen.getByRole('button', { name: 'Más filtros' }));
    const dialog = screen.getByRole('dialog', { name: 'Más filtros' });
    await user.click(within(dialog).getByRole('combobox', { name: 'Estado' }));
    await user.click(screen.getByRole('option', { name: 'Suspendido' }));
    await user.click(within(dialog).getByRole('combobox', { name: 'Ordenar por' }));
    await user.click(screen.getByRole('option', { name: 'Nombre · descendente' }));

    expect(onStatusChange).not.toHaveBeenCalled();
    expect(onApply).not.toHaveBeenCalled();
    await user.click(within(dialog).getByRole('button', { name: 'Aplicar' }));

    expect(onApply).toHaveBeenCalledTimes(1);
    expect(onApply).toHaveBeenCalledWith({
      status: SubscriberStatus.SUSPENDED,
      personType: '',
      segment: '',
      stratum: '',
      sortValue: 'name:desc',
    });
  });

  it('limpia únicamente el borrador móvil y espera Aplicar para confirmarlo', async () => {
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 375 });
    const user = userEvent.setup();
    const onApply = jest.fn();
    render(
      <SubscriberMoreFilters
        {...baseProps}
        status={SubscriberStatus.ACTIVE}
        personType={PersonType.NATURAL}
        segment={CustomerSegment.RESIDENTIAL}
        stratum="3"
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
    expect(
      screen.getByRole('button', { name: /Quitar filtro: Estado: Activo/ }),
    ).toBeInTheDocument();

    await user.click(within(dialog).getByRole('button', { name: 'Aplicar' }));
    expect(onApply).toHaveBeenCalledWith({
      status: '',
      personType: '',
      segment: '',
      stratum: '',
      sortValue: '',
    });
  });

  it('omite el orden móvil cuando el servidor no declara campos ordenables', async () => {
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 375 });
    const user = userEvent.setup();
    render(<SubscriberMoreFilters {...baseProps} showSort={false} sortOptions={[]} />);

    await user.click(screen.getByRole('button', { name: 'Más filtros' }));
    const dialog = screen.getByRole('dialog', { name: 'Más filtros' });
    expect(within(dialog).queryByRole('combobox', { name: 'Ordenar por' })).not.toBeInTheDocument();
  });

  describe('filtro por etiqueta (ADR-110 D8)', () => {
    const tagOptions = [
      { value: '00000000-0000-4000-8000-000000000001', label: 'VIP' },
      { value: '00000000-0000-4000-8000-000000000002', label: 'Moroso' },
    ];

    it('sin catálogo no muestra el filtro', () => {
      render(<SubscriberMoreFilters {...baseProps} onTagChange={jest.fn()} />);
      expect(screen.queryByRole('combobox', { name: 'Etiqueta' })).not.toBeInTheDocument();
    });

    it('permite quitar una etiqueta de un enlace antiguo aunque ya no exista en el catálogo', async () => {
      const onTagChange = jest.fn();
      const user = userEvent.setup();
      render(
        <SubscriberMoreFilters {...baseProps} tag="etiqueta-anterior" onTagChange={onTagChange} />,
      );
      const select = screen.getByRole('combobox', { name: 'Etiqueta' });
      expect(select).toHaveTextContent('Etiqueta eliminada');
      await user.click(select);
      await user.click(screen.getByRole('option', { name: 'Todas las etiquetas' }));
      expect(onTagChange).toHaveBeenCalledWith('');
    });

    it('lista el catálogo y avisa la etiqueta elegida', async () => {
      const onTagChange = jest.fn();
      render(
        <SubscriberMoreFilters
          {...baseProps}
          tag=""
          tagOptions={tagOptions}
          onTagChange={onTagChange}
        />,
      );
      const select = screen.getByRole('combobox', { name: 'Etiqueta' });
      expect(select).toHaveTextContent('Todas las etiquetas');
      await userEvent.click(select);
      await userEvent.click(screen.getByRole('option', { name: 'Moroso' }));
      expect(onTagChange).toHaveBeenCalledWith(tagOptions[1]?.value);
    });

    it('en móvil aplica la etiqueta junto con el resto del borrador', async () => {
      Object.defineProperty(window, 'innerWidth', { configurable: true, value: 375 });
      const onApply = jest.fn();
      render(
        <SubscriberMoreFilters
          {...baseProps}
          tag=""
          tagOptions={tagOptions}
          onTagChange={jest.fn()}
          onApply={onApply}
        />,
      );
      await userEvent.click(screen.getByRole('button', { name: 'Más filtros' }));
      const dialog = await screen.findByRole('dialog');
      await userEvent.click(within(dialog).getByRole('combobox', { name: 'Etiqueta' }));
      await userEvent.click(screen.getByRole('option', { name: 'VIP' }));
      await userEvent.click(within(dialog).getByRole('button', { name: 'Aplicar' }));
      expect(onApply).toHaveBeenCalledWith(expect.objectContaining({ tag: tagOptions[0]?.value }));
    });
  });
});
