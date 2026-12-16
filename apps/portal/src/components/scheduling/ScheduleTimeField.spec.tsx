import { fireEvent, render, screen, within } from '@testing-library/react';
import { ScheduleTimeField } from './ScheduleTimeField';

const opciones = (values: string[]) => values.map((value) => ({ value, label: value }));

const abrir = () => {
  fireEvent.click(screen.getByRole('combobox', { name: 'Hora de llegada' }));
  return within(screen.getByRole('listbox'))
    .getAllByRole('option')
    .map((option) => option.textContent);
};

// Contrato DS §3.19 y §3.41.2: la hora de la Agenda se elige con un TimePicker de 15 min.
describe('ScheduleTimeField', () => {
  it('ofrece pasos de 15 min dentro de la primera y la última hora de la ventana', () => {
    render(
      <ScheduleTimeField
        id="hora"
        label="Hora de llegada"
        value="09:00"
        onValueChange={jest.fn()}
        options={opciones(['09:00', '12:00', '16:00'])}
      />,
    );

    const horas = abrir();
    expect(horas[0]).toBe('09:00');
    expect(horas[1]).toBe('09:15');
    expect(horas.at(-1)).toBe('16:00');
    expect(horas).toHaveLength(29);
  });

  it('sin ventana rige el día completo hasta las 23:45', () => {
    render(
      <ScheduleTimeField id="hora" label="Hora de llegada" value="" onValueChange={jest.fn()} />,
    );

    const horas = abrir();
    expect(horas[0]).toBe('00:00');
    expect(horas.at(-1)).toBe('23:45');
  });

  it('con la ventana cerrada queda deshabilitado', () => {
    render(
      <ScheduleTimeField
        id="hora"
        label="Hora de llegada"
        value=""
        onValueChange={jest.fn()}
        options={[]}
      />,
    );

    expect(screen.getByRole('combobox', { name: 'Hora de llegada' })).toBeDisabled();
  });

  it('entrega la hora elegida', () => {
    const onValueChange = jest.fn();
    render(
      <ScheduleTimeField
        id="hora"
        label="Hora de llegada"
        value="09:00"
        onValueChange={onValueChange}
        options={opciones(['09:00', '16:00'])}
      />,
    );

    abrir();
    fireEvent.click(screen.getByRole('option', { name: '09:15' }));
    expect(onValueChange).toHaveBeenCalledWith('09:15');
  });
});
