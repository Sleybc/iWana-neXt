import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { axe } from 'jest-axe';
import { AccessPermissionKey, ExecutionOrderStatus, WfmWorkType } from '@iwana/shared';
import type {
  Ipv4NetworkExtendedDto,
  ProvisioningOrderContextDto,
  ProvisioningInboxRowDto,
  RouterListDto,
  ServiceProvisioningDto,
  TechnicianProvisioningViewDto,
} from '@iwana/shared';
import { usePermissions } from '@/components/access-control/permissions-context';
import { SubscriberTechnicalServiceSection } from '@/components/crm/subscribers/SubscriberTechnicalServiceSection';
import { ExecutionOrderProvisioningPanel } from '@/components/operations/ExecutionOrderProvisioningPanel';
import { NetworkProvisioningInboxClient } from './NetworkProvisioningInboxClient';
import { NetworkSettingsClient } from './NetworkSettingsClient';
import { ApiError, commercialApi, networkApi } from '@/lib/api-client';
import { emptyPageListMeta } from '@/lib/list-meta';
import { getProvisioningErrorMessage } from './network-provisioning-labels';

const mockHasPermission = jest.fn<boolean, [AccessPermissionKey]>();
let mockSearchParams = new URLSearchParams();
const mockRouterReplace = jest.fn();

jest.mock('@/components/access-control/permissions-context', () => ({
  usePermissions: jest.fn(),
}));

jest.mock('next/navigation', () => ({
  usePathname: () => '/dashboard/network/provisioning',
  useRouter: (() => {
    let router: Record<string, unknown> | undefined;
    return () => (router ??= { replace: mockRouterReplace });
  })(),
  useSearchParams: () => mockSearchParams,
}));

const provisioningService = {
  id: 'service-1',
  status: 'ACTIVE',
  origin: 'REGULARIZED',
  executionOrderId: 'order-1',
  executionOrderNumber: 'OT-1001',
  subscriberId: 'subscriber-1',
  contractId: null,
  router: { id: 'router-1', name: 'Router Centro' },
  network: { id: 'network-1', name: 'Red clientes', cidr: '192.0.2.0/24' },
  ip: '192.0.2.10',
  controlMethod: 'SIMPLE_QUEUE_STATIC_IP',
  controlParams: { method: 'SIMPLE_QUEUE_STATIC_IP', queueName: 'plan-10' },
  plan: null,
  cpe: null,
  reservedBy: null,
  reservedAt: null,
  certifiedBy: null,
  certifiedAt: null,
  certificationEvidenceId: null,
  regularizedBy: { id: 'operator-1', name: null },
  regularizedAt: '2026-10-22T12:00:00.000Z',
  regularizationReason: 'Se completó la revisión técnica.',
  activatedAt: null,
  releasedBy: null,
  releasedAt: null,
  releaseReason: null,
  failureReason: null,
  commercialActivation: { status: 'BLOCKED', detail: 'FISCAL_INCOMPLETE' },
  routerInstruction: null,
  version: 1,
  createdAt: '2026-10-22T11:00:00.000Z',
  updatedAt: '2026-10-22T12:00:00.000Z',
} as ServiceProvisioningDto;

const inboxRow = {
  queue: 'CLOSED_UNPROVISIONED',
  executionOrderId: 'order-1',
  executionOrderNumber: 'OT-1001',
  executionOrderStatus: 'COMPLETED',
  subscriberId: 'subscriber-1',
  subscriberDisplayLabel: 'Cuenta de prueba',
  assignedTechnician: { id: 'tech-1', name: 'Técnica de campo' },
  serviceProvisioningId: null,
  provisioningStatus: null,
  ip: null,
  failureReason: 'CLOSED_WITHOUT_CERTIFICATION',
  commercialActivation: null,
  closedAt: '2026-10-21T12:00:00.000Z',
  updatedAt: '2026-10-21T12:00:00.000Z',
} as ProvisioningInboxRowDto;

const technicianView = {
  executionOrderId: 'order-1',
  status: 'RESERVED',
  ip: '192.0.2.10',
  certified: false,
  updatedAt: '2026-10-22T12:00:00.000Z',
} as TechnicianProvisioningViewDto;

