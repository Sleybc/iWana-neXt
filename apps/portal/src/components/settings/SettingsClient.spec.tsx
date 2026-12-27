import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { AccessPermissionKey as P, SettingsPriorityKey } from '@iwana/shared';
import { clearSettingsCache } from './settings-cache';
import { SettingsClient } from './SettingsClient';

const useAuthMock = jest.fn();
const usePermissionsMock = jest.fn();

jest.mock('next/link', () => ({
  __esModule: true,
  default: ({ href, children, ...props }: React.AnchorHTMLAttributes<HTMLAnchorElement>) => (
    <a href={typeof href === 'string' ? href : '#'} {...props}>
      {children}
    </a>
  ),
}));
jest.mock('@/components/auth/AuthProvider', () => ({ useAuth: () => useAuthMock() }));
jest.mock('@/components/access-control/permissions-context', () => ({
  usePermissions: () => usePermissionsMock(),
}));
jest.mock('@/lib/api-client', () => ({
  accessControlApi: { listProfiles: jest.fn() },
  assuranceApi: { slaPolicies: { list: jest.fn() } },
  billingApi: { getPolicy: jest.fn() },
  commercialApi: { listTaxDefinitions: jest.fn() },
  configurationApi: { settingsPriority: { get: jest.fn() } },
  organizationApi: { list: jest.fn(), getCompanyHours: jest.fn() },
  subscriberTagsApi: { list: jest.fn() },
  tasksApi: { executionOrderTemplates: { inUse: jest.fn() } },
  tenantSelfApi: { getProfile: jest.fn(), getSettings: jest.fn() },
}));

const api = jest.requireMock('@/lib/api-client');
const sources: jest.Mock[] = [
  api.tenantSelfApi.getProfile,
  api.tenantSelfApi.getSettings,
  api.organizationApi.list,
  api.organizationApi.getCompanyHours,
  api.accessControlApi.listProfiles,
  api.subscriberTagsApi.list,
  api.assuranceApi.slaPolicies.list,
  api.tasksApi.executionOrderTemplates.inUse,
  api.billingApi.getPolicy,
  api.commercialApi.listTaxDefinitions,
  api.configurationApi.settingsPriority.get,
];
const calls = () => sources.reduce((total, source) => total + source.mock.calls.length, 0);

const EVERY_KEY = Object.values(P);
const retry = jest.fn();

function grant(keys: P[], status: 'loading' | 'ready' | 'degraded' = 'ready') {
  const effectivePermissions = new Set(keys);
  usePermissionsMock.mockReturnValue({
    status,
    effectivePermissions,
    hasPermission: (key: P) => effectivePermissions.has(key),
    retry,
  });
}

const signIn = (id: string, tenantId = 'empresa-1') =>
  useAuthMock.mockReturnValue({ user: { id, tenantId }, isLoading: false });

const pendingItems = [
  {
    key: SettingsPriorityKey.MFA_POLICY_DISABLED,
    level: 'HIGH',
    sectionKey: 'access',
    targetPath: '/dashboard/settings/access#politicas-de-autenticacion',
  },
  {
    key: SettingsPriorityKey.COMPANY_HOURS_NOT_CONFIGURED,
    level: 'MEDIUM',
    sectionKey: 'calendar',
    targetPath: '/dashboard/settings/calendar#horario-base',
  },
  {
    key: SettingsPriorityKey.BRANDING_NOT_CUSTOMIZED,
    level: 'LOW',
    sectionKey: 'branding',
    targetPath: '/dashboard/settings/branding',
  },
];

const row = (name: string) => screen.getByRole('link', { name: new RegExp(`^${name}`) });
const pendingPanel = () => screen.queryByRole('region', { name: 'Por resolver' });

