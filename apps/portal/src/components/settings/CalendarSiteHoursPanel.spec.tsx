import React from 'react';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { BusinessHoursWeekday, OrganizationSiteType } from '@iwana/shared';
import { CalendarSiteHoursPanel } from './CalendarSiteHoursPanel';
import { buildBusinessHoursDraft } from './BusinessHoursWeekEditor';

jest.mock('@iwana/ui', () => {
  const actual = jest.requireActual('@iwana/ui');
  return {
    ...actual,
    Select: React.forwardRef(
      (
        {
          id,
          value,
          onChange,
          options,
          disabled,
          label,
          helperText,
          'aria-describedby': ariaDescribedBy,
          'aria-label': ariaLabel,
        }: {
          id?: string;
          value?: string;
          onChange?: React.ChangeEventHandler<HTMLSelectElement>;
          options?: Array<{ value: string; label: string }>;
          disabled?: boolean;
          label?: string;
          helperText?: string;
          'aria-describedby'?: string;
          'aria-label'?: string;
        },
        ref: React.ForwardedRef<HTMLSelectElement>,
      ) => (
        <>
          {label ? <label htmlFor={id}>{label}</label> : null}
          <select
            id={id}
            ref={ref}
            aria-label={ariaLabel}
            aria-describedby={
              [ariaDescribedBy, helperText ? `${id}-helper` : undefined]
                .filter(Boolean)
                .join(' ') || undefined
            }
            value={value ?? ''}
            onChange={onChange}
            disabled={disabled}
          >
            {options?.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
          {helperText ? <p id={`${id}-helper`}>{helperText}</p> : null}
        </>
      ),
    ),
  };
});

const getMock = jest.fn();
const getHoursSiteMock = jest.fn();
const replaceBusinessHoursMock = jest.fn();
const clearSiteOverrideMock = jest.fn();
const getCompanyHoursMock = jest.fn();

jest.mock('@/lib/api-client', () => ({
  organizationApi: {
    get: (...args: unknown[]) => getMock(...args),
    getHoursSite: (...args: unknown[]) => getHoursSiteMock(...args),
    replaceBusinessHours: (...args: unknown[]) => replaceBusinessHoursMock(...args),
    clearSiteOverride: (...args: unknown[]) => clearSiteOverrideMock(...args),
    getCompanyHours: (...args: unknown[]) => getCompanyHoursMock(...args),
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
      days: Array<{
        weekday: string;
        opensAt: string | null;
        closesAt: string | null;
        isOpen?: boolean;
      }>;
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
        <output data-testid="site-draft">{JSON.stringify(days)}</output>
        <button
          type="button"
          disabled={!canEdit}
          onClick={() =>
            onChange(
              days.map((day) =>
                day.weekday === 'MONDAY'
                  ? { ...day, isOpen: true, opensAt: '10:00', closesAt: '19:00' }
                  : day,
              ) as never,
            )
          }
        >
          Cambiar draft de sede
        </button>
        <button
          type="button"
          onClick={() =>
            onChange(
              days.map((day) => ({
                ...day,
                isOpen: false,
                opensAt: null,
                closesAt: null,
              })) as never,
            )
          }
        >
          Cerrar todo
        </button>
      </div>
    ),
  };
});

const baseSite = {
  id: 'site-1',
  name: 'Sede centro',
  code: 'CENTRO',
  capabilities: [],
  isActive: true,
  siteType: OrganizationSiteType.OFFICE,
  address: null,
  municipality: null,
  department: null,
};

function buildSiteDetail(siteId: string, opensAt: string) {
  const hours = [
    { weekday: BusinessHoursWeekday.MONDAY, isOpen: true, opensAt, closesAt: '18:00' },
  ];
  return {
    id: siteId,
    name: siteId === 'site-2' ? 'Sede norte' : 'Sede centro',
    code: siteId === 'site-2' ? 'NORTE' : 'CENTRO',
    capabilities: [],
    isActive: true,
    siteType: 'OFFICE',
    address: null,
    municipality: null,
    department: null,
    isPrimary: siteId === 'site-1',
    // Sin horario propio el API no manda horas: lo heredado llega resuelto.
    businessHours: [] as typeof hours,
    businessHoursResolved: hours,
    businessHoursMode: 'BASE' as const,
  };
}

function buildOwnHoursSite(siteId: string, opensAt: string) {
  const detail = buildSiteDetail(siteId, opensAt);
  return {
    ...detail,
    businessHoursMode: 'OVERRIDE' as const,
    businessHours: detail.businessHoursResolved,
  };
}

function createDeferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;

  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });

  return { promise, resolve, reject };
}