const executionOrderContext: ProvisioningOrderContextDto = {
  executionOrder: {
    id: 'order-1',
    executionOrderNumber: 'OT-1001',
    status: ExecutionOrderStatus.IN_PROGRESS,
    workType: WfmWorkType.INSTALLATION,
    assignedTechnician: { id: 'tech-1', name: 'Técnica de campo' },
    canCertify: false,
  },
  subscriber: { id: 'subscriber-1', displayLabel: 'Cuenta de prueba' },
  plan: null,
  contracts: [],
  cpe: null,
  evidences: [],
  provisioning: null,
  suggestedQueueName: 'cola-ot-1001',
};

const router: RouterListDto = {
  id: 'router-1',
  name: 'Router Centro',
  managementHost: '192.0.2.1',
  lanInterface: null,
  supportedControlMethods: ['SIMPLE_QUEUE_STATIC_IP'],
  organizationSiteId: null,
  commercialNodeId: null,
  status: 'ACTIVE',
  notes: null,
  networkCount: 1,
  interfaceCount: 0,
  legacyLanInterfaceId: null,
  version: 1,
  createdAt: '2026-10-22T12:00:00.000Z',
  updatedAt: '2026-10-22T12:00:00.000Z',
};

const ipv4Network: Ipv4NetworkExtendedDto = {
  id: 'network-1',
  routerId: router.id,
  routerName: router.name,
  name: 'Red clientes',
  cidr: '192.0.2.0/24',
  gateway: '192.0.2.1',
  assignableFrom: '192.0.2.2',
  assignableTo: '192.0.2.254',
  excludedIps: [],
  interfaceId: null,
  interface: null,
  reservationAvailability: { available: true, reason: null },
  defaultControlMethod: 'SIMPLE_QUEUE_STATIC_IP',
  status: 'ACTIVE',
  occupancy: { total: 253, reserved: 0, active: 0, free: 253 },
  version: 1,
  createdAt: '2026-10-22T12:00:00.000Z',
  updatedAt: '2026-10-22T12:00:00.000Z',
};

function listPage<T>(data: T[]) {
  return {
    data,
    meta: emptyPageListMeta({ page: 1, total: data.length, totalPages: data.length ? 1 : 0 }, 100),
  };
}

