import { fireEvent, render, screen } from '@testing-library/react';
import { LocationSection } from './LocationSection';

const baseProps = { onChange: jest.fn(), saving: false, onSave: jest.fn() };
const CONFLICT =
  'Comercial no aplica a un cliente residencial. Cambia primero el Tipo de cliente en Interés del cliente.';
const COMMERCIAL = 'Comercial (0 en el recibo)';

function openStratum() {
  fireEvent.click(screen.getByRole('combobox', { name: /estrato/i }));
  return screen.getAllByRole('option').map((option) => option.textContent);
}

describe('LocationSection — estrato', () => {
  beforeEach(() => baseProps.onChange.mockClear());

  it('persona natural residencial: placeholder, sin preseleccionar Comercial y con la opción disponible', () => {
    render(
      <LocationSection
        {...baseProps}
        draftValues={{ personType: 'PERSONA_NATURAL', customerSegment: 'RESIDENTIAL' }}
      />,
    );

    const trigger = screen.getByRole('combobox', { name: /estrato/i });
    expect(trigger).toHaveTextContent('Selecciona');
    expect(trigger).not.toHaveTextContent('Comercial');
    expect(openStratum()).toEqual([COMMERCIAL, '1', '2', '3', '4', '5', '6']);
  });

  it('persona natural con tipo de cliente vacío cuenta como residencial', () => {
    render(<LocationSection {...baseProps} draftValues={{ personType: 'PERSONA_NATURAL' }} />);

    expect(screen.getByRole('combobox', { name: /estrato/i })).not.toHaveTextContent('Comercial');
  });

  it('natural residencial que elige Comercial ve el error en el campo y la elección se conserva', () => {
    const { rerender } = render(
      <LocationSection
        {...baseProps}
        draftValues={{ personType: 'PERSONA_NATURAL', customerSegment: 'RESIDENTIAL' }}
      />,
    );
    openStratum();
    fireEvent.click(screen.getByRole('option', { name: COMMERCIAL }));
    expect(baseProps.onChange).toHaveBeenCalledWith('stratum', 'none');

    rerender(
      <LocationSection
        {...baseProps}
        draftValues={{
          personType: 'PERSONA_NATURAL',
          customerSegment: 'RESIDENTIAL',
          stratum: 'none',
        }}
      />,
    );
    const trigger = screen.getByRole('combobox', { name: /estrato/i });
    expect(trigger).toHaveTextContent('Comercial');
    expect(screen.getByText(CONFLICT)).toBeInTheDocument();
    expect(trigger).toHaveAttribute('aria-invalid', 'true');
    expect(trigger.getAttribute('aria-describedby')).toContain(
      screen.getByText(CONFLICT).getAttribute('id'),
    );
  });

  it('natural con tipo de cliente no residencial y sin estrato ve Comercial seleccionada, sin error', () => {
    render(
      <LocationSection
        {...baseProps}
        draftValues={{ personType: 'PERSONA_NATURAL', customerSegment: 'SOHO' }}
      />,
    );

    expect(screen.getByRole('combobox', { name: /estrato/i })).toHaveTextContent('Comercial');
    expect(screen.queryByText(CONFLICT)).not.toBeInTheDocument();
  });

  it('persona jurídica ve Comercial seleccionada y la elige con 0 histórico guardado', () => {
    render(
      <LocationSection
        {...baseProps}
        draftValues={{ personType: 'PERSONA_JURIDICA', stratum: '0' }}
      />,
    );

    expect(
      screen.getByText('El estrato 0 guardado no es válido. Elige de 1 a 6 o Comercial.'),
    ).toBeInTheDocument();
    expect(openStratum()).toEqual([COMMERCIAL, '1', '2', '3', '4', '5', '6']);
    fireEvent.click(screen.getByRole('option', { name: COMMERCIAL }));
    expect(baseProps.onChange).toHaveBeenCalledWith('stratum', '');
  });

  it('persona jurídica sin estrato guardado muestra Comercial seleccionada', () => {
    render(
      <LocationSection {...baseProps} draftValues={{ personType: 'JURIDICA', stratum: '' }} />,
    );

    expect(screen.getByRole('combobox', { name: /estrato/i })).toHaveTextContent('Comercial');
  });

  it('el aviso del 0 guardado en natural residencial solo ofrece de 1 a 6', () => {
    render(
      <LocationSection
        {...baseProps}
        draftValues={{
          personType: 'PERSONA_NATURAL',
          customerSegment: 'RESIDENTIAL',
          stratum: '0',
        }}
      />,
    );

    expect(
      screen.getByText('El estrato 0 guardado no es válido. Elige de 1 a 6.'),
    ).toBeInTheDocument();
  });

  it('usa el tipo de cliente guardado que recibe, no el del borrador', () => {
    render(
      <LocationSection
        {...baseProps}
        stratumRequired
        draftValues={{ personType: 'PERSONA_NATURAL', customerSegment: 'SOHO' }}
      />,
    );

    expect(screen.getByRole('combobox', { name: /estrato/i })).not.toHaveTextContent('Comercial');
  });
});
