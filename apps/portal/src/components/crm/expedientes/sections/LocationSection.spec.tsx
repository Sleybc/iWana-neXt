import { useState } from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { LocationSection } from './LocationSection';

jest.mock('./LocationMap', () => ({
  LocationMap: () => <div role="region" aria-label="Mapa de la ubicación" />,
}));

const baseProps = { onChange: jest.fn() };
const CONFLICT =
  'La opción 0 no aplica a un cliente residencial. Cambia primero el Tipo de cliente en Interés del cliente.';
const COMMERCIAL = '0';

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
    expect(trigger).not.toHaveTextContent(COMMERCIAL);
    expect(openStratum()).toEqual([COMMERCIAL, '1', '2', '3', '4', '5', '6']);
  });

  it('persona natural con tipo de cliente vacío cuenta como residencial', () => {
    render(<LocationSection {...baseProps} draftValues={{ personType: 'PERSONA_NATURAL' }} />);

    expect(screen.getByRole('combobox', { name: /estrato/i })).not.toHaveTextContent(COMMERCIAL);
  });

  it('natural residencial que elige 0 ve el error en el campo y la elección se conserva', () => {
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
    expect(trigger).toHaveTextContent(COMMERCIAL);
    expect(screen.getByText(CONFLICT)).toBeInTheDocument();
    expect(trigger).toHaveAttribute('aria-invalid', 'true');
    expect(trigger.getAttribute('aria-describedby')).toContain(
      screen.getByText(CONFLICT).getAttribute('id'),
    );
  });

  it('natural con tipo de cliente no residencial y sin estrato ve 0 seleccionada, sin error', () => {
    render(
      <LocationSection
        {...baseProps}
        draftValues={{ personType: 'PERSONA_NATURAL', customerSegment: 'SOHO' }}
      />,
    );

    expect(screen.getByRole('combobox', { name: /estrato/i })).toHaveTextContent(COMMERCIAL);
    expect(screen.queryByText(CONFLICT)).not.toBeInTheDocument();
  });

  it('persona jurídica ve 0 seleccionada y la elige con 0 histórico guardado', () => {
    render(
      <LocationSection
        {...baseProps}
        draftValues={{ personType: 'PERSONA_JURIDICA', stratum: '0' }}
      />,
    );

    expect(screen.getByText('Confirma el estrato: elige de 0 a 6 y guarda.')).toBeInTheDocument();
    expect(openStratum()).toEqual([COMMERCIAL, '1', '2', '3', '4', '5', '6']);
    fireEvent.click(screen.getByRole('option', { name: COMMERCIAL }));
    expect(baseProps.onChange).toHaveBeenCalledWith('stratum', '');
  });

  it('persona jurídica sin estrato guardado muestra 0 seleccionada', () => {
    render(
      <LocationSection {...baseProps} draftValues={{ personType: 'JURIDICA', stratum: '' }} />,
    );

    expect(screen.getByRole('combobox', { name: /estrato/i })).toHaveTextContent(COMMERCIAL);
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

    expect(screen.getByRole('combobox', { name: /estrato/i })).not.toHaveTextContent(COMMERCIAL);
  });
});

describe('LocationSection — coordenadas', () => {
  beforeEach(() => baseProps.onChange.mockClear());

  const input = () => screen.getByLabelText('Ubicación (latitud, longitud)');

  it('CA-09: un solo campo escribe latitud y longitud', () => {
    render(<LocationSection {...baseProps} draftValues={{}} />);

    fireEvent.change(input(), { target: { value: '4.5, -74.4' } });

    expect(baseProps.onChange).toHaveBeenCalledWith('latitude', '4.5');
    expect(baseProps.onChange).toHaveBeenCalledWith('longitude', '-74.4');
  });

  it('se puede teclear carácter a carácter sin que el campo se reescriba', () => {
    let latest: Record<string, string> = {};
    function Controlled() {
      const [draft, setDraft] = useState<Record<string, string>>({});
      latest = draft;
      return (
        <LocationSection
          draftValues={draft}
          onChange={(field, value) => setDraft((current) => ({ ...current, [field]: value }))}
        />
      );
    }
    render(<Controlled />);

    for (const character of '4.581430, -74.447581') {
      fireEvent.change(input(), {
        target: { value: (input() as HTMLInputElement).value + character },
      });
    }

    expect(input()).toHaveValue('4.581430, -74.447581');
    expect(latest).toMatchObject({ latitude: '4.581430', longitude: '-74.447581' });
  });

  it('dibuja el mapa solo con un punto válido y avisa si está fuera de rango', () => {
    const { rerender } = render(
      <LocationSection {...baseProps} draftValues={{ latitude: '91', longitude: '-74' }} />,
    );
    expect(screen.queryByRole('region', { name: 'Mapa de la ubicación' })).toBeNull();
    expect(input()).toHaveAttribute('aria-invalid', 'true');

    rerender(
      <LocationSection {...baseProps} draftValues={{ latitude: '4.5', longitude: '-74' }} />,
    );
    expect(screen.getByRole('region', { name: 'Mapa de la ubicación' })).toBeInTheDocument();
  });

  it('sin permiso de dirección las coordenadas son de solo lectura', () => {
    render(<LocationSection {...baseProps} draftValues={{}} addressRestricted />);

    expect(input()).toHaveAttribute('readonly');
    expect(input()).toHaveAccessibleDescription('Restringido por tu rol');
  });
});