describe('network provisioning portal surfaces', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockHasPermission.mockImplementation(() => true);
    (usePermissions as jest.Mock).mockReturnValue({ hasPermission: mockHasPermission });
    mockSearchParams = new URLSearchParams('queue=CLOSED_UNPROVISIONED');
    jest.spyOn(networkApi, 'listProvisioningInbox').mockResolvedValue({
      data: [inboxRow],
      meta: emptyPageListMeta({ page: 1, total: 1, totalPages: 1 }, 20),
    });
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('muestra la acción de regularizar solo con permiso en la lista de órdenes cerradas', async () => {
    mockHasPermission.mockImplementation(
      (key) => key === AccessPermissionKey.NETWORK_PROVISIONING_REGULARIZE,
    );
    render(<NetworkProvisioningInboxClient />);

    expect(await screen.findByText('OT-1001')).toBeInTheDocument();
    // CA-RG-01: es un enlace a la página de regularizar (no un panel) y su nombre lleva la orden.
    expect(screen.getByRole('link', { name: 'Regularizar OT-1001' })).toHaveAttribute(
      'href',
      '/dashboard/network/provisioning/regularize?executionOrderId=order-1&returnTo=%2Fdashboard%2Fnetwork%2Fprovisioning%3Fqueue%3DCLOSED_UNPROVISIONED%26page%3D1',
    );
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(networkApi.listProvisioningInbox).toHaveBeenCalledWith({
      queue: 'CLOSED_UNPROVISIONED',
      page: 1,
      limit: 20,
    });
  });

  it('oculta regularizar sin permiso y conserva el acceso de lectura a la orden', async () => {
    mockHasPermission.mockReturnValue(false);
    render(<NetworkProvisioningInboxClient />);

    expect(await screen.findByText('OT-1001')).toBeInTheDocument();
    // CA-RG-13: sin permiso no hay acción.
    expect(screen.queryByRole('link', { name: /^Regularizar/ })).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Abrir OT/ })).toHaveAttribute(
      'href',
      '/dashboard/operations/execution-orders?executionOrderId=order-1',
    );
  });

  it('presenta las listas de la bandeja con las pestañas del sistema de diseño', async () => {
    render(<NetworkProvisioningInboxClient />);

    const tablist = await screen.findByRole('tablist', { name: 'Listas de aprovisionamiento' });
    expect(within(tablist).getAllByRole('tab')).toHaveLength(4);
    expect(
      screen.getByRole('tab', { name: 'Cerradas sin aprovisionar', selected: true }),
    ).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'En ejecución', selected: false })).toBeInTheDocument();
  });

  it('muestra la causa de la activación comercial pendiente sin enums crudos', async () => {
    mockSearchParams = new URLSearchParams('queue=COMMERCIAL_PENDING');
    const pending = (id: string, detail: 'FISCAL_INCOMPLETE' | null) =>
      ({
        ...inboxRow,
        queue: 'COMMERCIAL_PENDING',
        executionOrderId: id,
        executionOrderNumber: `OT-${id}`,
        failureReason: null,
        commercialActivation: { status: detail ? 'BLOCKED' : 'PENDING', detail },
      }) as ProvisioningInboxRowDto;
    jest.spyOn(networkApi, 'listProvisioningInbox').mockResolvedValue({
      data: [pending('1', 'FISCAL_INCOMPLETE'), pending('2', null)],
      meta: emptyPageListMeta({ page: 1, total: 2, totalPages: 1 }, 20),
    });
    render(<NetworkProvisioningInboxClient />);

    const fiscal = (await screen.findByText('OT-1')).closest('tr') as HTMLElement;
    expect(within(fiscal).getByText('Faltan datos fiscales')).toBeInTheDocument();
    const process = screen.getByText('OT-2').closest('tr') as HTMLElement;
    expect(within(process).getByText('En proceso')).toBeInTheDocument();
    expect(screen.getByRole('columnheader', { name: 'Activación comercial' })).toBeInTheDocument();
    expect(screen.queryByText('FISCAL_INCOMPLETE')).not.toBeInTheDocument();
  });

  it('muestra el estado vacío de la lista de activación comercial pendiente', async () => {
    mockSearchParams = new URLSearchParams('queue=COMMERCIAL_PENDING');
    jest.spyOn(networkApi, 'listProvisioningInbox').mockResolvedValue({
      data: [],
      meta: emptyPageListMeta({ page: 1, total: 0, totalPages: 0 }, 20),
    });
    render(<NetworkProvisioningInboxClient />);

    expect(
      await screen.findByText('No hay activaciones comerciales pendientes.'),
    ).toBeInTheDocument();
  });

  it('presenta el servicio técnico y la activación comercial sin exponer identificadores internos', async () => {
    jest.spyOn(networkApi, 'listSubscriberProvisioning').mockResolvedValue([provisioningService]);
    render(<SubscriberTechnicalServiceSection subscriberId="subscriber-1" />);

    expect(await screen.findByText('Regularizado')).toBeInTheDocument();
    expect(screen.getByText('Router Centro')).toBeInTheDocument();
    expect(screen.getByText('Nombre no disponible')).toBeInTheDocument();
    expect(screen.getByText('Faltan datos fiscales')).toBeInTheDocument();
    expect(screen.queryByText('operator-1')).not.toBeInTheDocument();
    // Regularizado sin certificación: no repite «Regularización directa» ni una fecha vacía.
    expect(screen.queryByText('Certificó')).not.toBeInTheDocument();
    expect(screen.queryByText('Regularización directa')).not.toBeInTheDocument();
  });

  it('no repite la red cuando su nombre es su mismo rango', async () => {
    jest.spyOn(networkApi, 'listSubscriberProvisioning').mockResolvedValue([
      {
        ...provisioningService,
        network: { id: 'network-1', name: '192.0.2.0/24', cidr: '192.0.2.0/24' },
      },
    ]);
    render(<SubscriberTechnicalServiceSection subscriberId="subscriber-1" />);
    expect(await screen.findByText('192.0.2.0/24')).toBeInTheDocument();
    expect(screen.queryByText('192.0.2.0/24 · 192.0.2.0/24')).not.toBeInTheDocument();
  });

  it('limita la vista técnica de la OT a estado e IP y no muestra controles de ejecución', async () => {
    mockHasPermission.mockImplementation(
      (key) => key === AccessPermissionKey.NETWORK_PROVISIONING_READ,
    );
    jest.spyOn(networkApi, 'getProvisioningContext').mockResolvedValue(technicianView);
    render(<ExecutionOrderProvisioningPanel executionOrderId="order-1" />);

    expect(await screen.findByText('192.0.2.10')).toBeInTheDocument();
    expect(screen.getByText('Reservado')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Reservar dirección IP' })).not.toBeInTheDocument();
    expect(screen.queryByText('Dirección de gestión')).not.toBeInTheDocument();
  });

  it.each([
    ['REGULARIZED', true],
    ['NORMAL', false],
  ] as const)(
    'la cabecera del servicio técnico de la OT muestra «Regularizado» solo con origen %s',
    async (origin, expected) => {
      mockHasPermission.mockReturnValue(true);
      jest.spyOn(networkApi, 'getProvisioningContext').mockResolvedValue({
        ...executionOrderContext,
        provisioning: { ...provisioningService, origin },
      });
      jest.spyOn(networkApi, 'getSettings').mockResolvedValue({
        enforceProvisioningOnInstallClose: true,
        updatedAt: '2026-10-22T12:00:00.000Z',
        updatedBy: { id: 'operator-1', name: null },
      });
      jest
        .spyOn(networkApi, 'getProvisioningMeta')
        .mockResolvedValue({ reservationsPaused: false });
      jest.spyOn(networkApi, 'listRouters').mockResolvedValue(listPage([router]));
      jest.spyOn(networkApi, 'listIpv4Networks').mockResolvedValue(listPage([ipv4Network]));
      render(<ExecutionOrderProvisioningPanel executionOrderId="order-1" />);

      expect(await screen.findByText('Activo')).toBeInTheDocument();
      expect(screen.queryByText('Regularizado') !== null).toBe(expected);
    },
  );

  it('deshabilita una reserva nueva cuando el metadato autorizado indica pausa', async () => {
    mockHasPermission.mockReturnValue(true);
    jest.spyOn(networkApi, 'getProvisioningContext').mockResolvedValue(executionOrderContext);
    jest.spyOn(networkApi, 'getSettings').mockResolvedValue({
      enforceProvisioningOnInstallClose: true,
      updatedAt: '2026-10-22T12:00:00.000Z',
      updatedBy: { id: 'operator-1', name: null },
    });
    jest.spyOn(networkApi, 'getProvisioningMeta').mockResolvedValue({ reservationsPaused: true });
    jest.spyOn(networkApi, 'listRouters').mockResolvedValue(listPage([router]));
    jest.spyOn(networkApi, 'listIpv4Networks').mockResolvedValue(listPage([ipv4Network]));
    const reserve = jest.spyOn(networkApi, 'reserveProvisioning');
    render(<ExecutionOrderProvisioningPanel executionOrderId="order-1" />);

    expect(
      await screen.findByText('Las reservas están pausadas temporalmente. Inténtalo más tarde.'),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Reservar dirección IP' })).toBeDisabled();
    expect(networkApi.getProvisioningMeta).toHaveBeenCalledTimes(1);
    expect(reserve).not.toHaveBeenCalled();
  });

  it('trata el 409 de pausa como estado autoritativo y no muestra éxito', async () => {
    mockHasPermission.mockReturnValue(true);
    jest.spyOn(networkApi, 'getProvisioningContext').mockResolvedValue(executionOrderContext);
    jest.spyOn(networkApi, 'getSettings').mockResolvedValue({
      enforceProvisioningOnInstallClose: true,
      updatedAt: '2026-10-22T12:00:00.000Z',
      updatedBy: { id: 'operator-1', name: null },
    });
    jest.spyOn(networkApi, 'getProvisioningMeta').mockResolvedValue({ reservationsPaused: false });
    jest.spyOn(networkApi, 'listRouters').mockResolvedValue(listPage([router]));
    jest.spyOn(networkApi, 'listIpv4Networks').mockResolvedValue(listPage([ipv4Network]));
    const reserve = jest
      .spyOn(networkApi, 'reserveProvisioning')
      .mockRejectedValue(new ApiError(409, 'RESERVATIONS_PAUSED', 'Pausa vigente'));
    render(<ExecutionOrderProvisioningPanel executionOrderId="order-1" />);

    const reserveButton = await screen.findByRole('button', { name: 'Reservar dirección IP' });
    await waitFor(() => expect(reserveButton).toBeEnabled());
    fireEvent.click(reserveButton);

    expect(
      await screen.findByText('Las reservas están pausadas temporalmente. Inténtalo más tarde.'),
    ).toBeInTheDocument();
    expect(reserveButton).toBeDisabled();
    expect(reserve).toHaveBeenCalledTimes(1);
    expect(screen.queryByText('Aprovisionamiento actualizado')).not.toBeInTheDocument();
  });

  it('mantiene disponibles certificación y liberación mientras la pausa bloquea reservas nuevas', async () => {
    mockHasPermission.mockReturnValue(true);
    const reservedContext: ProvisioningOrderContextDto = {
      ...executionOrderContext,
      executionOrder: { ...executionOrderContext.executionOrder, canCertify: true },
      evidences: [
        {
          id: 'evidence-1',
          evidenceType: 'PHOTO',
          requirementKey: null,
          createdAt: '2026-10-22T12:00:00.000Z',
        },
      ],
      provisioning: { ...provisioningService, status: 'RESERVED' },
    };
    jest.spyOn(networkApi, 'getProvisioningContext').mockResolvedValue(reservedContext);
    jest.spyOn(networkApi, 'getSettings').mockResolvedValue({
      enforceProvisioningOnInstallClose: true,
      updatedAt: '2026-10-22T12:00:00.000Z',
      updatedBy: { id: 'operator-1', name: null },
    });
    jest.spyOn(networkApi, 'getProvisioningMeta').mockResolvedValue({ reservationsPaused: true });
    jest.spyOn(networkApi, 'listRouters').mockResolvedValue(listPage([router]));
    jest.spyOn(networkApi, 'listIpv4Networks').mockResolvedValue(listPage([ipv4Network]));
    render(<ExecutionOrderProvisioningPanel executionOrderId="order-1" />);

    expect(await screen.findByRole('button', { name: 'Liberar servicio' })).toBeEnabled();
    fireEvent.click(screen.getByRole('combobox', { name: 'Foto o documento para certificar' }));
    fireEvent.click(await screen.findByRole('option', { name: /Foto ·/ }));
    expect(screen.getByRole('button', { name: 'Certificar aprovisionamiento' })).toBeEnabled();
    expect(
      screen.getByText('Las reservas están pausadas temporalmente. Inténtalo más tarde.'),
    ).toBeInTheDocument();
  });

  it('solicita y muestra la proyección técnica con lectura de órdenes, aunque falte lectura de red', async () => {
    mockHasPermission.mockImplementation(
      (key) => key === AccessPermissionKey.OPERATIONS_EXECUTION_ORDERS_READ,
    );
    const getContext = jest
      .spyOn(networkApi, 'getProvisioningContext')
      .mockResolvedValue(technicianView);

    render(<ExecutionOrderProvisioningPanel executionOrderId="order-1" />);

    expect(await screen.findByText('192.0.2.10')).toBeInTheDocument();
    expect(screen.getByText('Reservado')).toBeInTheDocument();
    expect(getContext).toHaveBeenCalledWith('order-1');
    expect(screen.queryByRole('button', { name: 'Reservar dirección IP' })).not.toBeInTheDocument();
    expect(screen.queryByText('Dirección de gestión')).not.toBeInTheDocument();
  });

  it('muestra sin acceso cuando la API deniega el contexto del técnico', async () => {
    mockHasPermission.mockImplementation(
      (key) => key === AccessPermissionKey.OPERATIONS_EXECUTION_ORDERS_READ,
    );
    const getContext = jest
      .spyOn(networkApi, 'getProvisioningContext')
      .mockRejectedValue(new ApiError(403, 'FORBIDDEN', 'denegado'));

    render(<ExecutionOrderProvisioningPanel executionOrderId="order-1" />);

    expect(
      await screen.findByText('No tienes acceso al aprovisionamiento de esta orden.'),
    ).toBeInTheDocument();
    expect(getContext).toHaveBeenCalledWith('order-1');
  });

  it('mantiene los ajustes de red en solo lectura cuando falta el permiso de gestión', async () => {
    mockHasPermission.mockReturnValue(false);
    const plan = { id: 'plan-1', name: 'Fibra 100' };
    jest.spyOn(commercialApi, 'getPlans').mockResolvedValue({
      data: [plan] as Awaited<ReturnType<typeof commercialApi.getPlans>>['data'],
      meta: emptyPageListMeta({ page: 1, total: 1, totalPages: 1 }, 100),
    } as Awaited<ReturnType<typeof commercialApi.getPlans>>);
    jest.spyOn(networkApi, 'listPlanProfiles').mockResolvedValue([]);
    jest.spyOn(networkApi, 'getSettings').mockResolvedValue({
      enforceProvisioningOnInstallClose: true,
      updatedAt: '2026-10-22T12:00:00.000Z',
      updatedBy: { id: 'operator-1', name: null },
    });
    render(<NetworkSettingsClient />);

    expect(await screen.findByText('Fibra 100')).toBeInTheDocument();
    expect(screen.getByText('Activado')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /lista/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('switch')).not.toBeInTheDocument();
  });
});

