import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { useRef, useState } from 'react';
import type {
  Ipv4NetworkExtendedDto,
  RouterDetailDto,
  RouterInterfaceDto,
  RouterInterfaceIpv4AddressDto,
} from '@iwana/shared';
import { emptyPageListMeta } from '@/lib/list-meta';
import { ApiError, networkApi, tenantSelfApi } from '@/lib/api-client';
import { NetworkRouterDetailSidePeek } from './NetworkRouterDetailSidePeek';

const mockPush = jest.fn();
const onRouterChanged = jest.fn();

jest.mock('next/navigation', () => ({
  useRouter: (() => {
    let router: Record<string, unknown> | undefined;
    return () => (router ??= { push: mockPush });
  })(),
}));

const router: RouterDetailDto = {
  id: 'router-test',
  name: 'Router de prueba',
  managementHost: '198.51.100.12',
  lanInterface: 'bridge-clientes',
  supportedControlMethods: ['SIMPLE_QUEUE_STATIC_IP'],
  organizationSiteId: null,
  commercialNodeId: null,
  organizationSite: null,
  commercialNode: null,
  status: 'ACTIVE',
  notes: null,
  networkCount: 0,
  interfaceCount: 1,
  legacyLanInterfaceId: null,
  version: 1,
  createdAt: '2026-10-26T12:00:00.000Z',
  updatedAt: '2026-10-26T12:00:00.000Z',
};

const routerInterface: RouterInterfaceDto = {
  id: 'interface-test',
  routerId: router.id,
  name: 'bridge-clientes',
  kind: 'BRIDGE',
  notes: null,
  status: 'ACTIVE',
  ipv4AddressCount: 1,
  networkCount: 0,
  version: 1,
  createdAt: '2026-10-26T12:00:00.000Z',
  updatedAt: '2026-10-26T12:00:00.000Z',
};

const address: RouterInterfaceIpv4AddressDto = {
  id: 'address-test',
  routerId: router.id,
  interfaceId: routerInterface.id,
  addressWithPrefix: '192.0.2.254/24',
  host: '192.0.2.254',
  prefixLength: 24,
  notes: null,
  version: 1,
  createdAt: '2026-10-26T12:00:00.000Z',
  updatedAt: '2026-10-26T12:00:00.000Z',
};

function page<T>(data: T[]) {
  return {
    data,
    meta: emptyPageListMeta({ page: 1, total: data.length, totalPages: data.length ? 1 : 0 }, 20),
  };
}

function SidePeekFocusHarness({ initiallyOpen }: { initiallyOpen: boolean }) {
  const [routerId, setRouterId] = useState<string | null>(initiallyOpen ? router.id : null);
  const listHeadingRef = useRef<HTMLHeadingElement | null>(null);

  return (
    <>
      <h1 ref={listHeadingRef} tabIndex={-1}>
        Routers
      </h1>
      {!initiallyOpen ? (
        <button type="button" onClick={() => setRouterId(router.id)}>
          Abrir detalle
        </button>
      ) : null}
      <NetworkRouterDetailSidePeek
        routerId={routerId}
        canManage
        onRouterChanged={onRouterChanged}
        returnFocusFallbackRef={listHeadingRef}
        onOpenChange={(open) => {
          if (!open) setRouterId(null);
        }}
      />
    </>
  );
}

// La etiqueta de un campo obligatorio lleva un «*» decorativo (aria-hidden) en su texto.
const labelled = (root: HTMLElement, text: string) =>
  within(root).getByLabelText(new RegExp(`^${text}\\s*\\*?$`));
const statusText = () =>
  within(peek())
    .getAllByRole('status')
    .map((el) => el.textContent)
    .join(' | ');
const converted = { interface: routerInterface, address: null, router };
const closeNamed = () => screen.getByRole('button', { name: /^Cerrar Router de prueba$/ });
const peek = () => screen.getByRole('dialog', { name: 'Router de prueba' });
const footerButton = (name: string) => within(peek()).getByRole('button', { name });

async function pickOption(label: string, option: string) {
  fireEvent.click(await screen.findByRole('combobox', { name: label }));
  fireEvent.click(await screen.findByRole('option', { name: option }));
}

async function openPeek(props: Partial<{ canManage: boolean }> = {}) {
  render(
    <NetworkRouterDetailSidePeek
      routerId={router.id}
      canManage={props.canManage ?? true}
      onOpenChange={jest.fn()}
      onRouterChanged={onRouterChanged}
    />,
  );
  await screen.findByRole('heading', { name: 'Datos del router' });
}

