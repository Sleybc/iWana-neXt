import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { axe } from 'jest-axe';
import { guardLeave } from '@iwana/ui';
import { AccessPermissionKey, ExecutionOrderStatus, WfmWorkType } from '@iwana/shared';
import type {
  Ipv4NetworkExtendedDto,
  ProvisioningOrderContextDto,
  RouterListDto,
  ServiceProvisioningDto,
} from '@iwana/shared';
import { usePermissions } from '@/components/access-control/permissions-context';
import { ApiError, networkApi } from '@/lib/api-client';
import { emptyPageListMeta } from '@/lib/list-meta';
import { RegularizeProvisioningClient } from './RegularizeProvisioningClient';

const mockHasPermission = jest.fn<boolean, [AccessPermissionKey]>();
const mockReplace = jest.fn();
let searchParamsMock = new URLSearchParams();

jest.mock('@/components/access-control/permissions-context', () => ({
  usePermissions: jest.fn(),
}));

jest.mock('next/navigation', () => ({
  useRouter: (() => {
    let router: Record<string, unknown> | undefined;
    return () => (router ??= { push: jest.fn(), replace: mockReplace });
  })(),
  useSearchParams: () => searchParamsMock,
}));

jest.mock('next/link', () => ({
  __esModule: true,
  default: ({
    href,
    children,
    replace,
    ...props
  }: React.AnchorHTMLAttributes<HTMLAnchorElement> & { replace?: boolean }) => (
    <a
      href={typeof href === 'string' ? href : '#'}
      data-replace={replace ? 'true' : undefined}
      {...props}
    >
      {children}
    </a>
  ),
}));

const orderContext: ProvisioningOrderContextDto = {
  executionOrder: {
    id: 'order-1',
    executionOrderNumber: 'OT-1001',
    status: ExecutionOrderStatus.COMPLETED,
    workType: WfmWorkType.INSTALLATION,
    assignedTechnician: { id: 'tech-1', name: 'Técnica de campo' },
    canCertify: false,
  },
  subscriber: { id: 'subscriber-1', displayLabel: 'Cuenta de prueba' },
  plan: { planId: 'plan-1', downloadMbps: 50, uploadMbps: 10, pcqAddressList: 'plan-50' },
  contracts: [],
  cpe: null,
  evidences: [],
  provisioning: null,
  suggestedQueueName: 'cola-ot-1001',
};

