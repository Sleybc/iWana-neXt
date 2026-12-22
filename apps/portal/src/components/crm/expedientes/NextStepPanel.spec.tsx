import { fireEvent, render, screen } from '@testing-library/react';
import { NextStepPanel } from './NextStepPanel';
import type { NextStep } from './expediente-overview';

const STEP: NextStep = {
  lines: ['Visita agendada para mañana.'],
  primary: { kind: 'link', label: 'Ver visita', href: '/agenda/visita-1' },
  secondary: { kind: 'another-visit', label: 'Coordinar otra visita' },
};

describe('NextStepPanel', () => {
  it('pinta un h2, el texto y las dos acciones', () => {
    render(<NextStepPanel step={STEP} onAction={jest.fn()} onAdditionalVisit={jest.fn()} />);

    expect(screen.getByRole('heading', { level: 2, name: 'Siguiente paso' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Ver visita' })).toHaveAttribute(
      'href',
      '/agenda/visita-1',
    );
    expect(screen.queryByLabelText('Motivo de la segunda visita')).not.toBeInTheDocument();
  });

  it('la visita adicional arranca plegada y exige un motivo', () => {
    const onAdditionalVisit = jest.fn();
    render(
      <NextStepPanel step={STEP} onAction={jest.fn()} onAdditionalVisit={onAdditionalVisit} />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Coordinar otra visita' }));

    fireEvent.click(screen.getByRole('button', { name: 'Agendar de todas formas' }));
    expect(screen.getByText('Indica el motivo de la visita adicional.')).toBeInTheDocument();
    expect(onAdditionalVisit).not.toHaveBeenCalled();

    fireEvent.change(screen.getByLabelText('Motivo de la segunda visita'), {
      target: { value: '  Segunda revisión  ' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Agendar de todas formas' }));
    expect(onAdditionalVisit).toHaveBeenCalledWith('Segunda revisión');

    fireEvent.click(screen.getByRole('button', { name: 'Cancelar' }));
    expect(screen.queryByLabelText('Motivo de la segunda visita')).not.toBeInTheDocument();
  });

  it('muestra el error de coordinación como alerta', () => {
    render(
      <NextStepPanel
        step={STEP}
        coordinationError="Intenta de nuevo."
        onAction={jest.fn()}
        onAdditionalVisit={jest.fn()}
      />,
    );
    expect(screen.getByRole('alert')).toHaveTextContent('No fue posible coordinar la visita');
  });

  it('entrega la acción pulsada', () => {
    const onAction = jest.fn();
    const primary = { kind: 'retry-visit', label: 'Reintentar' } as const;
    render(
      <NextStepPanel
        step={{ lines: ['No pudimos consultar la visita.'], primary }}
        onAction={onAction}
        onAdditionalVisit={jest.fn()}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Reintentar' }));
    expect(onAction).toHaveBeenCalledWith(primary);
  });
});