describe('NetworkRouterDetailSidePeek · detalle de solo lectura con edición apilada', () => {
  beforeEach(() => {
    jest.restoreAllMocks();
    onRouterChanged.mockReset();
    jest.spyOn(networkApi, 'getRouter').mockResolvedValue(router);
    jest.spyOn(networkApi, 'setRouterStatus');
    jest.spyOn(networkApi, 'listRouterInterfaces').mockResolvedValue(page([routerInterface]));
    jest.spyOn(networkApi, 'listRouterInterfaceAddresses').mockResolvedValue(page([address]));
    jest.spyOn(networkApi, 'listIpv4Networks').mockResolvedValue(page<Ipv4NetworkExtendedDto>([]));
    jest.spyOn(networkApi, 'getCatalogMeta').mockResolvedValue({ ipProtection: 'PENDING' });
    jest.spyOn(networkApi, 'listRouterSiteOptions').mockResolvedValue(page([]));
    jest.spyOn(tenantSelfApi, 'getCoverage').mockResolvedValue({ nodes: [], zones: [] });
  });

  describe('CA-DT-01 y CA-DT-02 (parcial): estructura de solo lectura', () => {
    it('CA-DT-01: peek lg sin formularios, campos, eyebrow ni h3 oculto', async () => {
      await openPeek();
      const el = peek();
      expect(el.className).toContain('md:max-w-[48rem]');
      expect(el.querySelector('form, input, select, textarea')).toBeNull();
      expect(within(el).queryByText('Catálogo de red')).not.toBeInTheDocument();
      expect(within(el).queryByText('Información del router')).not.toBeInTheDocument();
      expect(within(el).getByRole('heading', { name: 'Datos del router' })).toBeInTheDocument();
    });

    it('CA-DT-02 (parcial, se completa en la ola 6): nombre, «Sede · Nodo», chips y × con nombre distinto del pie', async () => {
      await openPeek();
      expect(peek()).toHaveAccessibleName('Router de prueba');
      expect(
        within(peek()).getByText('Sin sede asociada · Sin nodo comercial'),
      ).toBeInTheDocument();
      expect(within(peek()).getByText('Activo en el catálogo')).toBeInTheDocument();
      expect(within(peek()).getByText('1 interfaz')).toBeInTheDocument();
      expect(within(peek()).getByText('0 redes IPv4')).toBeInTheDocument();
      expect(closeNamed()).toHaveAccessibleName('Cerrar Router de prueba');
      expect(footerButton('Cerrar')).toBeInTheDocument();
      // Hasta la ola 6 la dirección de gestión es el texto vigente, sin «Copiar».
      expect(within(peek()).getByText('198.51.100.12')).toBeInTheDocument();
      expect(within(peek()).queryByRole('button', { name: /Copiar/ })).not.toBeInTheDocument();
    });

    it('el foco inicial va al título del router', async () => {
      await openPeek();
      await waitFor(() =>
        expect(within(peek()).getByRole('heading', { name: 'Router de prueba' })).toHaveFocus(),
      );
    });
  });

  describe('CA-DT-03 y CA-DT-14: pie y permisos', () => {
    it('router activo: Cerrar, Editar router y Desactivar router', async () => {
      await openPeek();
      expect(footerButton('Editar router')).toBeInTheDocument();
      expect(footerButton('Desactivar router')).toBeInTheDocument();
      expect(within(peek()).queryByRole('button', { name: 'Activar router' })).toBeNull();
    });

    it('router inactivo: «Activar router» y la frase de reservas', async () => {
      jest.spyOn(networkApi, 'getRouter').mockResolvedValue({ ...router, status: 'INACTIVE' });
      await openPeek();
      expect(footerButton('Activar router')).toBeInTheDocument();
      expect(
        within(peek()).getByText('Sin reservas nuevas: el router está inactivo.'),
      ).toBeInTheDocument();
    });

    it('CA-DT-14 y R9: sin permiso de gestión el pie solo trae Cerrar y no hay acciones de escritura', async () => {
      jest.spyOn(networkApi, 'getCatalogMeta').mockResolvedValue({ ipProtection: 'ACTIVE' });
      jest.spyOn(networkApi, 'getRouter').mockResolvedValue({ ...router, lanInterface: 'ether1' });
      await openPeek({ canManage: false });
      fireEvent.click(screen.getByRole('button', { name: 'Ver direcciones (1)' }));
      await screen.findByText(address.addressWithPrefix);
      expect(footerButton('Cerrar')).toBeInTheDocument();
      for (const name of [
        'Editar router',
        'Desactivar router',
        'Agregar interfaz',
        'Agregar dirección',
        'Corregir dirección',
        'Convertir en interfaz',
        'Agregar red',
      ]) {
        expect(within(peek()).queryByRole('button', { name })).toBeNull();
      }
    });

    it('CA-RD-11: «Agregar red» abre la página de red con el router y el retorno a este detalle', async () => {
      mockPush.mockClear();
      await openPeek();

      fireEvent.click(within(peek()).getByRole('button', { name: 'Agregar red' }));

      const url = new URL(mockPush.mock.calls[0]?.[0] as string, 'http://localhost');
      expect(url.pathname).toBe('/dashboard/network/ipv4-networks/new');
      expect(url.searchParams.get('routerId')).toBe(router.id);
      expect(url.searchParams.get('returnTo')).toBe(
        `/dashboard/network/routers?routerId=${router.id}`,
      );
    });

    it('CA-DT-14: un router inexistente o de otra empresa muestra «No encontramos este router» sin datos', async () => {
      jest
        .spyOn(networkApi, 'getRouter')
        .mockRejectedValue(new ApiError(404, 'RESOURCE_NOT_FOUND', 'no existe'));
      render(<NetworkRouterDetailSidePeek routerId="otro" canManage onOpenChange={jest.fn()} />);
      expect(await screen.findByText('No encontramos este router')).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Volver a cargar' })).toBeNull();
      expect(screen.queryByRole('button', { name: 'Editar router' })).toBeNull();
      expect(screen.queryByText('198.51.100.12')).toBeNull();
      expect(screen.getByRole('button', { name: 'Cerrar' })).toBeInTheDocument();
    });

    it('un error al cargar ofrece «Volver a cargar», nunca «Reintentar»', async () => {
      jest.spyOn(networkApi, 'getRouter').mockRejectedValue(new ApiError(500, 'X', 'falló'));
      render(<NetworkRouterDetailSidePeek routerId="x" canManage onOpenChange={jest.fn()} />);
      expect(await screen.findByRole('button', { name: 'Volver a cargar' })).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Reintentar' })).toBeNull();
    });
  });

  describe('CA-DT-04: Editar router', () => {
    it('abre el Dialog md del flujo 1 sobre el peek; Escape cierra solo el diálogo; al guardar muestra «Cambios guardados.»', async () => {
      const onOpenChange = jest.fn();
      jest.spyOn(networkApi, 'updateRouter').mockResolvedValue(router);
      render(
        <NetworkRouterDetailSidePeek
          routerId={router.id}
          canManage
          onOpenChange={onOpenChange}
          onRouterChanged={onRouterChanged}
        />,
      );
      await screen.findByRole('heading', { name: 'Datos del router' });
      fireEvent.click(footerButton('Editar router'));
      const dialog = await screen.findByRole('dialog', { name: 'Editar router' });
      expect(dialog.className).toContain('36rem');
      expect(peek()).toBeInTheDocument();

      fireEvent.keyDown(document, { key: 'Escape' });
      await waitFor(() =>
        expect(screen.queryByRole('dialog', { name: 'Editar router' })).toBeNull(),
      );
      expect(onOpenChange).not.toHaveBeenCalled();
      expect(peek()).toBeInTheDocument();

      fireEvent.click(footerButton('Editar router'));
      await screen.findByRole('dialog', { name: 'Editar router' });
      fireEvent.click(screen.getByRole('button', { name: 'Guardar cambios' }));
      await waitFor(() =>
        expect(networkApi.updateRouter).toHaveBeenCalledWith(router.id, { version: 1 }),
      );
      await waitFor(() => expect(statusText()).toContain('Cambios guardados.'));
      expect(onRouterChanged).toHaveBeenCalled();
      expect(screen.queryByRole('dialog', { name: 'Editar router' })).toBeNull();
    });
  });

  describe('CA-DT-05 y CA-DT-13: formularios apilados y payloads', () => {
    it('Agregar interfaz abre un Dialog sm y envía solo nombre y clase', async () => {
      jest.spyOn(networkApi, 'createRouterInterface').mockResolvedValue(routerInterface);
      await openPeek();
      fireEvent.click(within(peek()).getByRole('button', { name: 'Agregar interfaz' }));
      const dialog = await screen.findByRole('dialog', { name: 'Agregar interfaz' });
      expect(dialog.className).toContain('28rem');
      fireEvent.change(labelled(dialog, 'Nombre de la interfaz'), {
        target: { value: 'uplink-norte' },
      });
      await pickOption('Clase de interfaz', 'Física');
      fireEvent.click(within(dialog).getByRole('button', { name: 'Guardar interfaz' }));
      await waitFor(() =>
        expect(networkApi.createRouterInterface).toHaveBeenCalledWith(router.id, {
          name: 'uplink-norte',
          kind: 'PHYSICAL',
        }),
      );
      await waitFor(() => expect(statusText()).toContain('Interfaz agregada.'));
    });

    it('Convertir referencia LAN abre un Dialog md con routerVersion y sin tomar la IP del texto anterior', async () => {
      jest.spyOn(networkApi, 'getRouter').mockResolvedValue({ ...router, lanInterface: 'ether1' });
      jest.spyOn(networkApi, 'getCatalogMeta').mockResolvedValue({ ipProtection: 'ACTIVE' });
      jest.spyOn(networkApi, 'convertLegacyLanInterface').mockResolvedValue(converted);
      await openPeek();
      fireEvent.click(within(peek()).getByRole('button', { name: 'Convertir en interfaz' }));
      const dialog = await screen.findByRole('dialog', { name: 'Convertir referencia LAN' });
      expect(dialog.className).toContain('36rem');
      expect(labelled(dialog, 'Nombre de la interfaz')).toHaveValue('ether1');
      expect(
        within(dialog).getByText('No se toma del texto anterior. Escríbela solo si la conoces.'),
      ).toBeInTheDocument();
      await pickOption('Clase de interfaz', 'Puente (bridge)');
      fireEvent.click(within(dialog).getByRole('button', { name: 'Confirmar interfaz' }));
      await waitFor(() =>
        expect(networkApi.convertLegacyLanInterface).toHaveBeenCalledWith(router.id, {
          convertLegacyLan: true,
          routerVersion: 1,
          name: 'ether1',
          kind: 'BRIDGE',
        }),
      );
    });

    it('protección activa y dirección vacía: la conversión se envía sin fallar en silencio y sin el campo address', async () => {
      jest.spyOn(networkApi, 'getRouter').mockResolvedValue({ ...router, lanInterface: 'ether1' });
      jest.spyOn(networkApi, 'getCatalogMeta').mockResolvedValue({ ipProtection: 'ACTIVE' });
      jest.spyOn(networkApi, 'convertLegacyLanInterface').mockResolvedValue(converted);
      await openPeek();
      fireEvent.click(within(peek()).getByRole('button', { name: 'Convertir en interfaz' }));
      const dialog = await screen.findByRole('dialog', { name: 'Convertir referencia LAN' });
      // Con la protección activa el campo opcional existe y se deja vacío.
      expect(within(dialog).getByRole('textbox', { name: 'Dirección con prefijo' })).toHaveValue(
        '',
      );
      await pickOption('Clase de interfaz', 'Física');
      fireEvent.click(within(dialog).getByRole('button', { name: 'Confirmar interfaz' }));

      await waitFor(() => expect(networkApi.convertLegacyLanInterface).toHaveBeenCalledTimes(1));
      const body = jest.mocked(networkApi.convertLegacyLanInterface).mock.calls[0]?.[1];
      expect(body).toEqual({
        convertLegacyLan: true,
        routerVersion: 1,
        name: 'ether1',
        kind: 'PHYSICAL',
      });
      expect(body).not.toHaveProperty('address');
      await waitFor(() =>
        expect(screen.queryByRole('dialog', { name: 'Convertir referencia LAN' })).toBeNull(),
      );
    });

    it('Agregar dirección abre un Dialog sm; Corregir dirección, un Dialog md', async () => {
      jest.spyOn(networkApi, 'getCatalogMeta').mockResolvedValue({ ipProtection: 'ACTIVE' });
      jest.spyOn(networkApi, 'createRouterInterfaceAddress').mockResolvedValue(address);
      await openPeek();
      fireEvent.click(screen.getByRole('button', { name: 'Ver direcciones (1)' }));
      await screen.findByText(address.addressWithPrefix);
      expect(
        screen.getByRole('list', { name: 'Direcciones de bridge-clientes' }),
      ).toBeInTheDocument();

      fireEvent.click(within(peek()).getByRole('button', { name: 'Agregar dirección' }));
      const add = await screen.findByRole('dialog', { name: 'Agregar dirección' });
      expect(add.className).toContain('28rem');
      expect(
        within(add).getByText(
          'Se protege como infraestructura: no se asigna a ningún servicio. Puedes registrar un /32.',
        ),
      ).toBeInTheDocument();
      fireEvent.change(labelled(add, 'Dirección con prefijo'), {
        target: { value: '192.0.2.10/24' },
      });
      fireEvent.click(within(add).getByRole('button', { name: 'Guardar dirección' }));
      await waitFor(() =>
        expect(networkApi.createRouterInterfaceAddress).toHaveBeenCalledWith(
          router.id,
          routerInterface.id,
          { addressWithPrefix: '192.0.2.10/24' },
        ),
      );
      await waitFor(() => expect(statusText()).toContain('Dirección agregada.'));

      fireEvent.click(within(peek()).getByRole('button', { name: 'Corregir dirección' }));
      const correct = await screen.findByRole('dialog', { name: 'Corregir dirección' });
      expect(correct.className).toContain('36rem');
      await waitFor(() => expect(labelled(correct, 'Nueva dirección con prefijo')).toHaveFocus());
    });
  });

  describe('Errores de validación traducidos por código (R5)', () => {
    const ENGLISH = /too small|too big|invalid|expected|required/i;

    it('Agregar interfaz: el nombre vacío o en blanco dice «El nombre es obligatorio.»', async () => {
      jest.spyOn(networkApi, 'createRouterInterface').mockResolvedValue(routerInterface);
      await openPeek();
      fireEvent.click(within(peek()).getByRole('button', { name: 'Agregar interfaz' }));
      const dialog = await screen.findByRole('dialog', { name: 'Agregar interfaz' });
      fireEvent.click(within(dialog).getByRole('button', { name: 'Guardar interfaz' }));
      expect(await within(dialog).findByText('El nombre es obligatorio.')).toBeInTheDocument();
      expect(dialog).not.toHaveTextContent(ENGLISH);

      fireEvent.change(labelled(dialog, 'Nombre de la interfaz'), { target: { value: '   ' } });
      fireEvent.click(within(dialog).getByRole('button', { name: 'Guardar interfaz' }));
      expect(await within(dialog).findByText('El nombre es obligatorio.')).toBeInTheDocument();
      expect(networkApi.createRouterInterface).not.toHaveBeenCalled();
    });

    it('Convertir referencia LAN: el nombre vacío y la dirección mal escrita salen en español', async () => {
      jest.spyOn(networkApi, 'getRouter').mockResolvedValue({ ...router, lanInterface: 'ether1' });
      jest.spyOn(networkApi, 'getCatalogMeta').mockResolvedValue({ ipProtection: 'ACTIVE' });
      jest.spyOn(networkApi, 'convertLegacyLanInterface').mockResolvedValue(converted);
      await openPeek();
      fireEvent.click(within(peek()).getByRole('button', { name: 'Convertir en interfaz' }));
      const dialog = await screen.findByRole('dialog', { name: 'Convertir referencia LAN' });
      fireEvent.change(labelled(dialog, 'Nombre de la interfaz'), { target: { value: '' } });
      fireEvent.change(within(dialog).getByRole('textbox', { name: 'Dirección con prefijo' }), {
        target: { value: 'no-es-una-ip' },
      });
      await pickOption('Clase de interfaz', 'Física');
      fireEvent.click(within(dialog).getByRole('button', { name: 'Confirmar interfaz' }));
      expect(await within(dialog).findByText('El nombre es obligatorio.')).toBeInTheDocument();
      expect(
        within(dialog).getByText('Debe indicar una dirección IPv4 con prefijo /1–/32'),
      ).toBeInTheDocument();
      expect(dialog).not.toHaveTextContent(ENGLISH);
      expect(networkApi.convertLegacyLanInterface).not.toHaveBeenCalled();
    });

    it('Agregar dirección: vacía o mal escrita no muestra mensajes en inglés', async () => {
      jest.spyOn(networkApi, 'getCatalogMeta').mockResolvedValue({ ipProtection: 'ACTIVE' });
      jest.spyOn(networkApi, 'createRouterInterfaceAddress').mockResolvedValue(address);
      await openPeek();
      fireEvent.click(screen.getByRole('button', { name: 'Ver direcciones (1)' }));
      await screen.findByText(address.addressWithPrefix);
      fireEvent.click(within(peek()).getByRole('button', { name: 'Agregar dirección' }));
      const dialog = await screen.findByRole('dialog', { name: 'Agregar dirección' });
      fireEvent.click(within(dialog).getByRole('button', { name: 'Guardar dirección' }));
      expect(
        await within(dialog).findByText('Debe indicar una dirección IPv4 con prefijo /1–/32'),
      ).toBeInTheDocument();
      expect(dialog).not.toHaveTextContent(ENGLISH);
      expect(networkApi.createRouterInterfaceAddress).not.toHaveBeenCalled();
    });

    it('Corregir dirección: la nueva dirección vacía se explica en español', async () => {
      jest.spyOn(networkApi, 'getCatalogMeta').mockResolvedValue({ ipProtection: 'ACTIVE' });
      jest.spyOn(networkApi, 'correctRouterInterfaceAddress').mockResolvedValue({
        address,
        releasedHost: null,
      } as never);
      await openPeek();
      fireEvent.click(screen.getByRole('button', { name: 'Ver direcciones (1)' }));
      await screen.findByText(address.addressWithPrefix);
      fireEvent.click(within(peek()).getByRole('button', { name: 'Corregir dirección' }));
      const dialog = await screen.findByRole('dialog', { name: 'Corregir dirección' });
      fireEvent.change(labelled(dialog, 'Nueva dirección con prefijo'), { target: { value: '' } });
      fireEvent.click(within(dialog).getByRole('button', { name: 'Confirmar corrección' }));
      expect(
        await within(dialog).findByText('Debe indicar una dirección IPv4 con prefijo /1–/32'),
      ).toBeInTheDocument();
      expect(dialog).not.toHaveTextContent(ENGLISH);
      expect(networkApi.correctRouterInterfaceAddress).not.toHaveBeenCalled();
    });
  });

  describe('CA-DT-09: Corregir dirección y la casilla de confirmación', () => {
    async function openCorrection() {
      jest.spyOn(networkApi, 'getCatalogMeta').mockResolvedValue({ ipProtection: 'ACTIVE' });
      jest.spyOn(networkApi, 'correctRouterInterfaceAddress').mockResolvedValue({
        address,
        releasedHost: null,
      } as never);
      await openPeek();
      fireEvent.click(screen.getByRole('button', { name: 'Ver direcciones (1)' }));
      await screen.findByText(address.addressWithPrefix);
      fireEvent.click(within(peek()).getByRole('button', { name: 'Corregir dirección' }));
      return screen.findByRole('dialog', { name: 'Corregir dirección' });
    }

    it('cambiar solo el prefijo no pide la casilla y avisa que no libera la IP', async () => {
      const dialog = await openCorrection();
      fireEvent.change(labelled(dialog, 'Nueva dirección con prefijo'), {
        target: { value: '192.0.2.254/25' },
      });
      expect(within(dialog).queryByRole('checkbox')).toBeNull();
      expect(
        within(dialog).getByText('Cambiar solo el prefijo no libera la dirección IP.'),
      ).toBeInTheDocument();
      fireEvent.click(within(dialog).getByRole('button', { name: 'Confirmar corrección' }));
      await waitFor(() =>
        expect(networkApi.correctRouterInterfaceAddress).toHaveBeenCalledWith(
          router.id,
          routerInterface.id,
          address.id,
          { newAddress: '192.0.2.254/25', version: 1, reason: 'ERROR_DE_REGISTRO' },
        ),
      );
    });

    it('cambiar la IP exige la casilla; sin ella no envía y con ella envía confirmReleasedHost', async () => {
      const dialog = await openCorrection();
      fireEvent.change(labelled(dialog, 'Nueva dirección con prefijo'), {
        target: { value: '192.0.2.200/24' },
      });
      const checkbox = within(dialog).getByRole('checkbox', {
        name: 'Entiendo que la IP anterior dejará de estar protegida.',
      });
      fireEvent.click(within(dialog).getByRole('button', { name: 'Confirmar corrección' }));
      expect(
        await within(dialog).findByText(/dejará de estar protegida antes de guardar/),
      ).toBeInTheDocument();
      expect(networkApi.correctRouterInterfaceAddress).not.toHaveBeenCalled();
      fireEvent.click(checkbox);
      fireEvent.click(within(dialog).getByRole('button', { name: 'Confirmar corrección' }));
      await waitFor(() =>
        expect(networkApi.correctRouterInterfaceAddress).toHaveBeenCalledWith(
          router.id,
          routerInterface.id,
          address.id,
          {
            newAddress: '192.0.2.200/24',
            version: 1,
            reason: 'ERROR_DE_REGISTRO',
            confirmReleasedHost: true,
          },
        ),
      );
    });
  });

  describe('CA-DT-15: protección de IP sin verificar', () => {
    it('no ofrece Agregar ni Corregir dirección y la conversión no pide dirección', async () => {
      jest.spyOn(networkApi, 'getCatalogMeta').mockResolvedValue({} as never);
      jest.spyOn(networkApi, 'getRouter').mockResolvedValue({ ...router, lanInterface: 'ether1' });
      await openPeek();
      expect(
        screen.getByText(
          /No pudimos verificar si las direcciones de infraestructura están protegidas/,
        ),
      ).toBeInTheDocument();
      fireEvent.click(screen.getByRole('button', { name: 'Ver direcciones (1)' }));
      await screen.findByText(address.addressWithPrefix);
      expect(screen.queryByRole('button', { name: 'Agregar dirección' })).toBeNull();
      expect(screen.queryByRole('button', { name: 'Corregir dirección' })).toBeNull();
      fireEvent.click(screen.getByRole('button', { name: 'Convertir en interfaz' }));
      const dialog = await screen.findByRole('dialog', { name: 'Convertir referencia LAN' });
      expect(within(dialog).queryByRole('textbox', { name: 'Dirección con prefijo' })).toBeNull();
    });

    it('con la protección pendiente conserva el catálogo de interfaces y oculta la captura de IP local', async () => {
      await openPeek();
      expect(within(peek()).getByRole('button', { name: 'Agregar interfaz' })).toBeInTheDocument();
      expect(
        screen.getByText(/Todavía no puedes registrar ni cambiar direcciones locales/i),
      ).toBeInTheDocument();
      fireEvent.click(screen.getByRole('button', { name: 'Ver direcciones (1)' }));
      await screen.findByText(address.addressWithPrefix);
      expect(screen.queryByRole('button', { name: 'Agregar dirección' })).toBeNull();
      expect(screen.queryByRole('button', { name: 'Corregir dirección' })).toBeNull();
    });
  });

  describe('CA-DT-06, CA-DT-07 y CA-DT-08: foco, velo y capas', () => {
    it('CA-DT-06: Cancelar devuelve el foco al botón que abrió el diálogo, no al título del peek', async () => {
      await openPeek();
      const trigger = within(peek()).getByRole('button', { name: 'Agregar interfaz' });
      trigger.focus();
      fireEvent.click(trigger);
      const dialog = await screen.findByRole('dialog', { name: 'Agregar interfaz' });
      await waitFor(() => expect(labelled(dialog, 'Nombre de la interfaz')).toHaveFocus());
      fireEvent.click(within(dialog).getByRole('button', { name: 'Cancelar' }));
      await waitFor(() => expect(trigger).toHaveFocus());
    });

    it('CA-DT-06: si el botón ya no existe tras guardar, el foco va al título de su sección', async () => {
      const getRouter = jest
        .spyOn(networkApi, 'getRouter')
        .mockResolvedValue({ ...router, lanInterface: 'ether1' });
      jest.spyOn(networkApi, 'convertLegacyLanInterface').mockImplementation(async () => {
        getRouter.mockResolvedValue({
          ...router,
          lanInterface: 'ether1',
          legacyLanInterfaceId: 'i',
        });
        return converted;
      });
      await openPeek();
      const trigger = within(peek()).getByRole('button', { name: 'Convertir en interfaz' });
      trigger.focus();
      fireEvent.click(trigger);
      const dialog = await screen.findByRole('dialog', { name: 'Convertir referencia LAN' });
      await pickOption('Clase de interfaz', 'Física');
      fireEvent.click(within(dialog).getByRole('button', { name: 'Confirmar interfaz' }));
      await waitFor(() =>
        expect(screen.queryByRole('dialog', { name: 'Convertir referencia LAN' })).toBeNull(),
      );
      await waitFor(() =>
        expect(within(peek()).getByRole('heading', { name: 'Datos del router' })).toHaveFocus(),
      );
    });

    it('CA-DT-07: con un campo tocado el velo no cierra el diálogo; Escape sí y descarta lo escrito', async () => {
      await openPeek();
      fireEvent.click(within(peek()).getByRole('button', { name: 'Agregar interfaz' }));
      const dialog = await screen.findByRole('dialog', { name: 'Agregar interfaz' });
      const veil = () => document.querySelectorAll<HTMLElement>('[data-portal-veil]');
      fireEvent.change(labelled(dialog, 'Nombre de la interfaz'), {
        target: { value: 'borrador' },
      });
      fireEvent.mouseDown(veil()[veil().length - 1] as HTMLElement);
      expect(screen.getByRole('dialog', { name: 'Agregar interfaz' })).toBeInTheDocument();
      fireEvent.keyDown(document, { key: 'Escape' });
      await waitFor(() =>
        expect(screen.queryByRole('dialog', { name: 'Agregar interfaz' })).toBeNull(),
      );
      fireEvent.click(within(peek()).getByRole('button', { name: 'Agregar interfaz' }));
      const reopened = await screen.findByRole('dialog', { name: 'Agregar interfaz' });
      expect(labelled(reopened, 'Nombre de la interfaz')).toHaveValue('');
    });

    it('CA-DT-08 (jsdom): cada capa registra su candado; al cerrar la última se libera', async () => {
      await openPeek();
      fireEvent.click(within(peek()).getByRole('button', { name: 'Agregar interfaz' }));
      await screen.findByRole('dialog', { name: 'Agregar interfaz' });
      expect(screen.getAllByRole('dialog')).toHaveLength(2);
      fireEvent.keyDown(document, { key: 'Escape' });
      await waitFor(() => expect(screen.getAllByRole('dialog')).toHaveLength(1));
    });
  });

  describe('CA-DT-10: activar o desactivar el router', () => {
    it('abre el ConfirmDialog con la frase y la nota, enfoca Cancelar y al cancelar devuelve el foco al botón', async () => {
      await openPeek();
      const trigger = footerButton('Desactivar router');
      trigger.focus();
      fireEvent.click(trigger);
      const confirm = await screen.findByRole('alertdialog', {
        name: '¿Desactivar Router de prueba?',
      });
      expect(confirm).toHaveAccessibleDescription(
        /No acepta nuevas reservas; los servicios activos se conservan\..*Solo cambia el registro del sistema\. No escribe en el router\./,
      );
      await waitFor(() =>
        expect(within(confirm).getByRole('button', { name: 'Cancelar' })).toHaveFocus(),
      );
      fireEvent.click(within(confirm).getByRole('button', { name: 'Cancelar' }));
      await waitFor(() => expect(trigger).toHaveFocus());
      expect(networkApi.setRouterStatus).not.toHaveBeenCalled();
    });

    it('confirmar desactiva con la versión vigente, recarga y avisa en la región status del peek', async () => {
      jest
        .spyOn(networkApi, 'setRouterStatus')
        .mockResolvedValue({ ...router, status: 'INACTIVE' });
      await openPeek();
      fireEvent.click(footerButton('Desactivar router'));
      const confirm = await screen.findByRole('alertdialog');
      jest
        .spyOn(networkApi, 'getRouter')
        .mockResolvedValue({ ...router, status: 'INACTIVE', version: 2 });
      fireEvent.click(within(confirm).getByRole('button', { name: 'Desactivar router' }));
      await waitFor(() =>
        expect(networkApi.setRouterStatus).toHaveBeenCalledWith(router.id, 1, 'INACTIVE'),
      );
      await waitFor(() => expect(statusText()).toContain('Router Router de prueba desactivado.'));
      expect(
        await within(peek()).findByRole('button', { name: 'Activar router' }),
      ).toBeInTheDocument();
      expect(onRouterChanged).toHaveBeenCalled();
    });

    it('un error del servidor queda dentro de la confirmación, traducido y sin código', async () => {
      jest
        .spyOn(networkApi, 'setRouterStatus')
        .mockRejectedValue(new ApiError(409, 'VERSION_CONFLICT', 'conflicto técnico'));
      await openPeek();
      fireEvent.click(footerButton('Desactivar router'));
      const confirm = await screen.findByRole('alertdialog');
      fireEvent.click(within(confirm).getByRole('button', { name: 'Desactivar router' }));
      expect(
        await within(confirm).findByText(/El registro cambió mientras lo editabas/),
      ).toBeInTheDocument();
      expect(confirm).not.toHaveTextContent('VERSION_CONFLICT');
      expect(confirm).not.toHaveTextContent('conflicto técnico');
    });
  });

  describe('D4-3: interfaces sin confirmación', () => {
    it('inactivar una interfaz actúa de inmediato y avisa «Interfaz {nombre} inactiva.»', async () => {
      jest.spyOn(networkApi, 'setRouterInterfaceStatus').mockResolvedValue({
        ...routerInterface,
        status: 'INACTIVE',
      });
      await openPeek();
      fireEvent.click(
        within(peek()).getByRole('button', { name: 'Inactivar interfaz bridge-clientes' }),
      );
      await waitFor(() =>
        expect(networkApi.setRouterInterfaceStatus).toHaveBeenCalledWith(
          router.id,
          routerInterface.id,
          1,
          'INACTIVE',
        ),
      );
      expect(screen.queryByRole('alertdialog')).toBeNull();
      await waitFor(() => expect(statusText()).toContain('Interfaz bridge-clientes inactiva.'));
    });
  });

  describe('CA-DT-12: errores y envío', () => {
    it('un error del servidor queda dentro del diálogo, traducido, sin código y conservando lo escrito', async () => {
      jest
        .spyOn(networkApi, 'createRouterInterface')
        .mockRejectedValue(new ApiError(409, 'INTERFACE_NAME_IN_USE', 'duplicado técnico'));
      await openPeek();
      fireEvent.click(within(peek()).getByRole('button', { name: 'Agregar interfaz' }));
      const dialog = await screen.findByRole('dialog', { name: 'Agregar interfaz' });
      fireEvent.change(labelled(dialog, 'Nombre de la interfaz'), {
        target: { value: 'ether1' },
      });
      await pickOption('Clase de interfaz', 'VLAN');
      fireEvent.click(within(dialog).getByRole('button', { name: 'Guardar interfaz' }));
      expect(
        await within(dialog).findByText(
          'Ya existe una interfaz con ese nombre en este router. Usa otro nombre.',
        ),
      ).toBeInTheDocument();
      expect(dialog).not.toHaveTextContent('INTERFACE_NAME_IN_USE');
      expect(labelled(dialog, 'Nombre de la interfaz')).toHaveValue('ether1');
      expect(screen.getByRole('dialog', { name: 'Agregar interfaz' })).toBeInTheDocument();
    });

    it('R3: mientras guarda, Escape, velo, × y Cancelar no cierran y el botón queda aria-busy', async () => {
      let resolveCreate: (value: RouterInterfaceDto) => void = () => undefined;
      jest.spyOn(networkApi, 'createRouterInterface').mockImplementation(
        () =>
          new Promise<RouterInterfaceDto>((resolve) => {
            resolveCreate = resolve;
          }),
      );
      await openPeek();
      fireEvent.click(within(peek()).getByRole('button', { name: 'Agregar interfaz' }));
      const dialog = await screen.findByRole('dialog', { name: 'Agregar interfaz' });
      fireEvent.change(labelled(dialog, 'Nombre de la interfaz'), {
        target: { value: 'uplink-norte' },
      });
      await pickOption('Clase de interfaz', 'Física');
      const save = within(dialog).getByRole('button', { name: 'Guardar interfaz' });
      fireEvent.click(save);
      await waitFor(() => expect(networkApi.createRouterInterface).toHaveBeenCalledTimes(1));
      expect(save).toHaveAttribute('aria-busy', 'true');
      fireEvent.click(save);
      expect(networkApi.createRouterInterface).toHaveBeenCalledTimes(1);
      expect(within(dialog).getByRole('button', { name: 'Cancelar' })).toBeDisabled();
      expect(
        within(dialog).getByRole('button', { name: 'Cerrar Agregar interfaz' }),
      ).toBeDisabled();
      fireEvent.keyDown(document, { key: 'Escape' });
      const veils = document.querySelectorAll<HTMLElement>('[data-portal-veil]');
      fireEvent.mouseDown(veils[veils.length - 1] as HTMLElement);
      expect(screen.getByRole('dialog', { name: 'Agregar interfaz' })).toBeInTheDocument();
      await act(async () => {
        resolveCreate({ ...routerInterface, id: 'creada', name: 'uplink-norte', kind: 'PHYSICAL' });
      });
      await waitFor(() =>
        expect(screen.queryByRole('dialog', { name: 'Agregar interfaz' })).toBeNull(),
      );
    });

    it('el peek no se cierra mientras una operación está en curso', async () => {
      const onOpenChange = jest.fn();
      jest
        .spyOn(networkApi, 'createRouterInterface')
        .mockImplementation(() => new Promise<RouterInterfaceDto>(() => undefined));
      render(
        <NetworkRouterDetailSidePeek routerId={router.id} canManage onOpenChange={onOpenChange} />,
      );
      await screen.findByRole('heading', { name: 'Datos del router' });
      fireEvent.click(within(peek()).getByRole('button', { name: 'Agregar interfaz' }));
      const dialog = await screen.findByRole('dialog', { name: 'Agregar interfaz' });
      fireEvent.change(labelled(dialog, 'Nombre de la interfaz'), {
        target: { value: 'a1' },
      });
      await pickOption('Clase de interfaz', 'Física');
      fireEvent.click(within(dialog).getByRole('button', { name: 'Guardar interfaz' }));
      await waitFor(() => expect(networkApi.createRouterInterface).toHaveBeenCalled());
      expect(closeNamed()).toBeDisabled();
      expect(footerButton('Cerrar')).toBeDisabled();
      expect(onOpenChange).not.toHaveBeenCalled();
    });

    it('mientras guarda, Escape y el velo no piden cerrar el peek (onOpenChange sin false)', async () => {
      const onOpenChange = jest.fn();
      jest
        .spyOn(networkApi, 'createRouterInterface')
        .mockImplementation(() => new Promise<RouterInterfaceDto>(() => undefined));
      render(
        <NetworkRouterDetailSidePeek routerId={router.id} canManage onOpenChange={onOpenChange} />,
      );
      await screen.findByRole('heading', { name: 'Datos del router' });
      fireEvent.click(within(peek()).getByRole('button', { name: 'Agregar interfaz' }));
      const dialog = await screen.findByRole('dialog', { name: 'Agregar interfaz' });
      fireEvent.change(labelled(dialog, 'Nombre de la interfaz'), { target: { value: 'a1' } });
      await pickOption('Clase de interfaz', 'Física');
      fireEvent.click(within(dialog).getByRole('button', { name: 'Guardar interfaz' }));
      await waitFor(() => expect(networkApi.createRouterInterface).toHaveBeenCalled());

      fireEvent.keyDown(document, { key: 'Escape' });
      // Se pulsan todos los velos: el del peek y el del diálogo apilado.
      document
        .querySelectorAll<HTMLElement>('[data-portal-veil]')
        .forEach((veil) => fireEvent.mouseDown(veil));
      fireEvent.click(closeNamed());

      expect(onOpenChange).not.toHaveBeenCalledWith(false);
      expect(onOpenChange).not.toHaveBeenCalled();
      expect(screen.getByRole('dialog', { name: 'Agregar interfaz' })).toBeInTheDocument();
    });

    it('al convertir la referencia LAN sin elegir clase, anuncia el error y lo asocia al campo', async () => {
      jest.spyOn(networkApi, 'getRouter').mockResolvedValue({
        ...router,
        lanInterface: 'ether1',
        legacyLanInterfaceId: null,
      });
      const convert = jest.spyOn(networkApi, 'convertLegacyLanInterface');
      await openPeek();
      fireEvent.click(within(peek()).getByRole('button', { name: 'Convertir en interfaz' }));
      const dialog = await screen.findByRole('dialog', { name: 'Convertir referencia LAN' });
      const kindField = labelled(dialog, 'Clase de interfaz');
      fireEvent.click(within(dialog).getByRole('button', { name: 'Confirmar interfaz' }));

      const kindError = await within(dialog).findByRole('alert');
      expect(kindError).toHaveTextContent('Selecciona una clase de interfaz.');
      expect(kindField).toHaveAttribute('aria-invalid', 'true');
      expect(document.getElementById(kindField.getAttribute('aria-describedby') ?? '')).toBe(
        kindError,
      );
      expect(convert).not.toHaveBeenCalled();
      expect(screen.queryByText(/Invalid (enum value|option)/i)).not.toBeInTheDocument();
    });

    it('la × de la clase sin seleccionar anuncia un error y lo asocia al campo', async () => {
      await openPeek();
      fireEvent.click(within(peek()).getByRole('button', { name: 'Agregar interfaz' }));
      const dialog = await screen.findByRole('dialog', { name: 'Agregar interfaz' });
      const kindField = labelled(dialog, 'Clase de interfaz');
      fireEvent.click(within(dialog).getByRole('button', { name: 'Guardar interfaz' }));
      await waitFor(() => expect(within(dialog).getAllByRole('alert').length).toBeGreaterThan(0));
      const kindError = within(dialog)
        .getAllByRole('alert')
        .find((el) => el.textContent?.includes('Selecciona una clase de interfaz.')) as HTMLElement;
      expect(kindError).toHaveTextContent('Selecciona una clase de interfaz.');
      expect(kindField).toHaveAttribute('aria-invalid', 'true');
      expect(document.getElementById(kindField.getAttribute('aria-describedby') ?? '')).toBe(
        kindError,
      );
      expect(screen.queryByText(/Invalid (enum value|option)/i)).not.toBeInTheDocument();
    });
  });

  describe('foco de cierre del peek', () => {
    it('devuelve el foco al encabezado cuando el detalle se abrió desde una URL directa', async () => {
      render(<SidePeekFocusHarness initiallyOpen />);
      await screen.findByRole('button', { name: 'Agregar interfaz' });
      fireEvent.click(closeNamed());
      await waitFor(() => expect(screen.getByRole('heading', { name: 'Routers' })).toHaveFocus());
    });

    it('devuelve el foco a la fila de origen cuando el detalle se abrió desde la lista', async () => {
      render(<SidePeekFocusHarness initiallyOpen={false} />);
      const trigger = screen.getByRole('button', { name: 'Abrir detalle' });
      trigger.focus();
      fireEvent.click(trigger);
      await screen.findByRole('button', { name: 'Agregar interfaz' });
      fireEvent.click(closeNamed());
      await waitFor(() => expect(trigger).toHaveFocus());
    });
  });
});
