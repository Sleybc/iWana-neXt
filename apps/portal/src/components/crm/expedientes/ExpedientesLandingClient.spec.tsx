import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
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
      expect(await screen.findByRole('button', { name: /^Abiertas/ })).toHaveAttribute(
        'aria-pressed',
        'true',
      );
    });

    it('sin crm.expedientes.read ni manage lista sin pedir las cifras y sin ofrecer el alta', async () => {
      mockHasPermission.mockImplementation(() => false);
      render(<ExpedientesLandingClient />);

      await waitFor(() => expect(crmApiMock.listExpedientes).toHaveBeenCalled());
      expect(crmApiMock.getPipelineSummary).not.toHaveBeenCalled();
      expect(screen.queryByRole('button', { name: 'Nueva oportunidad' })).not.toBeInTheDocument();
      expect(screen.queryByRole('group', { name: 'Cifras de oportunidades' })).toBeNull();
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

    it('crea con asesor: guarda la atribución con el origen, avisa y vuelve a Abiertas con el orden por defecto', async () => {
      crmApiMock.createExpediente.mockResolvedValue({ id: 'expediente-created' });
      crmApiMock.createAttribution.mockResolvedValue({ data: {} });
      searchParamsMock = new URLSearchParams({
        view: 'archive',
        status: 'DESCARTADO',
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
        '«Cliente Demo SAS» quedó en «Nuevo», en Abiertas.',
      );
      await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
      // Abiertas y por «Creada» descendente: la URL queda limpia.
      const href = String(replaceMock.mock.calls.at(-1)?.[0]);
      expect(href).not.toMatch(/view=|status=|sortBy=|sortDir=/);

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

  describe('indicadores y reparto', () => {
    const group = () => screen.getByRole('group', { name: 'Cifras de oportunidades' });
    const cardButton = (label: string) =>
      within(group()).getByRole('button', { name: new RegExp(`^${label}`) });
    const waitForCards = () => waitFor(() => expect(cardButton('Total')).toBeInTheDocument());
    const figureOf = (card: HTMLElement) => card.querySelector('.text-kpi')?.textContent;
    const breakdown = (card: string) => screen.getByRole('group', { name: `Reparto de ${card}` });
    const chip = (card: string, part: string) =>
      within(breakdown(card)).getByRole('button', { name: new RegExp(`^${part},`) });
    const chipNames = (card: string) =>
      within(breakdown(card))
        .getAllByRole('button')
        .map((button) => button.getAttribute('aria-label'));
    const lastHref = () => String(replaceMock.mock.calls.at(-1)?.[0]);
    const lastRead = () => crmApiMock.listExpedientes.mock.calls.at(-1)?.[0];
    const CARDS = [
      {
        label: 'Abiertas',
        figure: '5',
        description: 'Sin instalar ni cerrar',
        chart: 'Reparto por etapa',
        parts: [
          ['Nuevo', 2],
          ['Precalificado', 1],
          ['Validando cobertura', 1],
          ['En cotización', 1],
        ],
        series: ['chart-1', 'chart-3', 'chart-1-alt', 'chart-4-strong'],
        view: null,
      },
      {
        label: 'En instalación',
        figure: '3',
        description: 'Listas o con fecha',
        chart: 'Reparto por etapa',
        parts: [
          ['Listas', 1],
          ['Agendadas', 2],
        ],
        series: ['chart-1', 'chart-3'],
        view: 'converted',
      },
      {
        label: 'Cerradas',
        figure: '4',
        description: 'Terminaron el proceso',
        chart: 'Reparto por resultado',
        parts: [
          ['Activo', 3],
          ['Descartado', 1],
        ],
        series: ['chart-1', 'chart-3'],
        view: 'archive',
      },
      {
        label: 'Total',
        figure: '12',
        description: 'Todas las etapas',
        chart: 'Reparto por grupo',
        parts: [
          ['Abiertas', 5],
          ['En instalación', 3],
          ['Cerradas', 4],
        ],
        series: ['chart-1', 'chart-3', 'chart-4-strong'],
        view: 'all',
      },
    ] as const;
    const partNames = (parts: ReadonlyArray<readonly [string, number]>) =>
      parts.map(
        ([name, value]) => `${name}, ${value} ${value === 1 ? 'oportunidad' : 'oportunidades'}`,
      );
    const FIGURES = CARDS.map(({ figure }) => figure);
    const figures = () => CARDS.map(({ label }) => figureOf(cardButton(label)));

    it('desde 1.000, cifras, chips y anuncio llevan separador de miles', async () => {
      crmApiMock.getPipelineSummary.mockResolvedValue({
        data: { NUEVO_POTENCIAL: 10348 },
        total: 10348,
      });
      crmApiMock.listExpedientes.mockResolvedValue(emptyListResponse(10348));
      renderLanding();
      await waitForCards();

      expect(figureOf(cardButton('Abiertas'))).toBe('10.348');
      const first = chip('Abiertas', 'Nuevo');
      expect(first).toHaveAccessibleName('Nuevo, 10.348 oportunidades');
      expect(first).toHaveTextContent('10.348');
      expect(await screen.findByText('10.348 oportunidades en Abiertas')).toBeInTheDocument();
    });

    it('muestra cuatro tarjetas que filtran, la de la vista actual pulsada, y ya no hay pestañas', async () => {
      renderLanding();
      await waitForCards();

      expect(within(group()).getAllByRole('button')).toHaveLength(4);
      for (const { label } of CARDS) {
        expect(cardButton(label)).toHaveAttribute(
          'aria-pressed',
          label === 'Abiertas' ? 'true' : 'false',
        );
      }
      // No navegan: ni enlaces ni flecha.
      expect(within(group()).queryByRole('link')).toBeNull();
      expect(screen.queryByRole('tablist')).toBeNull();
      expect(screen.queryByRole('tabpanel')).toBeNull();
      expect(screen.getByRole('region', { name: 'Oportunidades: Abiertas' })).toBeInTheDocument();
    });

    it('cada tarjeta da cifra, línea y franja sin leyenda cuyo reparto suma, y lo dice en su nombre', async () => {
      renderLanding();
      await waitForCards();

      for (const { label, figure, description, chart, parts, series } of CARDS) {
        const card = cardButton(label);
        expect(figureOf(card)).toBe(figure);
        expect(card).not.toHaveAttribute('aria-label');
        // El reparto solo va en el nombre de la franja: nada de leyenda dentro.
        expect(card.textContent).toBe(`${label}${figure}${description}`);
        expect(within(card).getByRole('img')).toHaveAccessibleName(
          `${chart}: ${parts.map(([name, value]) => `${name} ${value}`).join(', ')}`,
        );
        expect(parts.reduce((sum, [, value]) => sum + value, 0)).toBe(Number(figure));
        expect(
          Array.from(card.querySelectorAll('[data-series]')).map((segment) =>
            segment.getAttribute('data-series'),
          ),
        ).toEqual(series);
      }
    });

    it('cada tarjeta filtra su vista y queda marcada, con su fila de reparto; «Total» pide todas las etapas', async () => {
      const view = renderLanding();
      await waitForCards();

      for (const { label, view: param, parts, series } of [...CARDS.slice(1), CARDS[0]]) {
        fireEvent.click(cardButton(label));
        if (param) expect(lastHref()).toContain(`view=${param}`);
        else expect(lastHref()).not.toContain('view=');
        view.rerender(<ExpedientesLandingClient />);
        await waitFor(() =>
          expect(lastRead()).toEqual(expect.objectContaining({ view: param ?? 'open' })),
        );
        expect(lastRead()).not.toHaveProperty('status');
        for (const other of CARDS) {
          expect(cardButton(other.label)).toHaveAttribute(
            'aria-pressed',
            other.label === label ? 'true' : 'false',
          );
        }
        expect(chipNames(label)).toEqual(partNames(parts));
        expect(
          Array.from(breakdown(label).querySelectorAll('[data-series]')).map((dot) =>
            dot.getAttribute('data-series'),
          ),
        ).toEqual(series);
        expect(within(breakdown(label)).queryByRole('button', { pressed: true })).toBeNull();
      }
    });

    it('un tramo filtra por su etapa desde la página 1, nombra la lista y al repetirlo se quita', async () => {
      searchParamsMock = new URLSearchParams({ view: 'converted', page: '2' });
      const view = renderLanding();
      await waitForCards();

      fireEvent.click(chip('En instalación', 'Agendadas'));
      expect(lastHref()).toContain('view=converted');
      expect(lastHref()).toContain('status=INSTALACION_AGENDADA');
      expect(lastHref()).not.toContain('page=');
      view.rerender(<ExpedientesLandingClient />);

      expect(
        await screen.findByText('0 oportunidades en En instalación, Agendadas'),
      ).toBeInTheDocument();
      expect(lastRead()).toEqual(
        expect.objectContaining({
          view: 'converted',
          status: 'INSTALACION_AGENDADA',
          page: 1,
        }),
      );
      expect(chip('En instalación', 'Agendadas')).toHaveAttribute('aria-pressed', 'true');
      expect(chip('En instalación', 'Listas')).toHaveAttribute('aria-pressed', 'false');
      expect(cardButton('En instalación')).toHaveAttribute('aria-pressed', 'true');
      expect(
        screen.getByRole('region', { name: 'Oportunidades: En instalación, Agendadas' }),
      ).toBeInTheDocument();

      fireEvent.click(chip('En instalación', 'Agendadas'));
      expect(lastHref()).not.toContain('status=');
      view.rerender(<ExpedientesLandingClient />);
      await waitFor(() => expect(lastRead()).not.toHaveProperty('status'));
    });

    it.each(['En instalación', 'Abiertas'])(
      'pulsar la tarjeta %s quita la etapa; la elegida no deja de estarlo',
      async (label) => {
        searchParamsMock = new URLSearchParams({
          view: 'converted',
          status: 'INSTALACION_AGENDADA',
        });
        renderLanding();
        await waitForCards();

        fireEvent.click(cardButton(label));
        expect(lastHref()).not.toContain('status=');
        if (label === 'En instalación') expect(lastHref()).toContain('view=converted');
      },
    );

    it.each([
      [
        { view: 'archive', status: 'DESCARTADO' },
        'Cerradas',
        'Descartado',
        { view: 'archive', status: 'DESCARTADO' },
      ],
      [
        { status: 'EN_COTIZACION' },
        'Abiertas',
        'En cotización',
        { view: 'open', status: 'EN_COTIZACION' },
      ],
    ])('el enlace directo %o filtra y marca su tramo', async (params, card, part, read) => {
      searchParamsMock = new URLSearchParams(params);
      renderLanding();
      await waitForCards();

      expect(lastRead()).toEqual(expect.objectContaining(read));
      expect(chip(card, part)).toHaveAttribute('aria-pressed', 'true');
      expect(
        screen.getByRole('region', { name: `Oportunidades: ${card}, ${part}` }),
      ).toBeInTheDocument();
    });

    it.each([
      [{ view: 'open', status: 'CLIENTE_ACTIVO' }, 'Abiertas'],
      [{ status: 'ETAPA_RARA' }, 'Abiertas'],
      [{ view: 'all', status: 'DESCARTADO' }, 'Total'],
    ])('el enlace %o no filtra por una etapa que la vista no ofrece', async (params, card) => {
      searchParamsMock = new URLSearchParams(params);
      renderLanding();
      await waitForCards();

      expect(lastRead()).not.toHaveProperty('status');
      expect(within(breakdown(card)).queryByRole('button', { pressed: true })).toBeNull();
      expect(screen.getByRole('region', { name: `Oportunidades: ${card}` })).toBeInTheDocument();
    });

    it('en «Total» cada tramo elige la tarjeta de su grupo y le pasa el foco', async () => {
      searchParamsMock = new URLSearchParams({ view: 'all' });
      const view = renderLanding();
      await waitForCards();

      fireEvent.click(chip('Total', 'Cerradas'));
      expect(lastHref()).toContain('view=archive');
      expect(lastHref()).not.toContain('status=');
      expect(cardButton('Cerradas')).toHaveFocus();
      view.rerender(<ExpedientesLandingClient />);
      await waitFor(() => expect(cardButton('Cerradas')).toHaveAttribute('aria-pressed', 'true'));
      expect(chipNames('Cerradas')).toEqual(partNames(CARDS[2].parts));
    });

    it('con una etapa sin resultados lo dice con su nombre y no ofrece el alta', async () => {
      searchParamsMock = new URLSearchParams({ status: 'NUEVO_POTENCIAL' });
      renderLanding();

      expect(await screen.findByText('No hay oportunidades en «Nuevo»')).toBeInTheDocument();
      const list = screen.getByRole('region', { name: 'Oportunidades: Abiertas, Nuevo' });
      expect(list).toHaveTextContent('Pulsa «Abiertas» para ver todas sus oportunidades.');
      expect(within(list).queryByRole('button', { name: 'Nueva oportunidad' })).toBeNull();
    });

    it('con las cifras en cero sigue filtrando y el reparto queda en 0', async () => {
      crmApiMock.getPipelineSummary.mockResolvedValue({ data: {}, total: 0 });
      renderLanding();
      await waitForCards();

      expect(figures()).toEqual(['0', '0', '0', '0']);
      for (const { label } of CARDS) {
        expect(cardButton(label).querySelector('[data-series]')).toBeNull();
        expect(within(cardButton(label)).getByRole('img').className).toContain(
          'bg-iwana-neutral-300',
        );
      }
      expect(chipNames('Abiertas')).toEqual(
        partNames(CARDS[0].parts.map(([name]) => [name, 0] as const)),
      );
      fireEvent.click(cardButton('Cerradas'));
      expect(lastHref()).toContain('view=archive');
    });

    it('cargando muestra cuatro esqueletos del alto final y la fila sin botones', () => {
      crmApiMock.getPipelineSummary.mockReturnValue(new Promise(() => {}));
      crmApiMock.listExpedientes.mockReturnValue(new Promise(() => {}));
      renderLanding();

      const skeletons = group().querySelectorAll('article[aria-busy="true"]');
      expect(skeletons).toHaveLength(4);
      skeletons.forEach((skeleton) => expect(skeleton).toHaveClass('min-h-30.5'));
      expect(within(group()).queryByRole('button')).toBeNull();
      expect(screen.queryByRole('group', { name: /^Reparto de/ })).toBeNull();
    });

    it.each([
      { caso: 'con datos', data: SUMMARY, expected: FIGURES },
      {
        caso: 'todo en cero',
        data: Object.fromEntries(Object.keys(SUMMARY).map((key) => [key, 0])),
        expected: ['0', '0', '0', '0'],
      },
    ])(
      'sin resumen se sigue filtrando y el único reintento recupera las cifras ($caso)',
      async ({ data, expected }) => {
        crmApiMock.getPipelineSummary.mockRejectedValue(new Error('Sin conexión'));
        const view = renderLanding();

        expect(await screen.findByText('No se pudieron cargar las cifras')).toBeInTheDocument();
        expect(within(group()).getAllByText('Sin dato')).toHaveLength(4);
        expect(within(group()).getAllByText('No se pudo cargar')).toHaveLength(4);
        expect(within(group()).queryByRole('img')).toBeNull();
        expect(screen.queryByRole('group', { name: /^Reparto de/ })).toBeNull();
        expect(screen.getAllByRole('button', { name: /Reintentar|Volver a cargar/ })).toHaveLength(
          1,
        );

        fireEvent.click(cardButton('Cerradas'));
        expect(lastHref()).toContain('view=archive');
        view.rerender(<ExpedientesLandingClient />);
        await waitFor(() =>
          expect(lastRead()).toEqual(expect.objectContaining({ view: 'archive' })),
        );
        expect(cardButton('Cerradas')).toHaveAttribute('aria-pressed', 'true');
        // El fallo se anuncia con el resultado, en la región viva de la lista (WCAG 4.1.3).
        await screen.findByText('0 oportunidades en Cerradas. No se pudieron cargar las cifras');

        crmApiMock.getPipelineSummary.mockResolvedValue({ data, total: 11 });
        const retry = screen.getByRole('button', { name: 'Volver a cargar' });
        retry.focus();
        fireEvent.click(retry);

        await waitFor(() => expect(figures()).toEqual(expected));
        expect(screen.queryByText('No se pudieron cargar las cifras')).toBeNull();
        expect(within(group()).queryByText('No se pudo cargar')).toBeNull();
        expect(cardButton('Cerradas')).toHaveFocus();
        expect(breakdown('Cerradas')).toBeInTheDocument();
      },
    );

    it('si el reintento vuelve a fallar, el aviso sigue y el foco queda en su botón', async () => {
      crmApiMock.getPipelineSummary.mockRejectedValue(new Error('caído'));
      renderLanding();

      const retry = await screen.findByRole('button', { name: 'Volver a cargar' });
      retry.focus();
      fireEvent.click(retry);

      await waitFor(() => expect(crmApiMock.getPipelineSummary).toHaveBeenCalledTimes(2));
      await waitFor(() => expect(retry).not.toHaveAttribute('aria-busy'));
      expect(retry).toHaveFocus();
      expect(screen.getByText('No se pudieron cargar las cifras')).toBeInTheDocument();
    });

    it('si el resumen y el listado fallan, solo reintenta el aviso del listado', async () => {
      crmApiMock.getPipelineSummary.mockRejectedValue(new Error('caído'));
      crmApiMock.listExpedientes.mockRejectedValue(new Error('caído'));
      renderLanding();

      expect(await screen.findByText('No pudimos cargar las oportunidades')).toBeInTheDocument();
      expect(screen.getByText('No se pudieron cargar las cifras')).toBeInTheDocument();
      expect(screen.getAllByRole('button', { name: /Reintentar|Volver a cargar/ })).toHaveLength(1);
    });

    it('si una relectura del resumen falla, conserva las cifras ya cargadas', async () => {
      const view = renderLanding();
      await waitForCards();
      let rejectSummary!: (reason: Error) => void;
      crmApiMock.getPipelineSummary.mockReturnValue(
        new Promise((_, reject) => {
          rejectSummary = reject;
        }),
      );

      fireEvent.click(cardButton('Cerradas'));
      view.rerender(<ExpedientesLandingClient />);
      expect(await screen.findByText('Actualizando…')).toBeInTheDocument();
      await act(async () => rejectSummary(new Error('caído')));
      // El anuncio del listado solo sale cuando la relectura completa terminó, rechazo incluido.
      expect(
        await screen.findByText(
          '0 oportunidades en Cerradas. No se pudieron actualizar las cifras',
        ),
      ).toHaveAttribute('aria-live', 'polite');

      expect(screen.queryByText('No se pudieron cargar las cifras')).toBeNull();
      expect(screen.getByText('No se pudieron actualizar las cifras')).toBeInTheDocument();
      expect(screen.getAllByRole('button', { name: 'Volver a cargar' })).toHaveLength(1);
      expect(figures()).toEqual(FIGURES);
      expect(chipNames('Cerradas')).toEqual(partNames(CARDS[2].parts));
      expect(crmApiMock.getPipelineSummary).toHaveBeenCalledTimes(2);

      // El reintento que vuelve a fallar deja aviso y foco; el que acierta, pasa a la tarjeta.
      const retry = screen.getByRole('button', { name: 'Volver a cargar' });
      crmApiMock.getPipelineSummary.mockRejectedValue(new Error('caído'));
      retry.focus();
      fireEvent.click(retry);
      await waitFor(() => expect(crmApiMock.getPipelineSummary).toHaveBeenCalledTimes(3));
      await waitFor(() => expect(retry).not.toHaveAttribute('aria-busy'));
      expect(retry).toHaveFocus();

      crmApiMock.getPipelineSummary.mockResolvedValue({ data: SUMMARY, total: 11 });
      fireEvent.click(retry);
      await waitFor(() =>
        expect(screen.queryByText('No se pudieron actualizar las cifras')).toBeNull(),
      );
      expect(screen.getByText('0 oportunidades en Cerradas')).toBeInTheDocument();
      expect(cardButton('Cerradas')).toHaveFocus();
    });

    it('si fallan la relectura del resumen y el listado, solo reintenta el aviso del listado', async () => {
      const view = renderLanding();
      await waitForCards();
      crmApiMock.getPipelineSummary.mockRejectedValue(new Error('caído'));
      crmApiMock.listExpedientes.mockRejectedValue(new Error('caído'));

      fireEvent.click(cardButton('Cerradas'));
      view.rerender(<ExpedientesLandingClient />);

      expect(await screen.findByText('No pudimos cargar las oportunidades')).toBeInTheDocument();
      expect(screen.getByText('No se pudieron actualizar las cifras')).toBeInTheDocument();
      expect(screen.getAllByRole('button', { name: /Reintentar|Volver a cargar/ })).toHaveLength(1);
      expect(figures()).toEqual(FIGURES);
    });

    it.each(['responde', 'falla'])(
      'una lectura atrasada que %s no pisa a la más nueva al cambiar de etapa',
      async (outcome) => {
        const view = renderLanding();
        await waitForCards();
        const reads: Array<{
          resolve: (value: unknown) => void;
          reject: (reason: Error) => void;
        }> = [];
        crmApiMock.listExpedientes.mockImplementation(
          () => new Promise((resolve, reject) => reads.push({ resolve, reject })),
        );

        fireEvent.click(chip('Abiertas', 'Nuevo'));
        view.rerender(<ExpedientesLandingClient />);
        fireEvent.click(chip('Abiertas', 'Precalificado'));
        view.rerender(<ExpedientesLandingClient />);
        await waitFor(() => expect(reads).toHaveLength(2));
        const [older, newer] = reads as [(typeof reads)[number], (typeof reads)[number]];

        await act(async () => newer.resolve(listWith([{ ...ROW, fullName: 'Lectura Nueva' }])));
        await act(async () => {
          if (outcome === 'falla') older.reject(new Error('tarde'));
          else older.resolve(listWith([{ ...ROW, id: 'exp-old', fullName: 'Lectura Atrasada' }]));
        });

        expect(screen.getAllByText('Lectura Nueva').length).toBeGreaterThan(0);
        expect(screen.queryByText('Lectura Atrasada')).toBeNull();
        expect(screen.queryByText('No pudimos cargar las oportunidades')).toBeNull();
      },
    );

    it.each(['sin permiso de lectura', 'sin resumen'])(
      '%s, la etapa del enlace se ve y se quita, y el foco queda en su grupo',
      async (caso) => {
        const noRead = caso === 'sin permiso de lectura';
        if (noRead) {
          mockHasPermission.mockImplementation((p) => p !== 'crm.expedientes.read');
        } else {
          crmApiMock.getPipelineSummary.mockRejectedValue(new Error('caído'));
        }
        searchParamsMock = new URLSearchParams({
          view: 'converted',
          status: 'INSTALACION_AGENDADA',
          page: '3',
        });
        const view = renderLanding();
        const remove = await screen.findByRole('button', { name: 'Quitar filtro: Agendadas' });
        if (!noRead) {
          expect(remove.closest('div')).toHaveTextContent('No se pudieron cargar las cifras');
        }

        remove.focus();
        fireEvent.click(remove);

        expect(lastHref()).toContain('view=converted');
        expect(lastHref()).not.toMatch(/status=|page=3/);
        const active = noRead
          ? within(screen.getByRole('group', { name: 'Grupos de oportunidades' })).getByRole(
              'button',
              { name: 'En instalación' },
            )
          : cardButton('En instalación');
        expect(active).toHaveFocus();
        view.rerender(<ExpedientesLandingClient />);
        await waitFor(() => expect(lastRead()).not.toHaveProperty('status'));
        expect(lastRead()).toEqual(expect.objectContaining({ view: 'converted', page: 1 }));
        expect(screen.queryByRole('button', { name: /^Quitar filtro/ })).toBeNull();
        expect(active).toHaveFocus();
      },
    );

    it('con la fila de reparto la etapa se quita en su tramo, sin chip aparte', async () => {
      searchParamsMock = new URLSearchParams({ status: 'NUEVO_POTENCIAL' });
      renderLanding();
      await waitForCards();

      expect(chip('Abiertas', 'Nuevo')).toHaveAttribute('aria-pressed', 'true');
      expect(screen.queryByRole('button', { name: /^Quitar filtro/ })).toBeNull();
    });

    it('en «Total» la columna Etapa dice el grupo de cada oportunidad', async () => {
      searchParamsMock = new URLSearchParams({ view: 'all' });
      crmApiMock.listExpedientes.mockResolvedValue(
        listWith([
          ROW,
          { ...ROW, id: 'exp-10', fullName: 'Otra Persona', status: 'CLIENTE_ACTIVO' },
        ]),
      );
      renderLanding();

      const table = await screen.findByRole('table', { name: 'Oportunidades: Total' });
      const first = await within(table).findByRole('row', { name: /Laura Prueba/ });
      expect(within(first).getByText('Abiertas')).toBeInTheDocument();
      const second = within(table).getByRole('row', { name: /Otra Persona/ });
      expect(within(second).getByText('Cerradas')).toBeInTheDocument();
    });

    it('con view=all pide todas las etapas, nombra la lista «Total» y marca su tarjeta', async () => {
      searchParamsMock = new URLSearchParams({ view: 'all' });
      crmApiMock.listExpedientes.mockResolvedValue(listWith([ROW]));
      renderLanding();

      await waitFor(() =>
        expect(crmApiMock.listExpedientes).toHaveBeenCalledWith(
          expect.objectContaining({ view: 'all' }),
        ),
      );
      await waitForCards();
      expect(cardButton('Total')).toHaveAttribute('aria-pressed', 'true');
      expect(screen.getByRole('region', { name: 'Oportunidades: Total' })).toBeInTheDocument();
      expect(await screen.findByText('1 oportunidad en Total')).toBeInTheDocument();
    });

    it('sin crm.expedientes.read no hay cifras: una fila de grupos sin conteos, siempre con uno pulsado', async () => {
      mockHasPermission.mockImplementation((permission) => permission !== 'crm.expedientes.read');
      const view = renderLanding();

      await waitFor(() => expect(crmApiMock.listExpedientes).toHaveBeenCalled());
      expect(crmApiMock.getPipelineSummary).not.toHaveBeenCalled();
      expect(screen.queryByRole('group', { name: 'Cifras de oportunidades' })).toBeNull();
      expect(screen.queryByText(/No se pudieron cargar las cifras/)).toBeNull();
      const groups = screen.getByRole('group', { name: 'Grupos de oportunidades' });
      const buttons = within(groups).getAllByRole('button');
      expect(buttons.map((button) => button.textContent)).toEqual(CARDS.map(({ label }) => label));
      expect(within(groups).getByRole('button', { pressed: true })).toHaveTextContent('Abiertas');

      fireEvent.click(within(groups).getByRole('button', { name: 'Total' }));
      expect(lastHref()).toContain('view=all');
      view.rerender(<ExpedientesLandingClient />);
      await waitFor(() => expect(lastRead()).toEqual(expect.objectContaining({ view: 'all' })));
      expect(within(groups).getByRole('button', { pressed: true })).toHaveTextContent('Total');
    });

    it('si el listado falla, las tarjetas y su reparto siguen visibles', async () => {
      crmApiMock.listExpedientes.mockRejectedValue(new Error('caído'));
      renderLanding();

      expect(await screen.findByText('No pudimos cargar las oportunidades')).toBeInTheDocument();
      await waitForCards();
      expect(figures()).toEqual(FIGURES);
      expect(breakdown('Abiertas')).toBeInTheDocument();
    });
  });

  describe('barra del listado', () => {
    it('abre en Abiertas y no pide «all»', async () => {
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
    });

    it('ignora los filtros antiguos de la dirección y ya no pinta la barra', async () => {
      searchParamsMock = new URLSearchParams('search=ana&documentNumber=900123456&allViews=1');
      renderLanding();

      await waitFor(() => expect(crmApiMock.listExpedientes).toHaveBeenCalled());
      for (const [filters] of crmApiMock.listExpedientes.mock.calls) {
        expect(filters).toEqual({ view: 'open', page: 1, limit: PORTAL_DEFAULT_PAGE_SIZE });
      }
      expect(screen.queryByRole('searchbox')).not.toBeInTheDocument();
      expect(
        screen.queryByRole('button', { name: /^(Etapa|Más filtros)/ }),
      ).not.toBeInTheDocument();
      expect(screen.queryByRole('group', { name: 'Filtros activos' })).not.toBeInTheDocument();
      // «Ordenar por» sigue, solo bajo `md`.
      expect(
        screen.getByRole('combobox', { name: 'Ordenar por' }).closest('.md\\:hidden'),
      ).not.toBeNull();
    });

    it('anuncia el resultado con el grupo', async () => {
      crmApiMock.listExpedientes.mockResolvedValue(listWith([ROW]));
      renderLanding();

      await waitFor(() =>
        expect(screen.getByText('1 oportunidad en Abiertas')).toBeInTheDocument(),
      );
    });
  });

  describe('tabla y tarjetas', () => {
    beforeEach(() => {
      crmApiMock.listExpedientes.mockResolvedValue(listWith([ROW]));
    });

    it('usa los encabezados y la etapa con nombre, tipo de cliente y origen', async () => {
      renderLanding();

      const table = await screen.findByRole('table', { name: 'Oportunidades: Abiertas' });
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

      const table = await screen.findByRole('table', { name: 'Oportunidades: Abiertas' });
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

      const table = await screen.findByRole('table', { name: 'Oportunidades: Abiertas' });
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

      const table = await screen.findByRole('table', { name: 'Oportunidades: Abiertas' });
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

      const table = await screen.findByRole('table', { name: 'Oportunidades: Abiertas' });
      expect((await within(table).findAllByText('Anonimizado')).length).toBeGreaterThan(0);
      expect(within(table).queryByText('Laura Prueba')).not.toBeInTheDocument();
    });

    it('sin address.list dice «Restringido por tu rol» y no «Sin municipio»', async () => {
      mockHasPermission.mockImplementation(
        (permission) => permission !== 'crm.subscribers.address.list',
      );
      renderLanding();

      const table = await screen.findByRole('table', { name: 'Oportunidades: Abiertas' });
      expect(await within(table).findByText('Restringido por tu rol')).toBeInTheDocument();
      expect(within(table).queryByText('Sin municipio')).not.toBeInTheDocument();
    });

    it('con address.list y sin municipio registrado dice «Sin municipio»', async () => {
      renderLanding();

      const table = await screen.findByRole('table', { name: 'Oportunidades: Abiertas' });
      expect(await within(table).findByText('Sin municipio')).toBeInTheDocument();
      expect(within(table).queryByText('Restringido por tu rol')).not.toBeInTheDocument();
    });

    it('las cabeceras «Oportunidad» y «Creada» ordenan y la API recibe el orden', async () => {
      renderLanding();
      const table = await screen.findByRole('table', { name: 'Oportunidades: Abiertas' });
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
      await screen.findByRole('table', { name: 'Oportunidades: Abiertas' });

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

      const list = await screen.findByRole('list', { name: 'Oportunidades: Abiertas' });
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
      const table = await screen.findByRole('table', { name: 'Oportunidades: Abiertas' });
      const row = await within(table).findByRole('row', { name: /Laura Prueba/ });
      // 2026-01-01T00:00Z es el 31 de diciembre a las 19:00 en Bogotá.
      expect(within(row).getByText('31 dic 2025')).toBeInTheDocument();
      expect(within(row).queryByText(/\d{2}\/\d{2}\/\d{4}/)).not.toBeInTheDocument();
    });

    it('«Creada» sin zona de la empresa dice «Fecha no disponible» y no usa la del navegador', async () => {
      setTestCompanyZoneUnavailable(true);
      try {
        renderLanding();
        const table = await screen.findByRole('table', { name: 'Oportunidades: Abiertas' });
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
        const table = await screen.findByRole('table', { name: 'Oportunidades: Abiertas' });
        const row = await within(table).findByRole('row', { name: /Laura Prueba/ });
        expect(within(row).queryByText('Fecha no disponible')).not.toBeInTheDocument();
        expect(within(row).queryByText('31 dic 2025')).not.toBeInTheDocument();
      } finally {
        setTestCompanyZoneLoading(false);
      }
    });

    it('«Responsable» no aparece en la tabla', async () => {
      renderLanding();
      const table = await screen.findByRole('table', { name: 'Oportunidades: Abiertas' });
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
      expect(
        await screen.findByRole('table', { name: 'Oportunidades: Abiertas' }),
      ).toBeInTheDocument();
      await waitFor(() =>
        expect(screen.queryByText('No pudimos cargar las oportunidades')).not.toBeInTheDocument(),
      );
    });

    it('un error al refrescar conserva las filas ya cargadas y avisa sobre la tabla (§9.5)', async () => {
      crmApiMock.listExpedientes.mockResolvedValueOnce(listWith([ROW]));
      const view = renderLanding();
      const table = await screen.findByRole('table', { name: 'Oportunidades: Abiertas' });
      await within(table).findByRole('row', { name: /Laura Prueba/ });

      crmApiMock.listExpedientes.mockRejectedValueOnce(new Error('detalle técnico'));
      searchParamsMock = new URLSearchParams({ sortBy: 'fullName', sortDir: 'asc' });
      view.rerender(<ExpedientesLandingClient />);

      const alert = await screen.findByText('No pudimos cargar las oportunidades');
      expect(alert).toBeInTheDocument();
      expect(
        within(screen.getByRole('table', { name: 'Oportunidades: Abiertas' })).getByRole('row', {
          name: /Laura Prueba/,
        }),
      ).toBeInTheDocument();
      expect(screen.queryByText('detalle técnico')).not.toBeInTheDocument();
      // El aviso va sobre la tabla.
      expect(
        alert.compareDocumentPosition(
          screen.getByRole('table', { name: 'Oportunidades: Abiertas' }),
        ) & Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy();
    });

    it('cambiar de página pide la siguiente con la vista y el orden vigentes', async () => {
      searchParamsMock = new URLSearchParams({
        view: 'converted',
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
      expect(href).toContain('sortBy=fullName');
      view.rerender(<ExpedientesLandingClient />);
      await waitFor(() =>
        expect(crmApiMock.listExpedientes).toHaveBeenCalledWith(
          expect.objectContaining({
            page: 2,
            view: 'converted',
            sortBy: 'fullName',
            sortOrder: 'asc',
          }),
        ),
      );
    });

    it('al cargar anuncia «Cargando oportunidades…», sin cifras ni reparto', async () => {
      let resolve: (value: unknown) => void = () => undefined;
      crmApiMock.listExpedientes.mockReturnValue(new Promise((done) => (resolve = done)));
      crmApiMock.getPipelineSummary.mockReturnValue(new Promise(() => undefined));
      renderLanding();

      expect(screen.getAllByText('Cargando oportunidades…').length).toBeGreaterThan(0);
      expect(screen.queryByRole('button', { name: /^Abiertas/ })).toBeNull();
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
