import { fireEvent, render, screen } from '@testing-library/react';
import { LocationSection } from './LocationSection';

const baseProps = { onChange: jest.fn(), saving: false, onSave: jest.fn() };

function openStratum() {
  fireEvent.click(screen.getByRole('combobox', { name: /estrato/i }));
  return screen.getAllByRole('option').map((option) => option.textContent);
}

describe('LocationSection — estrato', () => {
  beforeEach(() => baseProps.onChange.mockClear());

  it('persona natural ve de 1 a 6, sin 0 ni Sin estrato', () => {
    render(<LocationSection {...baseProps} draftValues={{ personType: 'PERSONA_NATURAL' }} />);

    expect(openStratum()).toEqual(['1', '2', '3', '4', '5', '6']);
  });

  it('persona jurídica ve Sin estrato y lo elige con 0 histórico guardado', () => {
    render(
      <LocationSection
        {...baseProps}
        draftValues={{ personType: 'PERSONA_JURIDICA', stratum: '0' }}
      />,
    );

    expect(openStratum()).toEqual(['Sin estrato', '1', '2', '3', '4', '5', '6']);
    fireEvent.click(screen.getByRole('option', { name: 'Sin estrato' }));
    expect(baseProps.onChange).toHaveBeenCalledWith('stratum', '');
  });
});
