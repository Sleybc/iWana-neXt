import { fireEvent, render, screen } from '@testing-library/react';
import { BusinessHoursWeekday } from '@iwana/shared';
import { BusinessHoursSaveBar } from './BusinessHoursSaveBar';
import { buildBusinessHoursDraft, type BusinessHourDay } from './BusinessHoursWeekEditor';

const saved = buildBusinessHoursDraft([
  { weekday: BusinessHoursWeekday.MONDAY, isOpen: true, opensAt: '08:00', closesAt: '17:00' },
  { weekday: BusinessHoursWeekday.TUESDAY, isOpen: true, opensAt: '08:00', closesAt: '17:00' },
]);

const open = { isOpen: true, opensAt: '08:00', closesAt: '12:00' };
const edit = (patch: Partial<Record<BusinessHoursWeekday, Partial<BusinessHourDay>>>) =>
  saved.map((day) => ({ ...day, ...patch[day.weekday] }));

function renderBar(props: Partial<Parameters<typeof BusinessHoursSaveBar>[0]> = {}) {
  const onSave = jest.fn();
  const view = render(
    <BusinessHoursSaveBar
      baseline={saved}
      draft={saved}
      actionLabel="Guardar"
      saving={false}
      onSave={onSave}
      {...props}
    />,
  );
  return { ...view, onSave, save: screen.getByRole('button', { name: 'Guardar' }) };
}

const summary = () => screen.queryByRole('group', { name: 'Antes → Después' });

describe('BusinessHoursSaveBar', () => {
  it('resume el día cambiado, el que se abre y el que se cierra', () => {
    renderBar({
      draft: edit({
        [BusinessHoursWeekday.MONDAY]: { closesAt: '18:00' },
        [BusinessHoursWeekday.TUESDAY]: { isOpen: false, opensAt: null, closesAt: null },
        [BusinessHoursWeekday.WEDNESDAY]: open,
      }),
    });

    expect(summary()).toHaveTextContent('Lunes:antes 08:00 a 17:00 → , ahora 08:00 a 18:00');
    expect(summary()).toHaveTextContent('Martes:antes 08:00 a 17:00 → , ahora Cerrado');
    expect(summary()).toHaveTextContent('Miércoles:antes Cerrado → , ahora 08:00 a 12:00');
    expect(summary()).toHaveTextContent(
      'Se usará al programar visitas desde ahora; las ya programadas no se mueven.',
    );
    expect(screen.getByRole('status')).toHaveTextContent('3 cambios sin guardar');
  });

  it.each([null, ''])('un día abierto sin horas (%p) se lee «Abierto, sin horas»', (empty) => {
    renderBar({
      draft: edit({
        [BusinessHoursWeekday.SATURDAY]: { isOpen: true, opensAt: empty, closesAt: empty },
      }),
    });

    expect(summary()).toHaveTextContent('ahora Abierto, sin horas');
  });

  it.each([
    ['empresa', true],
    ['sede', false],
  ])('al abrir el sábado en el horario de %s avisa de las PQR: %s', (_, warnSaturday) => {
    renderBar({ warnSaturday, draft: edit({ [BusinessHoursWeekday.SATURDAY]: open }) });

    expect(screen.queryByText(/acorta los plazos de las PQR/) !== null).toBe(warnSaturday);
  });

  it('sin cambios, también al volver al valor original, dice el motivo y no guarda', () => {
    const { rerender, onSave, save, container } = renderBar({
      draft: edit({ [BusinessHoursWeekday.MONDAY]: { closesAt: '18:00' } }),
    });
    expect(summary()).toBeInTheDocument();

    rerender(
      <BusinessHoursSaveBar
        baseline={saved}
        draft={edit({})}
        actionLabel="Guardar"
        saving={false}
        onSave={onSave}
      />,
    );

    expect(summary()).not.toBeInTheDocument();
    expect(save).toHaveAttribute('aria-disabled', 'true');
    expect(save).toHaveAccessibleDescription('No hay cambios por guardar');
    fireEvent.click(save);
    fireEvent.submit(container.querySelector('form')!);
    expect(onSave).not.toHaveBeenCalled();
  });

  it('sin ningún día abierto pide abrir uno para definir el horario', () => {
    const { save } = renderBar({
      baseline: [],
      draft: [],
      unchangedReason: 'Abre al menos un día para definir el horario',
    });

    expect(save).toHaveAccessibleDescription('Abre al menos un día para definir el horario');
  });

  it('con error de validación lo anuncia y bloquea', () => {
    const { save, onSave } = renderBar({
      draft: edit({ [BusinessHoursWeekday.MONDAY]: { closesAt: '07:00' } }),
      validationError: 'Revisa los horarios marcados',
    });

    fireEvent.click(save);

    expect(screen.getByRole('alert')).toHaveTextContent('Revisa los horarios marcados');
    expect(save).toHaveAccessibleDescription('Revisa los horarios marcados');
    expect(onSave).not.toHaveBeenCalled();
  });
});
