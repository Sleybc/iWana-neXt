import '@testing-library/jest-dom';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { useRef, useState } from 'react';
import { setLeaveInterceptor, useGlobalSearchShortcut, type GlobalSearchHandle } from '@iwana/ui';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { axe } from 'jest-axe';
import { AccessPermissionKey, UserRole, type PortalSearchResult } from '@iwana/shared';
import { GlobalSearch } from './GlobalSearch';
import { ApiError, globalSearchApi } from '@/lib/api-client';
import {
  contractItem,
  equipmentItem,
  executionOrderItem,
  failedGroup,
  fixtureId,
  invoiceItem,
  okGroup,
  opportunityItem,
  searchResult,
  subscriberItem,
  ticketItem,
  userItem,
} from './search-test-fixtures';

const pushMock = jest.fn();
let pathnameMock = '/dashboard';
let searchParamsMock = new URLSearchParams();

jest.mock('next/navigation', () => ({
  useRouter: (() => {
    let router: Record<string, unknown> | undefined;
    return () => (router ??= { push: pushMock });
  })(),
  usePathname: () => pathnameMock,
  useSearchParams: () => searchParamsMock,
}));

jest.mock('@/lib/api-client', () => ({
  globalSearchApi: {
    search: jest.fn(),
  },
  ApiError: class ApiError extends Error {
    constructor(
      public readonly status: number,
      public readonly code: string,
      message: string,
      public readonly details?: unknown,
    ) {
      super(message);
      this.name = 'ApiError';
    }
  },
}));

const useAuthMock = jest.fn();
jest.mock('@/components/auth/AuthProvider', () => ({
  useAuth: () => useAuthMock(),
}));

const usePermissionsMock = jest.fn();
jest.mock('@/components/access-control/permissions-context', () => ({
  usePermissions: () => usePermissionsMock(),
}));

const searchMock = globalSearchApi.search as jest.Mock;

function mockAccess(role: UserRole, permissions: AccessPermissionKey[]) {
  useAuthMock.mockReturnValue({ user: { role } });
  usePermissionsMock.mockReturnValue({
    status: 'ready',
    effectivePermissions: new Set(permissions),
    hasPermission: (permission: AccessPermissionKey) => permissions.includes(permission),
    hasAnyPermission: (required: readonly AccessPermissionKey[]) =>
      required.some((permission) => permissions.includes(permission)),
  });
}

/** Datos ficticios: documento, teléfono y correo que nunca deben llegar a la pantalla. */
const PII = {
  document: '10.000.001',
  documentPlain: '10000001',
  phone: '3000000000',
  email: 'ana.prueba@example.test',
};

/** Respuesta con un suscriptor y una oportunidad, con la forma del contrato v2. */
function remoteResponse(query: string): PortalSearchResult {
  return searchResult(query, [
    okGroup('subscriber', [subscriberItem()]),
    okGroup('opportunity', [opportunityItem()]),
  ]);
}

/** Respuesta con los grupos dados, para el texto buscado. */
function respondWith(...groups: Parameters<typeof searchResult>[1]) {
  searchMock.mockImplementation(async (query: string) => searchResult(query, groups));
}

async function expectNoAxeViolations() {
  jest.useRealTimers();
  try {
    // La regla de regiones evalúa la página completa, no este componente aislado.
    expect(
      await axe(document.body, { rules: { region: { enabled: false } } }),
    ).toHaveNoViolations();
  } finally {
    jest.useFakeTimers();
  }
}

function setup() {
  return userEvent.setup({ advanceTimers: jest.advanceTimersByTime });
}

/** Título visible de una fila (el nombre accesible suma tipo, estado y detalle: `ListboxOption`). */
const rowTitle = (option: Element) => option.querySelector('.truncate')?.textContent;

/** Texto de la fila sin las comas `sr-only` que `ListboxOption` intercala entre las partes del detalle. */
const rowText = (option: Element) => (option.textContent ?? '').replace(/·\s*,\s*/g, '· ');

const input = () => screen.getByRole('combobox', { name: 'Buscar en el portal' });

async function waitDebounce(ms = 250) {
  await act(async () => {
    jest.advanceTimersByTime(ms);
  });
}

async function typeAndSettle(user: ReturnType<typeof setup>, text: string) {
  await user.click(input());
  await user.type(input(), text);
  await waitDebounce();
}

/** Estado de apertura que en producción pone `TopHeader` (§3.38): aquí lo lleva un contenedor mínimo. */
function Harness(props: Partial<React.ComponentProps<typeof GlobalSearch>> = {}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<GlobalSearchHandle>(null);
  useGlobalSearchShortcut(ref);
  return (
    <GlobalSearch
      ref={ref}
      open={open}
      onOpenChange={setOpen}
      onSheetOpenChange={jest.fn()}
      {...props}
    />
  );
}

