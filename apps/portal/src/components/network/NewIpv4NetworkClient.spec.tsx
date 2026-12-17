import { useRef } from 'react';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { axe } from 'jest-axe';
import { ToastRegion } from '@iwana/ui';
import type {
  Ipv4NetworkExtendedDto,
  RouterListDto,
  RouterInterfaceDto,
  RouterInterfaceIpv4AddressDto,
} from '@iwana/shared';
import { emptyPageListMeta } from '@/lib/list-meta';
import { ApiError, networkApi } from '@/lib/api-client';
import { useArrivalFocus } from '@/components/shared/arrival-focus';
import { NewIpv4NetworkClient } from './NewIpv4NetworkClient';

const mockReplace = jest.fn();
const mockPush = jest.fn();
let searchParamsMock = new URLSearchParams();

jest.mock('next/navigation', () => ({
  useRouter: (() => {
    let router: Record<string, unknown> | undefined;
    return () => (router ??= { push: mockPush, replace: mockReplace });
  })(),
  useSearchParams: () => searchParamsMock,
}));

jest.mock('next/link', () => ({
  __esModule: true,
  default: ({ href, children, ...props }: React.AnchorHTMLAttributes<HTMLAnchorElement>) => (
    <a href={typeof href === 'string' ? href : '#'} {...props}>
      {children}
    </a>
  ),
}));

const router: RouterListDto = {
  id: 'router-test',
  name: 'Router de prueba',
  managementHost: '198.51.100.12',
  lanInterface: 'bridge-clientes',
  supportedControlMethods: ['SIMPLE_QUEUE_STATIC_IP'],
  organizationSiteId: null,
  commercialNodeId: null,
  status: 'ACTIVE',
  notes: null,
  networkCount: 0,
  interfaceCount: 0,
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
  ipv4AddressCount: 3,
  networkCount: 0,
  version: 1,
  createdAt: '2026-10-26T12:00:00.000Z',
  updatedAt: '2026-10-26T12:00:00.000Z',
};

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((resolvePromise) => {
    resolve = resolvePromise;
  });
  return { promise, resolve };
}

function address(
  id: string,
  addressWithPrefix: string,
  host: string,
  prefixLength: number,
  owner: { routerId: string; interfaceId: string } = {
    routerId: router.id,
    interfaceId: routerInterface.id,
  },
): RouterInterfaceIpv4AddressDto {
  return {
    id,
    ...owner,
    addressWithPrefix,
    host,
    prefixLength,
    notes: null,
    version: 1,
    createdAt: '2026-10-26T12:00:00.000Z',
    updatedAt: '2026-10-26T12:00:00.000Z',
  };
}

const createdNetwork: Ipv4NetworkExtendedDto = {
  id: 'network-test',
  routerId: router.id,
  routerName: router.name,
  name: 'Red clientes',
  cidr: '192.0.2.0/24',
  gateway: '192.0.2.254',
  assignableFrom: '192.0.2.10',
  assignableTo: '192.0.2.200',
  excludedIps: [],
  interfaceId: null,
  interface: null,
  reservationAvailability: { available: true, reason: null },
  defaultControlMethod: 'SIMPLE_QUEUE_STATIC_IP',
  status: 'ACTIVE',
  occupancy: { total: 191, reserved: 0, active: 0, free: 191 },
  version: 1,
  createdAt: '2026-10-26T12:00:00.000Z',
  updatedAt: '2026-10-26T12:00:00.000Z',
};

function page<T>(data: T[]) {
  return {
    data,
    meta: emptyPageListMeta({ page: 1, total: data.length, totalPages: data.length ? 1 : 0 }, 100),
  };
}

function setup(search = `routerId=${router.id}`) {
  searchParamsMock = new URLSearchParams(search);
  return render(
    <>
      <NewIpv4NetworkClient />
      <ToastRegion />
    </>,
  );
}

async function ready() {
  await screen.findByRole('group', { name: 'Bloque de direcciones' });
}

const originRadio = (name: string) => screen.getByRole('radio', { name });

// El Select del DS es un combobox: se espera a que cargue sus opciones, se abre y se elige.
async function pick(label: string, option: RegExp | string) {
  const combobox = await screen.findByRole('combobox', { name: label });
  await waitFor(() => expect(combobox).toBeEnabled());
  fireEvent.click(combobox);
  fireEvent.click(await screen.findByRole('option', { name: option }));
}

function fillManualBlock() {
  fireEvent.change(screen.getByLabelText(/Bloque de direcciones \(CIDR\)/), {
    target: { value: '192.0.2.0/24' },
  });
  fireEvent.change(screen.getByLabelText(/Puerta de enlace/), {
    target: { value: '192.0.2.254' },
  });
  fireEvent.change(screen.getByLabelText(/Primera dirección asignable/), {
    target: { value: '192.0.2.10' },
  });
  fireEvent.change(screen.getByLabelText(/Última dirección asignable/), {
    target: { value: '192.0.2.200' },
  });
}