describe('ExecutionOrderProvisioningPanel · lista PCQ', () => {
  const planHome = {
    planId: 'plan-1',
    downloadMbps: 50,
    uploadMbps: 10,
    pcqAddressList: 'plan-50',
  };
  const context: ProvisioningOrderContextDto = {
    ...executionOrderContext,
    plan: planHome,
    contracts: [
      { id: 'contract-1', alias: 'Contrato hogar', status: 'ACTIVE', plan: planHome },
      {
        id: 'contract-2',
        alias: 'Contrato local',
        status: 'ACTIVE',
        plan: { planId: 'plan-2', downloadMbps: 200, uploadMbps: 40, pcqAddressList: 'plan-200' },
      },
      { id: 'contract-3', alias: 'Contrato sin plan', status: 'ACTIVE' },
      {
        id: 'contract-4',
        alias: 'Contrato sin lista',
        status: 'ACTIVE',
        plan: { ...planHome, pcqAddressList: null },
      },
    ],
  };
  const pcqRouter: RouterListDto = {
    ...router,
    supportedControlMethods: ['SIMPLE_QUEUE_STATIC_IP', 'PCQ_ADDRESS_LIST'],
  };
  const pcqNetwork: Ipv4NetworkExtendedDto = {
    ...ipv4Network,
    defaultControlMethod: 'PCQ_ADDRESS_LIST',
  };

  beforeEach(() => {
    jest.clearAllMocks();
    mockHasPermission.mockImplementation(() => true);
    (usePermissions as jest.Mock).mockReturnValue({ hasPermission: mockHasPermission });
    jest.spyOn(networkApi, 'getProvisioningContext').mockResolvedValue(context);
    jest.spyOn(networkApi, 'getSettings').mockResolvedValue({
      enforceProvisioningOnInstallClose: true,
      updatedAt: '2026-10-22T12:00:00.000Z',
      updatedBy: { id: 'operator-1', name: null },
    });
    jest.spyOn(networkApi, 'getProvisioningMeta').mockResolvedValue({ reservationsPaused: false });
    jest.spyOn(networkApi, 'reserveProvisioning').mockResolvedValue(provisioningService);
    catalogs([pcqNetwork]);
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  // Copias nuevas en cada lectura, como las que devuelve la API.
  function catalogs(networks: Ipv4NetworkExtendedDto[], routers: RouterListDto[] = [pcqRouter]) {
    jest
      .spyOn(networkApi, 'listRouters')
      .mockImplementation(async () => listPage(routers.map((item) => ({ ...item }))));
    jest
      .spyOn(networkApi, 'listIpv4Networks')
      .mockImplementation(async () => listPage(networks.map((item) => ({ ...item }))));
  }

  async function open() {
    const view = render(<ExecutionOrderProvisioningPanel executionOrderId="order-1" />);
    await ready();
    return view;
  }

  async function ready() {
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Reservar dirección IP' })).toBeInTheDocument(),
    );
    await waitFor(() =>
      expect(screen.getByRole('combobox', { name: 'Router' })).toHaveTextContent(router.name),
    );
  }

  async function choose(combobox: string | RegExp, option: string) {
    fireEvent.click(screen.getByRole('combobox', { name: combobox }));
    fireEvent.click(await screen.findByRole('option', { name: option }));
  }

  const listField = () => screen.getByRole('textbox', { name: /Lista de direcciones PCQ/ });
  const queueField = () => screen.getByRole('textbox', { name: /Nombre de la cola/ });
  const planRow = () => screen.getByText('Plan', { selector: 'dt' }).parentElement as HTMLElement;
  const reserveButton = () => screen.getByRole('button', { name: 'Reservar dirección IP' });

  async function refresh() {
    fireEvent.click(screen.getByRole('button', { name: 'Actualizar' }));
    await waitFor(() => expect(networkApi.listRouters).toHaveBeenCalledTimes(2));
    await ready();
  }

  it('el plan mostrado y la lista enviada son los del contrato elegido, no los de otro', async () => {
    await open();
    expect(listField()).toHaveValue('plan-50');

    await choose(/Contrato/, 'Contrato local');

    expect(listField()).toHaveValue('plan-200');
    expect(planRow()).toHaveTextContent('200 / 40 Mbps');
    fireEvent.click(reserveButton());
    await waitFor(() =>
      expect(networkApi.reserveProvisioning).toHaveBeenCalledWith(
        expect.objectContaining({
          contractId: 'contract-2',
          controlParams: { method: 'PCQ_ADDRESS_LIST', addressList: 'plan-200' },
        }),
      ),
    );
  });

  it('un contrato sin plan no hereda plan ni lista, y no deja reservar', async () => {
    await open();

    await choose(/Contrato/, 'Contrato sin plan');

    expect(listField()).toHaveValue('');
    expect(planRow()).toHaveTextContent('Sin plan asociado');
    expect(reserveButton()).toBeDisabled();
  });

  it('conserva la lista escrita al cambiar de contrato, avisa y permite usar la del plan', async () => {
    const { container } = await open();
    fireEvent.change(listField(), { target: { value: 'lista-manual' } });

    await choose(/Contrato/, 'Contrato local');

    expect(listField()).toHaveValue('lista-manual');
    expect(listField()).toHaveAccessibleDescription(/^La lista del plan es plan-200 ?\.$/);
    expect(reserveButton()).toBeEnabled();
    expect(await axe(container)).toHaveNoViolations();

    await choose(/Contrato/, 'Contrato sin lista');
    expect(listField()).toHaveAccessibleDescription(
      'No hay una lista registrada para el plan. Revisa la que escribiste.',
    );
    expect(screen.queryByRole('button', { name: 'Usar la lista del plan' })).toBeNull();

    await choose(/Contrato/, 'Contrato local');
    fireEvent.click(screen.getByRole('button', { name: 'Usar la lista del plan' }));
    expect(listField()).toHaveValue('plan-200');
    expect(listField()).toHaveFocus();
  });

  it('«Actualizar» conserva el método elegido y lo escrito', async () => {
    await open();
    await choose('Método de control', 'Cola simple por IP fija');
    fireEvent.change(queueField(), { target: { value: 'cola-manual' } });

    await refresh();

    expect(screen.getByRole('combobox', { name: 'Método de control' })).toHaveTextContent(
      'Cola simple por IP fija',
    );
    expect(queueField()).toHaveValue('cola-manual');
  });

  it('«Actualizar» conserva lo escrito aunque cambie el método predeterminado de la red', async () => {
    await open();
    fireEvent.change(listField(), { target: { value: 'lista-manual' } });
    catalogs([{ ...pcqNetwork, defaultControlMethod: 'SIMPLE_QUEUE_STATIC_IP' }]);

    await refresh();

    expect(listField()).toHaveValue('lista-manual');
  });

  it('si el router deja de admitir el método, lo escrito no pasa al otro método', async () => {
    await open();
    fireEvent.change(listField(), { target: { value: 'lista-manual' } });
    catalogs([pcqNetwork], [{ ...pcqRouter, supportedControlMethods: ['SIMPLE_QUEUE_STATIC_IP'] }]);

    await refresh();

    expect(queueField()).toHaveValue('cola-ot-1001');
  });

  it('al cambiar a una red con otro método, el parámetro pasa a ser el sugerido', async () => {
    catalogs([
      pcqNetwork,
      { ...ipv4Network, id: 'network-queue', name: 'Red cola' },
      { ...pcqNetwork, id: 'network-2', name: 'Red 2' },
    ]);
    await open();
    fireEvent.change(listField(), { target: { value: 'lista-manual' } });

    await choose('Red IPv4', 'Red 2 · 192.0.2.0/24');
    expect(listField()).toHaveValue('lista-manual');

    await choose('Red IPv4', 'Red cola · 192.0.2.0/24');
    expect(queueField()).toHaveValue('cola-ot-1001');

    await choose('Red IPv4', 'Red clientes · 192.0.2.0/24');
    expect(listField()).toHaveValue('plan-50');
  });
  const routerNorth: RouterListDto = { ...pcqRouter, id: 'router-2', name: 'Router Norte' };
  const northNetwork = (defaultControlMethod: Ipv4NetworkExtendedDto['defaultControlMethod']) => ({
    ...pcqNetwork,
    id: 'network-north',
    name: 'Red norte',
    routerId: routerNorth.id,
    defaultControlMethod,
  });

  it('al cambiar el método de control, el parámetro pasa a ser el sugerido en los dos sentidos', async () => {
    catalogs([{ ...ipv4Network }]);
    await open();
    fireEvent.change(queueField(), { target: { value: 'cola-manual' } });

    await choose('Método de control', 'Lista de direcciones PCQ');
    expect(listField()).toHaveValue('plan-50');

    fireEvent.change(listField(), { target: { value: 'lista-manual' } });
    await choose('Método de control', 'Cola simple por IP fija');
    expect(queueField()).toHaveValue('cola-ot-1001');
  });

  it('al cambiar a un router con otro método, el parámetro pasa a ser el sugerido', async () => {
    catalogs([ipv4Network, northNetwork('PCQ_ADDRESS_LIST')], [pcqRouter, routerNorth]);
    await open();
    fireEvent.change(queueField(), { target: { value: 'cola-manual' } });

    await choose('Router', 'Router Norte');

    expect(listField()).toHaveValue('plan-50');
  });

  it('al cambiar a un router con el mismo método, conserva lo escrito', async () => {
    catalogs([pcqNetwork, northNetwork('PCQ_ADDRESS_LIST')], [pcqRouter, routerNorth]);
    await open();
    fireEvent.change(listField(), { target: { value: 'lista-manual' } });

    await choose('Router', 'Router Norte');

    expect(listField()).toHaveValue('lista-manual');
  });

  it.each([
    ['PCQ_ADDRESS_LIST', /Lista de direcciones PCQ/, 'plan-50'],
    ['SIMPLE_QUEUE_STATIC_IP', /Nombre de la cola/, 'cola-ot-1001'],
  ] as const)(
    'lo escrito para un método que el router dejó de admitir no reaparece en otra red con %s',
    async (defaultMethod, label, suggested) => {
      const networks = [pcqNetwork, northNetwork(defaultMethod)];
      catalogs(networks, [pcqRouter, routerNorth]);
      await open();
      fireEvent.change(listField(), { target: { value: 'lista-manual' } });
      catalogs(networks, [
        { ...pcqRouter, supportedControlMethods: ['SIMPLE_QUEUE_STATIC_IP'] },
        routerNorth,
      ]);
      await refresh();
      expect(queueField()).toHaveValue('cola-ot-1001');

      await choose('Router', 'Router Norte');

      expect(screen.getByRole('textbox', { name: label })).toHaveValue(suggested);
    },
  );
});

describe('network provisioning errors', () => {
  it('explains an infrastructure conflict without exposing the IP or infrastructure details', () => {
    expect(
      getProvisioningErrorMessage(new ApiError(409, 'IP_PROTECTED_BY_INFRASTRUCTURE', 'conflicto')),
    ).toBe(
      'Esta dirección corresponde a infraestructura registrada y no se puede asignar a un servicio. Elige otra dirección.',
    );
  });

  it('explains the reservation pause and gives a retry path', () => {
    expect(getProvisioningErrorMessage(new ApiError(409, 'RESERVATIONS_PAUSED', 'pausa'))).toBe(
      'Las reservas están pausadas temporalmente. Inténtalo más tarde.',
    );
  });
});