describe('GlobalSearch (capa 0 de la spec de búsqueda del portal)', () => {
  beforeAll(() => {
    Element.prototype.scrollIntoView = jest.fn();
  });

  beforeEach(() => {
    jest.useFakeTimers();
    jest.clearAllMocks();
    pathnameMock = '/dashboard';
    searchParamsMock = new URLSearchParams();
    mockAccess(UserRole.ADMIN, Object.values(AccessPermissionKey));
    searchMock.mockImplementation(async (query: string) => remoteResponse(query));
  });

  afterEach(() => {
    jest.clearAllTimers();
    jest.useRealTimers();
  });

  describe('consulta, privacidad y datos', () => {
    it('Búsqueda CA-44: con 2 caracteres no consulta y pide al menos 3; con 3 espera 250 ms', async () => {
      const user = setup();
      render(<Harness />);
      await user.click(input());
      await user.type(input(), 'an');
      await waitDebounce(1000);

      expect(searchMock).not.toHaveBeenCalled();
      // El texto está a la vista y en la región viva (§3.38: «El mismo texto»).
      expect(screen.getAllByText('Escribe al menos 3 caracteres.')).toHaveLength(2);
      expect(screen.getByRole('status')).toHaveTextContent('Escribe al menos 3 caracteres.');

      await user.type(input(), 'a');
      await waitDebounce(249);
      expect(searchMock).not.toHaveBeenCalled();

      await waitDebounce(1);
      expect(searchMock).toHaveBeenCalledTimes(1);
      expect(searchMock).toHaveBeenCalledWith(
        'ana',
        5,
        expect.objectContaining({ signal: expect.any(AbortSignal) }),
      );
    });

    it('Búsqueda CA-44: los espacios y caracteres de control no cuentan para el mínimo', async () => {
      const user = setup();
      render(<Harness />);
      await user.click(input());
      await user.type(input(), '  a ');
      await waitDebounce(1000);

      expect(searchMock).not.toHaveBeenCalled();
    });

    it('Búsqueda CA-1: ni el texto, ni los atributos ni el nombre accesible llevan documento, teléfono o correo', async () => {
      const user = setup();
      render(<Harness />);
      await typeAndSettle(user, 'ana');
      await screen.findByRole('option', { name: /Ana Gómez/ });

      const listbox = screen.getByRole('listbox', { name: 'Resultados de búsqueda' });
      const rendered = `${listbox.textContent} ${listbox.innerHTML}`;
      for (const value of Object.values(PII)) {
        expect(rendered).not.toContain(value);
      }
      for (const option of within(listbox).getAllByRole('option')) {
        expect(option.textContent).not.toMatch(/10\.?000\.?001|3000000000|@/);
        expect(option.getAttribute('aria-label') ?? '').not.toMatch(/10\.?000\.?001|3000000000|@/);
      }
    });

    it('Búsqueda CA-2: un término que solo coincide con el correo o el documento no resalta nada', async () => {
      const user = setup();
      render(<Harness />);
      await typeAndSettle(user, PII.email);
      await screen.findByRole('option', { name: /Ana Gómez/ });

      expect(screen.getByRole('listbox').querySelector('mark')).toBeNull();
    });

    it('Búsqueda CA-2: el resaltado aplica solo al título cuando el texto coincide con él', async () => {
      const user = setup();
      render(<Harness />);
      await typeAndSettle(user, 'gómez');
      await screen.findByRole('option', { name: /Ana Gómez/ });

      const marks = Array.from(screen.getByRole('listbox').querySelectorAll('mark'));
      expect(marks.map((mark) => mark.textContent)).toEqual(['Gómez']);
      expect(marks[0]?.parentElement).toHaveClass('font-semibold');
    });

    it('Búsqueda CA-3: ningún texto trae «?» sustituyendo un carácter ni el carácter de reemplazo', async () => {
      const user = setup();
      render(<Harness />);
      await user.click(input());
      // Ningún texto de la búsqueda lleva «?»: ni sustituyendo un carácter ni como separador « ? ».
      expect(document.body.textContent).not.toMatch(/\?|\uFFFD/);
      // Una fila por ítem del área en `portal-nav.ts` (Oportunidades, Suscriptores, Mesa de ayuda).
      expect(screen.getAllByText('Ventas y atención')).toHaveLength(3);

      await user.type(input(), 'ana');
      await waitDebounce();
      await screen.findByRole('option', { name: /Ana Gómez/ });

      // Ningún texto de la búsqueda lleva «?»: ni sustituyendo un carácter ni como separador « ? ».
      expect(document.body.textContent).not.toMatch(/\?|\uFFFD/);
      expect(document.body.textContent).toContain('↑ ↓ para moverte · Enter para abrir');
    });

    it('Búsqueda CA-4: el servidor manda solo los grupos que el rol puede leer y el portal no pide ninguno más', async () => {
      mockAccess(UserRole.SUPPORT, [AccessPermissionKey.CRM_EXPEDIENTES_LIST]);
      searchMock.mockImplementation(async (query: string) =>
        searchResult(query, [okGroup('opportunity', [opportunityItem()])]),
      );
      const user = setup();
      render(<Harness />);
      await typeAndSettle(user, 'carlos');

      await screen.findByRole('option', { name: /Carlos Pérez/ });
      expect(searchMock.mock.calls[0]?.[2]).not.toHaveProperty('groups');
      expect(screen.queryByRole('group', { name: /Suscriptores/ })).not.toBeInTheDocument();
    });

    it('Búsqueda CA-4: un grupo sin permiso no deja ni aviso ni grupo vacío', async () => {
      mockAccess(UserRole.SUPPORT, [
        AccessPermissionKey.CRM_EXPEDIENTES_LIST,
        AccessPermissionKey.CRM_CONTRACTS_READ,
      ]);
      searchMock.mockImplementation(async (query: string) =>
        searchResult(query, [okGroup('opportunity', [opportunityItem()])]),
      );
      const user = setup();
      render(<Harness />);
      await user.click(input());

      expect(document.body.textContent).not.toMatch(/suscriptores/i);
      // Contratos sale de `crm.contracts.read`: quien lo tiene y ve Oportunidades sin Suscriptores también los busca.
      expect(
        screen.getByText('Busca contratos y oportunidades, o ve directo a un módulo.'),
      ).toBeVisible();
      await user.type(input(), 'carlos');
      await waitDebounce();
      await screen.findByRole('option', { name: /Carlos Pérez/ });
      expect(screen.queryByText(/acceso|permiso/i)).not.toBeInTheDocument();
    });

    it('Búsqueda CA-4: un 403 de la búsqueda no deja error ni «sin resultados»: solo «Ir a»', async () => {
      searchMock.mockRejectedValue(new ApiError(403, 'FORBIDDEN', 'Sin acceso'));
      const user = setup();
      render(<Harness />);
      await typeAndSettle(user, 'ventas');

      await screen.findByRole('option', { name: /Oportunidades/ });
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
      expect(
        screen.queryByText(/No pudimos|No encontramos|acceso|permiso/i),
      ).not.toBeInTheDocument();
    });

    it('Búsqueda CA-5: un grupo que falla pinta su fila con «Reintentar» y deja visibles los demás', async () => {
      respondWith(okGroup('subscriber', [subscriberItem()]), failedGroup('opportunity'));
      const user = setup();
      render(<Harness />);
      await typeAndSettle(user, 'ana');

      await screen.findByRole('option', { name: /Ana Gómez/ });
      const failed = screen.getByRole('option', {
        name: 'No pudimos buscar en Oportunidades. Reintentar',
      });
      expect(failed).toBeInTheDocument();
      expect(screen.queryByText(/No encontramos resultados/)).not.toBeInTheDocument();
    });

    it('Búsqueda CA-5: un grupo en timeout se trata igual que uno en error', async () => {
      respondWith(okGroup('subscriber', [subscriberItem()]), failedGroup('ticket', 'timeout'));
      const user = setup();
      render(<Harness />);
      await typeAndSettle(user, 'ana');

      expect(
        await screen.findByRole('option', { name: 'No pudimos buscar en Casos. Reintentar' }),
      ).toBeInTheDocument();
      expect(screen.getByRole('option', { name: /Ana Gómez/ })).toBeInTheDocument();
    });

    it('Búsqueda CA-5: un grupo Usuarios que falla pinta «No pudimos buscar en Usuarios» con «Reintentar» y deja visibles los demás', async () => {
      respondWith(okGroup('subscriber', [subscriberItem()]), failedGroup('user'));
      const user = setup();
      render(<Harness />);
      await typeAndSettle(user, 'ana');

      await screen.findByRole('option', { name: /Ana Gómez/ });
      expect(
        screen.getByRole('option', { name: 'No pudimos buscar en Usuarios. Reintentar' }),
      ).toBeInTheDocument();
      expect(screen.queryByText(/No encontramos resultados/)).not.toBeInTheDocument();
    });

    it('Búsqueda CA-24: «Reintentar» pide solo ese grupo y lo reemplaza sin tocar los demás', async () => {
      let attempt = 0;
      searchMock.mockImplementation(async (query: string, _limit: number, options: object) => {
        attempt += 1;
        return 'groups' in options
          ? searchResult(query, [okGroup('opportunity', [opportunityItem()])])
          : searchResult(query, [
              okGroup('subscriber', [subscriberItem()]),
              failedGroup('opportunity'),
            ]);
      });
      const user = setup();
      render(<Harness />);
      await typeAndSettle(user, 'ana');
      const failed = await screen.findByRole('option', {
        name: 'No pudimos buscar en Oportunidades. Reintentar',
      });
      searchMock.mockClear();

      await user.click(failed);
      await waitDebounce(0);

      expect(attempt).toBe(2);
      expect(searchMock).toHaveBeenCalledTimes(1);
      expect(searchMock).toHaveBeenCalledWith(
        'ana',
        5,
        expect.objectContaining({ groups: ['opportunity'] }),
      );
      expect(await screen.findByRole('option', { name: /Carlos Pérez/ })).toBeInTheDocument();
      expect(screen.getByRole('option', { name: /Ana Gómez/ })).toBeInTheDocument();
      expect(screen.queryByText(/No pudimos buscar/)).not.toBeInTheDocument();
    });

    it('Búsqueda CA-5: si fallan todos se ve el error total y nunca «sin resultados»', async () => {
      respondWith(failedGroup('subscriber'), failedGroup('opportunity', 'timeout'));
      const user = setup();
      render(<Harness />);
      await typeAndSettle(user, 'ana');

      // §3.38 «Error total»: aviso con «Reintentar» como botón (no como opción), sin región `alert` propia.
      expect(await screen.findByText('No pudimos completar la búsqueda.')).toBeInTheDocument();
      expect(screen.getByText('Revisa tu conexión e inténtalo de nuevo.')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Reintentar' })).toBeInTheDocument();
      expect(screen.queryByText(/No encontramos resultados/)).not.toBeInTheDocument();
    });

    it('sin coincidencias muestra el mensaje y la sugerencia según lo escrito', async () => {
      respondWith();
      const user = setup();
      render(<Harness />);
      await typeAndSettle(user, 'zzzq');

      expect(await screen.findByText('No encontramos resultados para “zzzq”.')).toBeInTheDocument();
      expect(
        screen.getByText('Revisa la ortografía o prueba con el apellido o la razón social.'),
      ).toBeInTheDocument();
    });

    it('Búsqueda CA-9: los resultados abren por id y sin correo, nombre ni término en la ruta', async () => {
      const user = setup();
      render(<Harness />);
      await typeAndSettle(user, 'ana');
      await screen.findByRole('option', { name: /Ana Gómez/ });

      const hrefs = screen.getAllByRole('option').map((option) => option.getAttribute('href'));
      expect(hrefs).toContain(`/dashboard/crm/subscribers/${fixtureId(1)}`);
      expect(hrefs).toContain(`/dashboard/crm/expedientes/${fixtureId(2)}`);
      for (const href of hrefs) {
        expect(href).not.toMatch(/@|search=|\?|ana/i);
      }
    });

    it('con cambios sin guardar, abrir un resultado espera la confirmación', async () => {
      const user = setup();
      let pending: (() => void) | null = null;
      const release = setLeaveInterceptor((proceed) => {
        pending = proceed;
        return true;
      });
      try {
        render(<Harness />);
        await typeAndSettle(user, 'ana');
        await screen.findByRole('option', { name: /Ana Gómez/ });
        await user.keyboard('{ArrowDown}{Enter}');

        expect(pushMock).not.toHaveBeenCalled();
        expect(pending).not.toBeNull();
        act(() => pending?.());
        await waitFor(() => expect(pushMock).toHaveBeenCalledTimes(1));
      } finally {
        release();
      }
    });

    it('Búsqueda CA-14: muestra etiquetas en español y no valores crudos', async () => {
      const user = setup();
      render(<Harness />);
      await typeAndSettle(user, 'ana');
      await screen.findByRole('option', { name: /Ana Gómez/ });

      const text = screen.getByRole('listbox').textContent ?? '';
      expect(screen.getByRole('option', { name: /Ana Gómez.*Suscriptor.*Activo/ })).toBeVisible();
      expect(
        screen.getByRole('option', { name: /Carlos Pérez.*Oportunidad.*En cotización/ }),
      ).toBeVisible();
      expect(text).not.toMatch(/ADMIN|CRM|EN_COTIZACION|[A-Z]+_[A-Z]+/);
    });
  });

  describe('«Ir a» desde el menú', () => {
    it('Búsqueda CA-6: lista los módulos del menú que el rol ve, en su orden y con sus etiquetas', async () => {
      const user = setup();
      mockAccess(UserRole.SUPPORT, [
        AccessPermissionKey.CRM_SUBSCRIBERS_LIST,
        AccessPermissionKey.SETTINGS_READ,
      ]);
      render(<Harness />);
      await user.click(input());

      const options = screen.getAllByRole('option');
      expect(options.map((option) => [rowTitle(option), option.getAttribute('href')])).toEqual([
        ['Inicio', '/dashboard'],
        ['Suscriptores', '/dashboard/crm/subscribers'],
        ['Configuración', '/dashboard/settings'],
      ]);
      // §3.38: un solo grupo «Ir a»; el área del menú viaja en el detalle de cada fila.
      expect(screen.getByRole('group', { name: 'Ir a' })).toBeInTheDocument();
      expect(within(options[1]!).getByText('Ventas y atención')).toBeInTheDocument();
      expect(document.body.textContent).not.toMatch(/\bCRM\b|Comercial|Usuarios/);
    });

    it('Búsqueda CA-6: con otro rol cambian los módulos y siguen el orden del menú', async () => {
      const user = setup();
      mockAccess(UserRole.ADMIN, Object.values(AccessPermissionKey));
      render(<Harness />);
      await user.click(input());

      // §3.38 «Vacío inicial»: «Ir a» muestra todas las secciones que el rol ve, en el orden del menú.
      const labels = screen.getAllByRole('option').map(rowTitle);
      expect(labels).toEqual([
        'Inicio',
        'Oportunidades',
        'Suscriptores',
        'Mesa de ayuda',
        'Programación',
        'Operaciones',
        'Inventario',
        'Mi unidad',
        'Aprovisionamiento',
        'Routers',
        'Redes IPv4',
        'Ajustes de red',
        'Facturas',
        'Pagos',
        'Configuración',
        'Usuarios',
        'Comercial',
        'Privacidad',
      ]);
    });

    it('con permisos en carga solo ofrece el módulo que el menú ya muestra', async () => {
      const user = setup();
      usePermissionsMock.mockReturnValue({
        status: 'loading',
        effectivePermissions: new Set(),
        hasAnyPermission: () => false,
      });
      render(<Harness />);
      await user.click(input());

      expect(screen.getAllByRole('option').map(rowTitle)).toEqual(['Inicio']);
    });

    it('encuentra un módulo por su nombre y lo abre sin consultar si el rol no ve listados', async () => {
      mockAccess(UserRole.SUPPORT, [AccessPermissionKey.SETTINGS_READ]);
      const user = setup();
      render(<Harness />);
      await typeAndSettle(user, 'confi');

      const option = await screen.findByRole('option', { name: /Configuración/ });
      expect(searchMock).not.toHaveBeenCalled();
      await user.keyboard('{ArrowDown}{Enter}');
      expect(option).toHaveAttribute('href', '/dashboard/settings');
      expect(pushMock).toHaveBeenCalledWith('/dashboard/settings');
    });
  });

  describe('teclado, ARIA y estados', () => {
    it('Búsqueda CA-7: un combobox, un listbox, grupos con nombre y foco siempre en el campo', async () => {
      const user = setup();
      render(<Harness />);
      await typeAndSettle(user, 'ana');
      await screen.findByRole('option', { name: /Ana Gómez/ });

      const listboxes = screen.getAllByRole('listbox');
      expect(listboxes).toHaveLength(1);
      expect(input()).toHaveAttribute('aria-controls', listboxes[0]?.id);
      expect(input()).toHaveAttribute('aria-expanded', 'true');
      expect(
        screen
          .getAllByRole('group')
          .map((group) => group.getAttribute('aria-labelledby'))
          .every(Boolean),
      ).toBe(true);
      expect(screen.getByRole('group', { name: 'Suscriptores' })).toBeInTheDocument();
      for (const option of screen.getAllByRole('option')) {
        expect(option.querySelector('a, button')).toBeNull();
      }
      expect(input()).not.toHaveAttribute('aria-activedescendant');

      await user.keyboard('{ArrowDown}');
      const active = screen.getByRole('option', { selected: true });
      expect(input()).toHaveAttribute('aria-activedescendant', active.id);
      expect(document.activeElement).toBe(input());
      expect(screen.getAllByRole('option', { selected: true })).toHaveLength(1);
    });

    it('Búsqueda CA-7: sin violaciones de ARIA (axe) con resultados', async () => {
      const user = setup();
      render(<Harness />);
      await typeAndSettle(user, 'ana');
      await screen.findByRole('option', { name: /Ana Gómez/ });
      await user.keyboard('{ArrowDown}');

      await expectNoAxeViolations();
    });

    it('Búsqueda CA-7: sin violaciones de ARIA (axe) en el estado inicial, sin resultados y con error', async () => {
      const user = setup();
      render(<Harness />);
      await user.click(input());
      await expectNoAxeViolations();

      respondWith();
      await user.type(input(), 'zzzq');
      await waitDebounce();
      await screen.findByText(/No encontramos resultados/);
      await expectNoAxeViolations();

      respondWith(failedGroup('subscriber'), failedGroup('opportunity'));
      await user.type(input(), 'x');
      await waitDebounce();
      await screen.findByText('No pudimos completar la búsqueda.');
      await expectNoAxeViolations();
    });

    it('Búsqueda CA-5: un rechazo genérico de search deja el error total visible, no «sin resultados»', async () => {
      searchMock.mockRejectedValue(new Error('boom'));
      const user = setup();
      render(<Harness />);
      await typeAndSettle(user, 'ana');

      expect(await screen.findByText('No pudimos completar la búsqueda.')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Reintentar' })).toBeInTheDocument();
      expect(screen.queryByText(/No encontramos resultados/)).not.toBeInTheDocument();
      expect(screen.getByRole('listbox')).not.toHaveAttribute('aria-busy');
    });

    it('un aborto por texto nuevo no pinta error y gana la respuesta del texto vigente', async () => {
      searchMock.mockImplementation(
        (query: string, _limit: number, options: { signal: AbortSignal }) =>
          new Promise((resolve, reject) => {
            if (query === 'ana') {
              options.signal.addEventListener('abort', () =>
                reject(new DOMException('Cancelada', 'AbortError')),
              );
              return;
            }
            resolve(remoteResponse(query));
          }),
      );
      const user = setup();
      render(<Harness />);
      await typeAndSettle(user, 'ana');

      await user.type(input(), 'x');
      await waitDebounce();

      expect(await screen.findByRole('option', { name: /Ana Gómez/ })).toBeInTheDocument();
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
      expect(screen.queryByText(/No pudimos/)).not.toBeInTheDocument();
      expect(screen.getByRole('listbox')).not.toHaveAttribute('aria-busy');
    });

    it('un 401 no pinta nada propio ni deja aria-busy colgado', async () => {
      searchMock.mockRejectedValue(new ApiError(401, 'UNAUTHORIZED', 'Sesión vencida'));
      const user = setup();
      render(<Harness />);
      await typeAndSettle(user, 'ana');

      // §3.38 «Sesión caducada»: la primitive cierra el panel y deja el diálogo al shell; sin listbox ni aviso.
      await waitFor(() => expect(screen.queryByRole('listbox')).not.toBeInTheDocument());
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
      expect(screen.queryByText(/No pudimos|No encontramos/)).not.toBeInTheDocument();
      expect(screen.queryAllByRole('option')).toHaveLength(0);
      expect(screen.getByRole('status')).toBeEmptyDOMElement();
    });

    it('Enter sobre «Reintentar» reintenta solo ese grupo', async () => {
      respondWith(okGroup('subscriber', [subscriberItem()]), failedGroup('opportunity'));
      const user = setup();
      render(<Harness />);
      await typeAndSettle(user, 'ana');
      await screen.findByRole('option', { name: /Ana Gómez/ });
      searchMock.mockClear();

      await user.keyboard('{ArrowDown}{ArrowDown}{Enter}');
      await waitDebounce(0);

      expect(searchMock).toHaveBeenCalledWith(
        'ana',
        5,
        expect.objectContaining({ groups: ['opportunity'] }),
      );
    });

    it('Búsqueda CA-8: Enter con texto sin respuesta no abre el resultado anterior y pide la búsqueda ya', async () => {
      const user = setup();
      render(<Harness />);
      await typeAndSettle(user, 'ana');
      await screen.findByRole('option', { name: /Ana Gómez/ });
      await user.keyboard('{ArrowDown}');
      searchMock.mockClear();

      await user.type(input(), 'x');
      await user.keyboard('{Enter}');
      await waitDebounce(0);

      expect(pushMock).not.toHaveBeenCalled();
      expect(searchMock).toHaveBeenCalledTimes(1);
      expect(searchMock).toHaveBeenCalledWith('anax', 5, expect.any(Object));
    });

    it('Enter abre la opción activa para el texto actual y ↑ desde la primera la desactiva', async () => {
      const user = setup();
      render(<Harness />);
      await typeAndSettle(user, 'ana');
      await screen.findByRole('option', { name: /Ana Gómez/ });

      await user.keyboard('{ArrowDown}{ArrowUp}');
      expect(input()).not.toHaveAttribute('aria-activedescendant');

      await user.keyboard('{ArrowDown}{Enter}');
      expect(pushMock).toHaveBeenCalledWith(`/dashboard/crm/subscribers/${fixtureId(1)}`);
      await waitFor(() => expect(input()).toHaveValue(''));
    });

    it('sin opción activa Enter no navega y lo anuncia por la región en vivo', async () => {
      const user = setup();
      render(<Harness />);
      await typeAndSettle(user, 'ana');
      await screen.findByRole('option', { name: /Ana Gómez/ });

      await user.keyboard('{Enter}');

      expect(pushMock).not.toHaveBeenCalled();
      expect(screen.getByRole('status')).toHaveTextContent('Elige un resultado con las flechas');
    });

    it('Ctrl+Enter abre la opción activa en una pestaña nueva', async () => {
      const openMock = jest.spyOn(window, 'open').mockImplementation(() => null);
      const user = setup();
      render(<Harness />);
      await typeAndSettle(user, 'ana');
      await screen.findByRole('option', { name: /Ana Gómez/ });

      await user.keyboard('{ArrowDown}{Control>}{Enter}{/Control}');

      expect(openMock).toHaveBeenCalledWith(
        `/dashboard/crm/subscribers/${fixtureId(1)}`,
        '_blank',
        'noopener',
      );
      expect(pushMock).not.toHaveBeenCalled();
      openMock.mockRestore();
    });

    it('Búsqueda CA-13: cada opción que se activa con ↑ y ↓ se acerca a la vista', async () => {
      const scrollMock = jest.fn(function (this: Element) {
        return this.id;
      });
      Element.prototype.scrollIntoView =
        scrollMock as unknown as typeof Element.prototype.scrollIntoView;
      const user = setup();
      render(<Harness />);
      await user.click(input());

      await user.keyboard('{ArrowDown}{ArrowDown}{ArrowDown}{ArrowUp}');

      const activeId = input().getAttribute('aria-activedescendant');
      expect(scrollMock).toHaveBeenCalledTimes(4);
      expect(scrollMock).toHaveBeenCalledWith({ block: 'nearest' });
      expect(scrollMock.mock.results.at(-1)?.value).toBe(activeId);
      Element.prototype.scrollIntoView = jest.fn();
    });

    it('Búsqueda CA-15: al cambiar el texto conserva los resultados con aria-busy y sin opción activa', async () => {
      const user = setup();
      render(<Harness />);
      await typeAndSettle(user, 'ana');
      await screen.findByRole('option', { name: /Ana Gómez/ });
      await user.keyboard('{ArrowDown}');
      expect(screen.getAllByRole('status')).toHaveLength(1);

      await user.type(input(), 'x');

      expect(screen.getByRole('option', { name: /Ana Gómez/ })).toBeInTheDocument();
      expect(screen.getByRole('listbox')).toHaveAttribute('aria-busy', 'true');
      expect(input()).not.toHaveAttribute('aria-activedescendant');
      expect(screen.queryByRole('option', { selected: true })).not.toBeInTheDocument();
      expect(screen.getAllByRole('status')).toHaveLength(1);
    });

    it('Búsqueda CA-15: un grupo con más resultados dice «5 de 12» y «Hay 7 más…»', async () => {
      respondWith(
        okGroup(
          'subscriber',
          Array.from({ length: 5 }, (_, index) => subscriberItem({ id: fixtureId(20 + index) })),
          12,
        ),
      );
      const user = setup();
      render(<Harness />);
      await typeAndSettle(user, 'ana');

      expect(
        await screen.findByRole('group', { name: /^Suscriptores\s*,\s*5 de 12$/ }),
      ).toBeInTheDocument();
      expect(screen.getByText('Hay 7 más. Afina la búsqueda para verlos.')).toBeInTheDocument();
      await waitDebounce(100);
      expect(screen.getByRole('status')).toHaveTextContent('5 resultados en 1 grupo');
    });

    it('la región en vivo anuncia «Buscando» solo pasados 300 ms', async () => {
      let release: (value: unknown) => void = () => undefined;
      searchMock.mockImplementation(
        (query: string) =>
          new Promise((resolve) => (release = () => resolve(remoteResponse(query)))),
      );
      const user = setup();
      render(<Harness />);
      await typeAndSettle(user, 'ana');
      expect(screen.getByRole('status')).toBeEmptyDOMElement();

      await waitDebounce(300);
      expect(screen.getByRole('status')).toHaveTextContent('Buscando');
      await act(async () => release(undefined));
      await screen.findByRole('option', { name: /Ana Gómez/ });
    });

    it('Esc cierra la lista y conserva el texto; con la lista cerrada borra el texto', async () => {
      const user = setup();
      render(<Harness />);
      await user.click(input());
      await user.type(input(), 'ana');

      await user.keyboard('{Escape}');
      expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
      expect(input()).toHaveValue('ana');

      await user.keyboard('{Escape}');
      expect(input()).toHaveValue('');
    });

    it('Ctrl+K abre la búsqueda y enfoca el campo; fuera de Apple el atajo dice Ctrl', async () => {
      render(<Harness />);
      expect(screen.getByText('Ctrl K')).toBeInTheDocument();
      expect(document.activeElement).not.toBe(input());

      await act(async () => {
        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', ctrlKey: true }));
      });

      await waitFor(() => expect(document.activeElement).toBe(input()));
    });

    it('limpia el texto y cierra el popover al cambiar de ruta', async () => {
      const user = setup();
      const { rerender } = render(<Harness />);
      await user.click(input());
      await user.type(input(), 'ana');
      expect(input()).toHaveValue('ana');

      pathnameMock = '/dashboard/users';
      searchParamsMock = new URLSearchParams('search=ana');
      expect(input()).toHaveAttribute('aria-expanded', 'true');
      rerender(<Harness />);

      await waitFor(() => expect(input()).toHaveValue(''));
      expect(input()).toHaveAttribute('aria-expanded', 'false');
      expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
    });

    it('con la hoja abierta, un cambio de ruta la cierra y limpia el texto', async () => {
      Object.defineProperty(window, 'matchMedia', {
        configurable: true,
        writable: true,
        value: jest.fn().mockReturnValue({
          matches: false,
          addEventListener: jest.fn(),
          removeEventListener: jest.fn(),
        }),
      });
      try {
        const user = setup();
        const { rerender } = render(<Harness />);
        await user.click(screen.getByRole('button', { name: 'Buscar' }));
        const dialog = screen.getByRole('dialog', { name: 'Buscar' });
        await user.type(within(dialog).getByRole('combobox'), 'ana');
        expect(within(dialog).getByRole('combobox')).toHaveValue('ana');

        pathnameMock = '/dashboard/users';
        searchParamsMock = new URLSearchParams('search=ana');
        rerender(<Harness />);

        await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
        await user.click(screen.getByRole('button', { name: 'Buscar' }));
        expect(
          within(screen.getByRole('dialog', { name: 'Buscar' })).getByRole('combobox'),
        ).toHaveValue('');
      } finally {
        Reflect.deleteProperty(window, 'matchMedia');
      }
    });

    it('«Borrar búsqueda» limpia el campo y devuelve el foco', async () => {
      const user = setup();
      render(<Harness />);
      await user.click(input());
      await user.type(input(), 'ana');

      await user.click(screen.getByRole('button', { name: 'Borrar búsqueda' }));

      expect(input()).toHaveValue('');
      expect(document.activeElement).toBe(input());
    });
  });

  describe('contraste y tamaño', () => {
    it('Búsqueda CA-11: ningún texto usa gray-400, ni en claro ni en oscuro', async () => {
      const user = setup();
      const { container } = render(<Harness />);
      await user.click(input());
      await user.type(input(), 'ana');
      await waitDebounce();
      await screen.findByRole('option', { name: /Ana Gómez/ });
      await user.keyboard('{ArrowDown}');

      expect(container.innerHTML).not.toContain('gray-400');
      // El color del marcador lo fija `Input` (primitive); aquí solo se vigila que no vuelva gray-400.
    });

    it('Búsqueda CA-11: la opción activa se marca con barra y anillo, no solo con color', async () => {
      const user = setup();
      render(<Harness />);
      await typeAndSettle(user, 'ana');
      await screen.findByRole('option', { name: /Ana Gómez/ });
      await user.keyboard('{ArrowDown}');

      const active = screen.getByRole('option', { selected: true });
      // Fondo y anillo son variantes `aria-selected:` de la primitive (`listboxOptionClassName`); la barra es un nodo.
      expect(active.className).toMatch(/aria-selected:ring-2/);
      expect(active.className).toMatch(/aria-selected:bg-iwana-surface-soft/);
      expect(active.querySelector('span[aria-hidden="true"].bg-iwana-secondary')).not.toBeNull();
    });

    it('Búsqueda CA-12: cada fila mide 44 px como mínimo', async () => {
      const user = setup();
      render(<Harness />);
      await typeAndSettle(user, 'ana');
      await screen.findByRole('option', { name: /Ana Gómez/ });

      for (const option of screen.getAllByRole('option')) {
        expect(option).toHaveClass('min-h-11');
      }
      // El tamaño del botón «Borrar búsqueda» (icon-sm) lo cubre la spec de `Button` en `@iwana/ui`.
      expect(screen.getByRole('button', { name: 'Borrar búsqueda' })).toBeInTheDocument();
    });
  });

  describe('capa 1: POST /portal/search', () => {
    const exact = (type: 'subscriber' | 'ticket', id: string, matchedBy = 'document' as const) => ({
      type,
      id,
      matchedBy,
    });

    it('Búsqueda CA-16: una sola consulta por texto, con el término y el límite, sin pedir grupos', async () => {
      const user = setup();
      render(<Harness />);
      await typeAndSettle(user, 'ana');
      await screen.findByRole('option', { name: /Ana Gómez/ });

      expect(searchMock).toHaveBeenCalledTimes(1);
      expect(searchMock).toHaveBeenCalledWith('ana', 5, { signal: expect.any(AbortSignal) });
    });

    it('Búsqueda CA-19: el portal envía el teléfono tal como se escribió; el servidor lo normaliza', async () => {
      const user = setup();
      render(<Harness />);
      await typeAndSettle(user, '300 000 0000');

      expect(searchMock).toHaveBeenCalledWith('300 000 0000', 5, expect.any(Object));
    });

    it('Búsqueda CA-18: un identificador exacto deja «Mejor coincidencia» con un solo registro activo y Enter lo abre por id', async () => {
      searchMock.mockImplementation(async (query: string) =>
        searchResult(query, [okGroup('subscriber', [subscriberItem({ matchedBy: 'document' })])], {
          queryKind: 'document',
          exactMatch: exact('subscriber', fixtureId(1)),
        }),
      );
      const user = setup();
      render(<Harness />);
      await typeAndSettle(user, '10.000.001');

      const best = await screen.findByRole('group', { name: 'Mejor coincidencia' });
      const option = within(best).getByRole('option', { name: /Ana Gómez/ });
      expect(option).toHaveAttribute('aria-selected', 'true');
      expect(input()).toHaveAttribute('aria-activedescendant', option.id);
      expect(screen.queryByRole('group', { name: /^Suscriptores/ })).not.toBeInTheDocument();
      expect(option).toHaveTextContent('Coincide el documento');
      expect(document.body.textContent).not.toContain(PII.document);

      await user.keyboard('{Enter}');
      expect(pushMock).toHaveBeenCalledWith(`/dashboard/crm/subscribers/${fixtureId(1)}`);
    });

    it('Búsqueda CA-27: un CUN exacto abre el ticket y el título muestra el CUN', async () => {
      searchMock.mockImplementation(async (query: string) =>
        searchResult(
          query,
          [okGroup('ticket', [ticketItem({ title: 'CUN-2026-0001', matchedBy: 'cun' })])],
          { queryKind: 'cun', exactMatch: exact('ticket', fixtureId(3), 'cun' as never) },
        ),
      );
      const user = setup();
      render(<Harness />);
      await typeAndSettle(user, 'CUN-2026-0001');

      expect(await screen.findByRole('option', { name: /CUN-2026-0001\s*,\s*Caso/ })).toBeVisible();
      await user.keyboard('{Enter}');
      expect(pushMock).toHaveBeenCalledWith(`/dashboard/assurance/tickets/${fixtureId(3)}`);
    });

    it('Búsqueda CA-20: un documento incompleto no encuentra nada y explica que se busca con el número completo', async () => {
      respondWith();
      const user = setup();
      render(<Harness />);
      await typeAndSettle(user, '1000');

      expect(
        await screen.findByText('Los documentos y teléfonos se buscan con el número completo.'),
      ).toBeInTheDocument();
    });

    it('Búsqueda CA-21: tres homónimos no activan ninguno, Enter no navega y cada fila se distingue sin datos personales', async () => {
      respondWith(
        okGroup('subscriber', [
          subscriberItem({ id: fixtureId(11), title: 'Carlos Pérez', maskedDocument: '•••1111' }),
          subscriberItem({
            id: fixtureId(12),
            title: 'Carlos Pérez',
            maskedDocument: '•••2222',
            municipality: 'Cali',
          }),
          subscriberItem({
            id: fixtureId(13),
            title: 'Carlos Pérez',
            maskedDocument: '•••3333',
            privacy: 'blocked',
            municipality: null,
          }),
        ]),
      );
      const user = setup();
      render(<Harness />);
      await typeAndSettle(user, 'carlos perez');

      const rows = await screen.findAllByRole('option', { name: /Carlos Pérez/ });
      // `ListboxOption` no lleva `aria-label`: el nombre sale del contenido (título, tipo, estado, detalle).
      const texts = rows.map(rowText);
      expect(new Set(texts).size).toBe(3);
      expect(texts[0]).toMatch(/Persona natural · Bogotá · Doc\. ···1111/);
      expect(texts[1]).toMatch(/Persona natural · Cali · Doc\. ···2222/);
      expect(texts[2]).toMatch(/Persona natural · Doc\. ···3333/);
      expect(screen.queryByRole('option', { selected: true })).not.toBeInTheDocument();
      expect(screen.queryByRole('group', { name: 'Mejor coincidencia' })).not.toBeInTheDocument();

      await user.keyboard('{Enter}');
      expect(pushMock).not.toHaveBeenCalled();
      await user.keyboard('{ArrowDown}{ArrowDown}{Enter}');
      expect(pushMock).toHaveBeenCalledWith(`/dashboard/crm/subscribers/${fixtureId(12)}`);
    });

    it('Búsqueda CA-22: un teléfono compartido no tiene «Mejor coincidencia» y cada fila dice «Coincide el teléfono»', async () => {
      respondWith(
        okGroup('subscriber', [
          subscriberItem({ id: fixtureId(11), matchedBy: 'phone' }),
          subscriberItem({ id: fixtureId(12), matchedBy: 'phone' }),
        ]),
      );
      const user = setup();
      render(<Harness />);
      await typeAndSettle(user, '3000000000');

      const rows = await screen.findAllByRole('option', { name: /Ana Gómez/ });
      expect(rows).toHaveLength(2);
      for (const row of rows) {
        expect(row).toHaveTextContent('Coincide el teléfono');
      }
      expect(screen.queryByRole('group', { name: 'Mejor coincidencia' })).not.toBeInTheDocument();
      expect(document.body.textContent).not.toContain(PII.phone);
    });

    it('Búsqueda CA-23: sin permiso de tickets o suscriptores el servidor no manda el grupo y no queda ni aviso ni error', async () => {
      mockAccess(UserRole.SUPPORT, [
        AccessPermissionKey.CRM_SUBSCRIBERS_LIST,
        AccessPermissionKey.CRM_EXPEDIENTES_LIST,
      ]);
      respondWith(okGroup('opportunity', [opportunityItem()]));
      const user = setup();
      render(<Harness />);
      await typeAndSettle(user, 'carlos');

      await screen.findByRole('option', { name: /Carlos Pérez/ });
      expect(screen.queryByRole('group', { name: /Casos|^Suscriptores/ })).not.toBeInTheDocument();
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
      expect(screen.queryByText(/acceso|permiso|ocult/i)).not.toBeInTheDocument();
    });

    it('Búsqueda CA-23: un técnico que solo ve un módulo que el servidor no busca para su rol no consulta, la ayuda no lo nombra y «Ir a» sigue', async () => {
      // «Operaciones» se ve con solo leer tareas, pero sin lectura de órdenes no hay qué buscar ahí.
      mockAccess(UserRole.TECHNICIAN, [AccessPermissionKey.OPERATIONS_TASKS_READ_OWN]);
      const user = setup();
      render(<Harness />);
      await user.click(input());

      expect(screen.getByText('Ve directo a un módulo.')).toBeVisible();
      await user.type(input(), 'opera');
      await waitDebounce();

      expect(searchMock).not.toHaveBeenCalled();
      expect(screen.getByRole('option', { name: /^Operaciones\s*,\s*Módulo/ })).toBeVisible();
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    });

    it('Búsqueda CA-7: sin violaciones de ARIA (axe) con mejor coincidencia, chip y límite de uso', async () => {
      searchMock.mockImplementation(async (query: string) =>
        searchResult(query, [okGroup('subscriber', [subscriberItem({ matchedBy: 'phone' })])], {
          exactMatch: exact('subscriber', fixtureId(1), 'phone' as never),
        }),
      );
      const user = setup();
      render(<Harness />);
      await typeAndSettle(user, '3000000000');
      await screen.findByRole('group', { name: 'Mejor coincidencia' });
      await expectNoAxeViolations();

      searchMock.mockRejectedValue(
        new ApiError(429, 'PORTAL_SEARCH_RATE_LIMITED', 'Límite.', {
          window: 'minute',
          retryAfterSeconds: 30,
        }),
      );
      await user.type(input(), '1');
      await waitDebounce();
      await screen.findAllByText(/Podrás volver a buscar en 30 segundos\./);
      await expectNoAxeViolations();
    });

    it('Búsqueda CA-45: un titular anonimizado sale sin municipio, con su título propio y solo los últimos dígitos del documento', async () => {
      respondWith(
        okGroup('subscriber', [
          subscriberItem({
            privacy: 'anonymized',
            title: null,
            municipality: null,
            maskedDocument: '•••••0001',
          }),
        ]),
      );
      const user = setup();
      render(<Harness />);
      await typeAndSettle(user, 'ana');

      const row = await screen.findByRole('option', { name: /Suscriptor anonimizado/ });
      expect(rowText(row)).toMatch(
        /Suscriptor anonimizado.*Suscriptor.*Activo.*Persona natural · Doc\. ···0001/,
      );
      const rendered = `${row.textContent} ${row.innerHTML}`;
      expect(rendered).not.toMatch(/Bogotá|Sin ubicación|10\.?000\.?001|•/);
    });

    it('Búsqueda CA-26: cada tipo abre por id y ninguna ruta lleva el texto, el correo, el documento ni el teléfono', async () => {
      respondWith(
        okGroup('subscriber', [subscriberItem()]),
        okGroup('ticket', [ticketItem()]),
        okGroup('contract', [contractItem()]),
        okGroup('opportunity', [opportunityItem()]),
        okGroup('execution_order', [executionOrderItem()]),
        okGroup('equipment', [equipmentItem()]),
        okGroup('user', [userItem()]),
      );
      const user = setup();
      render(<Harness />);
      await typeAndSettle(user, 'ana');
      await screen.findByRole('option', { name: /Ana Gómez/ });

      const hrefs = screen.getAllByRole('option').map((option) => option.getAttribute('href'));
      expect(hrefs).toEqual([
        `/dashboard/crm/subscribers/${fixtureId(1)}`,
        `/dashboard/assurance/tickets/${fixtureId(3)}`,
        `/dashboard/crm/subscribers/${fixtureId(1)}/services/${fixtureId(4)}`,
        `/dashboard/crm/expedientes/${fixtureId(2)}`,
        `/dashboard/operations/execution-orders?executionOrderId=${fixtureId(5)}`,
        `/dashboard/inventory?abrir=${fixtureId(6)}`,
        `/dashboard/users?abrir=${fixtureId(8)}`,
      ]);
      for (const href of hrefs) {
        expect(href).not.toMatch(/[?&](q|search|term|text)=|@|ana|3000000000|10\.?000\.?001/i);
      }
    });

    it('Búsqueda CA-29: los grupos salen en el orden de la spec, con 5 filas por grupo, y la mejor coincidencia no se repite', async () => {
      searchMock.mockImplementation(async (query: string) =>
        searchResult(
          query,
          [
            okGroup('subscriber', [
              subscriberItem({ id: fixtureId(11) }),
              subscriberItem({ id: fixtureId(12), title: 'Ana Ruiz' }),
            ]),
            okGroup(
              'ticket',
              Array.from({ length: 5 }, (_, index) =>
                ticketItem({ id: fixtureId(30 + index), title: `TCK-00${index}` }),
              ),
              12,
            ),
            okGroup('contract', [contractItem()]),
            okGroup('opportunity', [opportunityItem()]),
            okGroup('execution_order', [executionOrderItem()]),
            okGroup('equipment', [equipmentItem()]),
            okGroup('user', [userItem()]),
          ],
          { exactMatch: exact('subscriber', fixtureId(11), 'phone' as never) },
        ),
      );
      const user = setup();
      render(<Harness />);
      await typeAndSettle(user, 'ana');
      await screen.findByRole('group', { name: 'Mejor coincidencia' });

      expect(
        screen.getAllByRole('group').map((group) => group.querySelector('[id]')?.textContent),
      ).toEqual([
        'Mejor coincidencia',
        'Suscriptores',
        'Casos, 5 de 12',
        'Contratos',
        'Oportunidades',
        'Órdenes de trabajo',
        'Equipos',
        'Usuarios',
      ]);
      expect(screen.getAllByRole('option', { name: /^Ana Gómez/ })).toHaveLength(1);
      expect(screen.getByText('Hay 7 más. Afina la búsqueda para verlos.')).toBeInTheDocument();
    });

    it('Búsqueda CA-30: factura, que no tiene destino por id, no aparece ni como mejor coincidencia', async () => {
      searchMock.mockImplementation(async (query: string) =>
        searchResult(
          query,
          [okGroup('subscriber', [subscriberItem()]), okGroup('invoice', [invoiceItem()])],
          { exactMatch: { type: 'invoice', id: fixtureId(7), matchedBy: 'invoice_number' } },
        ),
      );
      const user = setup();
      render(<Harness />);
      await typeAndSettle(user, 'FAC-0001');

      await screen.findByRole('option', { name: /Ana Gómez/ });
      expect(screen.queryByText(/FAC-0001|Facturas/)).not.toBeInTheDocument();
      expect(screen.queryByRole('group', { name: 'Mejor coincidencia' })).not.toBeInTheDocument();
      await user.keyboard('{Enter}');
      expect(pushMock).not.toHaveBeenCalled();
    });

    it('Búsqueda CA-30: el error de factura, que no tiene destino por id, no se pinta', async () => {
      respondWith(okGroup('subscriber', [subscriberItem()]), failedGroup('invoice', 'timeout'));
      const user = setup();
      render(<Harness />);
      await typeAndSettle(user, 'FAC-0001');

      await screen.findByRole('option', { name: /Ana Gómez/ });
      expect(screen.queryByText(/Facturas|No pudimos/)).not.toBeInTheDocument();
    });

    it('Búsqueda DEC-4: el grupo Usuarios se pinta con rol y estado en español, sin correo ni valores crudos, y abre por id', async () => {
      respondWith(
        okGroup('user', [
          userItem({ title: 'Laura Ríos' }),
          userItem({
            id: fixtureId(9),
            title: null,
            role: 'TECHNICIAN' as never,
            status: 'SUSPENDED' as never,
          }),
        ]),
      );
      const user = setup();
      render(<Harness />);
      await typeAndSettle(user, 'laura');

      expect(await screen.findByRole('group', { name: 'Usuarios' })).toBeVisible();
      const row = screen.getByRole('option', {
        name: /Laura Ríos\s*,\s*Usuario\s*,\s*Activo\s*,\s*Administrador/,
      });
      const unnamed = screen.getByRole('option', {
        name: /Usuario sin nombre\s*,\s*Usuario\s*,\s*Suspendido\s*,\s*Técnico de campo/,
      });
      expect(row).toHaveAttribute('href', `/dashboard/users?abrir=${fixtureId(8)}`);
      expect(unnamed).toHaveAttribute('href', `/dashboard/users?abrir=${fixtureId(9)}`);
      expect(screen.getByRole('listbox').textContent).not.toMatch(
        /@|ADMIN|TECHNICIAN|SUSPENDED|ACTIVE/,
      );
    });

    it('Búsqueda DEC-4: con la sesión sin cargar el texto no se asienta sin consulta y, al llegar el administrador, se busca', async () => {
      mockAccess(UserRole.ADMIN, [AccessPermissionKey.USERS_READ]);
      useAuthMock.mockReturnValue({ user: null, isLoading: true });
      respondWith(okGroup('user', [userItem()]));
      const user = setup();
      const { rerender } = render(<Harness />);
      await typeAndSettle(user, 'laura');

      expect(searchMock).not.toHaveBeenCalled();
      expect(screen.queryByText(/No encontramos resultados/)).not.toBeInTheDocument();

      useAuthMock.mockReturnValue({ user: { role: UserRole.ADMIN }, isLoading: false });
      rerender(<Harness />);
      await waitDebounce();

      expect(await screen.findByRole('option', { name: /Laura Ríos/ })).toBeVisible();
      expect(searchMock).toHaveBeenCalledTimes(1);
    });

    it('Búsqueda DEC-4: la ayuda nombra usuarios por `users.read`, no por rol (ADR-120 ola 7 D-8)', async () => {
      // Con permisos vacíos un no ADMIN cae al filtrado estático (tripwire): se da otro permiso.
      mockAccess(UserRole.HR, [AccessPermissionKey.SETTINGS_READ]);
      const user = setup();
      const { unmount } = render(<Harness />);
      await user.click(input());

      // Sin `users.read` no hay módulo Usuarios ni nada que buscar: solo «Ir a».
      expect(screen.getByText('Ve directo a un módulo.')).toBeVisible();
      expect(screen.queryByRole('option', { name: /^Usuarios/ })).not.toBeInTheDocument();
      await user.type(input(), 'laura');
      await waitDebounce();
      expect(searchMock).not.toHaveBeenCalled();
      unmount();

      // Con la clave, un rol distinto de ADMIN también busca usuarios.
      mockAccess(UserRole.HR, [AccessPermissionKey.SETTINGS_READ, AccessPermissionKey.USERS_READ]);
      render(<Harness />);
      await user.click(input());
      expect(screen.getByText('Busca usuarios, o ve directo a un módulo.')).toBeVisible();
    });

    it('Búsqueda DEC-4: con permisos vacíos y un usuario que no es ADMIN rige el filtrado estático del menú (tripwire), no un menú vacío', async () => {
      mockAccess(UserRole.HR, []);
      const user = setup();
      render(<Harness />);
      await user.click(input());

      // Sin permisos conocidos el menú cae al filtrado estático: Inicio y Usuarios (sin techo de rol) se ofrecen.
      // §3.38: «Ir a» ofrece todas las secciones; aquí se comprueba por búsqueda que Usuarios entra por el filtrado estático.
      expect(screen.getByRole('option', { name: /^Inicio/ })).toBeVisible();
      await user.type(input(), 'usuar');
      await waitDebounce();
      expect(await screen.findByRole('option', { name: /^Usuarios/ })).toBeVisible();
      // La búsqueda de usuarios sigue atada a `users.read`: la ayuda no los nombra.
      expect(screen.queryByText(/usuarios,/i)).not.toBeInTheDocument();
    });

    it('Búsqueda CA-28: Enter antes de la respuesta pide la búsqueda ya y abre la coincidencia exacta de ese texto', async () => {
      let release: (value: PortalSearchResult) => void = () => undefined;
      searchMock.mockImplementation(
        () => new Promise<PortalSearchResult>((resolve) => (release = resolve)),
      );
      const user = setup();
      render(<Harness />);
      await user.click(input());
      await user.type(input(), '10000001');
      await user.keyboard('{Enter}');
      await waitDebounce(0);

      expect(searchMock).toHaveBeenCalledTimes(1);
      expect(pushMock).not.toHaveBeenCalled();

      await act(async () =>
        release(
          searchResult(
            '10000001',
            [okGroup('subscriber', [subscriberItem({ matchedBy: 'document' })])],
            {
              exactMatch: exact('subscriber', fixtureId(1)),
            },
          ),
        ),
      );

      await waitFor(() =>
        expect(pushMock).toHaveBeenCalledWith(`/dashboard/crm/subscribers/${fixtureId(1)}`),
      );
    });

    it('Búsqueda CA-28: Enter con los permisos aún en carga espera a que se resuelvan y abre la coincidencia exacta', async () => {
      searchMock.mockImplementation(async (query: string) =>
        searchResult(query, [okGroup('subscriber', [subscriberItem({ matchedBy: 'document' })])], {
          exactMatch: exact('subscriber', fixtureId(1)),
        }),
      );
      usePermissionsMock.mockReturnValue({
        status: 'loading',
        effectivePermissions: new Set(),
        hasAnyPermission: () => false,
      });
      const user = setup();
      const { rerender } = render(<Harness />);
      await user.click(input());
      await user.type(input(), '10000001');
      await user.keyboard('{Enter}');
      await waitDebounce(1000);

      expect(searchMock).not.toHaveBeenCalled();
      expect(pushMock).not.toHaveBeenCalled();

      mockAccess(UserRole.ADMIN, Object.values(AccessPermissionKey));
      rerender(<Harness />);
      await waitDebounce(1000);

      await waitFor(() =>
        expect(pushMock).toHaveBeenCalledWith(`/dashboard/crm/subscribers/${fixtureId(1)}`),
      );
    });

    it('Búsqueda CA-28: si el texto cambió antes de la respuesta, no navega aunque llegue una coincidencia', async () => {
      const exactFor = (query: string) =>
        searchResult(query, [okGroup('subscriber', [subscriberItem({ matchedBy: 'document' })])], {
          exactMatch: exact('subscriber', fixtureId(1)),
        });
      let releaseFirst: (value: PortalSearchResult) => void = () => undefined;
      searchMock
        .mockImplementationOnce(
          () => new Promise<PortalSearchResult>((resolve) => (releaseFirst = resolve)),
        )
        .mockImplementation(async (query: string) => remoteResponse(query));
      const user = setup();
      render(<Harness />);
      await user.click(input());
      await user.type(input(), '10000001');
      await user.keyboard('{Enter}');
      await waitDebounce(0);

      await user.type(input(), '2');
      await act(async () => releaseFirst(exactFor('10000001')));
      await waitDebounce();
      await screen.findByRole('option', { name: /Ana Gómez/ });

      expect(pushMock).not.toHaveBeenCalled();
    });

    it('Búsqueda CA-46: el límite por minuto avisa con la espera, conserva los resultados previos y no reintenta solo', async () => {
      const user = setup();
      render(<Harness />);
      await typeAndSettle(user, 'ana');
      await screen.findByRole('option', { name: /Ana Gómez/ });

      searchMock.mockRejectedValue(
        new ApiError(429, 'PORTAL_SEARCH_RATE_LIMITED', 'Hiciste muchas búsquedas.', {
          code: 'PORTAL_SEARCH_RATE_LIMITED',
          window: 'minute',
          retryAfterSeconds: 42,
        }),
      );
      searchMock.mockClear();
      await user.type(input(), 'x');
      await waitDebounce();

      // §3.38 «Límite de uso»: título y descripción a la vista y el texto completo en la región viva.
      const message = 'Hiciste muchas búsquedas seguidas. Podrás volver a buscar en 42 segundos.';
      expect(await screen.findByText('Podrás volver a buscar en 42 segundos.')).toBeInTheDocument();
      await waitDebounce(100);
      expect(screen.getByRole('status')).toHaveTextContent(message);
      expect(screen.getByRole('option', { name: /Ana Gómez/ })).toBeInTheDocument();
      expect(screen.getByRole('listbox')).not.toHaveAttribute('aria-busy');
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();

      // Los previos son de otro texto: se ven y se pueden abrir con el ratón, pero el teclado no los toma.
      await user.keyboard('{ArrowDown}');
      expect(input()).not.toHaveAttribute('aria-activedescendant');

      await waitDebounce(5000);
      expect(searchMock).toHaveBeenCalledTimes(1);

      await user.type(input(), 'y');
      await waitDebounce();
      expect(searchMock).toHaveBeenCalledTimes(1);
      expect(screen.getAllByText(/Podrás volver a buscar en \d+ segundos\./)).toHaveLength(2);
      expect(screen.getByRole('status')).toHaveTextContent(
        /Podrás volver a buscar en \d+ segundos\./,
      );
    });

    it('Búsqueda CA-46: el límite por hora dice minutos y recuerda que «Ir a» sigue disponible', async () => {
      searchMock.mockRejectedValue(
        new ApiError(429, 'PORTAL_SEARCH_RATE_LIMITED', 'Límite.', {
          code: 'PORTAL_SEARCH_RATE_LIMITED',
          window: 'hour',
          retryAfterSeconds: 1800,
        }),
      );
      const user = setup();
      render(<Harness />);
      await typeAndSettle(user, 'ventas');

      expect(
        await screen.findByText(
          'Podrás volver a buscar en 30 minutos. Mientras tanto, «Ir a» sigue disponible.',
        ),
      ).toBeInTheDocument();
      await waitDebounce(100);
      expect(screen.getByRole('status')).toHaveTextContent(
        'Llegaste al límite de búsquedas por documento, teléfono o correo.',
      );
      expect(
        screen.getByRole('option', { name: /Oportunidades\s*,\s*Módulo/ }),
      ).toBeInTheDocument();
      await user.keyboard('{ArrowDown}{Enter}');
      expect(pushMock).toHaveBeenCalledWith('/dashboard/crm/expedientes');
    });

    it('Búsqueda CA-46: tras el límite por hora el texto libre sigue buscando y solo se frena lo que parece documento, teléfono o correo', async () => {
      searchMock.mockRejectedValueOnce(
        new ApiError(429, 'PORTAL_SEARCH_RATE_LIMITED', 'Límite.', {
          window: 'hour',
          retryAfterSeconds: 1800,
        }),
      );
      const user = setup();
      render(<Harness />);
      await typeAndSettle(user, '3000000000');
      const hourMessage = /Podrás volver a buscar en 30 minutos\./;
      // A la vista y en la región viva, que se escribe 60 ms después de asentarse la consulta.
      await waitFor(() => expect(screen.getAllByText(hourMessage)).toHaveLength(2));
      expect(searchMock).toHaveBeenCalledTimes(1);

      // Otro documento o teléfono: sin consulta y con el aviso a la vista.
      await user.type(input(), '1');
      await waitDebounce();
      expect(searchMock).toHaveBeenCalledTimes(1);
      expect(screen.getAllByText(hourMessage)).toHaveLength(2);

      // Texto libre: el límite por hora no aplica y busca con normalidad.
      await user.clear(input());
      await user.type(input(), 'ana');
      await waitDebounce();
      expect(await screen.findByRole('option', { name: /Ana Gómez/ })).toBeInTheDocument();
      expect(searchMock).toHaveBeenCalledTimes(2);
      await waitFor(() => expect(screen.queryByText(hourMessage)).not.toBeInTheDocument());

      // Un correo vuelve a ser identificador personal: se frena de nuevo.
      await user.clear(input());
      await user.type(input(), 'ana@example.test');
      await waitDebounce();
      expect(searchMock).toHaveBeenCalledTimes(2);
      await waitFor(() => expect(screen.getAllByText(hourMessage)).toHaveLength(2));
    });

    it('un 429 que no es de la búsqueda, o sin ventana legible, y un 503 son un error genérico con «Reintentar»', async () => {
      for (const failure of [
        new ApiError(429, 'THROTTLED', 'ThrottlerException: Too Many Requests'),
        new ApiError(429, 'PORTAL_SEARCH_RATE_LIMITED', 'Límite.', { window: 'semana' }),
        new ApiError(503, 'UNAVAILABLE', 'No disponible'),
      ]) {
        searchMock.mockRejectedValue(failure);
        const user = setup();
        const { unmount } = render(<Harness />);
        await typeAndSettle(user, 'ana');

        expect(await screen.findByText('No pudimos completar la búsqueda.')).toBeInTheDocument();
        expect(screen.queryByText(/Podrás volver a buscar/)).not.toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Reintentar' })).toBeInTheDocument();
        unmount();
      }
    });

    it('«Reintentar» del error total repite la consulta completa, sin acotar grupos', async () => {
      searchMock.mockRejectedValueOnce(new Error('boom'));
      const user = setup();
      render(<Harness />);
      await typeAndSettle(user, 'ana');
      await user.click(await screen.findByRole('button', { name: 'Reintentar' }));
      await waitDebounce(0);

      expect(searchMock).toHaveBeenCalledTimes(2);
      expect(searchMock.mock.calls[1]?.[2]).not.toHaveProperty('groups');
      expect(await screen.findByRole('option', { name: /Ana Gómez/ })).toBeInTheDocument();
    });

    it('una respuesta que no corresponde al texto buscado no se pinta como si lo fuera', async () => {
      searchMock.mockResolvedValue(remoteResponse('otro texto'));
      const user = setup();
      render(<Harness />);
      await typeAndSettle(user, 'ana');

      expect(await screen.findByText('No pudimos completar la búsqueda.')).toBeInTheDocument();
      expect(screen.queryByRole('option', { name: /Ana Gómez/ })).not.toBeInTheDocument();
    });
  });

  /**
   * Control negativo del cierre de C-10 (SECURITY-REVIEW-TRANSVERSAL-XSS-BUSQUEDA-GLOBAL-v1.0), antes en
   * `GlobalSearchResultItem.spec.tsx`. El título es dato del tenant: viaja como texto o como fragmento
   * que `SearchHighlight` parsea, y ningún elemento de la carga se materializa.
   */
  describe('control negativo de XSS almacenado', () => {
    const scriptPayload = '<script>window.__xssProbe = true;</script>';
    const attributePayload = '<img src="x" onerror="window.__xssProbe = true" />';
    const probe = () => (window as unknown as Record<string, unknown>).__xssProbe;

    afterEach(() => {
      delete (window as unknown as Record<string, unknown>).__xssProbe;
    });

    async function renderWithTitle(title: string, query = 'empresa') {
      respondWith(okGroup('subscriber', [subscriberItem({ title })]));
      const user = setup();
      render(<Harness />);
      await typeAndSettle(user, query);
      return screen.findByRole('listbox');
    }

    it('renderiza una carga de script en el título como texto literal', async () => {
      const listbox = await renderWithTitle(`Empresa ${scriptPayload}`);

      expect(listbox.querySelector('script')).toBeNull();
      expect(listbox.textContent).toContain(scriptPayload);
      expect(probe()).toBeUndefined();
    });

    it('renderiza una carga basada en atributos como texto literal', async () => {
      const listbox = await renderWithTitle(`Empresa ${attributePayload}`);

      expect(listbox.querySelector('img')).toBeNull();
      expect(listbox.textContent).toContain(attributePayload);
      expect(probe()).toBeUndefined();
    });

    it('un `<mark>` literal en el título se muestra como texto y no se resalta nada', async () => {
      // `titleSnippetOf` no arma fragmento si el título trae marcas literales: no hay forma de que
      // un `<mark>` del tenant se confunda con el resaltado.
      const listbox = await renderWithTitle('Ana <mark>VIP</mark> Gómez', 'gómez');

      expect(listbox.querySelector('mark')).toBeNull();
      expect(listbox.textContent).toContain('Ana <mark>VIP</mark> Gómez');
    });

    it('resalta sin distinguir mayúsculas ni tildes y solo el título', async () => {
      const listbox = await renderWithTitle('María Gómez', 'MARIA');

      expect(Array.from(listbox.querySelectorAll('mark')).map((mark) => mark.textContent)).toEqual([
        'María',
      ]);
    });

    it('mantiene libres de sinks de HTML crudo los directorios del resaltado', () => {
      // Se compone en tiempo de ejecución para que este archivo no sea su propia coincidencia.
      // CA-C10-01 / P5 del contrato DS.
      const sink = ['dangerously', 'SetInnerHTML'].join('');
      const collect = (directory: string): string[] =>
        readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
          const fullPath = join(directory, entry.name);
          if (entry.isDirectory()) return collect(fullPath);
          return /\.(ts|tsx)$/.test(entry.name) ? [fullPath] : [];
        });
      const uiComponentsDirectory = join(
        __dirname,
        '..',
        '..',
        '..',
        '..',
        '..',
        'packages',
        'ui',
        'src',
        'components',
      );

      const offenders = [__dirname, uiComponentsDirectory]
        .flatMap(collect)
        .filter((file) => readFileSync(file, 'utf8').includes(sink));

      expect(offenders).toEqual([]);
    });
  });
});