describe('SettingsClient (inicio de Configuración)', () => {
  beforeEach(() => {
    jest.resetAllMocks();
    clearSettingsCache();
    signIn('persona-1');
    grant(EVERY_KEY);
    api.tenantSelfApi.getProfile.mockResolvedValue({
      name: 'Empresa de prueba',
      logoLightUrl: null,
      logoDarkUrl: null,
    });
    api.tenantSelfApi.getSettings.mockResolvedValue({ features: { mfa_required_all: false } });
    api.assuranceApi.slaPolicies.list.mockResolvedValue([{}]);
    api.tasksApi.executionOrderTemplates.inUse.mockResolvedValue({
      data: [{ current: {} }, { current: null }, { current: null }],
    });
    api.organizationApi.list.mockResolvedValue({
      data: [{ isActive: true }, { isActive: true }],
      meta: { total: 2 },
    });
    api.organizationApi.getCompanyHours.mockResolvedValue([]);
    api.accessControlApi.listProfiles.mockResolvedValue([{}, {}, {}]);
    api.subscriberTagsApi.list.mockResolvedValue([{}]);
    api.billingApi.getPolicy.mockResolvedValue({
      periodTiming: 'ANTICIPADO',
      paymentTermDays: 10,
    });
    api.commercialApi.listTaxDefinitions.mockResolvedValue({ data: [{}], meta: { total: 3 } });
    api.configurationApi.settingsPriority.get.mockResolvedValue({
      state: 'ACTION_REQUIRED',
      item: pendingItems[0],
      items: pendingItems,
      evaluation: 'COMPLETE',
      unknownSources: [],
    });
  });

  it('pinta el índice por área con el valor actual y pide cada fuente una vez', async () => {
    render(<SettingsClient />);

    await waitFor(() => expect(row('Impuestos')).toHaveTextContent('3 impuestos'));
    expect(screen.getByRole('heading', { level: 1, name: 'Configuración' })).toBeInTheDocument();
    expect(row('Datos de la empresa')).toHaveTextContent('Empresa de prueba');
    expect(row('Sedes')).toHaveTextContent('2 activas');
    expect(row('Horarios y calendario')).toHaveTextContent('Pendiente: Sin horario definido');
    expect(row('Marca')).toHaveTextContent('Pendiente: Sin logo propio');
    expect(row('Perfiles de acceso')).toHaveTextContent('3 perfiles');
    expect(row('Verificación en dos pasos')).toHaveTextContent('Pendiente: Opcional');
    expect(row('Etiquetas de suscriptor')).toHaveTextContent('1 etiqueta');
    expect(row('Política de facturación')).toHaveTextContent('Anticipada · 10 días para pagar');
    expect(row('Usuarios')).toHaveTextContent('Personas con acceso al portal');
    expect(row('Tiempos de atención')).toHaveTextContent('1 regla');
    expect(row('Plantillas de órdenes de trabajo')).toHaveTextContent(
      '1 de 3 trabajos con plantilla',
    );
    expect(calls()).toBe(11);
  });

  it('CA-4: muestra todos los pendientes, con su copy y su destino, sin cantidades', async () => {
    render(<SettingsClient />);

    const panel = await screen.findByRole('region', { name: 'Por resolver' });
    expect(within(panel).getAllByRole('listitem')).toHaveLength(3);
    expect(within(panel).getByRole('link', { name: 'Configurar verificación' })).toHaveAttribute(
      'href',
      pendingItems[0]!.targetPath,
    );
    expect(within(panel).getByText('Define el horario de la empresa')).toBeInTheDocument();
    expect(within(panel).getByRole('link', { name: 'Revisar marca' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Empresa 2 pendientes' })).toHaveAttribute(
      'aria-expanded',
      'true',
    );
    expect(screen.getByRole('button', { name: 'Red' })).toHaveAttribute('aria-expanded', 'false');
  });

  it('CA-1: sin el permiso de la fila no se pinta ni se pide su fuente', async () => {
    grant([P.SETTINGS_READ, P.TAXATION_READ, P.PRIVACY_READ]);

    render(<SettingsClient />);

    await waitFor(() => expect(row('Impuestos')).toHaveTextContent('3 impuestos'));
    expect(screen.getAllByRole('link').map((link) => link.getAttribute('href'))).toEqual([
      '/dashboard/settings/rules',
      '/dashboard/settings/rules?tab=tax-rules-app',
      '/dashboard/privacy',
      '/dashboard/settings/retention',
    ]);
    expect(screen.queryByRole('heading', { name: /Empresa/ })).not.toBeInTheDocument();
    expect(screen.queryByText(/Acceso restringido/)).not.toBeInTheDocument();
    expect(calls()).toBe(1);
  });

  it('sin settings.priority.read no pide ni pinta los pendientes', async () => {
    grant(EVERY_KEY.filter((key) => key !== P.SETTINGS_PRIORITY_READ));

    render(<SettingsClient />);

    await waitFor(() => expect(row('Impuestos')).toHaveTextContent('3 impuestos'));
    expect(api.configurationApi.settingsPriority.get).not.toHaveBeenCalled();
    expect(pendingPanel()).not.toBeInTheDocument();
  });

  it('omite el pendiente de una sección que la sesión no ve', async () => {
    // La verificación exige además las dos lecturas de accesos, las de su pantalla.
    grant([
      P.SETTINGS_READ,
      P.SETTINGS_PRIORITY_READ,
      P.TENANT_READ,
      P.ACCESS_PERMISSIONS_READ,
      P.ACCESS_PROFILES_READ,
    ]);

    render(<SettingsClient />);

    const panel = await screen.findByRole('region', { name: 'Por resolver' });
    expect(within(panel).getAllByRole('listitem')).toHaveLength(2);
    expect(within(panel).queryByText('Define el horario de la empresa')).not.toBeInTheDocument();
  });

  it('con una respuesta sin `items` usa `item`, aunque la evaluación sea parcial', async () => {
    api.configurationApi.settingsPriority.get.mockResolvedValue({
      state: 'ACTION_REQUIRED',
      item: pendingItems[1],
      evaluation: 'PARTIAL',
      unknownSources: ['TENANT'],
    });

    render(<SettingsClient />);

    const panel = await screen.findByRole('region', { name: 'Por resolver' });
    expect(within(panel).getAllByRole('listitem')).toHaveLength(1);
  });

  it.each([
    ['sin pendientes', () => Promise.resolve({ state: 'NONE', item: null, items: [] })],
    ['estado desconocido', () => Promise.resolve({ state: 'UNKNOWN', item: null, items: [] })],
    ['fallo del servicio', () => Promise.reject(new Error('caído'))],
  ])('%s: el inicio sigue usable sin panel', async (_case, answer) => {
    api.configurationApi.settingsPriority.get.mockImplementation(answer);

    render(<SettingsClient />);

    await waitFor(() => expect(row('Impuestos')).toHaveTextContent('3 impuestos'));
    expect(pendingPanel()).not.toBeInTheDocument();
  });

  it('CA-2: una fuente caída deja sin valor solo su fila', async () => {
    api.organizationApi.getCompanyHours.mockRejectedValue(new Error('caído'));

    render(<SettingsClient />);

    await waitFor(() =>
      expect(row('Horarios y calendario')).toHaveTextContent(
        'Atención, operaciones de campo, cierres y festivos',
      ),
    );
    expect(row('Sedes')).toHaveTextContent('2 activas');
    expect(screen.queryByText('Cargando valor')).not.toBeInTheDocument();
  });

  it('las filas se pintan de inmediato con su carga anunciada', () => {
    for (const source of sources) source.mockReturnValue(new Promise(() => undefined));

    render(<SettingsClient />);

    expect(row('Sedes')).toHaveTextContent('Cargando valor');
    expect(screen.getAllByText('Cargando valor')).toHaveLength(11);
    expect(row('Usuarios')).not.toHaveTextContent('Cargando valor');
  });

  it('CA-3: volver dentro de 60 s no repite peticiones; otra persona o empresa sí', async () => {
    const visit = async () => {
      const view = render(<SettingsClient />);
      await waitFor(() => expect(row('Impuestos')).toHaveTextContent('3 impuestos'));
      view.unmount();
    };

    await visit();
    await visit();
    expect(calls()).toBe(11);

    signIn('persona-2');
    await visit();
    expect(calls()).toBe(22);

    signIn('persona-2', 'empresa-2');
    await visit();
    expect(calls()).toBe(33);
  });

  it('al volver recupera la búsqueda y la posición, con el foco en el título', async () => {
    Object.defineProperty(navigator, 'userActivation', {
      configurable: true,
      value: { hasBeenActive: true },
    });
    const scrollTo = jest.spyOn(window, 'scrollTo').mockImplementation(() => undefined);
    const first = render(<SettingsClient />);
    const box = () => screen.getByRole('searchbox', { name: 'Buscar en la configuración' });
    fireEvent.change(box(), { target: { value: 'iva' } });
    Object.defineProperty(window, 'scrollY', { configurable: true, value: 240 });
    fireEvent.click(screen.getByRole('link', { name: /^Impuestos/ }));
    first.unmount();

    render(<SettingsClient />);

    expect(box()).toHaveValue('iva');
    expect(scrollTo).toHaveBeenCalledWith(0, 240);
    expect(screen.getByRole('heading', { level: 1 })).toHaveFocus();
    Object.defineProperty(window, 'scrollY', { configurable: true, value: 0 });
    scrollTo.mockRestore();
  });

  it('nombra el estado de carga mientras llegan los permisos y no pide nada', () => {
    grant([], 'loading');

    render(<SettingsClient />);

    expect(screen.getByRole('status')).toHaveTextContent('Cargando opciones de configuración');
    expect(document.querySelector('[aria-busy="true"]')).toBeInTheDocument();
    expect(screen.queryByRole('link')).not.toBeInTheDocument();
    expect(calls()).toBe(0);
  });

  it('sin permisos confirmados ofrece reintentar', () => {
    grant([], 'degraded');

    render(<SettingsClient />);

    expect(screen.getByText('No fue posible validar los accesos de esta cuenta.')).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Reintentar' }));
    expect(retry).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['sin settings.read', [P.TENANT_READ]],
    ['sin ninguna sección', [P.SETTINGS_READ]],
  ])('%s muestra la página sin permiso y no pide nada', (_case, keys) => {
    grant(keys);

    render(<SettingsClient />);

    expect(
      screen.getByRole('heading', { name: 'No tienes permiso para ver esta página' }),
    ).toBeInTheDocument();
    expect(calls()).toBe(0);
  });
});