describe('CalendarSiteHoursPanel', () => {
  beforeEach(() => {
    jest.resetAllMocks();
  });

  it('mantiene visible la edición semanal mientras el selector queda como toolbar compacta', async () => {
    getMock.mockResolvedValueOnce(buildSiteDetail('site-1', '08:00'));

    const { rerender } = render(<CalendarSiteHoursPanel sites={[baseSite]} canEdit={true} />);

    expect(screen.getByRole('combobox', { name: 'Sede' })).toHaveTextContent(
      'Sede centro (CENTRO)',
    );
    expect(
      screen.getByText(
        'Elige una sede para revisar si usa el horario base o si necesita un horario propio.',
      ),
    ).toBeInTheDocument();

    await waitFor(() => {
      expect(screen.getByTestId('site-draft')).toHaveTextContent('08:00');
    });

    expect(screen.getByText('Sede seleccionada')).toBeInTheDocument();
    expect(
      screen.getByRole('heading', { name: 'Sede centro (CENTRO)', level: 3 }),
    ).toBeInTheDocument();
    expect(screen.getByText('Usa el horario base')).toBeInTheDocument();
    expect(screen.getByText('Usa el horario base').closest('[role="status"]')).toBeNull();
    expect(screen.getByTestId('site-draft')).toHaveTextContent('08:00');

    rerender(<CalendarSiteHoursPanel sites={[{ ...baseSite }]} canEdit={true} />);

    await waitFor(() => {
      expect(getMock).toHaveBeenCalledTimes(1);
      expect(screen.getByTestId('site-draft')).toHaveTextContent('08:00');
    });
  });

  it('con solo hours.manage carga el horario por la ruta de horarios y muestra la sede sin código', async () => {
    getHoursSiteMock.mockResolvedValueOnce({
      id: 'site-min',
      name: 'Sede norte',
      isActive: true,
      businessHoursMode: 'BASE' as const,
      // En BASE el API no manda horas propias.
      businessHours: [],
    });

    render(
      <CalendarSiteHoursPanel
        sites={[{ id: 'site-min', name: 'Sede norte' }]}
        hoursRouteOnly={true}
        companyHours={buildSiteDetail('site-1', '07:00').businessHoursResolved}
        canEdit={true}
      />,
    );

    await waitFor(() => {
      expect(screen.getByTestId('site-draft')).toHaveTextContent('07:00');
    });
    expect(getHoursSiteMock).toHaveBeenCalledWith('site-min');
    expect(getMock).not.toHaveBeenCalled();
    expect(screen.getByRole('heading', { name: 'Sede norte', level: 3 })).toBeInTheDocument();
  });

  it('resetea la selección cuando la sede activa deja de existir en las props', async () => {
    getMock.mockResolvedValueOnce(buildSiteDetail('site-1', '08:00'));
    getMock.mockResolvedValueOnce(buildSiteDetail('site-2', '10:00'));
    getMock.mockResolvedValueOnce(buildSiteDetail('site-1', '11:00'));

    const { rerender } = render(
      <CalendarSiteHoursPanel
        sites={[baseSite, { ...baseSite, id: 'site-2', name: 'Sede norte', code: 'NORTE' }]}
        canEdit={true}
      />,
    );

    await waitFor(() => {
      expect(screen.getByRole('combobox', { name: 'Sede' })).toHaveTextContent(
        'Sede centro (CENTRO)',
      );
      expect(screen.getByTestId('site-draft')).toHaveTextContent('08:00');
    });

    fireEvent.change(screen.getByLabelText('Sede'), { target: { value: 'site-2' } });

    await waitFor(() => {
      expect(screen.getByRole('combobox', { name: 'Sede' })).toHaveTextContent(
        'Sede norte (NORTE)',
      );
      expect(screen.getByTestId('site-draft')).toHaveTextContent('10:00');
    });

    rerender(<CalendarSiteHoursPanel sites={[{ ...baseSite }]} canEdit={true} />);

    await waitFor(() => {
      expect(screen.getByRole('combobox', { name: 'Sede' })).toHaveTextContent(
        'Sede centro (CENTRO)',
      );
      expect(screen.getByTestId('site-draft')).toHaveTextContent('11:00');
    });
  });

  it('relega la acción de volver al horario base cuando la sede usa horario propio', async () => {
    getMock.mockResolvedValueOnce(buildOwnHoursSite('site-1', '08:00'));

    render(<CalendarSiteHoursPanel sites={[baseSite]} canEdit={true} />);

    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Volver al horario base' })).toBeInTheDocument();
    });

    expect(screen.getByText('Horario propio activo')).toBeInTheDocument();
    expect(screen.getByText('Horario propio activo').closest('[role="alert"]')).toBeNull();
    expect(screen.getByRole('button', { name: 'Guardar horario de la sede' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Volver al horario base' })).toBeInTheDocument();
  });

  it('muestra una señal de carga y permite reintentar si falla el detalle de la sede', async () => {
    const firstLoad = createDeferred<ReturnType<typeof buildSiteDetail>>();

    getMock.mockImplementationOnce(() => firstLoad.promise);
    getMock.mockResolvedValueOnce(buildSiteDetail('site-1', '08:00'));

    render(<CalendarSiteHoursPanel sites={[baseSite]} canEdit={true} />);

    expect(screen.getByText('Cargando detalle de la sede seleccionada.')).toBeInTheDocument();
    expect(screen.getByLabelText('Sede')).toHaveAttribute(
      'aria-describedby',
      'calendar-site-selector-status calendar-site-selector-helper',
    );

    await act(async () => {
      firstLoad.reject(new Error('error'));
      try {
        await firstLoad.promise;
      } catch {
        // Ignorado: el componente ya transforma este fallo en feedback visible.
      }
    });

    await waitFor(() => {
      expect(
        screen.getByText('No fue posible cargar el detalle de la sede. Intenta nuevamente.'),
      ).toBeInTheDocument();
      expect(
        screen.getByRole('button', { name: 'Reintentar detalle de la sede' }),
      ).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: 'Reintentar detalle de la sede' }));

    await waitFor(() => {
      expect(getMock).toHaveBeenCalledTimes(2);
      expect(screen.getByTestId('site-draft')).toHaveTextContent('08:00');
    });
  });

  it('guarda el horario de la sede y muestra feedback accesible', async () => {
    replaceBusinessHoursMock.mockResolvedValueOnce(buildSiteDetail('site-1', '08:00'));
    getMock.mockResolvedValueOnce(buildSiteDetail('site-1', '08:00'));

    render(<CalendarSiteHoursPanel sites={[baseSite]} canEdit={true} />);

    await waitFor(() => {
      expect(
        screen.getByRole('button', { name: 'Guardar horario de la sede' }),
      ).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: 'Cambiar draft de sede' }));
    fireEvent.click(screen.getByRole('button', { name: 'Guardar horario de la sede' }));

    await waitFor(() => {
      expect(replaceBusinessHoursMock).toHaveBeenCalledWith('site-1', {
        businessHours: expect.arrayContaining([
          { weekday: 'MONDAY', isOpen: true, opensAt: '10:00', closesAt: '19:00' },
        ]),
        expectedBusinessHours: buildSiteDetail('site-1', '08:00').businessHoursResolved,
      });
      expect(screen.getByText('Horario personalizado guardado correctamente.')).toBeInTheDocument();
    });
  });

  it('conserva sede y draft al cancelar el cambio, y descarta ambos al confirmar', async () => {
    getMock.mockResolvedValueOnce(buildSiteDetail('site-1', '08:00'));
    getMock.mockResolvedValueOnce(buildSiteDetail('site-2', '10:00'));

    render(
      <CalendarSiteHoursPanel
        sites={[baseSite, { ...baseSite, id: 'site-2', name: 'Sede norte', code: 'NORTE' }]}
        canEdit={true}
      />,
    );

    await waitFor(() => {
      expect(screen.getByTestId('site-draft')).toHaveTextContent('08:00');
    });

    fireEvent.click(screen.getByRole('button', { name: 'Cambiar draft de sede' }));
    expect(screen.getByTestId('site-draft')).toHaveTextContent('10:00');

    fireEvent.change(screen.getByLabelText('Sede'), { target: { value: 'site-2' } });

    const firstDialog = within(screen.getByRole('alertdialog'));
    expect(firstDialog.getByText('¿Cambiar de sede sin guardar?')).toBeInTheDocument();
    fireEvent.click(firstDialog.getByRole('button', { name: 'Cancelar' }));

    await waitFor(() => {
      expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
      expect(screen.getByRole('combobox', { name: 'Sede' })).toHaveTextContent(
        'Sede centro (CENTRO)',
      );
      expect(screen.getByTestId('site-draft')).toHaveTextContent('10:00');
    });
    expect(getMock).toHaveBeenCalledTimes(1);

    fireEvent.change(screen.getByLabelText('Sede'), { target: { value: 'site-2' } });
    const secondDialog = within(screen.getByRole('alertdialog'));
    fireEvent.click(secondDialog.getByRole('button', { name: 'Descartar y cambiar de sede' }));

    await waitFor(() => {
      expect(screen.getByRole('combobox', { name: 'Sede' })).toHaveTextContent(
        'Sede norte (NORTE)',
      );
      expect(screen.getByTestId('site-draft')).toHaveTextContent('10:00');
    });
    expect(screen.getByTestId('site-draft')).not.toHaveTextContent('19:00');
    expect(getMock).toHaveBeenCalledTimes(2);
  });

  it('bloquea el selector mientras guarda para evitar mezclar sedes durante la mutación', async () => {
    const saveDeferred = createDeferred<ReturnType<typeof buildSiteDetail>>();

    getMock.mockResolvedValueOnce(buildSiteDetail('site-1', '08:00'));
    replaceBusinessHoursMock.mockImplementationOnce(() => saveDeferred.promise);

    render(
      <CalendarSiteHoursPanel
        sites={[baseSite, { ...baseSite, id: 'site-2', name: 'Sede norte', code: 'NORTE' }]}
        canEdit={true}
      />,
    );

    await waitFor(() => {
      expect(
        screen.getByRole('button', { name: 'Guardar horario de la sede' }),
      ).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: 'Cambiar draft de sede' }));
    fireEvent.click(screen.getByRole('button', { name: 'Guardar horario de la sede' }));

    expect(screen.getByLabelText('Sede')).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Cambiar draft de sede' })).toBeDisabled();

    await act(async () => {
      saveDeferred.resolve(buildSiteDetail('site-1', '08:00'));
      await saveDeferred.promise;
    });

    await waitFor(() => {
      expect(screen.getByLabelText('Sede')).not.toBeDisabled();
    });
  });

  it('permite volver al horario base confirmando en el diálogo y muestra feedback visible', async () => {
    getMock.mockResolvedValueOnce(buildOwnHoursSite('site-1', '08:00'));
    clearSiteOverrideMock.mockResolvedValueOnce(buildSiteDetail('site-1', '08:00'));

    render(<CalendarSiteHoursPanel sites={[baseSite]} canEdit={true} />);

    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Volver al horario base' })).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: 'Volver al horario base' }));

    const dialog = within(screen.getByRole('alertdialog'));
    expect(dialog.getByText('¿Quitar el horario personalizado?')).toBeInTheDocument();

    fireEvent.click(dialog.getByRole('button', { name: 'Volver al horario base' }));

    await waitFor(() => {
      expect(clearSiteOverrideMock).toHaveBeenCalledWith('site-1');
      expect(
        screen.getByText('La sede volvió a usar el horario base de la empresa.'),
      ).toBeInTheDocument();
    });
    // El botón «Volver al horario base» ya no existe: el foco pasa al título del panel.
    await waitFor(() => {
      expect(screen.getByRole('heading', { name: 'Horarios por sede' })).toHaveFocus();
    });
  });

  it('cancela el diálogo de quitar horario sin llamar al API', async () => {
    getMock.mockResolvedValueOnce(buildOwnHoursSite('site-1', '08:00'));

    render(<CalendarSiteHoursPanel sites={[baseSite]} canEdit={true} />);

    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Volver al horario base' })).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: 'Volver al horario base' }));
    fireEvent.click(
      within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Cancelar' }),
    );

    await waitFor(() => {
      expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
    });
    expect(clearSiteOverrideMock).not.toHaveBeenCalled();
  });

  it('oculta las acciones cuando el panel está en solo lectura', async () => {
    getMock.mockResolvedValueOnce(buildOwnHoursSite('site-1', '08:00'));

    render(<CalendarSiteHoursPanel sites={[baseSite]} canEdit={false} />);

    await waitFor(() => {
      expect(screen.getByText('Horario propio activo')).toBeInTheDocument();
    });

    expect(
      screen.queryByRole('button', { name: 'Guardar horario de la sede' }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Volver al horario base' }),
    ).not.toBeInTheDocument();
  });

  it('muestra estado vacío cuando no hay sedes registradas', () => {
    render(<CalendarSiteHoursPanel sites={[]} canEdit={true} />);

    expect(screen.getByText('Sin sedes registradas')).toBeInTheDocument();
    expect(
      screen.getByText('Crea al menos una sede para configurar su horario.'),
    ).toBeInTheDocument();
  });

  it('muestra el estado vacío de solo lectura cuando no hay sedes y el perfil no puede editar', () => {
    render(<CalendarSiteHoursPanel sites={[]} canEdit={false} />);

    expect(screen.getByText('Sin sedes registradas')).toBeInTheDocument();
    expect(
      screen.getByText(
        'Aún no hay sedes registradas. Una persona administradora puede crear la primera.',
      ),
    ).toBeInTheDocument();
    expect(
      screen.queryByText('Crea al menos una sede para configurar su horario.'),
    ).not.toBeInTheDocument();
  });

  it('ignora respuestas antiguas cuando cambia la sede seleccionada antes de que termine la carga previa', async () => {
    const firstLoad = createDeferred<ReturnType<typeof buildSiteDetail>>();
    const secondLoad = createDeferred<ReturnType<typeof buildSiteDetail>>();

    getMock.mockImplementationOnce(() => firstLoad.promise);
    getMock.mockImplementationOnce(() => secondLoad.promise);

    render(
      <CalendarSiteHoursPanel
        sites={[baseSite, { ...baseSite, id: 'site-2', name: 'Sede norte', code: 'NORTE' }]}
        canEdit={true}
      />,
    );

    fireEvent.change(screen.getByLabelText('Sede'), { target: { value: 'site-2' } });

    await act(async () => {
      secondLoad.resolve(buildSiteDetail('site-2', '10:00'));
      await secondLoad.promise;
    });

    await waitFor(() => {
      expect(screen.getByRole('combobox', { name: 'Sede' })).toHaveTextContent(
        'Sede norte (NORTE)',
      );
      expect(screen.getByTestId('site-draft')).toHaveTextContent('10:00');
    });

    await act(async () => {
      firstLoad.resolve(buildSiteDetail('site-1', '08:00'));
      await firstLoad.promise;
    });

    await waitFor(() => {
      expect(screen.getByRole('combobox', { name: 'Sede' })).toHaveTextContent(
        'Sede norte (NORTE)',
      );
      expect(screen.getByTestId('site-draft')).toHaveTextContent('10:00');
      expect(screen.getByTestId('site-draft')).not.toHaveTextContent('08:00');
    });
  });

  it('oculta acciones y detalle anterior mientras carga la nueva sede seleccionada', async () => {
    const secondLoad = createDeferred<ReturnType<typeof buildSiteDetail>>();

    getMock.mockResolvedValueOnce(buildSiteDetail('site-1', '08:00'));
    getMock.mockImplementationOnce(() => secondLoad.promise);

    render(
      <CalendarSiteHoursPanel
        sites={[baseSite, { ...baseSite, id: 'site-2', name: 'Sede norte', code: 'NORTE' }]}
        canEdit={true}
      />,
    );

    await waitFor(() => {
      expect(
        screen.getByRole('button', { name: 'Guardar horario de la sede' }),
      ).toBeInTheDocument();
      expect(
        screen.getByRole('heading', { name: 'Sede centro (CENTRO)', level: 3 }),
      ).toBeInTheDocument();
    });

    fireEvent.change(screen.getByLabelText('Sede'), { target: { value: 'site-2' } });

    await waitFor(() => {
      expect(
        screen.queryByRole('button', { name: 'Guardar horario de la sede' }),
      ).not.toBeInTheDocument();
      expect(
        screen.queryByRole('heading', { name: 'Sede centro (CENTRO)', level: 3 }),
      ).not.toBeInTheDocument();
      expect(screen.getByText('Cargando detalle de la sede seleccionada.')).toBeInTheDocument();
    });

    await act(async () => {
      secondLoad.resolve(buildSiteDetail('site-2', '10:00'));
      await secondLoad.promise;
    });

    await waitFor(() => {
      expect(
        screen.getByRole('button', { name: 'Guardar horario de la sede' }),
      ).toBeInTheDocument();
      expect(
        screen.getByRole('heading', { name: 'Sede norte (NORTE)', level: 3 }),
      ).toBeInTheDocument();
    });
  });

  describe('sede que hereda el horario de la empresa', () => {
    const week = (open: Record<string, [string, string]>) =>
      buildBusinessHoursDraft(
        Object.entries(open).map(([weekday, [opensAt, closesAt]]) => ({
          weekday: weekday as BusinessHoursWeekday,
          isOpen: true,
          opensAt,
          closesAt,
        })),
      );
    const company = week({ MONDAY: ['08:00', '17:00'], TUESDAY: ['08:00', '17:00'] });
    const inherited = buildSiteDetail('site-1', '08:00');
    const draft = () =>
      JSON.parse(screen.getByTestId('site-draft').textContent ?? '[]') as typeof company;
    const day = (weekday: string) => draft().find((entry) => entry.weekday === weekday);
    const save = () => screen.getByRole('button', { name: 'Guardar horario de la sede' });
    const summary = () => screen.getByRole('group', { name: 'Antes → Después' });

    async function renderInherited(detail: object = { ...inherited }) {
      getMock.mockResolvedValue({ ...detail, businessHoursResolved: company });
      const view = render(
        <CalendarSiteHoursPanel sites={[baseSite]} companyHours={company} canEdit />,
      );
      await screen.findByTestId('site-draft');
      return view;
    }

    it('parte de lo heredado, resume solo el día cambiado y envía la semana completa', async () => {
      replaceBusinessHoursMock.mockReturnValue(new Promise(() => undefined));
      await renderInherited();
      expect(day('TUESDAY')).toMatchObject({ isOpen: true, opensAt: '08:00' });
      expect(save()).toHaveAccessibleDescription('No hay cambios por guardar');

      fireEvent.click(screen.getByRole('button', { name: 'Cambiar draft de sede' }));

      expect(summary()).toHaveTextContent('Lunes:');
      expect(summary()).not.toHaveTextContent('Martes:');

      fireEvent.click(save());
      fireEvent.click(save());
      fireEvent.submit(save().closest('form')!);

      expect(replaceBusinessHoursMock).toHaveBeenCalledTimes(1);
      const sent = replaceBusinessHoursMock.mock.calls[0]![1].businessHours;
      expect(sent).toHaveLength(7);
      expect(sent).toEqual(
        expect.arrayContaining([
          { weekday: 'TUESDAY', isOpen: true, opensAt: '08:00', closesAt: '17:00' },
        ]),
      );
    });

    it('cerrar todo es un cambio válido', async () => {
      await renderInherited();

      fireEvent.click(screen.getByRole('button', { name: 'Cerrar todo' }));

      expect(summary()).toHaveTextContent('Cerrado');
      expect(save()).not.toHaveAttribute('aria-disabled');
    });

    it('al volver al horario base muestra las horas heredadas', async () => {
      const own = {
        ...inherited,
        businessHoursMode: 'OVERRIDE' as const,
        businessHours: week({ FRIDAY: ['09:00', '12:00'] }),
      };
      clearSiteOverrideMock.mockResolvedValue({ ...inherited, businessHoursResolved: company });
      await renderInherited(own);
      expect(day('TUESDAY')).toMatchObject({ isOpen: false });

      fireEvent.click(screen.getByRole('button', { name: 'Volver al horario base' }));
      fireEvent.click(
        within(screen.getByRole('alertdialog')).getByRole('button', {
          name: 'Volver al horario base',
        }),
      );

      await waitFor(() => expect(day('TUESDAY')).toMatchObject({ isOpen: true }));
    });

    it('refleja el nuevo horario de la empresa sin perder el borrador en curso', async () => {
      const view = await renderInherited();
      fireEvent.click(screen.getByRole('button', { name: 'Cambiar draft de sede' }));

      view.rerender(
        <CalendarSiteHoursPanel
          sites={[baseSite]}
          companyHours={week({ MONDAY: ['08:00', '17:00'], SATURDAY: ['08:00', '12:00'] })}
          canEdit
        />,
      );

      expect(day('MONDAY')).toMatchObject({ opensAt: '10:00' });
      expect(day('TUESDAY')).toMatchObject({ isOpen: false });
      expect(day('SATURDAY')).toMatchObject({ isOpen: true });
      expect(summary()).not.toHaveTextContent('Sábado:');
    });

    it('sin el horario de la empresa no deja editar una semana que no conoce', async () => {
      getHoursSiteMock.mockResolvedValue({
        id: 'site-1',
        name: 'Sede centro',
        isActive: true,
        businessHoursMode: 'BASE',
        businessHours: [],
      });
      render(<CalendarSiteHoursPanel sites={[baseSite]} hoursRouteOnly canEdit />);

      expect(
        await screen.findByText('No pudimos cargar el horario base que hereda esta sede.'),
      ).toBeInTheDocument();
      expect(screen.queryByTestId('site-draft')).not.toBeInTheDocument();
    });
  });
});

