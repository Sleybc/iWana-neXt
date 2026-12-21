import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { ExpedientesLandingClient } from './ExpedientesLandingClient';
import { crmApi, usersApi, type InternalUser } from '@/lib/api-client';
import { EMPTY_LIST_META, emptyPageListMeta } from '@/lib/list-meta';
import { PORTAL_DEFAULT_PAGE_SIZE } from '@/lib/portal-page-size';
import {
  setTestCompanyZoneLoading,
  setTestCompanyZoneUnavailable,
} from '@/components/shared/company-zone.test-double';

const mockHasPermission = jest.fn((_permission: string) => true);
const mockPermissions = {
  status: 'ready',
  effectivePermissions: new Set(['resuelto']),
  hasPermission: (permission: string) => mockHasPermission(permission),
};
jest.mock('@/components/access-control/permissions-context', () => ({
  usePermissions: () => mockPermissions,
}));

jest.mock('@/components/shared/company-zone', () =>
  require('@/components/shared/company-zone.test-double').companyZoneDouble(),
);

const replaceMock = jest.fn();
const pushMock = jest.fn();
let searchParamsMock = new URLSearchParams();

jest.mock('next/navigation', () => ({
  usePathname: () => '/dashboard/crm/expedientes',
  useRouter: (() => {
    let router: Record<string, unknown> | undefined;
    return () => (router ??= { replace: replaceMock, push: pushMock });
  })(),
  useSearchParams: () => searchParamsMock,
}));

