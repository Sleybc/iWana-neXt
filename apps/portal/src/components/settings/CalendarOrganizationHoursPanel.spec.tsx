import { useState } from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { BusinessHoursWeekday } from '@iwana/shared';
import { CalendarOrganizationHoursPanel } from './CalendarOrganizationHoursPanel';
import * as settingsCache from './settings-cache';
import type { OrganizationCompanyBusinessHoursDay } from '@/lib/api-client';

jest.mock('@/lib/api-client', () => ({
  organizationApi: {
    replaceCompanyHours: jest.fn(),
    getCompanyHours: jest.fn(),
  },
}));

jest.mock('./BusinessHoursWeekEditor', () => {
  const actual = jest.requireActual('./BusinessHoursWeekEditor');

  return {
    ...actual,
    BusinessHoursWeekEditor: ({
      days,
      canEdit,
      onChange,
    }: {
      days: Array<{ weekday: string; opensAt: string | null }>;
      canEdit: boolean;
      onChange: (
        days: Array<{
          weekday: string;
          isOpen: boolean;
          opensAt: string | null;
          closesAt: string | null;
        }>,
      ) => void;
    }) => (
      <div>
        <output data-testid="organization-draft">{JSON.stringify(days)}</output>
        <button
          type="button"
          disabled={!canEdit}
          onClick={() =>
            onChange([
              {
                weekday: 'MONDAY',
                isOpen: true,
                opensAt: '10:00',
                closesAt: '18:00',
              },
            ])
          }
        >
          Cambiar draft
        </button>
        <button
          type="button"
          onClick={() =>
            onChange(
              days.map((day) =>
                day.weekday === 'SATURDAY'
                  ? { ...day, isOpen: true, opensAt: '08:00', closesAt: '12:00' }
                  : { ...day, isOpen: day.weekday === 'MONDAY', closesAt: '18:00' },
              ) as never,
            )
          }
        >
          Abrir sábado
        </button>
      </div>
    ),
  };
});

const mondayHours = [
  {
    weekday: BusinessHoursWeekday.MONDAY,
    isOpen: true,
    opensAt: '08:00',
    closesAt: '18:00',
  },
];

