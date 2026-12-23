import userEvent from '@testing-library/user-event';
import { fireEvent, render, screen } from '@testing-library/react';
import { TechnicalFeasibilitySection } from './TechnicalFeasibilitySection';

function renderSection(
  draftValues: Record<string, string> = {},
  props: Partial<React.ComponentProps<typeof TechnicalFeasibilitySection>> = {},
) {
  return render(
    <TechnicalFeasibilitySection
      draftValues={draftValues}
      onChange={jest.fn()}
      onCandidateTechnologyToggle={jest.fn()}
      {...props}
    />,
  );
}

describe('TechnicalFeasibilitySection', () => {
  it('renderiza las alternativas como checkboxes operables por teclado', async () => {
    const user = userEvent.setup();
    const onToggle = jest.fn();
    renderSection({}, { onCandidateTechnologyToggle: onToggle });

    screen.getByRole('checkbox', { name: 'Fibra óptica' }).focus();
    await user.keyboard(' ');

    expect(onToggle).toHaveBeenCalledWith('FIBER', true);
  });

  it('ofrece como recomendada solo una de las opciones marcadas', () => {
    renderSection({ candidateTechnologies: 'FIBER,RADIO' });

    fireEvent.click(screen.getByRole('combobox', { name: /Opción recomendada/ }));

    expect(screen.getAllByRole('option').map((option) => option.textContent)).toEqual([
      'Fibra óptica',
      'Radio enlace',
    ]);
  });

  it('muestra la cobertura solo cuando la decisión lo requiere', () => {
    const { unmount } = renderSection({ feasibility: 'VIABLE' });
    expect(screen.queryByLabelText('Resultado de cobertura')).toBeNull();
    unmount();

    renderSection({ feasibility: 'NOT_VIABLE' });
    expect(screen.getByLabelText('Resultado de cobertura')).toBeInTheDocument();
    expect(screen.getByLabelText(/Justificación técnica/)).toHaveAttribute('aria-required', 'true');
  });

  it('asocia cada error a su campo', () => {
    renderSection(
      { feasibility: 'VALIDATION_REQUIRED' },
      {
        errors: {
          candidateTechnologies: 'Marca al menos una opción.',
          technicalObservations: 'Escribe la justificación.',
        },
      },
    );

    expect(screen.getByRole('group')).toHaveAccessibleDescription('Marca al menos una opción.');
    expect(screen.getByLabelText(/Justificación técnica/)).toHaveAttribute('aria-invalid', 'true');
  });
});
