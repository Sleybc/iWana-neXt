import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { Ipv4NetworkExtendedDto, RouterInterfaceDto } from '@iwana/shared';
import { emptyPageListMeta } from '@/lib/list-meta';
import { ApiError, networkApi } from '@/lib/api-client';
import { Ipv4NetworkEditDialog } from './Ipv4NetworkEditDialog';

const currentInterface: RouterInterfaceDto = {
  id: '22222222-2222-4222-8222-222222222222',
  routerId: '11111111-1111-4111-8111-111111111111',
  name: 'bridge-clientes',
  kind: 'BRIDGE',
  notes: null,
  status: 'ACTIVE',
  ipv4AddressCount: 1,
  networkCount: 1,
  version: 2,
  createdAt: '2026-10-26T12:00:00.000Z',
  updatedAt: '2026-10-26T12:00:00.000Z',
};

const nextInterface: RouterInterfaceDto = {
  ...currentInterface,
  id: '33333333-3333-4333-8333-333333333333',
  name: 'ethernet-clientes',
  networkCount: 0,
  version: 4,
};

const network: Ipv4NetworkExtendedDto = {
  id: '44444444-4444-4444-8444-444444444444',
  routerId: '11111111-1111-4111-8111-111111111111',
  routerName: 'Router de prueba',
  name: 'Red clientes',
  cidr: '192.0.2.0/24',
  gateway: '192.0.2.254',
  assignableFrom: '192.0.2.10',
  assignableTo: '192.0.2.200',
  excludedIps: [],
  interfaceId: currentInterface.id,
  interface: { id: currentInterface.id, name: currentInterface.name, status: 'ACTIVE' },
  reservationAvailability: { available: true, reason: null },
  defaultControlMethod: 'SIMPLE_QUEUE_STATIC_IP',
  status: 'ACTIVE',
  occupancy: { total: 191, reserved: 0, active: 0, free: 191 },
  version: 3,
  createdAt: '2026-10-26T12:00:00.000Z',
  updatedAt: '2026-10-26T12:00:00.000Z',
};

// El Select del DS es un combobox: se espera a que termine de cargar las interfaces y se abre.
async function openInterfaceSelect() {
  const combobox = await screen.findByRole('combobox', { name: 'Interfaz asociada' });
  await waitFor(() => expect(combobox).toBeEnabled());
  fireEvent.click(combobox);
}