describe('CalendarOrganizationHoursPanel', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('mantiene visible el editor semanal como tarea principal y deja el contexto como apoyo ligero', () => {
    render(
      <CalendarOrganizationHoursPanel
        companyHours={mondayHours}
        canEdit={true}
        onUpdated={jest.fn()}
      />,
    );

    expect(screen.getByTestId('organization-draft')).toHaveTextContent('08:00');
    expect(screen.getByText('Referencia para las sedes')).toBeInTheDocument();
    expect(screen.getByText('Referencia para las sedes').closest('[role="status"]')).toBeNull();
    expect(
      screen.getByText('Las sedes sin ajuste propio usarán este horario como base operativa.'),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Guardar horario base' })).toBeInTheDocument();
  });

  it('mantiene visible el feedback de guardado cuando el padre sincroniza el nuevo horario', async () => {
    const invalidate = jest.spyOn(settingsCache, 'invalidateSettingsSource').mockClear();
    const updatedHours = [
      {
        weekday: BusinessHoursWeekday.MONDAY,
        isOpen: true,
        opensAt: '10:00',
        closesAt: '18:00',
      },
    ];
    const onUpdated = jest.fn();
    const { organizationApi } = jest.requireMock('@/lib/api-client') as {
      organizationApi: {
        replaceCompanyHours: jest.Mock;
      };
    };

    organizationApi.replaceCompanyHours.mockResolvedValueOnce(updatedHours);

    const { rerender } = render(
      <CalendarOrganizationHoursPanel
        companyHours={mondayHours}
        canEdit={true}
        onUpdated={onUpdated}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Cambiar draft' }));
    fireEvent.click(screen.getByRole('button', { name: 'Guardar horario base' }));

    await waitFor(() => {
      expect(organizationApi.replaceCompanyHours).toHaveBeenCalledWith({
        businessHours: [
          {
            weekday: BusinessHoursWeekday.MONDAY,
            isOpen: true,
            opensAt: '10:00',
            closesAt: '18:00',
          },
        ],
        expectedBusinessHours: mondayHours,
      });
      expect(onUpdated).toHaveBeenCalledWith(updatedHours);
    });

    rerender(
      <CalendarOrganizationHoursPanel
        companyHours={updatedHours}
        canEdit={true}
        onUpdated={onUpdated}
      />,
    );

    await waitFor(() => {
      expect(screen.getByText('Horario base actualizado correctamente.')).toBeInTheDocument();
    });
    await waitFor(() => expect(invalidate).toHaveBeenCalledWith('hours'));
  });

  it('bloquea la edición del horario base mientras el guardado está en curso', async () => {
    const saveDeferred = new Promise<typeof mondayHours>(() => undefined);
    const { organizationApi } = jest.requireMock('@/lib/api-client') as {
      organizationApi: {
        replaceCompanyHours: jest.Mock;
      };
    };

    organizationApi.replaceCompanyHours.mockReturnValueOnce(saveDeferred);

    render(
      <CalendarOrganizationHoursPanel
        companyHours={mondayHours}
        canEdit={true}
        onUpdated={jest.fn()}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Cambiar draft' }));
    fireEvent.click(screen.getByRole('button', { name: 'Guardar horario base' }));

    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Cambiar draft' })).toBeDisabled();
    });
  });

  it('mientras guarda no envía dos veces', () => {
    const { organizationApi } = jest.requireMock('@/lib/api-client') as {
      organizationApi: { replaceCompanyHours: jest.Mock };
    };
    organizationApi.replaceCompanyHours.mockReturnValue(new Promise(() => undefined));
    render(
      <CalendarOrganizationHoursPanel
        companyHours={mondayHours}
        canEdit={true}
        onUpdated={jest.fn()}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Cambiar draft' }));
    const save = screen.getByRole('button', { name: 'Guardar horario base' });

    fireEvent.click(save);
    fireEvent.click(save);
    fireEvent.submit(save.closest('form')!);

    expect(organizationApi.replaceCompanyHours).toHaveBeenCalledTimes(1);
  });

  it('respeta el modo solo lectura en el editor del horario base', () => {
    render(
      <CalendarOrganizationHoursPanel
        companyHours={mondayHours}
        canEdit={false}
        onUpdated={jest.fn()}
      />,
    );

    expect(screen.queryByRole('button', { name: 'Guardar horario base' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Cambiar draft' })).toBeDisabled();
  });

  it('muestra la alerta de solo lectura cuando el perfil no puede editar', () => {
    render(
      <CalendarOrganizationHoursPanel
        companyHours={mondayHours}
        canEdit={false}
        onUpdated={jest.fn()}
      />,
    );

    expect(
      screen.getByText('Tu perfil puede consultar estos horarios, pero no modificarlos.'),
    ).toBeInTheDocument();
    expect(
      screen
        .getByText('Tu perfil puede consultar estos horarios, pero no modificarlos.')
        .closest('[role="status"]'),
    ).not.toBeNull();
  });

  it('muestra feedback de error si el guardado falla', async () => {
    const { organizationApi } = jest.requireMock('@/lib/api-client') as {
      organizationApi: {
        replaceCompanyHours: jest.Mock;
      };
    };

    organizationApi.replaceCompanyHours.mockRejectedValueOnce(new Error('error'));

    render(
      <CalendarOrganizationHoursPanel
        companyHours={mondayHours}
        canEdit={true}
        onUpdated={jest.fn()}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Cambiar draft' }));
    fireEvent.click(screen.getByRole('button', { name: 'Guardar horario base' }));

    await waitFor(() => {
      expect(
        screen.getByText('No fue posible guardar el horario base. Intenta nuevamente.'),
      ).toBeInTheDocument();
    });
  });

  it('al abrir el sábado avisa el efecto sobre los plazos de PQR', () => {
    render(
      <CalendarOrganizationHoursPanel
        companyHours={mondayHours}
        canEdit={true}
        onUpdated={jest.fn()}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Abrir sábado' }));

    expect(screen.getByText(/Abrir el sábado acorta los plazos de las PQR abiertas/)).toBeVisible();
  });

  it.each([
    ['sin horario definido', [], 'Abre al menos un día para definir el horario'],
    ['con días abiertos', mondayHours, 'No hay cambios por guardar'],
  ])('%s y sin cambios, dice por qué no guarda', (_, companyHours, reason) => {
    render(
      <CalendarOrganizationHoursPanel
        companyHours={companyHours}
        canEdit={true}
        onUpdated={jest.fn()}
      />,
    );

    const save = screen.getByRole('button', { name: 'Guardar horario base' });
    expect(save).toHaveAttribute('aria-disabled', 'true');
    expect(save).toHaveAccessibleDescription(reason);
  });

  it('resincroniza el draft cuando cambian las props del horario base', async () => {
    const { rerender } = render(
      <CalendarOrganizationHoursPanel
        companyHours={mondayHours}
        canEdit={true}
        onUpdated={jest.fn()}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Cambiar draft' }));

    expect(screen.getByTestId('organization-draft')).toHaveTextContent('10:00');

    rerender(
      <CalendarOrganizationHoursPanel
        companyHours={[
          {
            weekday: BusinessHoursWeekday.MONDAY,
            isOpen: true,
            opensAt: '09:00',
            closesAt: '17:00',
          },
        ]}
        canEdit={true}
        onUpdated={jest.fn()}
      />,
    );

    await waitFor(() => {
      expect(screen.getByTestId('organization-draft')).toHaveTextContent('09:00');
    });
  });
});

/** El 409 de edición simultánea tal como lo entrega `ApiError`. */
const sectionChanged = () =>
  Object.assign(new Error('conflicto'), { status: 409, code: 'SECTION_CHANGED' });

describe('CalendarOrganizationHoursPanel, edición simultánea', () => {
  const day = (weekday: BusinessHoursWeekday, opensAt: string) => ({
    weekday,
    isOpen: true,
    opensAt,
    closesAt: '18:00',
  });
  const latest = [
    day(BusinessHoursWeekday.MONDAY, '07:00'),
    day(BusinessHoursWeekday.TUESDAY, '09:00'),
  ];

  function Harness() {
    const [hours, setHours] = useState<OrganizationCompanyBusinessHoursDay[]>(mondayHours);
    return <CalendarOrganizationHoursPanel companyHours={hours} canEdit onUpdated={setHours} />;
  }

  it('avisa sin perder lo escrito, carga por día y guarda con la base nueva', async () => {
    const { organizationApi } = jest.requireMock('@/lib/api-client') as {
      organizationApi: { replaceCompanyHours: jest.Mock; getCompanyHours: jest.Mock };
    };
    organizationApi.replaceCompanyHours
      .mockRejectedValueOnce(sectionChanged())
      .mockResolvedValueOnce(latest);
    organizationApi.getCompanyHours.mockResolvedValue(latest);
    render(<Harness />);
    const draft = () => JSON.parse(screen.getByTestId('organization-draft').textContent ?? '[]');
    const save = screen.getByRole('button', { name: 'Guardar horario base' });

    fireEvent.click(screen.getByRole('button', { name: 'Cambiar draft' }));
    fireEvent.click(save);

    const title = 'Otra persona cambió el horario de la empresa mientras lo editabas';
    expect(await screen.findByText(title)).toBeInTheDocument();
    expect(screen.getByText(title).closest('[role="alert"]')).toHaveFocus();
    expect(draft()[0].opensAt).toBe('10:00');
    expect(
      screen.queryByText('No fue posible actualizar el horario base. Intenta nuevamente.'),
    ).not.toBeInTheDocument();
    expect(screen.getByText('Carga la versión actual antes de guardar.')).toBeInTheDocument();
    fireEvent.click(save);
    expect(organizationApi.replaceCompanyHours).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole('button', { name: 'Cargar la versión actual' }));
    await waitFor(() => expect(screen.queryByText(title)).not.toBeInTheDocument());
    const merged = draft();
    expect(merged.find((d: { weekday: string }) => d.weekday === 'MONDAY').opensAt).toBe('10:00');
    expect(merged.find((d: { weekday: string }) => d.weekday === 'TUESDAY').opensAt).toBe('09:00');

    fireEvent.click(save);
    await waitFor(() => expect(organizationApi.replaceCompanyHours).toHaveBeenCalledTimes(2));
    expect(organizationApi.replaceCompanyHours.mock.calls[1][0].expectedBusinessHours).toEqual(
      latest,
    );
  });

  it('si la recarga falla, lo dice y conserva el aviso y el borrador', async () => {
    const { organizationApi } = jest.requireMock('@/lib/api-client') as {
      organizationApi: { replaceCompanyHours: jest.Mock; getCompanyHours: jest.Mock };
    };
    organizationApi.replaceCompanyHours.mockRejectedValueOnce(sectionChanged());
    organizationApi.getCompanyHours.mockRejectedValue(new Error('red'));
    render(<Harness />);
    fireEvent.click(screen.getByRole('button', { name: 'Cambiar draft' }));
    fireEvent.click(screen.getByRole('button', { name: 'Guardar horario base' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Cargar la versión actual' }));

    expect(
      await screen.findByText(/No pudimos cargar la versión actual\. Intenta de nuevo\./),
    ).toBeInTheDocument();
    expect(screen.getByTestId('organization-draft')).toHaveTextContent('10:00');
  });
});
