import type { ChangeEvent } from 'react';
import { render, screen, fireEvent, waitFor, act, within } from '@testing-library/react';
import { axe } from 'jest-axe';
import { emptyPageListMeta } from '@/lib/list-meta';
import { OperationalEventualitiesPanel } from './OperationalEventualitiesPanel';
import { CALENDAR_SETTINGS_COPY } from './mod00-settings-labels';

import {
  setTestCompanyTimeZone,
  setTestCompanyZoneUnavailable,
} from '@/components/shared/company-zone.test-double';

jest.mock('@/components/shared/company-zone', () =>
  require('@/components/shared/company-zone.test-double').companyZoneDouble(),
);

// ─── API mocks ───────────────────────────────────────────────────────────────

const mockList = jest.fn();
const mockCreate = jest.fn();
const mockUpdateStatus = jest.fn();
const mockDelete = jest.fn();
const mockUsersList = jest.fn();
const useAuthMock = jest.fn();
const pushMock = jest.fn();
const replaceMock = jest.fn();
let searchParamsMock = new URLSearchParams();
const routerMock = {
  push: (...args: unknown[]) => pushMock(...args),
  replace: (...args: unknown[]) => replaceMock(...args),
};

jest.mock('next/navigation', () => ({
  useRouter: () => routerMock,
  usePathname: () => '/dashboard/settings/calendar',
  useSearchParams: () => searchParamsMock,
}));

jest.mock('@/components/auth/AuthProvider', () => ({
  useAuth: () => useAuthMock(),
}));

jest.mock('@/lib/api-client', () => ({
  wfmApi: {
    operationalEventualities: {
      list: (...args: unknown[]) => mockList(...args),
      create: (...args: unknown[]) => mockCreate(...args),
      updateStatus: (...args: unknown[]) => mockUpdateStatus(...args),
      delete: (...args: unknown[]) => mockDelete(...args),
    },
  },
  usersApi: {
    list: (...args: unknown[]) => mockUsersList(...args),
  },
}));

jest.mock('@iwana/ui', () => {
  const actual = jest.requireActual('@iwana/ui');

  function toInputDate(value?: Date): string {
    if (!value) {
      return '';
    }

    const year = value.getFullYear();
    const month = String(value.getMonth() + 1).padStart(2, '0');
    const day = String(value.getDate()).padStart(2, '0');

    return `${year}-${month}-${day}`;
  }

  function toDate(value: string): Date | undefined {
    if (!value) {
      return undefined;
    }

    const [yearPart, monthPart, dayPart] = value.split('-');
    if (!yearPart || !monthPart || !dayPart) {
      return undefined;
    }

    const year = Number(yearPart);
    const month = Number(monthPart);
    const day = Number(dayPart);

    if (!Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(day)) {
      return undefined;
    }

    return new Date(year, month - 1, day);
  }

  return {
    ...actual,
    Select: ({
      id,
      value,
      onChange,
      options = [],
      disabled,
      'data-testid': dataTestId,
    }: {
      id?: string;
      value?: string;
      onChange?: (event: ChangeEvent<HTMLSelectElement>) => void;
      options?: Array<{ value: string; label: string }>;
      disabled?: boolean;
      'data-testid'?: string;
    }) => (
      <select
        id={id}
        value={value}
        onChange={onChange}
        disabled={disabled}
        data-testid={dataTestId}
      >
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
    ),
    DatePicker: ({
      id,
      name,
      label,
      error,
      value,
      onChange,
      disabled,
    }: {
      id?: string;
      name?: string;
      label?: string;
      error?: string;
      value?: Date;
      onChange?: (date: Date | undefined) => void;
      disabled?: boolean;
    }) => (
      <div>
        {label ? <label htmlFor={id}>{label}</label> : null}
        <input
          id={id}
          name={name}
          type="text"
          value={toInputDate(value)}
          disabled={disabled}
          aria-describedby={error ? `${id}-error` : undefined}
          onChange={(event: ChangeEvent<HTMLInputElement>) =>
            onChange?.(toDate(event.target.value))
          }
        />
        {error ? <p id={`${id}-error`}>{error}</p> : null}
      </div>
    ),
    // `TimePicker` se prueba en `@iwana/ui`; aquí se reemplaza por un campo de texto, como el DatePicker.
    TimePicker: ({
      id,
      value,
      onValueChange,
      disabled,
      'aria-label': ariaLabel,
      'data-testid': dataTestId,
    }: {
      id?: string;
      value: string;
      onValueChange: (next: string) => void;
      disabled?: boolean;
      'aria-label'?: string;
      'data-testid'?: string;
    }) => (
      <input
        id={id}
        type="text"
        aria-label={ariaLabel}
        value={value}
        disabled={disabled}
        data-testid={dataTestId}
        onChange={(event: ChangeEvent<HTMLInputElement>) => onValueChange(event.target.value)}
      />
    ),
  };
});