describe('Ipv4NetworkEditDialog · «Editar red IPv4» en un diálogo', () => {
  beforeEach(() => {
    jest.restoreAllMocks();
    jest.spyOn(networkApi, 'listRouterInterfaces').mockResolvedValue({
      data: [currentInterface, nextInterface],
      meta: emptyPageListMeta({ page: 1, total: 2, totalPages: 1 }, 100),
    });
    jest.spyOn(networkApi, 'updateIpv4Network').mockResolvedValue(network);
  });

  it('omite la asociación de interfaz en PATCH cuando no se modifica', async () => {
    render(
      <Ipv4NetworkEditDialog
        open
        network={network}
        onClose={jest.fn()}
        onSaved={async () => undefined}
      />,
    );

    await waitFor(() =>
      expect(screen.getByRole('combobox', { name: 'Interfaz asociada' })).toHaveTextContent(
        /bridge-clientes/,
      ),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Guardar cambios' }));

    await waitFor(() => expect(networkApi.updateIpv4Network).toHaveBeenCalled());
    const body = jest.mocked(networkApi.updateIpv4Network).mock.calls[0]?.[1];
    expect(body).not.toHaveProperty('interfaceId');
    expect(body).not.toHaveProperty('interfaceVersion');
  });

  it('envía null para quitar una asociación de interfaz de forma explícita', async () => {
    render(
      <Ipv4NetworkEditDialog
        open
        network={network}
        onClose={jest.fn()}
        onSaved={async () => undefined}
      />,
    );

    await openInterfaceSelect();
    fireEvent.click(await screen.findByRole('option', { name: 'Sin interfaz asociada' }));
    fireEvent.click(screen.getByRole('button', { name: 'Guardar cambios' }));

    await waitFor(() => expect(networkApi.updateIpv4Network).toHaveBeenCalled());
    const body = jest.mocked(networkApi.updateIpv4Network).mock.calls[0]?.[1];
    expect(body).toMatchObject({ interfaceId: null });
    expect(body).not.toHaveProperty('interfaceVersion');
  });

  it('incluye la versión vigente al asociar otra interfaz', async () => {
    render(
      <Ipv4NetworkEditDialog
        open
        network={network}
        onClose={jest.fn()}
        onSaved={async () => undefined}
      />,
    );

    await openInterfaceSelect();
    fireEvent.click(await screen.findByRole('option', { name: /ethernet-clientes/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Guardar cambios' }));

    await waitFor(() => expect(networkApi.updateIpv4Network).toHaveBeenCalled());
    expect(jest.mocked(networkApi.updateIpv4Network).mock.calls[0]?.[1]).toMatchObject({
      interfaceId: nextInterface.id,
      interfaceVersion: nextInterface.version,
    });
  });

  it('CA-RD-17: muestra el bloque y la puerta de enlace solo de lectura y enfoca el primer campo editable', async () => {
    render(
      <Ipv4NetworkEditDialog
        open
        network={network}
        onClose={jest.fn()}
        onSaved={async () => undefined}
      />,
    );

    const dialog = await screen.findByRole('dialog', { name: 'Editar red IPv4' });
    expect(within(dialog).getByText('Bloque de direcciones')).toBeInTheDocument();
    expect(within(dialog).getByText('192.0.2.0/24')).toBeInTheDocument();
    expect(within(dialog).getByText('192.0.2.254')).toBeInTheDocument();
    expect(within(dialog).queryByLabelText(/Puerta de enlace/)).toBeNull();
    await waitFor(() => expect(screen.getByLabelText(/Nombre de la red/)).toHaveFocus());
  });

  it('valida el nombre, enfoca el campo y no envía', async () => {
    render(
      <Ipv4NetworkEditDialog
        open
        network={network}
        onClose={jest.fn()}
        onSaved={async () => undefined}
      />,
    );
    const name = await screen.findByLabelText(/Nombre de la red/);
    fireEvent.change(name, { target: { value: '' } });
    fireEvent.click(screen.getByRole('button', { name: 'Guardar cambios' }));

    expect(await screen.findByText('Ingresa un nombre para la red.')).toBeInTheDocument();
    await waitFor(() => expect(name).toHaveFocus());
    expect(networkApi.updateIpv4Network).not.toHaveBeenCalled();
  });

  it('al guardar recarga la lista y cierra el diálogo', async () => {
    const onClose = jest.fn();
    const onSaved = jest.fn(async () => undefined);
    render(<Ipv4NetworkEditDialog open network={network} onClose={onClose} onSaved={onSaved} />);
    await screen.findByLabelText(/Nombre de la red/);
    fireEvent.click(screen.getByRole('button', { name: 'Guardar cambios' }));
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
    expect(onSaved).toHaveBeenCalledTimes(1);
  });

  it('CA-RD-17: el velo es inerte con cambios sin guardar y cierra sin ellos', async () => {
    const onClose = jest.fn();
    render(
      <Ipv4NetworkEditDialog
        open
        network={network}
        onClose={onClose}
        onSaved={async () => undefined}
      />,
    );
    const name = await screen.findByLabelText(/Nombre de la red/);
    const veil = () => document.querySelector<HTMLElement>('div.absolute.inset-0')!;

    fireEvent.mouseDown(veil());
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));

    onClose.mockClear();
    fireEvent.change(name, { target: { value: 'Red editada' } });
    fireEvent.mouseDown(veil());
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByRole('dialog', { name: 'Editar red IPv4' })).toBeInTheDocument();
  });

  it('cambia nombre, rango, excluidas y método: envía solo los campos editables con la versión vigente', async () => {
    const onClose = jest.fn();
    const onSaved = jest.fn(async () => undefined);
    render(<Ipv4NetworkEditDialog open network={network} onClose={onClose} onSaved={onSaved} />);

    fireEvent.change(await screen.findByLabelText(/Nombre de la red/), {
      target: { value: '  Red de clientes  ' },
    });
    fireEvent.change(screen.getByLabelText(/Primera dirección asignable/), {
      target: { value: '192.0.2.20' },
    });
    fireEvent.change(screen.getByLabelText(/Última dirección asignable/), {
      target: { value: '192.0.2.180' },
    });
    fireEvent.change(screen.getByLabelText(/IP excluidas/), {
      target: { value: '192.0.2.30, 192.0.2.31' },
    });
    fireEvent.click(screen.getByRole('combobox', { name: 'Método de control' }));
    fireEvent.click(await screen.findByRole('option', { name: 'Lista de direcciones PCQ' }));
    fireEvent.click(screen.getByRole('button', { name: 'Guardar cambios' }));

    await waitFor(() =>
      expect(networkApi.updateIpv4Network).toHaveBeenCalledWith(network.id, {
        name: 'Red de clientes',
        assignableFrom: '192.0.2.20',
        assignableTo: '192.0.2.180',
        excludedIps: ['192.0.2.30', '192.0.2.31'],
        defaultControlMethod: 'PCQ_ADDRESS_LIST',
        version: network.version,
      }),
    );
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
    expect(onSaved).toHaveBeenCalledTimes(1);
  });

  it('sin cambios envía las excluidas vacías como [] y la versión', async () => {
    render(
      <Ipv4NetworkEditDialog
        open
        network={network}
        onClose={jest.fn()}
        onSaved={async () => undefined}
      />,
    );
    await screen.findByLabelText(/Nombre de la red/);
    fireEvent.click(screen.getByRole('button', { name: 'Guardar cambios' }));

    await waitFor(() => expect(networkApi.updateIpv4Network).toHaveBeenCalled());
    expect(jest.mocked(networkApi.updateIpv4Network).mock.calls[0]?.[1]).toMatchObject({
      excludedIps: [],
      version: network.version,
    });
  });

  it('un error del servidor se ve dentro del diálogo, traducido y sin código; el diálogo sigue abierto', async () => {
    jest
      .spyOn(networkApi, 'updateIpv4Network')
      .mockRejectedValue(new ApiError(409, 'VERSION_CONFLICT', 'detalle interno'));
    const onClose = jest.fn();
    const onSaved = jest.fn(async () => undefined);
    render(<Ipv4NetworkEditDialog open network={network} onClose={onClose} onSaved={onSaved} />);
    fireEvent.change(await screen.findByLabelText(/Nombre de la red/), {
      target: { value: 'Red editada' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Guardar cambios' }));

    const alert = (await screen.findByText('No se guardaron los cambios')).closest(
      '[role="alert"]',
    );
    expect(alert).toHaveTextContent('El registro cambió mientras lo editabas');
    expect(document.body.textContent).not.toContain('VERSION_CONFLICT');
    expect(document.body.textContent).not.toContain('detalle interno');
    expect(screen.getByLabelText(/Nombre de la red/)).toHaveValue('Red editada');
    expect(onClose).not.toHaveBeenCalled();
    expect(onSaved).not.toHaveBeenCalled();
  });
});