describe('NewIpv4NetworkClient · «Nueva red IPv4» como página', () => {
  beforeEach(() => {
    jest.restoreAllMocks();
    mockReplace.mockClear();
    mockPush.mockClear();
    // Las entradas de la guardia de pruebas anteriores no deben confundirse con las de esta.
    window.history.replaceState(null, '');
    jest.spyOn(networkApi, 'listRouters').mockResolvedValue(page([router]));
    jest.spyOn(networkApi, 'listRouterInterfaces').mockResolvedValue(page([]));
    jest.spyOn(networkApi, 'getCatalogMeta').mockResolvedValue({ ipProtection: 'PENDING' });
    jest.spyOn(networkApi, 'createAssistedIpv4Network').mockResolvedValue(createdNetwork);
  });

  describe('estructura', () => {
    it('CA-RD-03 y CA-RD-04: FormPage con las cuatro secciones, router preseleccionado y método único elegido', async () => {
      setup();
      await ready();

      expect(screen.getByRole('heading', { level: 1, name: 'Nueva red IPv4' })).toBeInTheDocument();
      for (const name of [
        'Router e interfaz',
        'Bloque de direcciones',
        'Rango para servicios',
        'Revisa antes de guardar',
      ]) {
        expect(screen.getByRole('group', { name })).toBeInTheDocument();
      }
      expect(screen.getByRole('combobox', { name: 'Router' })).toHaveTextContent(
        'Router de prueba',
      );
      await waitFor(() =>
        expect(screen.getByRole('combobox', { name: 'Método de control' })).toHaveTextContent(
          'Cola simple por IP fija',
        ),
      );
      expect(screen.getByRole('button', { name: 'Cancelar' })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Guardar red' })).toBeInTheDocument();
      // Secciones en h2 bajo el h1 (titleAs) y asterisco decorativo en el Select obligatorio.
      expect(
        screen.getAllByRole('heading', { level: 2 }).map((heading) => heading.textContent),
      ).toEqual(
        expect.arrayContaining([
          'Router e interfaz',
          'Bloque de direcciones',
          'Rango para servicios',
        ]),
      );
      expect(
        screen.getByRole('combobox', { name: 'Router' }).closest('div')?.parentElement?.textContent,
      ).toContain('*');
    });

    it('con routerId válido el foco llega a «Origen del bloque»; sin él, al campo «Router»', async () => {
      setup();
      await ready();
      await waitFor(() => expect(originRadio('Bloque y puerta de enlace')).toHaveFocus());
    });

    it('sin routerId el foco llega a «Router» y solo se pinta la primera sección', async () => {
      setup('');
      const router1 = await screen.findByRole('combobox', { name: 'Router' });
      await waitFor(() => expect(router1).toHaveFocus());
      expect(screen.queryByRole('group', { name: 'Rango para servicios' })).toBeNull();
    });

    it('routerId que no está entre los activos: sin preselección y con aviso', async () => {
      setup('routerId=otro');
      expect(
        await screen.findByText('El router indicado no está disponible. Elige otro.'),
      ).toBeInTheDocument();
      expect(screen.getByRole('combobox', { name: 'Router' })).not.toHaveTextContent(
        'Router de prueba',
      );
    });

    it('CA-RD-13: sin routers activos pinta «Primero registra un router» y no el formulario', async () => {
      jest.spyOn(networkApi, 'listRouters').mockResolvedValue(page([]));
      setup();

      expect(await screen.findByText('Primero registra un router')).toBeInTheDocument();
      expect(screen.getByRole('link', { name: 'Ir a routers' })).toHaveAttribute(
        'href',
        '/dashboard/network/routers',
      );
      expect(screen.queryByRole('button', { name: 'Guardar red' })).toBeNull();
    });

    it('cargando: estado accesible; error al cargar: «Volver a cargar», nunca «Reintentar»', async () => {
      jest.spyOn(networkApi, 'listRouters').mockRejectedValueOnce(new ApiError(500, 'X', 'falló'));
      setup();
      expect(screen.getByRole('status')).toHaveTextContent('Cargando los datos de la red…');

      fireEvent.click(await screen.findByRole('button', { name: 'Volver a cargar' }));
      await ready();
      expect(screen.queryByRole('button', { name: /Reintentar/ })).toBeNull();
    });

    it('CA-RD-15: ningún texto contiene «Gateway», «Registrar red», IP 10.x o 192.168.x ni códigos', async () => {
      setup();
      await ready();
      const text = document.body.textContent ?? '';

      expect(text).not.toMatch(/Gateway|Registrar red|\b10\.\d+\.\d+\.\d+|192\.168\./);
      expect(text).not.toMatch(/\b[A-Z]{3,}_[A-Z_]{3,}\b/);
    });

    it('sin violaciones de accesibilidad (axe) con el formulario listo', async () => {
      const { container } = setup();
      await ready();
      expect(await axe(container)).toHaveNoViolations();
    });
  });

  describe('origen del bloque y sugerencias', () => {
    it('CA-RD-05: es un SegmentedControl; «Dirección registrada» solo aparece con una interfaz con dirección válida', async () => {
      jest.spyOn(networkApi, 'listRouterInterfaces').mockResolvedValue(page([routerInterface]));
      jest
        .spyOn(networkApi, 'listRouterInterfaceAddresses')
        .mockResolvedValue(page([address('a-1', '192.0.2.254/24', '192.0.2.254', 24)]));
      setup();
      await ready();

      expect(screen.getByRole('radiogroup', { name: 'Origen del bloque' })).toBeInTheDocument();
      expect(screen.queryByRole('radio', { name: 'Dirección registrada' })).toBeNull();
      expect(screen.queryByRole('group', { name: 'Dirección base de la red' })).toBeNull();

      await pick('Interfaz asociada', /bridge-clientes/);

      const registered = await screen.findByRole('radio', { name: 'Dirección registrada' });
      await waitFor(() => expect(registered).toBeChecked());
      await waitFor(() =>
        expect(screen.getByLabelText(/Bloque de direcciones \(CIDR\)/)).toHaveValue('192.0.2.0/24'),
      );
      expect(screen.getByLabelText(/Puerta de enlace/)).toHaveValue('192.0.2.254');
    });

    it('CA-RD-06: bloque, puerta de enlace y nombre se sugieren y no se pisan tras editarlos; «Restaurar sugerencia» devuelve el nombre', async () => {
      setup();
      await ready();
      fireEvent.click(originRadio('IP con prefijo'));
      fireEvent.change(screen.getByLabelText('IP con prefijo'), {
        target: { value: '198.51.100.20/24' },
      });

      await waitFor(() =>
        expect(screen.getByLabelText(/Bloque de direcciones \(CIDR\)/)).toHaveValue(
          '198.51.100.0/24',
        ),
      );
      expect(screen.getByLabelText(/Puerta de enlace/)).toHaveValue('198.51.100.20');
      expect(screen.getByLabelText('Nombre de la red')).toHaveValue('198.51.100.0/24');

      fireEvent.change(screen.getByLabelText(/Bloque de direcciones \(CIDR\)/), {
        target: { value: '203.0.113.0/24' },
      });
      fireEvent.change(screen.getByLabelText('IP con prefijo'), {
        target: { value: '198.51.100.30/24' },
      });
      expect(screen.getByLabelText(/Bloque de direcciones \(CIDR\)/)).toHaveValue('203.0.113.0/24');
      expect(screen.getByLabelText(/Puerta de enlace/)).toHaveValue('198.51.100.30');

      fireEvent.change(screen.getByLabelText('Nombre de la red'), { target: { value: 'Mi red' } });
      fireEvent.click(screen.getAllByRole('button', { name: 'Restaurar sugerencia' }).at(-1)!);
      expect(screen.getByLabelText('Nombre de la red')).toHaveValue('203.0.113.0/24');
    });

    it('permite capturar bloque y puerta de enlace sin inferirlos de la dirección de gestión', async () => {
      setup();
      await ready();

      expect(
        await screen.findByText(/protección de direcciones de infraestructura está pendiente/i),
      ).toBeInTheDocument();
      expect(screen.getByLabelText(/Puerta de enlace/)).toHaveValue('');
      expect(screen.queryByDisplayValue(router.managementHost)).not.toBeInTheDocument();
    });

    it('mantiene acciones locales ocultas si la metadata no incluye la protección de IP', async () => {
      jest.spyOn(networkApi, 'getCatalogMeta').mockResolvedValue({} as never);
      setup();
      await ready();

      expect(
        await screen.findByText(/No pudimos verificar la protección de direcciones/i, {
          selector: 'p',
        }),
      ).toBeInTheDocument();
      expect(screen.getByText('Protección sin verificar')).toBeInTheDocument();
      expect(originRadio('Bloque y puerta de enlace')).toBeEnabled();
    });

    it('un error al cargar interfaces ofrece «Volver a cargar» y permite continuar a mano', async () => {
      jest
        .spyOn(networkApi, 'listRouterInterfaces')
        .mockRejectedValueOnce(new ApiError(500, 'X', 'falló'));
      setup();

      expect(await screen.findByText('No pudimos cargar las interfaces')).toBeInTheDocument();
      expect(screen.getByText(/Puedes continuar con ingreso manual\./)).toBeInTheDocument();
      fireEvent.click(screen.getByRole('button', { name: 'Volver a cargar' }));
      expect(
        await screen.findByText('Este router aún no tiene interfaces registradas'),
      ).toBeInTheDocument();
    });
  });

  describe('validación y envío', () => {
    it('CA-RD-10: guarda con el payload de siempre, avisa con un Toast y navega a la lista', async () => {
      setup();
      await ready();
      fillManualBlock();
      expect(screen.getByText(/Capacidad estimada: 191 direcciones/)).toBeInTheDocument();

      fireEvent.click(screen.getByRole('button', { name: 'Guardar red' }));

      await waitFor(() =>
        expect(networkApi.createAssistedIpv4Network).toHaveBeenCalledWith(
          router.id,
          expect.objectContaining({
            source: { mode: 'MANUAL_CIDR', cidr: '192.0.2.0/24', gateway: '192.0.2.254' },
            assignableFrom: '192.0.2.10',
            assignableTo: '192.0.2.200',
            defaultControlMethod: 'SIMPLE_QUEUE_STATIC_IP',
          }),
        ),
      );
      expect(await screen.findByText('Red IPv4 creada.')).toBeInTheDocument();
      await waitFor(() =>
        expect(mockReplace).toHaveBeenCalledWith('/dashboard/network/ipv4-networks'),
      );
      // Reemplaza la entrada del historial (como «Cancelar»): «atrás» desde la lista no reabre el formulario.
      expect(mockPush).not.toHaveBeenCalled();
    });

    it('CA-RD-11 y R8: vuelve a returnTo de la lista blanca (el detalle del router) y descarta cualquier otro', async () => {
      setup(
        `routerId=${router.id}&returnTo=${encodeURIComponent('/dashboard/network/routers?routerId=router-test')}`,
      );
      await ready();
      fillManualBlock();
      fireEvent.click(screen.getByRole('button', { name: 'Guardar red' }));
      await waitFor(() =>
        expect(mockReplace).toHaveBeenCalledWith('/dashboard/network/routers?routerId=router-test'),
      );
    });

    it('R8: un returnTo externo se descarta y vuelve a la lista de redes', async () => {
      setup(`routerId=${router.id}&returnTo=${encodeURIComponent('https://example.com/robo')}`);
      await ready();
      fillManualBlock();
      fireEvent.click(screen.getByRole('button', { name: 'Guardar red' }));
      await waitFor(() =>
        expect(mockReplace).toHaveBeenCalledWith('/dashboard/network/ipv4-networks'),
      );
    });

    it('CA-RD-07: con 2 o más errores muestra FormErrorSummary con foco y anclas', async () => {
      setup();
      await ready();
      fireEvent.click(screen.getByRole('button', { name: 'Guardar red' }));

      const summary = await screen.findByRole('group', { name: /campos por corregir/ });
      await waitFor(() => expect(summary).toHaveFocus());
      expect(within(summary).getByRole('link', { name: 'Bloque de direcciones' })).toBeVisible();
      expect(within(summary).getByRole('link', { name: 'Puerta de enlace' })).toBeVisible();
      expect(screen.getByText('Ingresa el bloque IPv4.', { selector: 'li, p' })).toBeTruthy();
      expect(networkApi.createAssistedIpv4Network).not.toHaveBeenCalled();

      fireEvent.click(within(summary).getByRole('link', { name: 'Puerta de enlace' }));
      expect(screen.getByLabelText(/Puerta de enlace/)).toHaveFocus();
    });

    it('CA-RD-07: con un solo error el foco va al campo y no hay resumen', async () => {
      setup();
      await ready();
      fillManualBlock();
      fireEvent.change(screen.getByLabelText(/Última dirección asignable/), {
        target: { value: '' },
      });
      fireEvent.click(screen.getByRole('button', { name: 'Guardar red' }));

      await waitFor(() =>
        expect(screen.getByLabelText(/Última dirección asignable/)).toHaveFocus(),
      );
      expect(screen.getByText('Ingresa la última dirección asignable.')).toBeInTheDocument();
      expect(screen.queryByRole('group', { name: /campos por corregir/ })).toBeNull();
    });

    it('CA-RD-08: con varias candidatas sin elegir el botón no cambia de rótulo ni se apaga y el error se enlaza desde el resumen', async () => {
      jest.spyOn(networkApi, 'listRouterInterfaces').mockResolvedValue(page([routerInterface]));
      jest
        .spyOn(networkApi, 'listRouterInterfaceAddresses')
        .mockResolvedValue(
          page([
            address('address-one', '192.0.2.254/24', '192.0.2.254', 24),
            address('address-two', '192.0.2.1/24', '192.0.2.1', 24),
            address('address-host', '192.0.2.7/32', '192.0.2.7', 32),
          ]),
        );
      setup();
      await ready();
      await pick('Interfaz asociada', /bridge-clientes/);

      const base = await screen.findByRole('combobox', { name: 'Dirección base de la red' });
      expect(base).not.toHaveTextContent('192.0.2.254/24');
      const save = screen.getByRole('button', { name: 'Guardar red' });
      expect(save).not.toHaveAttribute('aria-disabled', 'true');
      expect(screen.queryByText('Elige la dirección base para continuar')).toBeNull();

      fireEvent.click(save);

      // Sin elegir base, el bloque y el rango también faltan: 2 o más errores, resumen con foco (R4).
      const summary = await screen.findByRole('group', { name: /campos por corregir/ });
      await waitFor(() => expect(summary).toHaveFocus());
      expect(
        within(summary).getByRole('link', { name: 'Dirección base de la red' }).parentElement,
      ).toHaveTextContent('Elige la dirección base para continuar.');
      expect(networkApi.createAssistedIpv4Network).not.toHaveBeenCalled();
      fireEvent.click(within(summary).getByRole('link', { name: 'Dirección base de la red' }));
      expect(base).toHaveFocus();

      fireEvent.click(base);
      expect(screen.getByRole('option', { name: /192\.0\.2\.7\/32/ })).toBeDisabled();
      fireEvent.click(await screen.findByRole('option', { name: /192\.0\.2\.254\/24/ }));
      await waitFor(() =>
        expect(screen.getByLabelText(/Bloque de direcciones \(CIDR\)/)).toHaveValue('192.0.2.0/24'),
      );
      expect(screen.getAllByText('Propuesto desde bridge-clientes · 192.0.2.254/24')).toHaveLength(
        2,
      );
    });

    it('CA-RD-12: un error del servidor se ve sobre la primera sección, traducido y sin código; lo escrito se conserva', async () => {
      jest
        .spyOn(networkApi, 'createAssistedIpv4Network')
        .mockRejectedValue(new ApiError(409, 'NETWORK_OVERLAP', 'solapa'));
      setup();
      await ready();
      fillManualBlock();
      const save = screen.getByRole('button', { name: 'Guardar red' });
      save.focus();
      fireEvent.click(save);

      const alert = await screen.findByText('No se guardó la red');
      expect(alert.closest('[role="alert"]')).toHaveTextContent(
        'El rango se superpone con otra red registrada.',
      );
      expect(document.body.textContent).not.toContain('NETWORK_OVERLAP');
      expect(screen.getByLabelText(/Bloque de direcciones \(CIDR\)/)).toHaveValue('192.0.2.0/24');
      expect(screen.getByRole('button', { name: 'Guardar red' })).not.toHaveAttribute('aria-busy');
      expect(mockReplace).not.toHaveBeenCalled();
    });

    it('R3: mientras guarda, el botón queda aria-busy y un segundo envío se ignora', async () => {
      const pending = deferred<Ipv4NetworkExtendedDto>();
      jest.spyOn(networkApi, 'createAssistedIpv4Network').mockReturnValue(pending.promise);
      setup();
      await ready();
      fillManualBlock();
      const save = screen.getByRole('button', { name: 'Guardar red' });
      fireEvent.click(save);

      await waitFor(() => expect(save).toHaveAttribute('aria-busy', 'true'));
      fireEvent.click(save);
      expect(networkApi.createAssistedIpv4Network).toHaveBeenCalledTimes(1);
      await act(async () => pending.resolve(createdNetwork));
      // La salida tras guardar es asíncrona: se espera para que no contamine la prueba siguiente.
      await waitFor(() => expect(mockReplace).toHaveBeenCalled());
    });
  });

  describe('salida', () => {
    it('CA-RD-09: «Cancelar» sin cambios vuelve al destino sin preguntar', async () => {
      setup();
      await ready();
      fireEvent.click(screen.getByRole('button', { name: 'Cancelar' }));

      expect(screen.queryByRole('alertdialog')).toBeNull();
      expect(mockReplace).toHaveBeenCalledWith('/dashboard/network/ipv4-networks');
    });

    it('CA-RD-09: «Cancelar» con cambios pide confirmar; «Seguir editando» se queda y «Salir sin guardar» sale', async () => {
      setup();
      await ready();
      fireEvent.change(screen.getByLabelText(/Bloque de direcciones \(CIDR\)/), {
        target: { value: '192.0.2.0/24' },
      });
      fireEvent.click(screen.getByRole('button', { name: 'Cancelar' }));

      const dialog = await screen.findByRole('alertdialog', { name: '¿Salir sin guardar?' });
      fireEvent.click(within(dialog).getByRole('button', { name: 'Seguir editando' }));
      await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
      expect(mockReplace).not.toHaveBeenCalled();

      fireEvent.click(screen.getByRole('button', { name: 'Cancelar' }));
      fireEvent.click(
        within(await screen.findByRole('alertdialog')).getByRole('button', {
          name: 'Salir sin guardar',
        }),
      );
      await waitFor(() =>
        expect(mockReplace).toHaveBeenCalledWith('/dashboard/network/ipv4-networks'),
      );
    });

    it('CA-RD-09: con cambios, cerrar la pestaña dispara el aviso nativo; sin cambios, no', async () => {
      setup();
      await ready();
      const clean = new Event('beforeunload', { cancelable: true });
      window.dispatchEvent(clean);
      expect(clean.defaultPrevented).toBe(false);

      fireEvent.change(screen.getByLabelText(/Bloque de direcciones \(CIDR\)/), {
        target: { value: '192.0.2.0/24' },
      });
      await waitFor(() => {
        const dirty = new Event('beforeunload', { cancelable: true });
        window.dispatchEvent(dirty);
        expect(dirty.defaultPrevented).toBe(true);
      });
    });
  });

  describe('respuestas tardías', () => {
    it('ignora respuestas de interfaces y direcciones de un router o interfaz anteriores', async () => {
      const secondRouter: RouterListDto = {
        ...router,
        id: 'router-second',
        name: 'Router alterno',
      };
      jest.spyOn(networkApi, 'listRouters').mockResolvedValue(page([router, secondRouter]));
      const firstInterface: RouterInterfaceDto = { ...routerInterface, name: 'Interfaz anterior' };
      const secondInterface: RouterInterfaceDto = {
        ...routerInterface,
        id: 'interface-second',
        routerId: secondRouter.id,
        name: 'Interfaz actual',
      };
      const alternateInterface: RouterInterfaceDto = {
        ...secondInterface,
        id: 'interface-alternate',
        name: 'Interfaz alternativa',
      };
      const firstInterfaces = deferred<ReturnType<typeof page<RouterInterfaceDto>>>();
      const secondInterfaces = deferred<ReturnType<typeof page<RouterInterfaceDto>>>();
      const staleAddresses = deferred<ReturnType<typeof page<RouterInterfaceIpv4AddressDto>>>();
      const currentAddresses = deferred<ReturnType<typeof page<RouterInterfaceIpv4AddressDto>>>();
      jest
        .spyOn(networkApi, 'listRouterInterfaces')
        .mockImplementation((routerId) =>
          routerId === router.id ? firstInterfaces.promise : secondInterfaces.promise,
        );
      jest
        .spyOn(networkApi, 'listRouterInterfaceAddresses')
        .mockImplementation((_routerId, interfaceId) =>
          interfaceId === secondInterface.id ? staleAddresses.promise : currentAddresses.promise,
        );
      setup();
      await ready();
      await waitFor(() =>
        expect(networkApi.listRouterInterfaces).toHaveBeenCalledWith(router.id, expect.anything()),
      );

      await pick('Router', /Router alterno/);
      await waitFor(() =>
        expect(networkApi.listRouterInterfaces).toHaveBeenCalledWith(
          secondRouter.id,
          expect.anything(),
        ),
      );
      await act(async () => firstInterfaces.resolve(page([firstInterface])));
      expect(screen.queryByRole('combobox', { name: 'Interfaz asociada' })).toBeNull();
      await act(async () => secondInterfaces.resolve(page([secondInterface, alternateInterface])));

      await pick('Interfaz asociada', /Interfaz actual/);
      await pick('Interfaz asociada', /Interfaz alternativa/);
      const staleAddress = address('stale', '192.0.2.10/24', '192.0.2.10', 24, {
        routerId: secondRouter.id,
        interfaceId: secondInterface.id,
      });
      const currentAddress = address('current', '203.0.113.20/24', '203.0.113.20', 24, {
        routerId: secondRouter.id,
        interfaceId: alternateInterface.id,
      });
      await act(async () => staleAddresses.resolve(page([staleAddress])));
      expect(screen.queryByRole('radio', { name: 'Dirección registrada' })).toBeNull();
      await act(async () => currentAddresses.resolve(page([currentAddress])));

      const registeredNow = await screen.findByRole('radio', { name: 'Dirección registrada' });
      await waitFor(() => expect(registeredNow).toBeChecked());
      await waitFor(() =>
        expect(screen.getByLabelText(/Bloque de direcciones \(CIDR\)/)).toHaveValue(
          '203.0.113.0/24',
        ),
      );
    });
  });

  describe('payload completo (CA-RD-10: el mismo que enviaba el panel anterior)', () => {
    // El contrato valida UUID en la interfaz y la dirección.
    const INTERFACE_ID = '22222222-2222-4222-8222-222222222222';
    const ADDRESS_ID = '33333333-3333-4333-8333-333333333333';
    const interfaceV3: RouterInterfaceDto = { ...routerInterface, id: INTERFACE_ID, version: 3 };

    it('INTERFACE_ADDRESS: interfaz con su versión, dirección con su versión, bloque y puerta de enlace confirmados, nombre y excluidas', async () => {
      jest.spyOn(networkApi, 'listRouterInterfaces').mockResolvedValue(page([interfaceV3]));
      jest.spyOn(networkApi, 'listRouterInterfaceAddresses').mockResolvedValue(
        page([
          {
            ...address(ADDRESS_ID, '192.0.2.254/24', '192.0.2.254', 24, {
              routerId: router.id,
              interfaceId: INTERFACE_ID,
            }),
            version: 7,
          },
        ]),
      );
      setup();
      await ready();
      await pick('Interfaz asociada', /bridge-clientes/);
      const registered = await screen.findByRole('radio', { name: 'Dirección registrada' });
      await waitFor(() => expect(registered).toBeChecked());
      await waitFor(() =>
        expect(screen.getByLabelText(/Bloque de direcciones \(CIDR\)/)).toHaveValue('192.0.2.0/24'),
      );
      fireEvent.change(screen.getByLabelText(/Primera dirección asignable/), {
        target: { value: '192.0.2.10' },
      });
      fireEvent.change(screen.getByLabelText(/Última dirección asignable/), {
        target: { value: '192.0.2.200' },
      });
      fireEvent.change(screen.getByLabelText(/IP excluidas/), {
        target: { value: '192.0.2.50, 192.0.2.51' },
      });
      fireEvent.click(screen.getByRole('button', { name: 'Guardar red' }));

      await waitFor(() =>
        expect(networkApi.createAssistedIpv4Network).toHaveBeenCalledWith(router.id, {
          interfaceId: interfaceV3.id,
          interfaceVersion: 3,
          name: 'bridge-clientes · 192.0.2.0/24',
          assignableFrom: '192.0.2.10',
          assignableTo: '192.0.2.200',
          excludedIps: ['192.0.2.50', '192.0.2.51'],
          defaultControlMethod: 'SIMPLE_QUEUE_STATIC_IP',
          source: {
            mode: 'INTERFACE_ADDRESS',
            interfaceAddressId: ADDRESS_ID,
            interfaceAddressVersion: 7,
            confirmedCidr: '192.0.2.0/24',
            confirmedGateway: '192.0.2.254',
          },
        }),
      );
      // La salida tras guardar es asíncrona: se espera para no contaminar la prueba siguiente.
      await waitFor(() => expect(mockReplace).toHaveBeenCalled());
    });

    it('IP_PREFIX: con interfaz, nombre propio y excluidas; el bloque y la puerta de enlace viajan confirmados', async () => {
      jest.spyOn(networkApi, 'listRouterInterfaces').mockResolvedValue(page([interfaceV3]));
      jest.spyOn(networkApi, 'listRouterInterfaceAddresses').mockResolvedValue(page([]));
      setup();
      await ready();
      await pick('Interfaz asociada', /bridge-clientes/);
      fireEvent.click(originRadio('IP con prefijo'));
      fireEvent.change(screen.getByLabelText('IP con prefijo'), {
        target: { value: '198.51.100.20/24' },
      });
      await waitFor(() =>
        expect(screen.getByLabelText(/Bloque de direcciones \(CIDR\)/)).toHaveValue(
          '198.51.100.0/24',
        ),
      );
      fireEvent.change(screen.getByLabelText('Nombre de la red'), { target: { value: 'Mi red' } });
      fireEvent.change(screen.getByLabelText(/Primera dirección asignable/), {
        target: { value: '198.51.100.30' },
      });
      fireEvent.change(screen.getByLabelText(/Última dirección asignable/), {
        target: { value: '198.51.100.200' },
      });
      fireEvent.change(screen.getByLabelText(/IP excluidas/), {
        target: { value: '198.51.100.31' },
      });
      fireEvent.click(screen.getByRole('button', { name: 'Guardar red' }));

      await waitFor(() =>
        expect(networkApi.createAssistedIpv4Network).toHaveBeenCalledWith(router.id, {
          interfaceId: interfaceV3.id,
          interfaceVersion: 3,
          name: 'Mi red',
          assignableFrom: '198.51.100.30',
          assignableTo: '198.51.100.200',
          excludedIps: ['198.51.100.31'],
          defaultControlMethod: 'SIMPLE_QUEUE_STATIC_IP',
          source: {
            mode: 'IP_PREFIX',
            addressWithPrefix: '198.51.100.20/24',
            confirmedCidr: '198.51.100.0/24',
            confirmedGateway: '198.51.100.20',
          },
        }),
      );
      // La salida tras guardar es asíncrona: se espera para no contaminar la prueba siguiente.
      await waitFor(() => expect(mockReplace).toHaveBeenCalled());
    });
  });

  describe('errores del servidor (CA-RD-12)', () => {
    const SERVER_FIELDS: [string, () => HTMLElement][] = [
      ['NETWORK_OVERLAP', () => screen.getByLabelText(/Bloque de direcciones \(CIDR\)/)],
      ['GATEWAY_INVALID', () => screen.getByLabelText(/Puerta de enlace/)],
      ['ASSIGNABLE_RANGE_INVALID', () => screen.getByLabelText(/Primera dirección asignable/)],
      ['EXCLUDED_IP_IN_USE', () => screen.getByLabelText(/IP excluidas/)],
      ['EXCLUDED_IP_OUTSIDE_BLOCK', () => screen.getByLabelText(/IP excluidas/)],
      [
        'CONTROL_METHOD_NOT_SUPPORTED',
        () => screen.getByRole('combobox', { name: 'Método de control' }),
      ],
    ];

    it.each(SERVER_FIELDS)(
      '%s marca su campo, avisa sobre la primera sección, conserva lo escrito y deja el foco en el botón',
      async (code, field) => {
        jest
          .spyOn(networkApi, 'createAssistedIpv4Network')
          .mockRejectedValue(new ApiError(409, code, 'detalle interno'));
        setup();
        await ready();
        fillManualBlock();
        const save = screen.getByRole('button', { name: 'Guardar red' });
        save.focus();
        fireEvent.click(save);

        const alert = await screen.findByText('No se guardó la red');
        await waitFor(() => expect(field()).toHaveAttribute('aria-invalid', 'true'));
        expect(field().getAttribute('aria-describedby')).toBeTruthy();
        expect(document.body.textContent).not.toContain(code);
        expect(document.body.textContent).not.toContain('detalle interno');
        expect(screen.getByLabelText(/Bloque de direcciones \(CIDR\)/)).toHaveValue('192.0.2.0/24');
        expect(screen.getByLabelText(/Última dirección asignable/)).toHaveValue('192.0.2.200');
        // El aviso va antes de la primera sección y el foco no se mueve del botón.
        const firstSection = screen.getByRole('group', { name: 'Router e interfaz' });
        expect(
          alert.compareDocumentPosition(firstSection) & Node.DOCUMENT_POSITION_FOLLOWING,
        ).toBeTruthy();
        expect(save).toHaveFocus();
        expect(mockReplace).not.toHaveBeenCalled();
      },
    );

    it('axe (con heading-order activo) en el aviso «No se guardó la red» y en el error de routers', async () => {
      jest
        .spyOn(networkApi, 'createAssistedIpv4Network')
        .mockRejectedValue(new ApiError(500, 'ALGO_NUEVO', 'detalle interno'));
      const saved = setup();
      await ready();
      fillManualBlock();
      fireEvent.click(screen.getByRole('button', { name: 'Guardar red' }));
      await screen.findByText('No se guardó la red');
      expect(await axe(saved.container)).toHaveNoViolations();
      saved.unmount();

      jest.spyOn(networkApi, 'listRouters').mockRejectedValue(new ApiError(500, 'X', 'falló'));
      const failed = setup();
      await screen.findByText('No pudimos cargar los routers');
      expect(await axe(failed.container)).toHaveNoViolations();
    });

    it('un código sin campo propio usa el aviso genérico, sin código ni detalle del servidor', async () => {
      jest
        .spyOn(networkApi, 'createAssistedIpv4Network')
        .mockRejectedValue(new ApiError(500, 'ALGO_NUEVO', 'detalle interno'));
      setup();
      await ready();
      fillManualBlock();
      fireEvent.click(screen.getByRole('button', { name: 'Guardar red' }));

      const alert = (await screen.findByText('No se guardó la red')).closest('[role="alert"]');
      expect(alert).toHaveTextContent(
        'No pudimos guardar la red. El router sigue guardado; puedes volver a intentar solo esta red.',
      );
      expect(document.body.textContent).not.toContain('ALGO_NUEVO');
      expect(document.querySelector('[aria-invalid="true"]')).toBeNull();
    });

    it('IP_PROTECTION_PENDING pasa el estado de la protección a «pendiente»', async () => {
      jest.spyOn(networkApi, 'getCatalogMeta').mockResolvedValue({ ipProtection: 'ACTIVE' });
      jest
        .spyOn(networkApi, 'createAssistedIpv4Network')
        .mockRejectedValue(new ApiError(409, 'IP_PROTECTION_PENDING', 'pendiente'));
      setup();
      await ready();
      expect(
        await screen.findByText(/habilitó la administración de direcciones IP locales/),
      ).toBeInTheDocument();
      fillManualBlock();
      fireEvent.click(screen.getByRole('button', { name: 'Guardar red' }));

      expect(
        await screen.findByText(/La protección de direcciones de infraestructura está pendiente/),
      ).toBeInTheDocument();
      expect(screen.getByText('No se guardó la red')).toBeInTheDocument();
    });
  });

  describe('origen del bloque', () => {
    it('alternar entre los tres orígenes conserva lo escrito en cada uno', async () => {
      jest.spyOn(networkApi, 'listRouterInterfaces').mockResolvedValue(page([routerInterface]));
      jest
        .spyOn(networkApi, 'listRouterInterfaceAddresses')
        .mockResolvedValue(
          page([
            address('address-one', '192.0.2.254/24', '192.0.2.254', 24),
            address('address-two', '192.0.2.1/24', '192.0.2.1', 24),
          ]),
        );
      setup();
      await ready();
      await pick('Interfaz asociada', /bridge-clientes/);
      await pick('Dirección base de la red', /192\.0\.2\.254\/24/);
      await waitFor(() =>
        expect(screen.getByLabelText(/Bloque de direcciones \(CIDR\)/)).toHaveValue('192.0.2.0/24'),
      );

      fireEvent.click(originRadio('IP con prefijo'));
      fireEvent.change(screen.getByLabelText('IP con prefijo'), {
        target: { value: '198.51.100.20/24' },
      });
      fireEvent.click(originRadio('Bloque y puerta de enlace'));
      fireEvent.change(screen.getByLabelText(/Bloque de direcciones \(CIDR\)/), {
        target: { value: '203.0.113.0/24' },
      });
      fireEvent.click(originRadio('IP con prefijo'));

      expect(screen.getByLabelText('IP con prefijo')).toHaveValue('198.51.100.20/24');
      fireEvent.click(originRadio('Dirección registrada'));
      expect(screen.getByRole('combobox', { name: 'Dirección base de la red' })).toHaveTextContent(
        '192.0.2.254/24',
      );
      fireEvent.click(originRadio('Bloque y puerta de enlace'));
      expect(screen.getByLabelText(/Bloque de direcciones \(CIDR\)/)).toHaveValue('203.0.113.0/24');
    });

    it('CA-RD-05 (negativo): una interfaz solo con direcciones /32 no ofrece «Dirección registrada»', async () => {
      jest.spyOn(networkApi, 'listRouterInterfaces').mockResolvedValue(page([routerInterface]));
      jest
        .spyOn(networkApi, 'listRouterInterfaceAddresses')
        .mockResolvedValue(page([address('host', '192.0.2.7/32', '192.0.2.7', 32)]));
      setup();
      await ready();
      await pick('Interfaz asociada', /bridge-clientes/);
      await waitFor(() => expect(networkApi.listRouterInterfaceAddresses).toHaveBeenCalled());

      expect(screen.queryByRole('radio', { name: 'Dirección registrada' })).toBeNull();
      expect(originRadio('Bloque y puerta de enlace')).toBeChecked();
    });

    it('CA-RD-08: la razón por la que una dirección /32 no sirve se lee en pantalla, sin abrir la lista', async () => {
      jest.spyOn(networkApi, 'listRouterInterfaces').mockResolvedValue(page([routerInterface]));
      jest
        .spyOn(networkApi, 'listRouterInterfaceAddresses')
        .mockResolvedValue(
          page([
            address('address-one', '192.0.2.254/24', '192.0.2.254', 24),
            address('address-two', '192.0.2.1/24', '192.0.2.1', 24),
            address('address-host', '192.0.2.7/32', '192.0.2.7', 32),
          ]),
        );
      setup();
      await ready();
      await pick('Interfaz asociada', /bridge-clientes/);

      const base = await screen.findByRole('combobox', { name: 'Dirección base de la red' });
      expect(base).toHaveAttribute('aria-expanded', 'false');
      expect(
        screen.getByText('192.0.2.7/32: No define un bloque para los servicios.'),
      ).toBeVisible();
    });

    it('CA-RD-08: con un solo error, el foco va a «Dirección base de la red» con aria-invalid y su mensaje descrito', async () => {
      jest.spyOn(networkApi, 'listRouterInterfaces').mockResolvedValue(page([routerInterface]));
      jest
        .spyOn(networkApi, 'listRouterInterfaceAddresses')
        .mockResolvedValue(
          page([
            address('address-one', '192.0.2.254/24', '192.0.2.254', 24),
            address('address-two', '192.0.2.1/24', '192.0.2.1', 24),
          ]),
        );
      setup();
      await ready();
      await pick('Interfaz asociada', /bridge-clientes/);
      const base = await screen.findByRole('combobox', { name: 'Dirección base de la red' });
      fillManualBlock();
      fireEvent.click(screen.getByRole('button', { name: 'Guardar red' }));

      await waitFor(() => expect(base).toHaveFocus());
      expect(screen.queryByRole('group', { name: /campos por corregir/ })).toBeNull();
      expect(base).toHaveAttribute('aria-invalid', 'true');
      const describedBy = base.getAttribute('aria-describedby') ?? '';
      const message = describedBy
        .split(' ')
        .map((id) => document.getElementById(id))
        .find((element) => element?.textContent === 'Elige la dirección base para continuar.');
      expect(message).toBeVisible();
      expect(networkApi.createAssistedIpv4Network).not.toHaveBeenCalled();
    });

    it('sin router elegido, guardar dice «Selecciona un router.» y enfoca el campo', async () => {
      setup('');
      const routerField = await screen.findByRole('combobox', { name: 'Router' });
      fireEvent.click(screen.getByRole('button', { name: 'Guardar red' }));

      expect(await screen.findByText('Selecciona un router.')).toBeInTheDocument();
      await waitFor(() => expect(routerField).toHaveFocus());
      expect(routerField).toHaveAttribute('aria-invalid', 'true');
      expect(networkApi.createAssistedIpv4Network).not.toHaveBeenCalled();
    });
  });

  describe('salida tras guardar (leaveAfterSave)', () => {
    it('con la entrada de la guardia en el historial, navega cuando llega su popstate y deja el foco al destino', async () => {
      const goSpy = jest.spyOn(window.history, 'go');
      setup();
      await ready();
      fillManualBlock();
      // Con cambios, la guardia añadió su entrada al historial.
      await waitFor(() =>
        expect(
          (window.history.state as { __iwanaLeaveGuard?: boolean } | null)?.__iwanaLeaveGuard,
        ).toBe(true),
      );
      fireEvent.click(screen.getByRole('button', { name: 'Guardar red' }));

      await waitFor(() =>
        expect(mockReplace).toHaveBeenCalledWith('/dashboard/network/ipv4-networks'),
      );
      // La guardia retiró su entrada con un recorrido propio: «atrás» no cae en una copia del formulario.
      expect(goSpy).toHaveBeenCalledWith(-1);

      // R6: el destino enfoca su h1 una sola vez.
      function Destination() {
        const ref = useRef<HTMLHeadingElement>(null);
        useArrivalFocus(ref);
        return (
          <h1 ref={ref} tabIndex={-1}>
            Redes IPv4
          </h1>
        );
      }
      render(<Destination />);
      expect(screen.getByRole('heading', { name: 'Redes IPv4' })).toHaveFocus();
    });

    it('si el popstate no llega, navega a los 800 ms (respaldo)', async () => {
      jest.spyOn(window.history, 'go').mockImplementation(() => undefined);
      setup();
      await ready();
      fillManualBlock();
      await waitFor(() =>
        expect(
          (window.history.state as { __iwanaLeaveGuard?: boolean } | null)?.__iwanaLeaveGuard,
        ).toBe(true),
      );
      fireEvent.click(screen.getByRole('button', { name: 'Guardar red' }));
      // El almacén de avisos es global: pueden quedar los de pruebas anteriores.
      await screen.findAllByText('Red IPv4 creada.');

      expect(mockReplace).not.toHaveBeenCalled();
      await new Promise((resolve) => setTimeout(resolve, 400));
      expect(mockReplace).not.toHaveBeenCalled();
      await waitFor(
        () => expect(mockReplace).toHaveBeenCalledWith('/dashboard/network/ipv4-networks'),
        { timeout: 1500 },
      );
      expect(mockReplace).toHaveBeenCalledTimes(1);
    });
  });
});