const router: RouterListDto = {
  id: 'router-1',
  name: 'Router Centro',
  managementHost: '198.51.100.1',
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

const regularized = {
  id: 'service-1',
  status: 'ACTIVE',
  origin: 'REGULARIZED',
  executionOrderId: 'order-1',
  ip: '192.0.2.10',
  router: { id: router.id, name: router.name },
  network: { id: ipv4Network.id, name: ipv4Network.name, cidr: ipv4Network.cidr },
  routerInstruction: { mode: 'MANUAL', steps: ['/queue simple add name=cola-ot-1001'] },
} as unknown as ServiceProvisioningDto;

function listPage<T>(data: T[]) {
  return {
    data,
    meta: emptyPageListMeta({ page: 1, total: data.length, totalPages: data.length ? 1 : 0 }, 100),
  };
}

const VALID_REASON = 'Revisión técnica completada.';

function setup(search = 'executionOrderId=order-1') {
  searchParamsMock = new URLSearchParams(search);
  return render(<RegularizeProvisioningClient />);
}

async function ready() {
  await screen.findByRole('group', { name: 'Servicio que se registra' });
  await waitFor(() =>
    expect(screen.getByRole('combobox', { name: 'Router' })).toHaveTextContent(router.name),
  );
}

async function openConfirmation() {
  fireEvent.click(screen.getByRole('button', { name: 'Regularizar servicio' }));
  return screen.findByRole('alertdialog');
}

describe('RegularizeProvisioningClient · «Regularizar» como página', () => {
  beforeEach(() => {
    jest.restoreAllMocks();
    jest.clearAllMocks();
    mockHasPermission.mockImplementation(() => true);
    (usePermissions as jest.Mock).mockReturnValue({ hasPermission: mockHasPermission });
    jest.spyOn(networkApi, 'getProvisioningContext').mockResolvedValue(orderContext);
    jest.spyOn(networkApi, 'getProvisioningMeta').mockResolvedValue({ reservationsPaused: false });
    jest.spyOn(networkApi, 'listRouters').mockResolvedValue(listPage([router]));
    jest.spyOn(networkApi, 'listIpv4Networks').mockResolvedValue(listPage([ipv4Network]));
    jest.spyOn(networkApi, 'regularizeProvisioning').mockResolvedValue(regularized);
  });

  it('CA-RG-02: es una página con «Datos de la orden» y «Servicio que se registra», sin el motivo en el formulario', async () => {
    setup();
    await ready();

    expect(screen.getByRole('heading', { level: 1, name: 'Regularizar OT-1001' })).toHaveFocus();
    expect(screen.getByRole('group', { name: 'Datos de la orden' })).toBeInTheDocument();
    const orderData = screen.getByRole('group', { name: 'Datos de la orden' });
    for (const label of ['Orden', 'Suscriptor', 'Técnico asignado', 'Plan']) {
      expect(within(orderData).getByText(label)).toBeInTheDocument();
    }
    expect(within(orderData).getByText('50 / 10 Mbps')).toBeInTheDocument();
    expect(screen.queryByLabelText(/Motivo/)).toBeNull();
    // Secciones en h2 bajo el h1 y asterisco en los Select obligatorios (DS: titleAs, requiredIndicator).
    expect(screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent)).toEqual(
      expect.arrayContaining(['Datos de la orden', 'Servicio que se registra']),
    );
    for (const name of ['Router', 'Red IPv4', 'Método de control']) {
      const label = screen.getByRole('combobox', { name }).closest('div')?.parentElement;
      expect(label?.textContent).toContain('*');
    }
    expect(screen.getByRole('button', { name: 'Cancelar' })).toBeInTheDocument();
    expect(screen.getByText('Revisa las condiciones')).toBeInTheDocument();
  });

  it('muestra el estado de carga accesible y, si falla, «Volver a cargar» y «Volver a la cola» con la cola de origen', async () => {
    jest
      .spyOn(networkApi, 'getProvisioningContext')
      .mockRejectedValueOnce(new ApiError(500, 'X', 'falló'));
    setup(
      `executionOrderId=order-1&returnTo=${encodeURIComponent('/dashboard/network/provisioning?queue=CLOSED_UNPROVISIONED&page=2')}`,
    );
    expect(screen.getByRole('status')).toHaveTextContent('Cargando los datos de la orden cerrada…');

    expect(await screen.findByText('No pudimos preparar la regularización')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Volver a la cola' })).toHaveAttribute(
      'href',
      '/dashboard/network/provisioning?queue=CLOSED_UNPROVISIONED&page=2',
    );
    fireEvent.click(screen.getByRole('button', { name: 'Volver a cargar' }));
    await ready();
    expect(screen.queryByRole('button', { name: /Reintentar/ })).toBeNull();
  });

  it('un returnTo fuera de la lista blanca se descarta', async () => {
    jest
      .spyOn(networkApi, 'getProvisioningContext')
      .mockRejectedValueOnce(new ApiError(500, 'X', 'falló'));
    setup(`executionOrderId=order-1&returnTo=${encodeURIComponent('https://example.com/x')}`);

    expect(await screen.findByRole('link', { name: 'Volver a la cola' })).toHaveAttribute(
      'href',
      '/dashboard/network/provisioning',
    );
  });

  it('una orden que ya no se puede regularizar muestra el mensaje traducido', async () => {
    jest
      .spyOn(networkApi, 'getProvisioningContext')
      .mockRejectedValue(new ApiError(409, 'PROVISIONING_STATE_INVALID', 'estado'));
    setup();

    expect(
      await screen.findByText(
        'El servicio cambió y esta acción ya no está disponible. Actualiza la información y revisa su estado.',
      ),
    ).toBeInTheDocument();
    expect(document.body.textContent).not.toContain('PROVISIONING_STATE_INVALID');
  });

  it('CA-RG-03: con errores no abre el diálogo ni llama a la API; con 2 o más va al resumen y con uno, al campo', async () => {
    setup();
    await ready();
    fireEvent.change(screen.getByLabelText(/Nombre de la cola/), { target: { value: '' } });
    fireEvent.click(screen.getByRole('button', { name: 'Regularizar servicio' }));

    await waitFor(() => expect(screen.getByLabelText(/Nombre de la cola/)).toHaveFocus());
    expect(screen.getByText('Ingresa el nombre de la cola.')).toBeInTheDocument();
    expect(screen.queryByRole('group', { name: /campos por corregir/ })).toBeNull();
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(networkApi.regularizeProvisioning).not.toHaveBeenCalled();
  });

  it('CA-RG-03: con 2 errores aparece el resumen enfocado', async () => {
    jest.spyOn(networkApi, 'listIpv4Networks').mockResolvedValue(listPage([]));
    setup();
    await screen.findByRole('group', { name: 'Servicio que se registra' });
    fireEvent.change(screen.getByLabelText(/Nombre de la cola/), { target: { value: '' } });
    fireEvent.click(screen.getByRole('button', { name: 'Regularizar servicio' }));

    const summary = await screen.findByRole('group', { name: /campos por corregir/ });
    await waitFor(() => expect(summary).toHaveFocus());
    expect(within(summary).getByRole('link', { name: 'Red IPv4' })).toBeVisible();
    expect(networkApi.regularizeProvisioning).not.toHaveBeenCalled();
  });

  it('CA-RG-03 y CA-RG-04: con el formulario válido abre el alertdialog sin llamar a la API, con título, consecuencia y nota', async () => {
    setup();
    await ready();
    const dialog = await openConfirmation();

    expect(
      within(dialog).getByRole('heading', {
        name: '¿Regularizar el servicio de Cuenta de prueba?',
      }),
    ).toBeInTheDocument();
    expect(dialog).toHaveTextContent(
      'Queda registrado como servicio activo de origen «Regularizado»',
    );
    expect(dialog).toHaveTextContent(
      'Solo cambia el registro del sistema. No escribe en el router.',
    );
    expect(within(dialog).getByRole('button', { name: 'Regularizar' })).toBeInTheDocument();
    expect(networkApi.regularizeProvisioning).not.toHaveBeenCalled();
    // CA-RG-05: el foco inicial es el motivo.
    await waitFor(() =>
      expect(within(dialog).getByLabelText(/Motivo de la regularización/)).toHaveFocus(),
    );
  });

  it('CA-RG-05: un motivo corto no llama a la API y deja el error en el campo', async () => {
    setup();
    await ready();
    const dialog = await openConfirmation();
    const reason = within(dialog).getByLabelText(/Motivo de la regularización/);
    fireEvent.change(reason, { target: { value: 'corto' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Regularizar' }));

    expect(
      await within(dialog).findByText('Escribe un motivo de 10 a 500 caracteres.'),
    ).toBeInTheDocument();
    await waitFor(() => expect(reason).toHaveFocus());
    expect(networkApi.regularizeProvisioning).not.toHaveBeenCalled();
  });

  it('CA-RG-07: «Cancelar» cierra el diálogo y devuelve el foco a «Regularizar servicio»', async () => {
    setup();
    await ready();
    const dialog = await openConfirmation();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancelar' }));

    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Regularizar servicio' })).toHaveFocus(),
    );
  });

  it('CA-RG-09 y CA-RG-10: envía el payload de siempre con el motivo recortado y muestra el resultado con foco en su título', async () => {
    setup();
    await ready();
    fireEvent.change(screen.getByLabelText(/Dirección IPv4/), {
      target: { value: ' 192.0.2.10 ' },
    });
    const dialog = await openConfirmation();
    fireEvent.change(within(dialog).getByLabelText(/Motivo de la regularización/), {
      target: { value: `  ${VALID_REASON}  ` },
    });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Regularizar' }));

    await waitFor(() =>
      expect(networkApi.regularizeProvisioning).toHaveBeenCalledWith({
        executionOrderId: 'order-1',
        routerId: router.id,
        ipv4NetworkId: ipv4Network.id,
        requestedIp: '192.0.2.10',
        controlParams: { method: 'SIMPLE_QUEUE_STATIC_IP', queueName: 'cola-ot-1001' },
        reason: VALID_REASON,
      }),
    );
    const title = await screen.findByRole('heading', { name: 'Servicio regularizado' });
    await waitFor(() => expect(title).toHaveFocus());
    expect(screen.getByText('Activo')).toBeInTheDocument();
    expect(screen.getByText('Regularizado')).toBeInTheDocument();
    expect(screen.getByText('192.0.2.10')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Copiar dirección IP 192\.0\.2\.10/ })).toBeVisible();
    expect(screen.getByText('/queue simple add name=cola-ot-1001')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Volver a la cola' })).toHaveAttribute(
      'href',
      '/dashboard/network/provisioning',
    );
    expect(screen.getByRole('link', { name: 'Abrir orden' })).toHaveAttribute(
      'href',
      '/dashboard/operations/execution-orders?executionOrderId=order-1',
    );
    expect(screen.queryByRole('alertdialog')).toBeNull();
  });

  it('copia la instrucción manual y avisa; si falla, muestra «No pudimos copiar»', async () => {
    setup();
    await ready();
    const dialog = await openConfirmation();
    fireEvent.change(within(dialog).getByLabelText(/Motivo de la regularización/), {
      target: { value: VALID_REASON },
    });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Regularizar' }));
    await screen.findByRole('heading', { name: 'Servicio regularizado' });

    const writeText = jest.fn().mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error());
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    fireEvent.click(screen.getByRole('button', { name: 'Copiar instrucción' }));
    expect(await screen.findByText('Instrucción copiada.')).toBeInTheDocument();
    expect(writeText).toHaveBeenCalledWith('/queue simple add name=cola-ot-1001');

    fireEvent.click(screen.getByRole('button', { name: 'Copiar instrucción' }));
    expect(await screen.findByText('No pudimos copiar')).toBeInTheDocument();
    expect(screen.getByText('Selecciona el texto y cópialo manualmente.')).toBeInTheDocument();
  });

  it('CA-RG-08: un error del servidor aparece dentro del diálogo, traducido y sin código, y conserva el motivo', async () => {
    jest
      .spyOn(networkApi, 'regularizeProvisioning')
      .mockRejectedValue(new ApiError(409, 'IP_IN_USE', 'en uso'));
    setup();
    await ready();
    const dialog = await openConfirmation();
    const reason = within(dialog).getByLabelText(/Motivo de la regularización/);
    fireEvent.change(reason, { target: { value: VALID_REASON } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Regularizar' }));

    expect(
      await within(dialog).findByText(
        'La dirección ya está en uso. Actualiza la disponibilidad o elige otra.',
      ),
    ).toBeInTheDocument();
    expect(dialog).not.toHaveTextContent('IP_IN_USE');
    expect(reason).toHaveValue(VALID_REASON);
    expect(screen.getByRole('alertdialog')).toBeInTheDocument();
  });

  it('CA-RG-12: con las reservas pausadas el botón queda aria-disabled, la alerta es visible y no abre el diálogo', async () => {
    jest.spyOn(networkApi, 'getProvisioningMeta').mockResolvedValue({ reservationsPaused: true });
    setup();
    await ready();

    expect(
      await screen.findByText('Las reservas están pausadas temporalmente. Inténtalo más tarde.'),
    ).toBeInTheDocument();
    const primary = screen.getByRole('button', { name: 'Regularizar servicio' });
    expect(primary).toHaveAttribute('aria-disabled', 'true');
    fireEvent.click(primary);
    expect(screen.queryByRole('alertdialog')).toBeNull();
  });

  it('usa el 409 de pausa si quien regulariza no puede leer el metadato: cierra el diálogo y deja la alerta', async () => {
    mockHasPermission.mockImplementation(
      (key) => key === AccessPermissionKey.NETWORK_PROVISIONING_REGULARIZE,
    );
    jest
      .spyOn(networkApi, 'regularizeProvisioning')
      .mockRejectedValue(new ApiError(409, 'RESERVATIONS_PAUSED', 'Pausa vigente'));
    setup();
    await ready();
    const dialog = await openConfirmation();
    fireEvent.change(within(dialog).getByLabelText(/Motivo de la regularización/), {
      target: { value: VALID_REASON },
    });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Regularizar' }));

    expect(
      await screen.findByText('Las reservas están pausadas temporalmente. Inténtalo más tarde.'),
    ).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    expect(networkApi.getProvisioningMeta).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Regularizar servicio' })).toHaveAttribute(
      'aria-disabled',
      'true',
    );
  });

  it('conserva la pausa del servidor si falla una consulta de metadatos anterior', async () => {
    let rejectMetadata: (cause: Error) => void = () => undefined;
    jest.spyOn(networkApi, 'getProvisioningMeta').mockImplementation(
      () =>
        new Promise((_resolve, reject) => {
          rejectMetadata = reject;
        }),
    );
    jest
      .spyOn(networkApi, 'regularizeProvisioning')
      .mockRejectedValue(new ApiError(409, 'RESERVATIONS_PAUSED', 'Pausa vigente'));
    setup();
    await ready();
    const dialog = await openConfirmation();
    fireEvent.change(within(dialog).getByLabelText(/Motivo de la regularización/), {
      target: { value: VALID_REASON },
    });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Regularizar' }));
    await screen.findByText('Las reservas están pausadas temporalmente. Inténtalo más tarde.');

    await act(async () => rejectMetadata(new Error('No fue posible leer el estado.')));
    expect(screen.getByRole('button', { name: 'Regularizar servicio' })).toHaveAttribute(
      'aria-disabled',
      'true',
    );
    expect(
      screen.getByText('Las reservas están pausadas temporalmente. Inténtalo más tarde.'),
    ).toBeInTheDocument();
  });

  it('avisa si la red elegida no tiene direcciones libres', async () => {
    jest
      .spyOn(networkApi, 'listIpv4Networks')
      .mockResolvedValue(
        listPage([
          { ...ipv4Network, occupancy: { total: 253, reserved: 0, active: 253, free: 0 } },
        ]),
      );
    setup();
    await ready();

    expect(
      screen.getByText(
        'Esta red no tiene direcciones libres. Elige otra red o revisa su rango y exclusiones.',
      ),
    ).toBeInTheDocument();
  });

  it('CA-RG-14: «Cancelar» sin cambios vuelve a la cola sin preguntar; con cambios pide confirmar', async () => {
    setup();
    await ready();
    fireEvent.click(screen.getByRole('button', { name: 'Cancelar' }));
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(mockReplace).toHaveBeenCalledWith('/dashboard/network/provisioning');

    mockReplace.mockClear();
    fireEvent.change(screen.getByLabelText(/Nombre de la cola/), {
      target: { value: 'otra-cola' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Cancelar' }));
    const leave = await screen.findByRole('alertdialog', { name: '¿Salir sin guardar?' });
    expect(mockReplace).not.toHaveBeenCalled();
    fireEvent.click(within(leave).getByRole('button', { name: 'Salir sin guardar' }));
    await waitFor(() =>
      expect(mockReplace).toHaveBeenCalledWith('/dashboard/network/provisioning'),
    );
  });

  it('CA-RG-16: ningún texto contiene «Guardar regularización», «Reintentar», «Gateway», «OT de» ni códigos', async () => {
    setup();
    await ready();
    const text = document.body.textContent ?? '';

    expect(text).not.toMatch(/Guardar regularización|Reintentar|Gateway|Orden de trabajo/);
    expect(text).not.toMatch(/\b[A-Z]{3,}_[A-Z_]{3,}\b/);
  });

  it('sin violaciones de accesibilidad (axe) con el formulario listo', async () => {
    const { container } = setup();
    await ready();
    expect(await axe(container)).toHaveNoViolations();
  });

  it('CA-RG-09: con contrato y método PCQ envía contractId y la lista de direcciones de la tarifa', async () => {
    jest.spyOn(networkApi, 'getProvisioningContext').mockResolvedValue({
      ...orderContext,
      contracts: [
        {
          id: 'contract-1',
          alias: 'Contrato de prueba',
          status: 'ACTIVE',
          plan: orderContext.plan,
        },
      ],
    });
    jest
      .spyOn(networkApi, 'listRouters')
      .mockResolvedValue(
        listPage([
          { ...router, supportedControlMethods: ['SIMPLE_QUEUE_STATIC_IP', 'PCQ_ADDRESS_LIST'] },
        ]),
      );
    setup();
    await ready();

    fireEvent.click(screen.getByRole('combobox', { name: 'Método de control' }));
    fireEvent.click(await screen.findByRole('option', { name: 'Lista de direcciones PCQ' }));
    expect(screen.getByLabelText(/Lista de direcciones PCQ/)).toHaveValue('plan-50');
    fireEvent.click(screen.getByRole('combobox', { name: /Contrato/ }));
    fireEvent.click(await screen.findByRole('option', { name: 'Contrato de prueba' }));
    const dialog = await openConfirmation();
    fireEvent.change(within(dialog).getByLabelText(/Motivo de la regularización/), {
      target: { value: VALID_REASON },
    });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Regularizar' }));

    await waitFor(() =>
      expect(networkApi.regularizeProvisioning).toHaveBeenCalledWith({
        executionOrderId: 'order-1',
        routerId: router.id,
        ipv4NetworkId: ipv4Network.id,
        controlParams: { method: 'PCQ_ADDRESS_LIST', addressList: 'plan-50' },
        contractId: 'contract-1',
        reason: VALID_REASON,
      }),
    );
  });

  it('CA-RG-05: un motivo de más de 500 caracteres no llama a la API y deja el error en el campo', async () => {
    setup();
    await ready();
    const dialog = await openConfirmation();
    const reason = within(dialog).getByLabelText(/Motivo de la regularización/);
    fireEvent.change(reason, { target: { value: 'x'.repeat(501) } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Regularizar' }));

    expect(
      await within(dialog).findByText('Escribe un motivo de 10 a 500 caracteres.'),
    ).toBeInTheDocument();
    await waitFor(() => expect(reason).toHaveFocus());
    expect(networkApi.regularizeProvisioning).not.toHaveBeenCalled();
  });

  it('CA-RG-08: tras el error del servidor el foco queda en «Regularizar» y el diálogo sigue abierto', async () => {
    jest
      .spyOn(networkApi, 'regularizeProvisioning')
      .mockRejectedValue(new ApiError(409, 'IP_IN_USE', 'en uso'));
    setup();
    await ready();
    const dialog = await openConfirmation();
    fireEvent.change(within(dialog).getByLabelText(/Motivo de la regularización/), {
      target: { value: VALID_REASON },
    });
    const confirmButton = within(dialog).getByRole('button', { name: 'Regularizar' });
    confirmButton.focus();
    fireEvent.click(confirmButton);

    await within(dialog).findByText(/ya está en uso/);
    await waitFor(() => expect(confirmButton).not.toHaveAttribute('aria-busy', 'true'));
    expect(confirmButton).toHaveFocus();
    expect(within(dialog).getByRole('button', { name: 'Cancelar' })).toBeEnabled();
  });

  it('CA-RG-11: tras el resultado «Volver a la cola» conserva queue y page de origen', async () => {
    setup(
      `executionOrderId=order-1&returnTo=${encodeURIComponent('/dashboard/network/provisioning?queue=CLOSED_UNPROVISIONED&page=3')}`,
    );
    await ready();
    const dialog = await openConfirmation();
    fireEvent.change(within(dialog).getByLabelText(/Motivo de la regularización/), {
      target: { value: VALID_REASON },
    });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Regularizar' }));

    await screen.findByRole('heading', { name: 'Servicio regularizado' });
    const back = screen.getByRole('link', { name: 'Volver a la cola' });
    expect(back).toHaveAttribute(
      'href',
      '/dashboard/network/provisioning?queue=CLOSED_UNPROVISIONED&page=3',
    );
    // `replace`: «atrás» desde la cola no vuelve a la página de regularizar ya resuelta.
    expect(back).toHaveAttribute('data-replace', 'true');
  });

  it('CA-RG-14: tras el resultado la guardia ya no pregunta al salir', async () => {
    setup();
    await ready();
    fireEvent.change(screen.getByLabelText(/Nombre de la cola/), {
      target: { value: 'otra-cola' },
    });
    const beforeUnload = () => {
      const event = new Event('beforeunload', { cancelable: true });
      window.dispatchEvent(event);
      return event.defaultPrevented;
    };
    await waitFor(() => expect(beforeUnload()).toBe(true));

    const dialog = await openConfirmation();
    fireEvent.change(within(dialog).getByLabelText(/Motivo de la regularización/), {
      target: { value: VALID_REASON },
    });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Regularizar' }));
    await screen.findByRole('heading', { name: 'Servicio regularizado' });

    expect(beforeUnload()).toBe(false);
    const proceed = jest.fn();
    // `guardLeave` devuelve true solo si una guardia interceptó la salida.
    expect(guardLeave(proceed)).toBe(false);
    expect(proceed).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('alertdialog')).toBeNull();
  });

  const pcqRouter: RouterListDto = {
    ...router,
    supportedControlMethods: ['SIMPLE_QUEUE_STATIC_IP', 'PCQ_ADDRESS_LIST'],
  };
  const pcqNetwork: Ipv4NetworkExtendedDto = {
    ...ipv4Network,
    defaultControlMethod: 'PCQ_ADDRESS_LIST',
  };
  const twoContracts: ProvisioningOrderContextDto = {
    ...orderContext,
    contracts: [
      { id: 'contract-1', alias: 'Contrato hogar', status: 'ACTIVE', plan: orderContext.plan },
      {
        id: 'contract-2',
        alias: 'Contrato local',
        status: 'ACTIVE',
        plan: { planId: 'plan-2', downloadMbps: 200, uploadMbps: 40, pcqAddressList: 'plan-200' },
      },
      { id: 'contract-3', alias: 'Contrato sin plan', status: 'ACTIVE', plan: null },
      {
        id: 'contract-4',
        alias: 'Contrato sin lista',
        status: 'ACTIVE',
        plan: { planId: 'plan-4', downloadMbps: 20, uploadMbps: 5, pcqAddressList: null },
      },
    ],
  };

  async function setupPcq() {
    jest.spyOn(networkApi, 'getProvisioningContext').mockResolvedValue(twoContracts);
    jest.spyOn(networkApi, 'listRouters').mockResolvedValue(listPage([pcqRouter]));
    jest.spyOn(networkApi, 'listIpv4Networks').mockResolvedValue(listPage([pcqNetwork]));
    const view = setup();
    await ready();
    return view;
  }

  async function choose(combobox: string | RegExp, option: string) {
    fireEvent.click(screen.getByRole('combobox', { name: combobox }));
    fireEvent.click(await screen.findByRole('option', { name: option }));
  }

  const listField = () => screen.getByRole('textbox', { name: /Lista de direcciones PCQ/ });
  const orderData = () => screen.getByRole('group', { name: 'Datos de la orden' });
  const USE_PLAN_LIST = 'Usar la lista del plan';

  async function regularize() {
    const dialog = await openConfirmation();
    fireEvent.change(within(dialog).getByLabelText(/Motivo de la regularización/), {
      target: { value: VALID_REASON },
    });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Regularizar' }));
    await waitFor(() => expect(networkApi.regularizeProvisioning).toHaveBeenCalled());
  }

  it('el plan mostrado y la lista enviada son los del contrato elegido, no los de otro', async () => {
    await setupPcq();
    expect(listField()).toHaveValue('plan-50');

    await choose(/Contrato/, 'Contrato local');

    expect(listField()).toHaveValue('plan-200');
    expect(within(orderData()).getByText('200 / 40 Mbps')).toBeInTheDocument();
    await regularize();
    expect(networkApi.regularizeProvisioning).toHaveBeenCalledWith(
      expect.objectContaining({
        contractId: 'contract-2',
        controlParams: { method: 'PCQ_ADDRESS_LIST', addressList: 'plan-200' },
      }),
    );
  });

  it('un contrato sin plan no hereda plan ni lista, y con la lista vacía no se envía', async () => {
    await setupPcq();

    await choose(/Contrato/, 'Contrato sin plan');

    expect(listField()).toHaveValue('');
    expect(within(orderData()).getByText('Sin plan asociado')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: USE_PLAN_LIST })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Regularizar servicio' }));
    expect(await screen.findByText('Ingresa la lista de direcciones PCQ.')).toBeInTheDocument();
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(networkApi.regularizeProvisioning).not.toHaveBeenCalled();
  });

  it('conserva la lista escrita al cambiar de contrato y ofrece la del plan', async () => {
    await setupPcq();
    fireEvent.change(listField(), { target: { value: 'lista-manual' } });

    await choose(/Contrato/, 'Contrato local');

    expect(listField()).toHaveValue('lista-manual');
    expect(listField()).toHaveAccessibleDescription(/^La lista del plan es plan-200 ?\.$/);
    fireEvent.click(screen.getByRole('button', { name: USE_PLAN_LIST }));
    expect(listField()).toHaveValue('plan-200');
    expect(listField()).toHaveFocus();
    expect(screen.queryByRole('button', { name: USE_PLAN_LIST })).toBeNull();
    // Tras usar la del plan, vuelve a seguir al contrato.
    await choose(/Contrato/, 'Contrato hogar');
    expect(listField()).toHaveValue('plan-50');
  });

  it('si el plan no tiene lista registrada, el aviso lo dice y no bloquea el envío', async () => {
    await setupPcq();
    fireEvent.change(listField(), { target: { value: 'plan-50-manual' } });

    await choose(/Contrato/, 'Contrato sin lista');

    expect(listField()).toHaveValue('plan-50-manual');
    expect(listField()).toHaveAccessibleDescription(
      'No hay una lista registrada para el plan. Revisa la que escribiste.',
    );
    expect(screen.queryByRole('button', { name: USE_PLAN_LIST })).toBeNull();
    await regularize();
    expect(networkApi.regularizeProvisioning).toHaveBeenCalledWith(
      expect.objectContaining({
        controlParams: { method: 'PCQ_ADDRESS_LIST', addressList: 'plan-50-manual' },
      }),
    );
  });

  it('el aviso de la lista no cambia al seguir escribiendo y no tiene violaciones de axe', async () => {
    const { container } = await setupPcq();
    fireEvent.change(listField(), { target: { value: 'otra' } });
    const notice = screen.getByText('plan-50').closest('[role="status"]') as HTMLElement;
    const mutations: MutationRecord[] = [];
    const observer = new MutationObserver((records) => mutations.push(...records));
    observer.observe(notice, { childList: true, characterData: true, subtree: true });

    fireEvent.change(listField(), { target: { value: 'otra-lista' } });

    await act(async () => undefined);
    observer.disconnect();
    expect(mutations).toHaveLength(0);
    expect(await axe(container)).toHaveNoViolations();
  });

  it.each(['Red IPv4', 'Router'])(
    'al cambiar de %s con otro método, el parámetro pasa a ser el sugerido para ese método',
    async (changed) => {
      const otherRouter = { ...pcqRouter, id: 'router-2', name: 'Router Norte' };
      const queueNetwork = { ...ipv4Network, id: 'network-queue', name: 'Red cola' };
      const listNetwork = {
        ...pcqNetwork,
        id: 'network-pcq',
        name: 'Red lista',
        routerId: changed === 'Router' ? otherRouter.id : router.id,
      };
      jest.spyOn(networkApi, 'listRouters').mockResolvedValue(listPage([pcqRouter, otherRouter]));
      jest
        .spyOn(networkApi, 'listIpv4Networks')
        .mockResolvedValue(listPage([queueNetwork, listNetwork]));
      setup();
      await ready();
      fireEvent.change(screen.getByRole('textbox', { name: /Nombre de la cola/ }), {
        target: { value: 'cola-manual' },
      });

      await (changed === 'Router'
        ? choose('Router', 'Router Norte')
        : choose('Red IPv4', 'Red lista · 192.0.2.0/24'));
      expect(listField()).toHaveValue('plan-50');

      fireEvent.change(listField(), { target: { value: 'lista-manual' } });
      await (changed === 'Router'
        ? choose('Router', router.name)
        : choose('Red IPv4', 'Red cola · 192.0.2.0/24'));
      expect(screen.getByRole('textbox', { name: /Nombre de la cola/ })).toHaveValue(
        'cola-ot-1001',
      );
    },
  );

  it('si la red elegida mantiene el método, conserva lo escrito', async () => {
    jest
      .spyOn(networkApi, 'listIpv4Networks')
      .mockResolvedValue(
        listPage([ipv4Network, { ...ipv4Network, id: 'network-2', name: 'Red 2' }]),
      );
    setup();
    await ready();
    fireEvent.change(screen.getByRole('textbox', { name: /Nombre de la cola/ }), {
      target: { value: 'cola-manual' },
    });

    fireEvent.click(screen.getByRole('combobox', { name: 'Red IPv4' }));
    fireEvent.click(await screen.findByRole('option', { name: 'Red 2 · 192.0.2.0/24' }));

    expect(screen.getByRole('textbox', { name: /Nombre de la cola/ })).toHaveValue('cola-manual');
  });

  it('al cambiar el método de control, el parámetro pasa a ser el sugerido en los dos sentidos', async () => {
    jest.spyOn(networkApi, 'listRouters').mockResolvedValue(listPage([pcqRouter]));
    setup();
    await ready();
    const queueField = () => screen.getByRole('textbox', { name: /Nombre de la cola/ });
    fireEvent.change(queueField(), { target: { value: 'cola-manual' } });

    await choose('Método de control', 'Lista de direcciones PCQ');
    expect(listField()).toHaveValue('plan-50');

    fireEvent.change(listField(), { target: { value: 'lista-manual' } });
    await choose('Método de control', 'Cola simple por IP fija');
    expect(queueField()).toHaveValue('cola-ot-1001');
  });

  it('el error del parámetro desaparece cuando el contrato o «Usar la lista del plan» llenan el campo', async () => {
    await setupPcq();
    const submit = () =>
      fireEvent.click(screen.getByRole('button', { name: 'Regularizar servicio' }));
    const error = () => screen.queryByText('Ingresa la lista de direcciones PCQ.');
    await choose(/Contrato/, 'Contrato sin plan');
    submit();
    expect(error()).toBeInTheDocument();

    await choose(/Contrato/, 'Contrato local');
    expect(listField()).toHaveValue('plan-200');
    expect(error()).toBeNull();

    fireEvent.change(listField(), { target: { value: '' } });
    submit();
    expect(error()).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: USE_PLAN_LIST }));
    expect(error()).toBeNull();
  });
});