jest.mock('next/link', () => ({
  __esModule: true,
  default: ({ href, children, ...props }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
}));

jest.mock('@iwana/ui', () => {
  const actual = jest.requireActual('@iwana/ui');

  return {
    ...actual,
    // `Select` real es un combobox personalizado; aquí se usa un <select> nativo con sus `options`.
    Select: ({
      id,
      value,
      onChange,
      label,
      options,
      placeholder,
      error,
      'aria-label': ariaLabel,
    }: {
      id?: string;
      value?: string;
      onChange?: React.ChangeEventHandler<HTMLSelectElement>;
      label?: string;
      options: ReadonlyArray<{ value: string; label: string }>;
      placeholder?: string;
      error?: string;
      'aria-label'?: string;
    }) => (
      <label>
        {label}
        <select
          id={id}
          value={value}
          onChange={onChange}
          role="combobox"
          aria-label={ariaLabel}
          aria-invalid={error ? true : undefined}
        >
          {placeholder ? <option value="">{placeholder}</option> : null}
          {options.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </select>
        {error ? <span>{error}</span> : null}
      </label>
    ),
  };
});

jest.mock('@/lib/api-client', () => ({
  ApiError: class ApiError extends Error {
    status = 400;
    code = 'VALIDATION_ERROR';
    details?: unknown;
  },
  crmApi: {
    listExpedientes: jest.fn(),
    createExpediente: jest.fn(),
    createAttribution: jest.fn(),
    getPipelineSummary: jest.fn(),
  },
  usersApi: {
    list: jest.fn(),
  },
}));

const crmApiMock = crmApi as unknown as {
  listExpedientes: jest.Mock;
  createExpediente: jest.Mock;
  createAttribution: jest.Mock;
  getPipelineSummary: jest.Mock;
};

const usersApiMock = usersApi as unknown as {
  list: jest.Mock;
};

function buildUser(overrides: Partial<InternalUser>): InternalUser {
  return {
    id: 'user-1',
    email: 'usuario@demo.co',
    role: 'SALES',
    status: 'ACTIVE',
    tenantId: 'tenant-1',
    mfaEnabled: true,
    mfaRequired: false,
    isOperationalResource: false,
    emailVerified: true,
    passwordResetRequired: false,
    lastLoginAt: null,
    createdAt: '2026-05-01T00:00:00.000Z',
    updatedAt: '2026-05-01T00:00:00.000Z',
    deletedAt: null,
    firstName: 'Usuario',
    lastName: 'Demo',
    phone: null,
    jobTitle: null,
    documentType: null,
    documentNumber: null,
    avatarUrl: null,
    ...overrides,
  };
}

function emptyListResponse(total = 0) {
  return {
    data: [],
    total,
    meta: emptyPageListMeta({ total, totalPages: total > 0 ? 1 : 0 }, PORTAL_DEFAULT_PAGE_SIZE),
  };
}

function applyHref(href: string) {
  searchParamsMock = new URLSearchParams(String(href).split('?')[1] ?? '');
}

function renderLanding() {
  const view = render(<ExpedientesLandingClient />);
  replaceMock.mockImplementation((href: string) => {
    applyHref(href);
  });
  pushMock.mockImplementation((href: string) => {
    applyHref(href);
  });
  return view;
}

const SUMMARY = {
  NUEVO_POTENCIAL: 2,
  PRECALIFICADO: 1,
  VALIDANDO_COBERTURA: 1,
  EN_COTIZACION: 1,
  LISTO_PARA_INSTALACION: 1,
  INSTALACION_AGENDADA: 2,
  CLIENTE_ACTIVO: 3,
  DESCARTADO: 1,
};

const ROW = {
  id: 'exp-9',
  fullName: 'Laura Prueba',
  status: 'NUEVO_POTENCIAL',
  customerSegment: 'SOHO',
  acquisitionChannel: 'WEB',
  municipality: null,
  assignedTo: null,
  createdAt: '2026-01-01T00:00:00.000Z',
  privacyRestricted: false,
  anonymizedAt: null,
};

function listWith(rows: unknown[]) {
  return { data: rows, meta: { ...EMPTY_LIST_META, total: rows.length } };
}

async function openCreateDialog() {
  fireEvent.click(screen.getByRole('button', { name: 'Nueva oportunidad' }));
  return screen.findByRole('dialog', { name: 'Nueva oportunidad' });
}

function fillCreateForm(dialog: HTMLElement, advisor?: string) {
  fireEvent.change(within(dialog).getByLabelText('Nombre completo (obligatorio)'), {
    target: { value: 'Cliente Demo SAS' },
  });
  fireEvent.change(within(dialog).getByLabelText('Tipo de cliente (obligatorio)'), {
    target: { value: 'RESIDENTIAL' },
  });
  fireEvent.change(within(dialog).getByLabelText('Origen (obligatorio)'), {
    target: { value: 'WEB' },
  });
  if (advisor) {
    fireEvent.change(within(dialog).getByLabelText('Asesor de origen (opcional)'), {
      target: { value: advisor },
    });
  }
}

describe('ExpedientesLandingClient', () => {
  beforeEach(() => {
    mockHasPermission.mockImplementation(() => true);
    jest.clearAllMocks();
    searchParamsMock = new URLSearchParams();
    replaceMock.mockReset();
    pushMock.mockReset();
    Element.prototype.scrollIntoView = jest.fn();
    crmApiMock.listExpedientes.mockResolvedValue(emptyListResponse());
    crmApiMock.getPipelineSummary.mockResolvedValue({ data: SUMMARY, total: 11 });
    usersApiMock.list
      .mockResolvedValueOnce({
        data: [
          buildUser({
            id: 'user-active',
            firstName: 'Laura',
            lastName: 'Activa',
            email: 'laura@demo.co',
            status: 'ACTIVE',
          }),
        ],
        meta: { ...EMPTY_LIST_META, nextCursor: 'page-2', total: 2 },
      })
      .mockResolvedValueOnce({
        data: [
          buildUser({
            id: 'user-inactive',
            firstName: 'Mario',
            lastName: 'Inactivo',
            email: 'mario@demo.co',
            status: 'INACTIVE',
          }),
        ],
        meta: { ...EMPTY_LIST_META, nextCursor: null, total: 2 },
      });
  });

  describe('entrada por #nueva-oportunidad', () => {
    afterEach(() => window.history.replaceState(null, '', '/'));

    it('con el hash y permiso abre el diálogo y al cerrarlo quita el hash conservando la query', async () => {
      window.history.replaceState(
        null,
        '',
        '/dashboard/crm/expedientes?view=open#nueva-oportunidad',
      );
      renderLanding();
      expect(await screen.findByRole('dialog', { name: 'Nueva oportunidad' })).toBeInTheDocument();
      fireEvent.keyDown(screen.getByRole('dialog', { name: 'Nueva oportunidad' }), {
        key: 'Escape',
      });
      await waitFor(() =>
        expect(screen.queryByRole('dialog', { name: 'Nueva oportunidad' })).not.toBeInTheDocument(),
      );
      expect(window.location.hash).toBe('');
      expect(window.location.search).toBe('?view=open');
    });

    it('con el hash y sin permiso de alta no abre nada', async () => {
      window.history.replaceState(null, '', '/dashboard/crm/expedientes#nueva-oportunidad');
      mockHasPermission.mockImplementation((p) => p !== 'crm.expedientes.manage');
      renderLanding();
      await waitFor(() => expect(crmApiMock.listExpedientes).toHaveBeenCalled());
      expect(screen.queryByRole('dialog', { name: 'Nueva oportunidad' })).not.toBeInTheDocument();
    });
  });

  describe('cabecera y alta', () => {
    it('el alta es un botón de la cabecera y ya no hay formulario fijo en la página', async () => {
      renderLanding();

      expect(screen.getByRole('heading', { name: 'Oportunidades' })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Nueva oportunidad' })).toBeInTheDocument();
      expect(screen.queryByLabelText('Nombre completo (obligatorio)')).not.toBeInTheDocument();
      await waitFor(() => expect(crmApiMock.listExpedientes).toHaveBeenCalled());
    });

    it('sin crm.expedientes.manage no ofrece el alta', async () => {
      mockHasPermission.mockImplementation((permission) => permission !== 'crm.expedientes.manage');
      renderLanding();

      await waitFor(() => expect(crmApiMock.listExpedientes).toHaveBeenCalled());
      expect(screen.queryByRole('button', { name: 'Nueva oportunidad' })).not.toBeInTheDocument();
    });

    it('hidrata view=open desde la dirección: selecciona «Abiertas» y pide view=open', async () => {
      searchParamsMock = new URLSearchParams({ view: 'open' });
      renderLanding();
      await waitFor(() =>
        expect(crmApiMock.listExpedientes).toHaveBeenCalledWith(
          expect.objectContaining({ view: 'open', limit: PORTAL_DEFAULT_PAGE_SIZE }),
        ),
      );
      expect(screen.getByRole('tab', { name: /Abiertas/i })).toHaveAttribute(
        'aria-selected',
        'true',
      );
    });

    it('sin crm.expedientes.read ni manage lista sin pedir las cifras y sin ofrecer el alta', async () => {
      mockHasPermission.mockImplementation(() => false);
      render(<ExpedientesLandingClient />);

      await waitFor(() => expect(crmApiMock.listExpedientes).toHaveBeenCalled());
      expect(crmApiMock.getPipelineSummary).not.toHaveBeenCalled();
      expect(screen.queryByRole('button', { name: 'Nueva oportunidad' })).not.toBeInTheDocument();
      expect(screen.queryByRole('region', { name: 'Cifras de oportunidades' })).toBeNull();
    });

    it('el diálogo abre con el foco en el nombre, carga todos los asesores y no preselecciona el origen', async () => {
      renderLanding();
      const dialog = await openCreateDialog();

      await waitFor(() =>
        expect(within(dialog).getByLabelText('Nombre completo (obligatorio)')).toHaveFocus(),
      );
      expect(
        within(dialog).getByText(/Con estos cuatro datos empieza el seguimiento/),
      ).toBeVisible();
      expect(within(dialog).getByLabelText('Origen (obligatorio)')).toHaveValue('');
      expect(within(dialog).getByLabelText('Tipo de cliente (obligatorio)')).toHaveValue('');
      expect(within(dialog).queryByRole('option', { name: 'SOHO' })).not.toBeInTheDocument();
      expect(within(dialog).getByRole('option', { name: 'Micronegocio' })).toBeInTheDocument();
      await waitFor(() => {
        expect(usersApiMock.list).toHaveBeenCalledWith({ limit: 200 });
        expect(usersApiMock.list).toHaveBeenCalledWith({ limit: 200, cursor: 'page-2' });
      });
      expect(within(dialog).getByLabelText('Asesor de origen (opcional)')).toBeInTheDocument();
      // El rótulo es «Asesor de origen», nunca «Originador» / «Origenador».
      expect(screen.queryByText(/Originador|Origenador/)).not.toBeInTheDocument();
      expect(
        await within(dialog).findByRole('option', { name: /Laura Activa — laura@demo.co/ }),
      ).toBeInTheDocument();
      // Un asesor inactivo también se puede elegir.
      const advisor = within(dialog).getByLabelText('Asesor de origen (opcional)');
      fireEvent.change(advisor, { target: { value: 'user-inactive' } });
      expect(advisor).toHaveValue('user-inactive');
      expect(
        within(dialog).getByRole('option', { name: /Mario Inactivo — mario@demo.co/ }),
      ).toBeInTheDocument();
    });

    it('muestra un error bajo cada campo vacío, enfoca el primero y no llama a la API', async () => {
      renderLanding();
      const dialog = await openCreateDialog();

      fireEvent.click(within(dialog).getByRole('button', { name: 'Crear oportunidad' }));

      expect(await within(dialog).findByText('Escribe el nombre de la oportunidad.')).toBeVisible();
      expect(within(dialog).getByText('Selecciona el tipo de cliente.')).toBeVisible();
      expect(within(dialog).getByText('Selecciona el origen.')).toBeVisible();
      await waitFor(() =>
        expect(within(dialog).getByLabelText('Nombre completo (obligatorio)')).toHaveFocus(),
      );
      expect(crmApiMock.createExpediente).not.toHaveBeenCalled();
    });

    it('con el nombre bien y el tipo de cliente sin elegir, el foco va al control visible del tipo', async () => {
      renderLanding();
      const dialog = await openCreateDialog();
      fireEvent.change(within(dialog).getByLabelText('Nombre completo (obligatorio)'), {
        target: { value: 'Cliente Demo SAS' },
      });
      fireEvent.click(within(dialog).getByRole('button', { name: 'Crear oportunidad' }));

      await waitFor(() => expect(within(dialog).getByLabelText(/^Tipo de cliente/)).toHaveFocus());
      expect(crmApiMock.createExpediente).not.toHaveBeenCalled();
    });

    it('rechaza un nombre de más de 160 caracteres', async () => {
      renderLanding();
      const dialog = await openCreateDialog();
      fillCreateForm(dialog);
      fireEvent.change(within(dialog).getByLabelText('Nombre completo (obligatorio)'), {
        target: { value: 'a'.repeat(161) },
      });
      fireEvent.click(within(dialog).getByRole('button', { name: 'Crear oportunidad' }));

      expect(
        await within(dialog).findByText('El nombre completo no puede superar 160 caracteres.'),
      ).toBeVisible();
      expect(crmApiMock.createExpediente).not.toHaveBeenCalled();
    });

    it('crea con asesor: guarda la atribución con el origen, avisa y vuelve a Abiertas sin filtros', async () => {
      crmApiMock.createExpediente.mockResolvedValue({ id: 'expediente-created' });
      crmApiMock.createAttribution.mockResolvedValue({ data: {} });
      searchParamsMock = new URLSearchParams({
        view: 'archive',
        search: 'ana',
        sortBy: 'fullName',
        sortDir: 'asc',
      });

      renderLanding();
      const dialog = await openCreateDialog();
      await within(dialog).findByRole('option', { name: /Laura Activa/i });
      fillCreateForm(dialog, 'user-active');
      fireEvent.click(within(dialog).getByRole('button', { name: 'Crear oportunidad' }));

      await waitFor(() =>
        expect(crmApiMock.createAttribution).toHaveBeenCalledWith('expediente-created', {
          actorId: 'user-active',
          acquisitionChannel: 'WEB',
        }),
      );
      expect(crmApiMock.createExpediente).toHaveBeenCalledTimes(1);
      expect(crmApiMock.createExpediente).toHaveBeenCalledWith({
        fullName: 'Cliente Demo SAS',
        customerSegment: 'RESIDENTIAL',
        acquisitionChannel: 'WEB',
      });
      const notice = await screen.findByText('Oportunidad creada');
      expect(notice.closest('[role="status"], [role="alert"]')).toHaveTextContent(
        '«Cliente Demo SAS» quedó en «Nuevo», en la pestaña Abiertas.',
      );
      await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
      // Abiertas, sin filtros y por «Creada» descendente: la URL queda limpia.
      const href = String(replaceMock.mock.calls.at(-1)?.[0]);
      expect(href).not.toMatch(/view=|search=|sortBy=|sortDir=/);

      fireEvent.click(screen.getByRole('button', { name: 'Cerrar aviso' }));
      expect(screen.queryByText('Oportunidad creada')).not.toBeInTheDocument();
    });

    it('sin asesor no crea atribución', async () => {
      crmApiMock.createExpediente.mockResolvedValue({ id: 'expediente-created' });
      renderLanding();
      const dialog = await openCreateDialog();
      fillCreateForm(dialog);
      fireEvent.click(within(dialog).getByRole('button', { name: 'Crear oportunidad' }));

      await screen.findByText('Oportunidad creada');
      expect(crmApiMock.createAttribution).not.toHaveBeenCalled();
    });

    it('informa si la oportunidad se crea pero no se guarda el asesor de origen', async () => {
      crmApiMock.createExpediente.mockResolvedValue({ id: 'expediente-created' });
      crmApiMock.createAttribution.mockRejectedValue(
        new Error('No fue posible guardar la atribución.'),
      );

      renderLanding();
      const dialog = await openCreateDialog();
      await within(dialog).findByRole('option', { name: /Laura Activa/i });
      fillCreateForm(dialog, 'user-active');
      fireEvent.click(within(dialog).getByRole('button', { name: 'Crear oportunidad' }));

      const warning = (
        await screen.findByText('La oportunidad se creó, pero falta el asesor de origen')
      ).closest('[role="alert"]');
      expect(warning).toHaveTextContent(
        'La oportunidad se creó, pero no se pudo guardar el asesor de origen. Puedes corregirlo desde el detalle.',
      );
      expect(screen.getByRole('link', { name: 'Abrir detalle para corregirlo' })).toHaveAttribute(
        'href',
        '/dashboard/crm/expedientes/expediente-created',
      );
      // La oportunidad ya existe: el diálogo se cierra y reintentar duplicaría el alta.
      await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
      expect(crmApiMock.createExpediente).toHaveBeenCalledTimes(1);
      expect(crmApiMock.createAttribution).toHaveBeenCalledTimes(1);
    });

    it('si falla la creación, el aviso queda dentro del diálogo y conserva lo escrito', async () => {
      crmApiMock.createExpediente.mockRejectedValue(new Error('detalle técnico'));
      renderLanding();
      const dialog = await openCreateDialog();
      fillCreateForm(dialog);
      fireEvent.click(within(dialog).getByRole('button', { name: 'Crear oportunidad' }));

      expect(await within(dialog).findByText('No se pudo crear la oportunidad')).toBeVisible();
      expect(within(dialog).getByText('No fue posible crear la oportunidad.')).toBeVisible();
      expect(within(dialog).queryByText('detalle técnico')).not.toBeInTheDocument();
      expect(within(dialog).getByLabelText('Nombre completo (obligatorio)')).toHaveValue(
        'Cliente Demo SAS',
      );
    });

    it('Escape cierra el diálogo y el foco vuelve a «Nueva oportunidad» (CA-2)', async () => {
      renderLanding();
      const trigger = screen.getByRole('button', { name: 'Nueva oportunidad' });
      trigger.focus();
      const dialog = await openCreateDialog();

      fireEvent.keyDown(dialog, { key: 'Escape' });

      await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
      await waitFor(() => expect(trigger).toHaveFocus());
    });

    it('tras crear, el foco vuelve a «Nueva oportunidad» (CA-2)', async () => {
      crmApiMock.createExpediente.mockResolvedValue({ id: 'expediente-created' });
      renderLanding();
      const trigger = screen.getByRole('button', { name: 'Nueva oportunidad' });
      trigger.focus();
      const dialog = await openCreateDialog();
      fillCreateForm(dialog);
      fireEvent.click(within(dialog).getByRole('button', { name: 'Crear oportunidad' }));

      await screen.findByText('Oportunidad creada');
      await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
      await waitFor(() => expect(trigger).toHaveFocus());
    });

    it('Cancelar cierra el diálogo y el foco vuelve a «Nueva oportunidad»', async () => {
      renderLanding();
      const trigger = screen.getByRole('button', { name: 'Nueva oportunidad' });
      trigger.focus();
      const dialog = await openCreateDialog();

      fireEvent.click(within(dialog).getByRole('button', { name: 'Cancelar' }));

      await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
      await waitFor(() => expect(trigger).toHaveFocus());
    });
  });

  describe('cifras y pestañas', () => {
    it('muestra cuatro cifras que filtran, la de la vista actual pulsada, y las pestañas con su número', async () => {
      renderLanding();

      const region = screen.getByRole('region', { name: 'Cifras de oportunidades' });
      await waitFor(() =>
        expect(within(region).getByRole('button', { name: /^Abiertas/ })).toBeInTheDocument(),
      );
      expect(within(region).getByRole('button', { name: /^Abiertas/ })).toHaveAttribute(
        'aria-pressed',
        'true',
      );
      for (const name of [/^En instalación/, /^Cerradas/, /^Total/]) {
        expect(within(region).getByRole('button', { name })).toHaveAttribute(
          'aria-pressed',
          'false',
        );
      }
      // §9.1: nombre accesible «{rótulo}, {n} oportunidades».
      for (const name of [
        'Abiertas, 5 oportunidades',
        'En instalación, 3 oportunidades',
        'Cerradas, 4 oportunidades',
        'Total, 12 oportunidades',
      ]) {
        expect(within(region).getByRole('button', { name })).toBeInTheDocument();
      }
      expect(within(region).getByText('Sin instalar ni cerrar')).toBeInTheDocument();
      expect(within(region).getByText('Listas 1 · Agendadas 2')).toBeInTheDocument();
      expect(within(region).getByText('Activo 3 · Descartado 1')).toBeInTheDocument();
      expect(within(region).getByText('En las tres pestañas')).toBeInTheDocument();
      expect(within(region).getByRole('img', { name: /^Reparto por etapa:/ })).toBeInTheDocument();
      expect(within(region).queryByText('Captación inicial')).not.toBeInTheDocument();

      const tabs = screen.getByRole('tablist', { name: 'Grupos de oportunidades' });
      // Nombre exacto: una regex aceptaría «15» por «5».
      const open = within(tabs).getByRole('tab', { name: 'Abiertas, 5 oportunidades' });
      expect(open).toHaveAttribute('aria-selected', 'true');
      const icon = open.querySelector('svg');
      expect(icon).not.toBeNull();
      expect(icon).toHaveAttribute('aria-hidden', 'true');
      expect(
        within(tabs).getByRole('tab', { name: 'En instalación, 3 oportunidades' }),
      ).toBeVisible();
      expect(within(tabs).getByRole('tab', { name: 'Cerradas, 4 oportunidades' })).toBeVisible();
    });

    it('pulsar una cifra cambia de grupo y «Total» pide todas las etapas', async () => {
      renderLanding();
      const region = screen.getByRole('region', { name: 'Cifras de oportunidades' });
      await waitFor(() =>
        expect(within(region).getByRole('button', { name: /^Total/ })).toBeInTheDocument(),
      );

      fireEvent.click(within(region).getByRole('button', { name: /^En instalación/ }));
      expect(String(replaceMock.mock.calls.at(-1)?.[0])).toContain('view=converted');

      fireEvent.click(within(region).getByRole('button', { name: /^Total/ }));
      expect(String(replaceMock.mock.calls.at(-1)?.[0])).toContain('view=all');
    });

    it('con view=all pide todas las etapas, nombra el panel «Total de oportunidades» y marca Total', async () => {
      searchParamsMock = new URLSearchParams({ view: 'all' });
      crmApiMock.listExpedientes.mockResolvedValue(listWith([ROW]));
      renderLanding();

      await waitFor(() =>
        expect(crmApiMock.listExpedientes).toHaveBeenCalledWith(
          expect.objectContaining({ view: 'all' }),
        ),
      );
      const region = screen.getByRole('region', { name: 'Cifras de oportunidades' });
      await waitFor(() =>
        expect(within(region).getByRole('button', { name: /^Total/ })).toHaveAttribute(
          'aria-pressed',
          'true',
        ),
      );
      expect(screen.getByRole('tabpanel', { name: 'Total de oportunidades' })).toBeInTheDocument();
      // La columna Etapa dice a qué grupo pertenece cada una.
      expect((await screen.findAllByText('Abiertas')).length).toBeGreaterThan(1);
    });

    it('un resumen no disponible se distingue de un cero válido y se puede reintentar', async () => {
      crmApiMock.getPipelineSummary.mockRejectedValueOnce(new Error('Sin conexión'));
      renderLanding();

      const region = screen.getByRole('region', { name: 'Cifras de oportunidades' });
      expect(await within(region).findAllByText('No disponible')).toHaveLength(4);
      expect(screen.getByRole('tab', { name: 'Abiertas' })).toBeInTheDocument();
      // Con el resumen caído el listado sigue vivo: el vacío se ve.
      expect(await screen.findByText('No hay oportunidades abiertas')).toBeInTheDocument();

      crmApiMock.getPipelineSummary.mockResolvedValueOnce({
        data: Object.fromEntries(Object.keys(SUMMARY).map((key) => [key, 0])),
        total: 0,
      });
      fireEvent.click(within(region).getByRole('button', { name: 'Reintentar' }));

      await waitFor(() =>
        expect(screen.getByRole('tab', { name: 'Abiertas, 0 oportunidades' })).toBeInTheDocument(),
      );
      // Un cero válido es «0», no «No disponible», en las cuatro cifras.
      expect(within(region).getAllByText('0')).toHaveLength(4);
      expect(within(region).queryByText('No disponible')).not.toBeInTheDocument();
    });

    it('sin crm.expedientes.read no hay cifras ni resumen y las pestañas siguen filtrando (CA-3)', async () => {
      mockHasPermission.mockImplementation((permission) => permission !== 'crm.expedientes.read');
      renderLanding();

      await waitFor(() => expect(crmApiMock.listExpedientes).toHaveBeenCalled());
      expect(screen.queryByRole('region', { name: 'Cifras de oportunidades' })).toBeNull();
      expect(crmApiMock.getPipelineSummary).not.toHaveBeenCalled();
      // Sin resumen las pestañas no llevan número, pero cambian de grupo.
      fireEvent.click(screen.getByRole('tab', { name: 'En instalación' }));
      expect(String(replaceMock.mock.calls.at(-1)?.[0])).toContain('view=converted');
      fireEvent.click(screen.getByRole('tab', { name: 'Cerradas' }));
      expect(String(replaceMock.mock.calls.at(-1)?.[0])).toContain('view=archive');
    });

    it('si el listado falla, las pestañas siguen visibles', async () => {
      crmApiMock.listExpedientes.mockRejectedValue(new Error('caído'));
      renderLanding();

      expect(await screen.findByText('No pudimos cargar las oportunidades')).toBeInTheDocument();
      const tabs = screen.getByRole('tablist', { name: 'Grupos de oportunidades' });
      await waitFor(() =>
        expect(within(tabs).getByRole('tab', { name: 'Abiertas, 5 oportunidades' })).toBeVisible(),
      );
      expect(within(tabs).getAllByRole('tab')).toHaveLength(3);
    });
  });

  describe('barra del listado', () => {
    it('abre en Abiertas y solo pide «all» con búsqueda o documento', async () => {
      renderLanding();

      await waitFor(() =>
        expect(crmApiMock.listExpedientes).toHaveBeenCalledWith(
          expect.objectContaining({ view: 'open', limit: PORTAL_DEFAULT_PAGE_SIZE, page: 1 }),
        ),
      );
      expect(
        crmApiMock.listExpedientes.mock.calls.every(
          (call: [{ view?: string }]) => call[0]?.view !== 'all',
        ),
      ).toBe(true);
      expect(screen.getByRole('searchbox', { name: 'Buscar oportunidad' })).toHaveAttribute(
        'placeholder',
        'Buscar por nombre…',
      );
    });

    it('usa view=all cuando hay documento y el alcance cubre todas las pestañas', async () => {
      searchParamsMock = new URLSearchParams({ documentNumber: '900123456', allViews: '1' });
      renderLanding();

      await waitFor(() =>
        expect(crmApiMock.listExpedientes).toHaveBeenCalledWith(
          expect.objectContaining({ view: 'all', documentNumber: '900123456' }),
        ),
      );
      const chips = screen.getByRole('group', { name: 'Filtros activos' });
      expect(within(chips).getByText('Documento: 900123456')).toBeInTheDocument();
      expect(within(chips).getByText('Todas las pestañas')).toBeInTheDocument();
      fireEvent.click(
        within(chips).getByRole('button', { name: 'Quitar el filtro Todas las pestañas' }),
      );
      expect(String(replaceMock.mock.calls.at(-1)?.[0])).not.toContain('allViews');
    });

    it('«Más filtros» cuenta lo activo, abre el menú y explica la casilla', async () => {
      searchParamsMock = new URLSearchParams({ search: 'ana' });
      renderLanding();
      await waitFor(() => expect(crmApiMock.listExpedientes).toHaveBeenCalled());

      const trigger = screen.getByRole('button', { name: /^Más filtros/ });
      fireEvent.click(trigger);
      const dialog = await screen.findByRole('dialog', { name: 'Más filtros' });

      expect(within(dialog).getByLabelText('Documento')).toHaveAttribute(
        'placeholder',
        'Número de documento',
      );
      expect(
        within(dialog).getByText('Se activa cuando escribes un nombre o un documento.'),
      ).toBeInTheDocument();
      fireEvent.click(
        within(dialog).getByRole('checkbox', { name: 'Buscar en todas las pestañas' }),
      );
      expect(String(replaceMock.mock.calls.at(-1)?.[0])).toContain('allViews=1');

      fireEvent.click(within(dialog).getByRole('button', { name: 'Listo' }));
      await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    });

    it('la casilla de todas las pestañas está desactivada sin búsqueda ni documento', async () => {
      renderLanding();
      await waitFor(() => expect(crmApiMock.listExpedientes).toHaveBeenCalled());

      fireEvent.click(screen.getByRole('button', { name: /^Más filtros/ }));
      const dialog = await screen.findByRole('dialog', { name: 'Más filtros' });
      expect(
        within(dialog).getByRole('checkbox', { name: 'Buscar en todas las pestañas' }),
      ).toBeDisabled();
    });

    it('sin crm.subscribers.lookup oculta el documento e ignora documentNumber de la dirección', async () => {
      mockHasPermission.mockImplementation((permission) => permission !== 'crm.subscribers.lookup');
      searchParamsMock = new URLSearchParams({ documentNumber: '900123456' });
      renderLanding();

      await waitFor(() => expect(crmApiMock.listExpedientes).toHaveBeenCalled());
      fireEvent.click(screen.getByRole('button', { name: /^Más filtros/ }));
      const dialog = await screen.findByRole('dialog', { name: 'Más filtros' });
      expect(within(dialog).queryByLabelText('Documento')).not.toBeInTheDocument();
      for (const call of crmApiMock.listExpedientes.mock.calls) {
        expect(call[0]).not.toHaveProperty('documentNumber');
      }
    });

    it('el filtro de etapa lista las del grupo con su número y lleva a su grupo al elegirla', async () => {
      renderLanding();
      await waitFor(() => expect(crmApiMock.getPipelineSummary).toHaveBeenCalled());

      fireEvent.click(await screen.findByRole('button', { name: 'Etapa' }));
      const items = await screen.findAllByRole('menuitemradio');
      expect(items.map((item) => item.textContent)).toEqual([
        'Todas las etapas',
        'Nuevo2',
        'Precalificado1',
        'Validando cobertura1',
        'En cotización1',
      ]);
      expect(items[0]).toHaveAttribute('aria-checked', 'true');

      fireEvent.click(items[1]!);
      expect(String(replaceMock.mock.calls.at(-1)?.[0])).toContain('status=NUEVO_POTENCIAL');
    });

    it('con una etapa activa la pide a la API y la muestra como filtro que se puede quitar', async () => {
      searchParamsMock = new URLSearchParams({ status: 'PRECALIFICADO' });
      renderLanding();

      await waitFor(() =>
        expect(crmApiMock.listExpedientes).toHaveBeenCalledWith(
          expect.objectContaining({ view: 'open', status: 'PRECALIFICADO' }),
        ),
      );
      expect(screen.getByRole('button', { name: 'Etapa: Precalificado' })).toBeInTheDocument();
      fireEvent.click(
        screen.getByRole('button', { name: 'Quitar el filtro Etapa: Precalificado' }),
      );
      expect(String(replaceMock.mock.calls.at(-1)?.[0])).not.toContain('status=');
    });

    it('ignora una etapa de la dirección que no pertenece al grupo visible', async () => {
      searchParamsMock = new URLSearchParams({ status: 'DESCARTADO' });
      renderLanding();

      await waitFor(() => expect(crmApiMock.listExpedientes).toHaveBeenCalled());
      for (const call of crmApiMock.listExpedientes.mock.calls) {
        expect(call[0]).not.toHaveProperty('status');
      }
    });

    it('anuncia el resultado con el grupo y los filtros aplicados', async () => {
      searchParamsMock = new URLSearchParams({ search: 'ana' });
      crmApiMock.listExpedientes.mockResolvedValue(listWith([ROW]));
      renderLanding();

      await waitFor(() =>
        expect(
          screen.getByText('1 oportunidad en «Abiertas», con los filtros aplicados'),
        ).toBeInTheDocument(),
      );
    });
  });

  describe('tabla y tarjetas', () => {
    beforeEach(() => {
      crmApiMock.listExpedientes.mockResolvedValue(listWith([ROW]));
    });

    it('usa los encabezados y la etapa con nombre, tipo de cliente y origen', async () => {
      renderLanding();

      const table = await screen.findByRole('table', { name: 'Oportunidades' });
      const headers = within(table)
        .getAllByRole('columnheader')
        .map((header) => header.textContent?.trim());
      // Las cabeceras que ordenan repiten el rótulo (texto plano bajo sm y botón desde sm).
      expect(headers).toEqual([
        'OportunidadOportunidad',
        'Etapa',
        'Origen',
        'CreadaCreada',
        'Abrir la ficha',
      ]);
      expect(
        within(table).getByRole('button', { name: 'Ordenar por Creada, ascendente' }),
      ).toBeInTheDocument();
      expect(
        within(table).queryByRole('columnheader', { name: /Estado|Fuente|Ubicación/ }),
      ).toBeNull();
      const row = await within(table).findByRole('row', { name: /Laura Prueba/ });
      expect(within(row).getByText('Micronegocio')).toBeInTheDocument();
      expect(within(row).getByText('Nuevo')).toBeInTheDocument();
      expect(within(row).getByText('Formulario web')).toBeInTheDocument();
      expect(within(row).queryByRole('button', { name: /Abrir/ })).not.toBeInTheDocument();
    });

    it('cada fila tiene un solo enlace a la ficha y el clic en la fila la abre', async () => {
      renderLanding();

      const table = await screen.findByRole('table', { name: 'Oportunidades' });
      const row = await within(table).findByRole('row', { name: /Laura Prueba/ });
      const links = within(row).getAllByRole('link');
      expect(links).toHaveLength(1);
      expect(links[0]).toHaveAttribute('href', '/dashboard/crm/expedientes/exp-9');

      fireEvent.click(within(row).getByText('Formulario web'));
      expect(pushMock).toHaveBeenCalledWith('/dashboard/crm/expedientes/exp-9');
    });

    it('sin crm.expedientes.read el nombre es texto, la fila no abre y no hay enlaces', async () => {
      mockHasPermission.mockImplementation((permission) => permission !== 'crm.expedientes.read');
      renderLanding();

      const table = await screen.findByRole('table', { name: 'Oportunidades' });
      const row = await within(table).findByRole('row', { name: /Laura Prueba/ });
      expect(within(row).queryByRole('link')).not.toBeInTheDocument();
      // Tampoco en las tarjetas bajo md: sin lectura no hay ningún enlace a la ficha.
      expect(screen.queryByRole('link', { name: /Laura Prueba/ })).not.toBeInTheDocument();
      fireEvent.click(within(row).getByText('Formulario web'));
      expect(pushMock).not.toHaveBeenCalled();
    });

    it('sin tipo de cliente, origen ni etapa reconocidos nunca muestra el valor técnico', async () => {
      crmApiMock.listExpedientes.mockResolvedValue(
        listWith([
          { ...ROW, customerSegment: null, acquisitionChannel: 'CANAL_RARO', status: 'ETAPA_RARA' },
          { ...ROW, id: 'exp-10', fullName: 'Otra Persona', acquisitionChannel: null },
        ]),
      );
      renderLanding();

      const table = await screen.findByRole('table', { name: 'Oportunidades' });
      expect(await within(table).findByText('Sin tipo de cliente')).toBeInTheDocument();
      expect(within(table).getByText('Otro')).toBeInTheDocument();
      expect(within(table).getByText('Sin etapa')).toBeInTheDocument();
      expect(within(table).getByText('Sin origen')).toBeInTheDocument();
      expect(screen.queryByText(/CANAL_RARO|ETAPA_RARA|Sin canal/)).not.toBeInTheDocument();
    });

    it('muestra «Anonimizado» sin el nombre real', async () => {
      crmApiMock.listExpedientes.mockResolvedValue(
        listWith([{ ...ROW, anonymizedAt: '2026-02-01T00:00:00.000Z' }]),
      );
      renderLanding();

      const table = await screen.findByRole('table', { name: 'Oportunidades' });
      expect((await within(table).findAllByText('Anonimizado')).length).toBeGreaterThan(0);
      expect(within(table).queryByText('Laura Prueba')).not.toBeInTheDocument();
    });

    it('sin address.list dice «Restringido por tu rol» y no «Sin municipio»', async () => {
      mockHasPermission.mockImplementation(
        (permission) => permission !== 'crm.subscribers.address.list',
      );
      renderLanding();

      const table = await screen.findByRole('table', { name: 'Oportunidades' });
      expect(await within(table).findByText('Restringido por tu rol')).toBeInTheDocument();
      expect(within(table).queryByText('Sin municipio')).not.toBeInTheDocument();
    });

    it('con address.list y sin municipio registrado dice «Sin municipio»', async () => {
      renderLanding();

      const table = await screen.findByRole('table', { name: 'Oportunidades' });
      expect(await within(table).findByText('Sin municipio')).toBeInTheDocument();
      expect(within(table).queryByText('Restringido por tu rol')).not.toBeInTheDocument();
    });

    it('las cabeceras «Oportunidad» y «Creada» ordenan y la API recibe el orden', async () => {
      renderLanding();
      const table = await screen.findByRole('table', { name: 'Oportunidades' });
      await within(table).findByRole('row', { name: /Laura Prueba/ });

      fireEvent.click(
        within(table).getByRole('button', { name: 'Ordenar por Oportunidad, ascendente' }),
      );
      const href = String(replaceMock.mock.calls.at(-1)?.[0]);
      expect(href).toContain('sortBy=fullName');
      expect(href).toContain('sortDir=asc');
    });

    it('con un orden en la dirección lo pide a la API; sin orden usa el de la API', async () => {
      searchParamsMock = new URLSearchParams({ sortBy: 'createdAt', sortDir: 'asc' });
      renderLanding();

      await waitFor(() =>
        expect(crmApiMock.listExpedientes).toHaveBeenCalledWith(
          expect.objectContaining({ sortBy: 'createdAt', sortOrder: 'asc' }),
        ),
      );
    });

    it('ignora un campo de orden que la API no acepta', async () => {
      searchParamsMock = new URLSearchParams({ sortBy: 'status', sortDir: 'asc' });
      renderLanding();

      await waitFor(() => expect(crmApiMock.listExpedientes).toHaveBeenCalled());
      expect(crmApiMock.listExpedientes.mock.calls[0]?.[0]).not.toHaveProperty('sortBy');
    });

    it('bajo md hay un «Ordenar por» con las mismas opciones y el orden por defecto marcado', async () => {
      renderLanding();
      await screen.findByRole('table', { name: 'Oportunidades' });

      const select = screen.getByRole('combobox', { name: 'Ordenar por' });
      expect(select).toHaveValue('createdAt:desc');
      fireEvent.change(select, { target: { value: 'fullName:asc' } });
      const href = String(replaceMock.mock.calls.at(-1)?.[0]);
      expect(href).toContain('sortBy=fullName');
    });

    it('la tarjeta lista origen, responsable, municipio y creada con rótulo solo para lector de pantalla', async () => {
      crmApiMock.listExpedientes.mockResolvedValue(
        listWith([
          ROW,
          { ...ROW, id: 'exp-10', fullName: 'Otra Persona', assignedTo: 'user-active' },
          { ...ROW, id: 'exp-11', fullName: 'Tercera Persona', assignedTo: 'user-ghost' },
        ]),
      );
      renderLanding();

      const list = await screen.findByRole('list', { name: 'Oportunidades' });
      const cards = await within(list).findAllByRole('article');
      expect(cards).toHaveLength(3);
      const terms = within(cards[0]!).getAllByRole('term');
      expect(terms.map((term) => term.textContent)).toEqual([
        'Origen',
        'Responsable',
        'Municipio',
        'Creada',
      ]);
      for (const term of terms) expect(term).toHaveClass('sr-only');
      expect(within(cards[0]!).getByText('Sin asignar')).toBeInTheDocument();
      await waitFor(() => expect(within(cards[1]!).getByText('Laura Activa')).toBeInTheDocument());
      // Un responsable que no se puede resolver se dice, no se inventa.
      expect(within(cards[2]!).getByText('No disponible')).toBeInTheDocument();
    });

    it('«Creada» usa la fecha corta «31 dic 2025» del día de la empresa, no el del instante UTC', async () => {
      renderLanding();
      const table = await screen.findByRole('table', { name: 'Oportunidades' });
      const row = await within(table).findByRole('row', { name: /Laura Prueba/ });
      // 2026-01-01T00:00Z es el 31 de diciembre a las 19:00 en Bogotá.
      expect(within(row).getByText('31 dic 2025')).toBeInTheDocument();
      expect(within(row).queryByText(/\d{2}\/\d{2}\/\d{4}/)).not.toBeInTheDocument();
    });

    it('«Creada» sin zona de la empresa dice «Fecha no disponible» y no usa la del navegador', async () => {
      setTestCompanyZoneUnavailable(true);
      try {
        renderLanding();
        const table = await screen.findByRole('table', { name: 'Oportunidades' });
        const row = await within(table).findByRole('row', { name: /Laura Prueba/ });
        expect(within(row).getByText('Fecha no disponible')).toBeInTheDocument();
        expect(within(row).queryByText(/\d{4}$/)).not.toBeInTheDocument();
      } finally {
        setTestCompanyZoneUnavailable(false);
      }
    });

    it('«Creada» mientras la zona carga no dice «Fecha no disponible» ni pinta fecha', async () => {
      setTestCompanyZoneLoading(true);
      try {
        renderLanding();
        const table = await screen.findByRole('table', { name: 'Oportunidades' });
        const row = await within(table).findByRole('row', { name: /Laura Prueba/ });
        expect(within(row).queryByText('Fecha no disponible')).not.toBeInTheDocument();
        expect(within(row).queryByText('31 dic 2025')).not.toBeInTheDocument();
      } finally {
        setTestCompanyZoneLoading(false);
      }
    });

    it('«Responsable» no aparece en la tabla', async () => {
      renderLanding();
      const table = await screen.findByRole('table', { name: 'Oportunidades' });
      expect(within(table).queryByText('Responsable')).not.toBeInTheDocument();
    });
  });

  describe('estados', () => {
    it('muestra el vacío de cada grupo sin acción en En instalación y Cerradas', async () => {
      searchParamsMock = new URLSearchParams({ view: 'converted' });
      const view = renderLanding();
      expect(await screen.findByText('No hay oportunidades en instalación')).toBeInTheDocument();
      expect(
        screen.getByText(
          'Aquí aparecen las que están listas para instalar o con la instalación agendada.',
        ),
      ).toBeInTheDocument();
      expect(screen.getAllByRole('button', { name: 'Nueva oportunidad' })).toHaveLength(1);

      searchParamsMock = new URLSearchParams({ view: 'archive' });
      view.rerender(<ExpedientesLandingClient />);
      expect(await screen.findByText('Aún no hay oportunidades cerradas')).toBeInTheDocument();
      expect(screen.getAllByRole('button', { name: 'Nueva oportunidad' })).toHaveLength(1);
    });

    it('el vacío de Abiertas ofrece el alta con manage y ese botón abre el diálogo', async () => {
      renderLanding();

      expect(await screen.findByText('No hay oportunidades abiertas')).toBeInTheDocument();
      expect(
        screen.getByText(
          'Cuando registres una, aparece aquí hasta que pase a instalación o se cierre.',
        ),
      ).toBeInTheDocument();
      const buttons = screen.getAllByRole('button', { name: 'Nueva oportunidad' });
      expect(buttons).toHaveLength(2);
      fireEvent.click(buttons[1]!);
      expect(await screen.findByRole('dialog', { name: 'Nueva oportunidad' })).toBeInTheDocument();
    });

    it('sin crm.expedientes.manage el vacío de Abiertas no ofrece el alta', async () => {
      mockHasPermission.mockImplementation((permission) => permission !== 'crm.expedientes.manage');
      renderLanding();

      expect(await screen.findByText('No hay oportunidades abiertas')).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Nueva oportunidad' })).not.toBeInTheDocument();
    });

    it('el vacío de Total dice «Aún no hay oportunidades» y ofrece el alta', async () => {
      searchParamsMock = new URLSearchParams({ view: 'all' });
      renderLanding();

      expect(await screen.findByText('Aún no hay oportunidades')).toBeInTheDocument();
      expect(
        screen.getByText('Registra la primera para iniciar el seguimiento comercial.'),
      ).toBeInTheDocument();
    });

    it('sin resultados con filtros ofrece «Limpiar filtros» y los quita', async () => {
      searchParamsMock = new URLSearchParams({ search: 'zzz' });
      renderLanding();

      expect(await screen.findByText('No se encontraron resultados')).toBeInTheDocument();
      expect(
        screen.getByText('Ajusta la búsqueda o limpia los filtros para ver otras oportunidades.'),
      ).toBeInTheDocument();
      fireEvent.click(screen.getAllByRole('button', { name: 'Limpiar filtros' })[0]!);
      const href = String(replaceMock.mock.calls.at(-1)?.[0]);
      expect(href).not.toContain('search=');
    });

    it('si falla la carga muestra un mensaje seguro con «Reintentar» y no el detalle técnico', async () => {
      crmApiMock.listExpedientes.mockRejectedValueOnce(new Error('detalle técnico no visible'));
      renderLanding();

      expect(await screen.findByText('No pudimos cargar las oportunidades')).toBeInTheDocument();
      expect(
        screen.getByText(
          'Revisa tu conexión e inténtalo de nuevo. Si el problema continúa, avisa a soporte.',
        ),
      ).toBeInTheDocument();
      expect(screen.queryByText('detalle técnico no visible')).not.toBeInTheDocument();

      crmApiMock.listExpedientes.mockResolvedValueOnce(listWith([ROW]));
      fireEvent.click(screen.getAllByRole('button', { name: 'Reintentar' }).at(-1)!);
      expect(await screen.findByRole('table', { name: 'Oportunidades' })).toBeInTheDocument();
      await waitFor(() =>
        expect(screen.queryByText('No pudimos cargar las oportunidades')).not.toBeInTheDocument(),
      );
    });

    it('un error al refrescar conserva las filas ya cargadas y avisa sobre la tabla (§9.5)', async () => {
      crmApiMock.listExpedientes.mockResolvedValueOnce(listWith([ROW]));
      const view = renderLanding();
      const table = await screen.findByRole('table', { name: 'Oportunidades' });
      await within(table).findByRole('row', { name: /Laura Prueba/ });

      crmApiMock.listExpedientes.mockRejectedValueOnce(new Error('detalle técnico'));
      searchParamsMock = new URLSearchParams({ search: 'laura' });
      view.rerender(<ExpedientesLandingClient />);

      const alert = await screen.findByText('No pudimos cargar las oportunidades');
      expect(alert).toBeInTheDocument();
      expect(
        within(screen.getByRole('table', { name: 'Oportunidades' })).getByRole('row', {
          name: /Laura Prueba/,
        }),
      ).toBeInTheDocument();
      expect(screen.queryByText('detalle técnico')).not.toBeInTheDocument();
      // El aviso va sobre la tabla.
      expect(
        alert.compareDocumentPosition(screen.getByRole('table', { name: 'Oportunidades' })) &
          Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy();
    });

    it('cambiar de página pide la siguiente con la vista, la etapa y el orden vigentes', async () => {
      searchParamsMock = new URLSearchParams({
        view: 'converted',
        status: 'INSTALACION_AGENDADA',
        sortBy: 'fullName',
        sortDir: 'asc',
      });
      crmApiMock.listExpedientes.mockResolvedValue({
        data: [ROW],
        total: 45,
        meta: {
          ...EMPTY_LIST_META,
          total: 45,
          totalPages: 3,
          page: 1,
          limit: PORTAL_DEFAULT_PAGE_SIZE,
        },
      });
      const view = renderLanding();

      fireEvent.click(await screen.findByRole('button', { name: 'Página siguiente' }));

      const href = String(pushMock.mock.calls.at(-1)?.[0]);
      expect(href).toContain('page=2');
      expect(href).toContain('view=converted');
      expect(href).toContain('status=INSTALACION_AGENDADA');
      expect(href).toContain('sortBy=fullName');
      view.rerender(<ExpedientesLandingClient />);
      await waitFor(() =>
        expect(crmApiMock.listExpedientes).toHaveBeenCalledWith(
          expect.objectContaining({
            page: 2,
            view: 'converted',
            status: 'INSTALACION_AGENDADA',
            sortBy: 'fullName',
            sortOrder: 'asc',
          }),
        ),
      );
    });

    it('al cargar anuncia «Cargando oportunidades…» y tabs y cifras sin número', async () => {
      let resolve: (value: unknown) => void = () => undefined;
      crmApiMock.listExpedientes.mockReturnValue(new Promise((done) => (resolve = done)));
      crmApiMock.getPipelineSummary.mockReturnValue(new Promise(() => undefined));
      renderLanding();

      expect(screen.getAllByText('Cargando oportunidades…').length).toBeGreaterThan(0);
      expect(screen.getByRole('tab', { name: 'Abiertas' })).toBeInTheDocument();
      resolve(listWith([]));
    });

    it('avisa si la página pedida ya no existe', async () => {
      searchParamsMock = new URLSearchParams({ page: '9' });
      crmApiMock.listExpedientes.mockResolvedValue({
        data: [],
        total: 3,
        meta: { ...EMPTY_LIST_META, total: 3, totalPages: 1, page: 9 },
      });
      renderLanding();

      expect(await screen.findByText('Página fuera de rango')).toBeInTheDocument();
      expect(
        screen.getByText('Esa página ya no existe. Mostrando la última página disponible.'),
      ).toBeInTheDocument();
    });
  });
});