// ─── Fixtures ────────────────────────────────────────────────────────────────

const MOCK_USER_AUTH = { id: 'user-admin', role: 'ADMIN', tenantSlug: 'tenant-test' };

const MOCK_USERS = [
  { id: 'tech-1', email: 'carlos@example.com', firstName: 'Carlos', lastName: 'Pérez' },
];

const MOCK_ITEMS = [
  {
    id: 'ev-1',
    tenantId: 'tenant-1',
    userId: 'tech-1',
    organizationSiteId: null,
    type: 'extra_availability',
    status: 'pending',
    startsAt: '2025-07-01T07:00:00.000Z',
    endsAt: '2025-07-01T09:00:00.000Z',
    reason: 'Refuerzo matutino',
    origin: null,
    requiresHrReview: false,
    createdById: 'user-admin',
    createdAt: '2025-07-01T00:00:00.000Z',
    updatedAt: '2025-07-01T00:00:00.000Z',
  },
];

// ─── Tests ───────────────────────────────────────────────────────────────────

describe('OperationalEventualitiesPanel', () => {
  afterEach(() => {
    setTestCompanyTimeZone(null);
    setTestCompanyZoneUnavailable(false);
  });

  beforeEach(() => {
    jest.clearAllMocks();
    searchParamsMock = new URLSearchParams();
    useAuthMock.mockReturnValue({ user: MOCK_USER_AUTH, isLoading: false });
    mockList.mockResolvedValue({
      data: MOCK_ITEMS,
      meta: emptyPageListMeta({
        page: 1,
        limit: 20,
        total: MOCK_ITEMS.length,
        totalPages: 1,
        hasMore: false,
      }),
    });
    mockUsersList.mockResolvedValue({ data: MOCK_USERS, meta: { total: 1 } });
  });

  it('sin `dispatch.read` no consulta el listado y explica la falta de acceso', () => {
    render(<OperationalEventualitiesPanel canRead={false} canEdit />);

    expect(
      screen.getByText('Tu acceso actual no incluye consultar las eventualidades operativas.'),
    ).toBeInTheDocument();
    expect(mockUsersList).not.toHaveBeenCalled();
    expect(screen.queryByRole('table')).not.toBeInTheDocument();
  });

  describe('carga inicial', () => {
    it('muestra estado de carga y luego la tabla', async () => {
      render(<OperationalEventualitiesPanel canRead canEdit={false} />);

      // `SkeletonBlock` del DS es decorativo (aria-hidden) y no lleva testid.
      expect(document.querySelector('.animate-pulse')).toBeInTheDocument();

      await waitFor(() => {
        expect(screen.getByRole('table')).toBeInTheDocument();
      });
      expect(document.querySelector('.animate-pulse')).not.toBeInTheDocument();
      expect(mockList).toHaveBeenCalledWith(expect.objectContaining({ page: 1, limit: 20 }));
      expect(mockList).toHaveBeenCalledTimes(1);
    });

    it('no presenta violaciones de accesibilidad con el panel real', async () => {
      const { container } = render(<OperationalEventualitiesPanel canRead canEdit={false} />);

      await waitFor(() => {
        expect(screen.getByRole('table')).toBeInTheDocument();
      });

      expect(await axe(container)).toHaveNoViolations();
    });

    it('hace una sola llamada inicial aunque cambie el modo de acceso del listado', async () => {
      mockList.mockResolvedValueOnce({
        data: MOCK_ITEMS,
        meta: {
          ...emptyPageListMeta({ page: 1, limit: 20, total: 1, totalPages: 1, hasMore: false }),
          capabilities: { randomAccess: false, sortableFields: [] },
        },
      });

      render(<OperationalEventualitiesPanel canRead canEdit={false} />);

      await waitFor(() => {
        expect(screen.getByRole('table')).toBeInTheDocument();
      });

      expect(mockList).toHaveBeenCalledTimes(1);
    });

    it('muestra estado vacío cuando no hay cambios puntuales', async () => {
      mockList.mockResolvedValue({
        data: [],
        meta: emptyPageListMeta({ page: 1, limit: 20, total: 0, totalPages: 0, hasMore: false }),
      });

      render(<OperationalEventualitiesPanel canRead canEdit={false} />);

      await waitFor(() => {
        expect(screen.getByText(/Sin cambios puntuales registrados/)).toBeInTheDocument();
      });
      expect(screen.queryByRole('table')).not.toBeInTheDocument();
    });

    it('muestra error cuando la carga falla', async () => {
      mockList.mockRejectedValue(new Error('Network error'));

      render(<OperationalEventualitiesPanel canRead canEdit={false} />);

      await waitFor(() => {
        expect(
          screen.getByText(
            'No se pudieron cargar los cambios puntuales de disponibilidad. Intenta de nuevo.',
          ),
        ).toBeInTheDocument();
      });
    });

    it('oculta el alta cuando la carga inicial falla', async () => {
      mockList.mockRejectedValue(new Error('Network error'));

      render(<OperationalEventualitiesPanel canRead canEdit={true} />);

      await waitFor(() => {
        expect(
          screen.getByText(
            'No se pudieron cargar los cambios puntuales de disponibilidad. Intenta de nuevo.',
          ),
        ).toBeInTheDocument();
      });

      expect(screen.queryByTestId('add-eventuality-btn')).not.toBeInTheDocument();
      expect(screen.queryByTestId('eventuality-form')).not.toBeInTheDocument();
    });

    it('oculta el alta cuando no hay usuarios disponibles para completar el formulario', async () => {
      mockUsersList.mockResolvedValue({ data: [], meta: { total: 0 } });

      render(<OperationalEventualitiesPanel canRead canEdit={true} />);

      await waitFor(() => {
        expect(screen.getByRole('table')).toBeInTheDocument();
      });

      expect(screen.queryByTestId('add-eventuality-btn')).not.toBeInTheDocument();
      expect(screen.queryByTestId('eventuality-form')).not.toBeInTheDocument();
    });

    it('mantiene la tabla disponible si falla el directorio de personas y bloquea solo el alta', async () => {
      mockUsersList.mockRejectedValue(new Error('directory error'));

      render(<OperationalEventualitiesPanel canRead canEdit={true} />);

      await waitFor(() => {
        expect(screen.getByRole('table')).toBeInTheDocument();
      });

      expect(
        screen.getByText(CALENDAR_SETTINGS_COPY.eventualitiesUsersUnavailableTitle),
      ).toBeInTheDocument();
      expect(
        screen.getByText(CALENDAR_SETTINGS_COPY.eventualitiesUsersUnavailableDescription),
      ).toBeInTheDocument();
      expect(
        within(screen.getByRole('table')).getByText(
          CALENDAR_SETTINGS_COPY.eventualitiesUnknownUserLabel,
        ),
      ).toBeInTheDocument();
      expect(screen.queryByTestId('add-eventuality-btn')).not.toBeInTheDocument();
    });
  });

  it('pinta el horario en la zona de la empresa y, sin ella, no pinta hora', async () => {
    // 07:00Z son las 09:00 en Madrid (UTC+2 en julio).
    setTestCompanyTimeZone('Europe/Madrid');
    const { unmount } = render(<OperationalEventualitiesPanel canRead canEdit={false} />);
    expect((await screen.findAllByText(/01\/07\/2025.*09:00/))[0]).toBeInTheDocument();
    unmount();

    setTestCompanyZoneUnavailable(true);
    render(<OperationalEventualitiesPanel canRead canEdit={false} />);
    expect((await screen.findAllByText('Hora no disponible'))[0]).toBeInTheDocument();
  });

  it('distingue error de estado vacío y permite reintentar el listado', async () => {
    mockList.mockRejectedValueOnce(new Error('Network error')).mockResolvedValueOnce({
      data: MOCK_ITEMS,
      meta: emptyPageListMeta({ page: 1, limit: 20, total: 1, totalPages: 1, hasMore: false }),
    });

    render(<OperationalEventualitiesPanel canRead canEdit={false} />);

    await waitFor(() => expect(screen.getByRole('alert')).toBeInTheDocument());
    expect(screen.queryByText(/Sin cambios puntuales registrados/)).not.toBeInTheDocument();
    expect(screen.getAllByRole('alert')).toHaveLength(1);
    expect(screen.queryByTestId('eventualities-load-error-state')).not.toBeInTheDocument();

    const retry = screen.getAllByRole('button', { name: 'Reintentar' })[0];
    expect(retry).toBeDefined();
    fireEvent.click(retry!);

    await waitFor(() => expect(screen.getByRole('table')).toBeInTheDocument());
  });

  describe('control de acceso', () => {
    it('muestra botón de registrar para usuarios con canEdit=true', async () => {
      render(<OperationalEventualitiesPanel canRead canEdit={true} />);

      await waitFor(() => {
        expect(screen.getByTestId('add-eventuality-btn')).toBeInTheDocument();
      });
    });

    it('no muestra botón de registrar para usuarios con canEdit=false', async () => {
      render(<OperationalEventualitiesPanel canRead canEdit={false} />);

      await waitFor(() => {
        expect(screen.queryByTestId('add-eventuality-btn')).not.toBeInTheDocument();
      });
    });

    it('no muestra columna de acciones con canEdit=false', async () => {
      render(<OperationalEventualitiesPanel canRead canEdit={false} />);

      await waitFor(() => {
        expect(screen.queryByTestId(`confirm-eventuality-ev-1`)).not.toBeInTheDocument();
      });
    });
  });

  it('muestra una lista apilada en mobile con horario, alcance, estado y acciones operables', async () => {
    render(<OperationalEventualitiesPanel canRead canEdit={true} />);

    await waitFor(() => {
      expect(
        screen.getByRole('list', { name: `${CALENDAR_SETTINGS_COPY.eventualitiesTitle} · lista` }),
      ).toBeInTheDocument();
    });

    const mobileList = screen.getByRole('list', {
      name: `${CALENDAR_SETTINGS_COPY.eventualitiesTitle} · lista`,
    });
    expect(mobileList).toHaveTextContent('Carlos Pérez');
    expect(mobileList).toHaveTextContent('Organización');
    expect(mobileList).toHaveTextContent('Pendiente');
    // 44 px con cualquier puntero: `Button size="lg"` (v2.38) sustituye al `min-h-11` local.
    expect(within(mobileList).getByRole('button', { name: 'Confirmar' })).toHaveClass('h-11');
    expect(within(mobileList).getByRole('button', { name: 'Cancelar' })).toHaveClass('h-11');
  });

  describe('formulario de creación', () => {
    it('muestra primero el listado y mantiene el formulario cerrado por defecto', async () => {
      render(<OperationalEventualitiesPanel canRead canEdit={true} />);

      await waitFor(() => {
        expect(screen.getByRole('table')).toBeInTheDocument();
      });

      expect(screen.getByRole('table')).toBeInTheDocument();
      expect(screen.queryByTestId('eventuality-form')).not.toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Registrar cambio puntual' })).toBeInTheDocument();

      fireEvent.click(screen.getByTestId('add-eventuality-btn'));

      expect(screen.getByTestId('eventuality-form')).toBeInTheDocument();
      expect(screen.getByRole('table')).toBeInTheDocument();
    });

    it('expone el disclosure con aria y deja un solo control de cierre', async () => {
      render(<OperationalEventualitiesPanel canRead canEdit={true} />);

      await waitFor(() => {
        expect(screen.getByTestId('add-eventuality-btn')).toBeInTheDocument();
      });

      const openButton = screen.getByRole('button', {
        name: CALENDAR_SETTINGS_COPY.eventualitiesShowFormAction,
      });

      expect(openButton).toHaveAttribute('aria-expanded', 'false');
      expect(openButton).toHaveAttribute('aria-controls', 'operational-eventuality-form-region');

      fireEvent.click(openButton);

      const closeButton = screen.getByRole('button', {
        name: CALENDAR_SETTINGS_COPY.eventualitiesHideFormAction,
      });

      expect(closeButton).toHaveAttribute('aria-expanded', 'true');
      expect(closeButton).toHaveAttribute('aria-controls', 'operational-eventuality-form-region');
      expect(screen.getByTestId('eventuality-form')).toHaveAttribute(
        'id',
        'operational-eventuality-form-region',
      );
      expect(
        screen.getAllByRole('button', { name: CALENDAR_SETTINGS_COPY.eventualitiesHideFormAction }),
      ).toHaveLength(1);
    });

    it('muestra el formulario al hacer clic en Registrar disponibilidad', async () => {
      render(<OperationalEventualitiesPanel canRead canEdit={true} />);

      await waitFor(() => {
        expect(screen.getByTestId('add-eventuality-btn')).toBeInTheDocument();
      });

      expect(screen.getByText('Registrar cambio puntual')).toBeInTheDocument();

      fireEvent.click(screen.getByTestId('add-eventuality-btn'));

      expect(screen.getByTestId('eventuality-form')).toBeInTheDocument();
      expect(screen.getByLabelText('Persona afectada *')).toBeInTheDocument();
      expect(screen.getByLabelText('Tipo de ajuste *')).toBeInTheDocument();
      expect(screen.getByLabelText('Inicio del cambio *')).toBeInTheDocument();
      expect(screen.getByLabelText('Fin del cambio *')).toBeInTheDocument();
    });

    it('crea un cambio puntual con datos válidos', async () => {
      const newItem = { ...MOCK_ITEMS[0], id: 'ev-2' };
      mockCreate.mockResolvedValue(newItem);

      render(<OperationalEventualitiesPanel canRead canEdit={true} />);

      await waitFor(() => {
        expect(screen.getByTestId('add-eventuality-btn')).toBeInTheDocument();
      });

      fireEvent.click(screen.getByTestId('add-eventuality-btn'));

      fireEvent.change(screen.getByLabelText('Persona afectada *'), {
        target: { value: 'tech-1' },
      });
      fireEvent.change(screen.getByLabelText('Tipo de ajuste *'), {
        target: { value: 'extra_availability' },
      });
      fireEvent.change(screen.getByLabelText('Inicio del cambio *'), {
        target: { value: '2025-07-01' },
      });
      fireEvent.change(screen.getByTestId('eventuality-starts-at-time'), {
        target: { value: '07:00' },
      });
      fireEvent.change(screen.getByLabelText('Fin del cambio *'), {
        target: { value: '2025-07-01' },
      });
      fireEvent.change(screen.getByTestId('eventuality-ends-at-time'), {
        target: { value: '09:00' },
      });

      await act(async () => {
        fireEvent.click(screen.getByTestId('save-eventuality-btn'));
      });

      await waitFor(() => {
        expect(mockCreate).toHaveBeenCalledTimes(1);
      });
    });

    it('guarda las horas en la zona de la empresa, no en la del navegador', async () => {
      // Ciudad de México es UTC−6 todo el año; el navegador de la prueba está en otra zona.
      setTestCompanyTimeZone('America/Mexico_City');
      mockCreate.mockResolvedValue({ ...MOCK_ITEMS[0], id: 'ev-2' });

      render(<OperationalEventualitiesPanel canRead canEdit={true} />);
      await waitFor(() => expect(screen.getByTestId('add-eventuality-btn')).toBeInTheDocument());
      fireEvent.click(screen.getByTestId('add-eventuality-btn'));

      fireEvent.change(screen.getByLabelText('Persona afectada *'), {
        target: { value: 'tech-1' },
      });
      fireEvent.change(screen.getByLabelText('Tipo de ajuste *'), {
        target: { value: 'extra_availability' },
      });
      fireEvent.change(screen.getByLabelText('Inicio del cambio *'), {
        target: { value: '2025-07-01' },
      });
      fireEvent.change(screen.getByTestId('eventuality-starts-at-time'), {
        target: { value: '07:00' },
      });
      fireEvent.change(screen.getByLabelText('Fin del cambio *'), {
        target: { value: '2025-07-01' },
      });
      fireEvent.change(screen.getByTestId('eventuality-ends-at-time'), {
        target: { value: '09:00' },
      });
      await act(async () => {
        fireEvent.click(screen.getByTestId('save-eventuality-btn'));
      });

      await waitFor(() => expect(mockCreate).toHaveBeenCalledTimes(1));
      expect(mockCreate.mock.calls[0][0]).toMatchObject({
        startsAt: '2025-07-01T13:00:00.000Z',
        endsAt: '2025-07-01T15:00:00.000Z',
      });
    });

    it('una hora que el cambio de horario salta se avisa en el campo y no se envía', async () => {
      // En Madrid el 29 de marzo de 2026 los relojes pasan de 02:00 a 03:00: las 02:30 no existen.
      setTestCompanyTimeZone('Europe/Madrid');

      render(<OperationalEventualitiesPanel canRead canEdit={true} />);
      await waitFor(() => expect(screen.getByTestId('add-eventuality-btn')).toBeInTheDocument());
      fireEvent.click(screen.getByTestId('add-eventuality-btn'));

      fireEvent.change(screen.getByLabelText('Persona afectada *'), {
        target: { value: 'tech-1' },
      });
      fireEvent.change(screen.getByLabelText('Tipo de ajuste *'), {
        target: { value: 'extra_availability' },
      });
      fireEvent.change(screen.getByLabelText('Inicio del cambio *'), {
        target: { value: '2026-03-29' },
      });
      fireEvent.change(screen.getByTestId('eventuality-starts-at-time'), {
        target: { value: '02:30' },
      });
      fireEvent.change(screen.getByLabelText('Fin del cambio *'), {
        target: { value: '2026-03-29' },
      });
      fireEvent.change(screen.getByTestId('eventuality-ends-at-time'), {
        target: { value: '05:00' },
      });
      await act(async () => {
        fireEvent.click(screen.getByTestId('save-eventuality-btn'));
      });

      expect(
        await screen.findByText(/Esa fecha y hora no existen en la zona de la empresa/),
      ).toBeInTheDocument();
      expect(mockCreate).not.toHaveBeenCalled();
    });

    it('sin la zona de la empresa no guarda', async () => {
      setTestCompanyZoneUnavailable(true);

      render(<OperationalEventualitiesPanel canRead canEdit={true} />);
      await waitFor(() => expect(screen.getByTestId('add-eventuality-btn')).toBeInTheDocument());
      fireEvent.click(screen.getByTestId('add-eventuality-btn'));

      expect(screen.getByTestId('save-eventuality-btn')).toBeDisabled();
      expect(mockCreate).not.toHaveBeenCalled();
    });

    it('muestra error de validación cuando inicio >= fin', async () => {
      render(<OperationalEventualitiesPanel canRead canEdit={true} />);

      await waitFor(() => {
        expect(screen.getByTestId('add-eventuality-btn')).toBeInTheDocument();
      });

      fireEvent.click(screen.getByTestId('add-eventuality-btn'));

      fireEvent.change(screen.getByLabelText('Persona afectada *'), {
        target: { value: 'tech-1' },
      });
      fireEvent.change(screen.getByLabelText('Tipo de ajuste *'), {
        target: { value: 'extra_availability' },
      });
      // Same time = invalid
      fireEvent.change(screen.getByLabelText('Inicio del cambio *'), {
        target: { value: '2025-07-01' },
      });
      fireEvent.change(screen.getByLabelText('Fin del cambio *'), {
        target: { value: '2025-07-01' },
      });
      fireEvent.change(screen.getByTestId('eventuality-starts-at-time'), {
        target: { value: '09:00' },
      });
      fireEvent.change(screen.getByTestId('eventuality-ends-at-time'), {
        target: { value: '07:00' },
      });

      fireEvent.click(screen.getByTestId('save-eventuality-btn'));

      expect(
        screen.getByText('La fecha de inicio debe ser anterior a la fecha de fin.'),
      ).toBeInTheDocument();
    });
  });

  describe('acciones sobre cambios puntuales', () => {
    it('protege el listado si el servidor declara randomAccess=false sin contrato cursor', async () => {
      mockList.mockResolvedValueOnce({
        data: MOCK_ITEMS,
        meta: {
          ...emptyPageListMeta({
            page: null,
            limit: 20,
            total: 2,
            totalPages: null,
            hasMore: true,
          }),
          mode: 'cursor',
          capabilities: { randomAccess: false, sortableFields: [] },
          nextCursor: 'cursor-no-admitido-por-el-cliente',
        },
      });

      render(<OperationalEventualitiesPanel canRead canEdit={false} />);

      await waitFor(() =>
        expect(
          screen.getByText(CALENDAR_SETTINGS_COPY.eventualitiesCursorUnavailable),
        ).toBeInTheDocument(),
      );
      expect(screen.queryByRole('button', { name: 'Cargar más' })).not.toBeInTheDocument();
      expect(mockList).toHaveBeenCalledTimes(1);
    });

    it('confirma un cambio puntual pendiente', async () => {
      mockUpdateStatus.mockResolvedValue({ ...MOCK_ITEMS[0], status: 'confirmed' });

      render(<OperationalEventualitiesPanel canRead canEdit={true} />);

      await waitFor(() => {
        expect(screen.getByTestId('confirm-eventuality-ev-1')).toBeInTheDocument();
      });

      await act(async () => {
        fireEvent.click(screen.getByTestId('confirm-eventuality-ev-1'));
      });

      expect(mockUpdateStatus).toHaveBeenCalledWith('ev-1', { status: 'confirmed' });
      expect(screen.getByText('Cambio puntual confirmado.')).toBeInTheDocument();
    });

    it('cancela un cambio puntual pendiente', async () => {
      mockUpdateStatus.mockResolvedValue({ ...MOCK_ITEMS[0], status: 'cancelled' });

      render(<OperationalEventualitiesPanel canRead canEdit={true} />);

      await waitFor(() => {
        expect(screen.getByTestId('cancel-eventuality-ev-1')).toBeInTheDocument();
      });

      await act(async () => {
        fireEvent.click(screen.getByTestId('cancel-eventuality-ev-1'));
      });

      expect(mockUpdateStatus).toHaveBeenCalledWith('ev-1', { status: 'cancelled' });
      expect(screen.getByText('Cambio puntual cancelado.')).toBeInTheDocument();
    });

    it('limpia el error previo cuando un reintento de confirmación termina bien', async () => {
      mockUpdateStatus.mockRejectedValueOnce(new Error('error')).mockResolvedValueOnce({
        ...MOCK_ITEMS[0],
        status: 'confirmed',
      });

      render(<OperationalEventualitiesPanel canRead canEdit={true} />);

      await waitFor(() => {
        expect(screen.getByTestId('confirm-eventuality-ev-1')).toBeInTheDocument();
      });

      await act(async () => {
        fireEvent.click(screen.getByTestId('confirm-eventuality-ev-1'));
      });

      expect(screen.getByText('No se pudo actualizar el estado.')).toBeInTheDocument();

      await act(async () => {
        fireEvent.click(screen.getByTestId('confirm-eventuality-ev-1'));
      });

      expect(screen.queryByText('No se pudo actualizar el estado.')).not.toBeInTheDocument();
      expect(screen.getByText('Cambio puntual confirmado.')).toBeInTheDocument();
    });

    it('pide confirmación en el diálogo antes de eliminar y muestra feedback al completar', async () => {
      mockList.mockResolvedValue({
        data: [{ ...MOCK_ITEMS[0], status: 'confirmed' }],
        meta: emptyPageListMeta({
          page: 1,
          limit: 20,
          total: 1,
          totalPages: 1,
          hasMore: false,
        }),
      });
      mockDelete.mockResolvedValue(undefined);

      render(<OperationalEventualitiesPanel canRead canEdit={true} />);

      await waitFor(() => {
        expect(screen.getByTestId('delete-eventuality-ev-1')).toBeInTheDocument();
      });

      await act(async () => {
        fireEvent.click(screen.getByTestId('delete-eventuality-ev-1'));
      });

      expect(
        screen.getByText('¿Eliminar este cambio puntual de disponibilidad?'),
      ).toBeInTheDocument();
      expect(
        within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Eliminar' }),
      ).toBeInTheDocument();

      await act(async () => {
        fireEvent.click(
          within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Eliminar' }),
        );
      });

      await waitFor(() => {
        expect(mockDelete).toHaveBeenCalledWith('ev-1');
        expect(screen.getByText('Cambio puntual eliminado.')).toBeInTheDocument();
      });
    });

    it('devuelve el foco al botón «Eliminar» al cancelar y al panel si la fila ya no existe', async () => {
      const confirmed = { ...MOCK_ITEMS[0], status: 'confirmed' };
      const pageMeta = (total: number) =>
        emptyPageListMeta({ page: 1, limit: 20, total, totalPages: total ? 1 : 0, hasMore: false });
      mockList.mockResolvedValue({ data: [confirmed], meta: pageMeta(1) });
      mockDelete.mockResolvedValue(undefined);

      render(<OperationalEventualitiesPanel canRead canEdit={true} />);

      const trigger = await screen.findByTestId('delete-eventuality-ev-1');
      act(() => trigger.focus());
      fireEvent.click(trigger);
      fireEvent.click(
        within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Cancelar' }),
      );
      await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument());
      await waitFor(() => expect(trigger).toHaveFocus());

      // Al confirmar, el listado se recarga vacío: el disparador desaparece y el foco queda en el panel.
      mockList.mockResolvedValue({ data: [], meta: pageMeta(0) });
      act(() => trigger.focus());
      fireEvent.click(trigger);
      await act(async () => {
        fireEvent.click(
          within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Eliminar' }),
        );
      });
      await waitFor(() =>
        expect(screen.queryByTestId('delete-eventuality-ev-1')).not.toBeInTheDocument(),
      );
      await waitFor(() =>
        expect(document.activeElement).toBe(
          screen.getByText('Cambio puntual eliminado.').closest('[tabindex="-1"]'),
        ),
      );
    });

    it('cancela la eliminación en el diálogo sin borrar el cambio puntual', async () => {
      mockList.mockResolvedValue({
        data: [{ ...MOCK_ITEMS[0], status: 'confirmed' }],
        meta: emptyPageListMeta({
          page: 1,
          limit: 20,
          total: 1,
          totalPages: 1,
          hasMore: false,
        }),
      });
      mockDelete.mockResolvedValue(undefined);

      render(<OperationalEventualitiesPanel canRead canEdit={true} />);

      await waitFor(() => {
        expect(screen.getByTestId('delete-eventuality-ev-1')).toBeInTheDocument();
      });

      fireEvent.click(screen.getByTestId('delete-eventuality-ev-1'));
      fireEvent.click(
        within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Cancelar' }),
      );

      await waitFor(() => {
        expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
      });
      expect(mockDelete).not.toHaveBeenCalled();
    });

    it('muestra alerta de error cuando falla la creación', async () => {
      mockCreate.mockRejectedValue(new Error('error'));

      render(<OperationalEventualitiesPanel canRead canEdit={true} />);

      await waitFor(() => {
        expect(screen.getByTestId('add-eventuality-btn')).toBeInTheDocument();
      });

      fireEvent.click(screen.getByTestId('add-eventuality-btn'));

      fireEvent.change(screen.getByLabelText('Persona afectada *'), {
        target: { value: 'tech-1' },
      });
      fireEvent.change(screen.getByLabelText('Tipo de ajuste *'), {
        target: { value: 'extra_availability' },
      });
      fireEvent.change(screen.getByLabelText('Inicio del cambio *'), {
        target: { value: '2025-07-01' },
      });
      fireEvent.change(screen.getByTestId('eventuality-starts-at-time'), {
        target: { value: '07:00' },
      });
      fireEvent.change(screen.getByLabelText('Fin del cambio *'), {
        target: { value: '2025-07-01' },
      });
      fireEvent.change(screen.getByTestId('eventuality-ends-at-time'), {
        target: { value: '09:00' },
      });

      await act(async () => {
        fireEvent.click(screen.getByTestId('save-eventuality-btn'));
      });

      await waitFor(() => {
        expect(screen.getByText('No se pudo registrar el cambio puntual.')).toBeInTheDocument();
      });
    });

    it('muestra alerta de error cuando falla la eliminación', async () => {
      mockList.mockResolvedValue({
        data: [{ ...MOCK_ITEMS[0], status: 'confirmed' }],
        meta: emptyPageListMeta({
          page: 1,
          limit: 20,
          total: 1,
          totalPages: 1,
          hasMore: false,
        }),
      });
      mockDelete.mockRejectedValue(new Error('error'));

      render(<OperationalEventualitiesPanel canRead canEdit={true} />);

      await waitFor(() => {
        expect(screen.getByTestId('delete-eventuality-ev-1')).toBeInTheDocument();
      });

      fireEvent.click(screen.getByTestId('delete-eventuality-ev-1'));
      fireEvent.click(
        within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Eliminar' }),
      );

      await waitFor(() => {
        expect(screen.getByText('No se pudo eliminar el cambio puntual.')).toBeInTheDocument();
      });
    });

    it('navega con el paginador y solicita la página indicada', async () => {
      mockList.mockResolvedValue({
        data: MOCK_ITEMS,
        meta: emptyPageListMeta({
          page: 1,
          limit: 20,
          total: 3,
          totalPages: 2,
          hasMore: true,
        }),
      });

      const { rerender } = render(<OperationalEventualitiesPanel canRead canEdit={false} />);

      await waitFor(() => {
        expect(screen.getByRole('table')).toBeInTheDocument();
      });

      fireEvent.click(screen.getByRole('button', { name: 'Página siguiente' }));

      // setPage escribe en la URL (history.push) con el namespace de la tabla
      await waitFor(() => {
        expect(pushMock).toHaveBeenCalled();
      });
      expect(String(pushMock.mock.calls[0]?.[0])).toContain('eventualities.page=2');

      mockList.mockResolvedValue({
        data: [{ ...MOCK_ITEMS[0], id: 'ev-2' }],
        meta: emptyPageListMeta({
          page: 2,
          limit: 20,
          total: 3,
          totalPages: 2,
          hasMore: true,
        }),
      });
      searchParamsMock = new URLSearchParams('eventualities.page=2');
      rerender(<OperationalEventualitiesPanel canRead canEdit={false} />);

      await waitFor(() => {
        expect(mockList).toHaveBeenLastCalledWith(expect.objectContaining({ page: 2, limit: 20 }));
      });

      fireEvent.click(await screen.findByRole('button', { name: 'Página anterior' }));

      await waitFor(() => {
        expect(pushMock).toHaveBeenCalledTimes(2);
      });
      // Volver a página 1 limpia el parámetro de la URL (default del hook)
      expect(String(pushMock.mock.calls[1]?.[0])).not.toContain('page=');

      searchParamsMock = new URLSearchParams('');
      rerender(<OperationalEventualitiesPanel canRead canEdit={false} />);

      await waitFor(() => {
        expect(mockList).toHaveBeenLastCalledWith(expect.objectContaining({ page: 1, limit: 20 }));
      });
    });

    it('cambia el tamaño de página con el selector y recarga el listado', async () => {
      mockList.mockResolvedValue({
        data: MOCK_ITEMS,
        meta: emptyPageListMeta({
          page: 1,
          limit: 20,
          total: 25,
          totalPages: 2,
          hasMore: true,
        }),
      });

      const { rerender } = render(<OperationalEventualitiesPanel canRead canEdit={false} />);

      await waitFor(() => {
        expect(screen.getByRole('combobox', { name: 'Filas por página' })).toBeInTheDocument();
      });

      fireEvent.click(screen.getByRole('combobox', { name: 'Filas por página' }));
      fireEvent.click(screen.getByRole('option', { name: '50' }));

      // setPageSize escribe en la URL (history.replace) y resetea a página 1
      await waitFor(() => {
        expect(replaceMock).toHaveBeenCalled();
      });
      expect(String(replaceMock.mock.calls[0]?.[0])).toContain('eventualities.size=50');

      searchParamsMock = new URLSearchParams('eventualities.size=50');
      rerender(<OperationalEventualitiesPanel canRead canEdit={false} />);

      await waitFor(() => {
        expect(mockList).toHaveBeenLastCalledWith(expect.objectContaining({ page: 1, limit: 50 }));
      });
    });

    it('bloquea las acciones de fila mientras una actualización está en curso', async () => {
      let resolveUpdate: ((value: unknown) => void) | null = null;
      mockUpdateStatus.mockImplementation(
        () =>
          new Promise((resolve) => {
            resolveUpdate = resolve;
          }),
      );

      render(<OperationalEventualitiesPanel canRead canEdit={true} />);

      await waitFor(() => {
        expect(screen.getByTestId('confirm-eventuality-ev-1')).toBeInTheDocument();
      });

      fireEvent.click(screen.getByTestId('confirm-eventuality-ev-1'));

      expect(screen.getByTestId('confirm-eventuality-ev-1')).toBeDisabled();
      expect(screen.getByTestId('cancel-eventuality-ev-1')).toBeDisabled();

      await act(async () => {
        resolveUpdate?.({ ...MOCK_ITEMS[0], status: 'confirmed' });
      });

      await waitFor(() => {
        expect(screen.queryByTestId('confirm-eventuality-ev-1')).not.toBeInTheDocument();
      });
    });
  });
});