/** El 409 de edición simultánea tal como lo entrega `ApiError`. */
const sectionChanged = () =>
  Object.assign(new Error('conflicto'), { status: 409, code: 'SECTION_CHANGED' });

type ExpectedDay = ReturnType<typeof buildBusinessHoursDraft>[number];

describe('CalendarSiteHoursPanel, edición simultánea', () => {
  beforeEach(() => {
    jest.resetAllMocks();
  });

  const tuesday = {
    weekday: BusinessHoursWeekday.TUESDAY,
    isOpen: true,
    opensAt: '09:00',
    closesAt: '17:00',
  };
  const title = 'Otra persona cambió el horario de la sede mientras lo editabas';

  async function conflictOnSave() {
    render(<CalendarSiteHoursPanel sites={[baseSite]} canEdit />);
    await screen.findByRole('button', { name: 'Guardar horario de la sede' });
    fireEvent.click(screen.getByRole('button', { name: 'Cambiar draft de sede' }));
    fireEvent.click(screen.getByRole('button', { name: 'Guardar horario de la sede' }));
    await screen.findByText(title);
  }

  it('avisa sin perder lo escrito, carga por día y guarda con la base nueva', async () => {
    const loaded = buildOwnHoursSite('site-1', '08:00');
    const latest = {
      ...loaded,
      businessHours: [
        { weekday: BusinessHoursWeekday.MONDAY, isOpen: true, opensAt: '07:00', closesAt: '18:00' },
        tuesday,
      ],
    };
    getMock.mockResolvedValueOnce(loaded).mockResolvedValueOnce(latest);
    replaceBusinessHoursMock.mockRejectedValueOnce(sectionChanged()).mockResolvedValueOnce(latest);

    await conflictOnSave();
    expect(replaceBusinessHoursMock.mock.calls[0]?.[1].expectedBusinessHours).toEqual(
      loaded.businessHours,
    );
    expect(screen.getByTestId('site-draft')).toHaveTextContent('10:00');

    fireEvent.click(screen.getByRole('button', { name: 'Cargar la versión actual' }));
    await waitFor(() => expect(screen.queryByText(title)).not.toBeInTheDocument());
    expect(screen.getByTestId('site-draft')).toHaveTextContent('10:00');
    expect(screen.getByTestId('site-draft')).toHaveTextContent('09:00');

    fireEvent.click(screen.getByRole('button', { name: 'Guardar horario de la sede' }));
    await waitFor(() => expect(replaceBusinessHoursMock).toHaveBeenCalledTimes(2));
    expect(replaceBusinessHoursMock.mock.calls[1]?.[1].expectedBusinessHours).toEqual(
      latest.businessHours,
    );
  });

  const resolvedWeek = (opensAt: string): ExpectedDay[] => [
    { weekday: BusinessHoursWeekday.MONDAY, isOpen: true, opensAt, closesAt: '18:00' },
    { ...tuesday, opensAt },
  ];
  const inheriting = (opensAt: string) => ({
    ...buildSiteDetail('site-1', opensAt),
    businessHoursResolved: resolvedWeek(opensAt),
  });

  async function reloadAndSaveAgain() {
    fireEvent.click(screen.getByRole('button', { name: 'Cargar la versión actual' }));
    await waitFor(() => expect(screen.queryByText(title)).not.toBeInTheDocument());
    fireEvent.click(screen.getByRole('button', { name: 'Guardar horario de la sede' }));
    await waitFor(() => expect(replaceBusinessHoursMock).toHaveBeenCalledTimes(2));
    return replaceBusinessHoursMock.mock.calls.map((call) => call[1]);
  }

  it.each([
    ['otra persona cambió el de la empresa', () => inheriting('08:00')],
    [
      'otra persona además quitó el horario propio de la sede',
      () => ({
        ...inheriting('08:00'),
        businessHoursMode: 'OVERRIDE' as const,
        businessHours: resolvedWeek('08:00'),
      }),
    ],
  ])('sede que hereda: %s', async (_case, loadedDetail) => {
    const loaded = loadedDetail();
    getMock.mockResolvedValueOnce(loaded).mockResolvedValueOnce(inheriting('07:00'));
    replaceBusinessHoursMock
      .mockRejectedValueOnce(sectionChanged())
      .mockResolvedValueOnce(inheriting('07:00'));
    // La pantalla sigue con la lectura vieja del horario de la empresa.
    render(
      <CalendarSiteHoursPanel
        sites={[baseSite]}
        companyHours={buildBusinessHoursDraft(resolvedWeek('08:00'))}
        canEdit
      />,
    );
    await screen.findByTestId('site-draft');
    fireEvent.click(screen.getByRole('button', { name: 'Cambiar draft de sede' }));
    fireEvent.click(screen.getByRole('button', { name: 'Guardar horario de la sede' }));
    await screen.findByText(title);

    const [first, second] = await reloadAndSaveAgain();
    expect(first.expectedBusinessHours).toEqual(resolvedWeek('08:00'));
    expect(second.expectedBusinessHours).toEqual(resolvedWeek('07:00'));
    expect(second.businessHours).toEqual(
      expect.arrayContaining([
        { weekday: 'MONDAY', isOpen: true, opensAt: '10:00', closesAt: '19:00' },
        { weekday: 'TUESDAY', isOpen: true, opensAt: '07:00', closesAt: '17:00' },
      ]),
    );
  });

  it('sede que hereda por la ruta de horarios: al cargar relee también la empresa', async () => {
    const hoursSite = {
      id: 'site-1',
      name: 'Sede centro',
      isActive: true,
      businessHoursMode: 'BASE' as const,
      businessHours: [],
    };
    getHoursSiteMock.mockResolvedValue(hoursSite);
    getCompanyHoursMock.mockResolvedValue(resolvedWeek('07:00'));
    replaceBusinessHoursMock
      .mockRejectedValueOnce(sectionChanged())
      .mockResolvedValueOnce(inheriting('07:00'));
    render(
      <CalendarSiteHoursPanel
        sites={[baseSite]}
        hoursRouteOnly
        companyHours={resolvedWeek('08:00')}
        canEdit
      />,
    );
    await screen.findByTestId('site-draft');
    fireEvent.click(screen.getByRole('button', { name: 'Cambiar draft de sede' }));
    fireEvent.click(screen.getByRole('button', { name: 'Guardar horario de la sede' }));
    await screen.findByText(title);

    const [first, second] = await reloadAndSaveAgain();
    expect(first.expectedBusinessHours).toEqual(resolvedWeek('08:00'));
    expect(second.expectedBusinessHours).toEqual(resolvedWeek('07:00'));
  });

  it('con horario propio por la ruta de horarios envía el propio y no lee la empresa', async () => {
    getHoursSiteMock.mockResolvedValue({
      id: 'site-1',
      name: 'Sede centro',
      isActive: true,
      businessHoursMode: 'OVERRIDE',
      businessHours: resolvedWeek('09:00'),
    });
    replaceBusinessHoursMock.mockRejectedValueOnce(sectionChanged());
    render(
      <CalendarSiteHoursPanel
        sites={[baseSite]}
        hoursRouteOnly
        companyHours={resolvedWeek('08:00')}
        canEdit
      />,
    );
    await screen.findByTestId('site-draft');
    fireEvent.click(screen.getByRole('button', { name: 'Cambiar draft de sede' }));
    fireEvent.click(screen.getByRole('button', { name: 'Guardar horario de la sede' }));
    await screen.findByText(title);
    expect(replaceBusinessHoursMock.mock.calls[0]?.[1].expectedBusinessHours).toEqual(
      resolvedWeek('09:00'),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Cargar la versión actual' }));
    await waitFor(() => expect(screen.queryByText(title)).not.toBeInTheDocument());
    expect(getCompanyHoursMock).not.toHaveBeenCalled();
  });

  it('el horario de la empresa guardado en la pantalla pasa a ser la base que se envía', async () => {
    getMock.mockResolvedValue(inheriting('08:00'));
    replaceBusinessHoursMock.mockResolvedValue(inheriting('07:00'));
    const view = render(
      <CalendarSiteHoursPanel sites={[baseSite]} companyHours={resolvedWeek('08:00')} canEdit />,
    );
    await screen.findByTestId('site-draft');

    view.rerender(
      <CalendarSiteHoursPanel sites={[baseSite]} companyHours={resolvedWeek('07:00')} canEdit />,
    );
    expect(screen.getByTestId('site-draft')).toHaveTextContent('07:00');
    fireEvent.click(screen.getByRole('button', { name: 'Cambiar draft de sede' }));
    fireEvent.click(screen.getByRole('button', { name: 'Guardar horario de la sede' }));
    await waitFor(() => expect(replaceBusinessHoursMock).toHaveBeenCalledTimes(1));
    expect(replaceBusinessHoursMock.mock.calls[0]?.[1].expectedBusinessHours).toEqual(
      resolvedWeek('07:00'),
    );
  });

  it('si la sede ya no existe al releer, lo dice sin perder lo escrito', async () => {
    getMock
      .mockResolvedValueOnce(buildOwnHoursSite('site-1', '08:00'))
      .mockRejectedValueOnce(Object.assign(new Error('no existe'), { status: 404 }));
    replaceBusinessHoursMock.mockRejectedValueOnce(sectionChanged());

    await conflictOnSave();
    fireEvent.click(screen.getByRole('button', { name: 'Cargar la versión actual' }));

    expect(await screen.findByText(/La sede ya no existe\./)).toBeInTheDocument();
    expect(screen.getByTestId('site-draft')).toHaveTextContent('10:00');
  });
});
