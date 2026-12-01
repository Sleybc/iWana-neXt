import '@testing-library/jest-dom';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { axe } from 'jest-axe';
import { AccessPermissionKey, UserRole, type SubscriberListItem } from '@iwana/shared';
import { GlobalSearch } from './GlobalSearch';
import { ApiError, globalSearchApi, type ExpedienteRecord } from '@/lib/api-client';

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

const subscriberFixture = {
  id: 'sub-1',
  status: 'ACTIVE',
  personType: 'NATURAL',
  firstName: 'Ana',
  lastName: 'Gómez',
  businessName: null,
  commercialName: null,
  anonymizedAt: null,
  privacyRestricted: false,
  city: 'Bogotá',
  documentNumber: PII.document,
  phone: PII.phone,
  email: PII.email,
} as unknown as SubscriberListItem;

const expedienteFixture = {
  id: 'exp-1',
  fullName: 'Carlos Pérez',
  status: 'EN_COTIZACION',
  municipality: 'Medellín',
  anonymizedAt: null,
  privacyRestricted: false,
  documentNumber: PII.document,
  phonePrimary: PII.phone,
  emailPrimary: PII.email,
} as unknown as ExpedienteRecord;

function remoteResponse(query: string) {
  return {
    query,
    subscribers: { status: 'ok', data: [subscriberFixture], total: 1 },
    expedientes: { status: 'ok', data: [expedienteFixture], total: 1 },
  };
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
      render(<GlobalSearch />);
      await user.click(input());
      await user.type(input(), 'an');
      await waitDebounce(1000);

      expect(searchMock).not.toHaveBeenCalled();
      expect(screen.getByText('Escribe al menos 3 caracteres.')).toBeInTheDocument();

      await user.type(input(), 'a');
      await waitDebounce(249);
      expect(searchMock).not.toHaveBeenCalled();

      await waitDebounce(1);
      expect(searchMock).toHaveBeenCalledTimes(1);
      expect(searchMock).toHaveBeenCalledWith(
        'ana',
        5,
        expect.objectContaining({ groups: ['subscribers', 'expedientes'] }),
      );
    });

    it('Búsqueda CA-44: los espacios y caracteres de control no cuentan para el mínimo', async () => {
      const user = setup();
      render(<GlobalSearch />);
      await user.click(input());
      await user.type(input(), '  a ');
      await waitDebounce(1000);

      expect(searchMock).not.toHaveBeenCalled();
    });

    it('Búsqueda CA-1: ni el texto, ni los atributos ni el nombre accesible llevan documento, teléfono o correo', async () => {
      const user = setup();
      render(<GlobalSearch />);
      await typeAndSettle(user, 'ana');
      await screen.findByRole('option', { name: /Ana Gómez/ });

      const listbox = screen.getByRole('listbox', { name: 'Resultados de búsqueda' });
      const rendered = `${listbox.textContent} ${listbox.innerHTML}`;
      for (const value of Object.values(PII)) {
        expect(rendered).not.toContain(value);
      }
      for (const option of within(listbox).getAllByRole('option')) {
        expect(option.getAttribute('aria-label')).not.toMatch(/10\.?000\.?001|3000000000|@/);
      }
    });

    it('Búsqueda CA-2: un término que solo coincide con el correo o el documento no resalta nada', async () => {
      const user = setup();
      render(<GlobalSearch />);
      await typeAndSettle(user, PII.email);
      await screen.findByRole('option', { name: /Ana Gómez/ });

      expect(screen.getByRole('listbox').querySelector('mark')).toBeNull();
    });

    it('Búsqueda CA-2: el resaltado aplica solo al título cuando el texto coincide con él', async () => {
      const user = setup();
      render(<GlobalSearch />);
      await typeAndSettle(user, 'gómez');
      await screen.findByRole('option', { name: /Ana Gómez/ });

      const marks = Array.from(screen.getByRole('listbox').querySelectorAll('mark'));
      expect(marks.map((mark) => mark.textContent)).toEqual(['Gómez']);
      expect(marks[0]?.parentElement).toHaveClass('font-semibold');
    });

    it('Búsqueda CA-3: ningún texto trae «?» sustituyendo un carácter ni el carácter de reemplazo', async () => {
      const user = setup();
      render(<GlobalSearch />);
      await user.click(input());
      // Ningún texto de la búsqueda lleva «?»: ni sustituyendo un carácter ni como separador « ? ».
      expect(document.body.textContent).not.toMatch(/\?|\uFFFD/);
      expect(screen.getByText('Ventas y atención')).toBeInTheDocument();

      await user.type(input(), 'ana');
      await waitDebounce();
      await screen.findByRole('option', { name: /Ana Gómez/ });

      // Ningún texto de la búsqueda lleva «?»: ni sustituyendo un carácter ni como separador « ? ».
      expect(document.body.textContent).not.toMatch(/\?|\uFFFD/);
      expect(document.body.textContent).toContain('↑ ↓ para moverte · Enter para abrir');
    });

    it('Búsqueda CA-4: solo consulta los listados cuyo menú ve el rol', async () => {
      mockAccess(UserRole.SUPPORT, [AccessPermissionKey.CRM_EXPEDIENTES_READ]);
      searchMock.mockImplementation(async (query: string) => ({
        query,
        expedientes: { status: 'ok', data: [expedienteFixture], total: 1 },
      }));
      const user = setup();
      render(<GlobalSearch />);
      await typeAndSettle(user, 'carlos');

      await screen.findByRole('option', { name: /Carlos Pérez/ });
      expect(searchMock).toHaveBeenCalledWith(
        'carlos',
        5,
        expect.objectContaining({ groups: ['expedientes'] }),
      );
      expect(screen.queryByRole('group', { name: /Suscriptores/ })).not.toBeInTheDocument();
    });

    it('Búsqueda CA-4: un grupo sin permiso no deja ni aviso ni grupo vacío', async () => {
      mockAccess(UserRole.SUPPORT, [AccessPermissionKey.CRM_EXPEDIENTES_READ]);
      searchMock.mockImplementation(async (query: string) => ({
        query,
        expedientes: { status: 'ok', data: [expedienteFixture], total: 1 },
      }));
      const user = setup();
      render(<GlobalSearch />);
      await user.click(input());

      expect(document.body.textContent).not.toMatch(/suscriptores/i);
      expect(screen.getByText('Busca oportunidades, o ve directo a un módulo.')).toBeVisible();
      await user.type(input(), 'carlos');
      await waitDebounce();
      await screen.findByRole('option', { name: /Carlos Pérez/ });
      expect(screen.queryByText(/acceso|permiso/i)).not.toBeInTheDocument();
    });

    it('Búsqueda CA-5: un listado que falla pinta su fila con «Reintentar» y deja visibles los demás', async () => {
      searchMock.mockImplementation(async (query: string) => ({
        query,
        subscribers: { status: 'ok', data: [subscriberFixture], total: 1 },
        expedientes: { status: 'error' },
      }));
      const user = setup();
      render(<GlobalSearch />);
      await typeAndSettle(user, 'ana');

      await screen.findByRole('option', { name: /Ana Gómez/ });
      const failed = screen.getByRole('option', {
        name: 'No pudimos buscar en Oportunidades. Reintentar',
      });
      expect(failed).toBeInTheDocument();
      expect(screen.queryByText(/No encontramos resultados/)).not.toBeInTheDocument();

      searchMock.mockClear();
      await user.click(failed);
      await waitDebounce(0);
      expect(searchMock).toHaveBeenCalledTimes(1);
      expect(searchMock).toHaveBeenCalledWith(
        'ana',
        5,
        expect.objectContaining({ groups: ['expedientes'] }),
      );
    });

    it('Búsqueda CA-5: si fallan todos se ve el error total y nunca «sin resultados»', async () => {
      searchMock.mockImplementation(async (query: string) => ({
        query,
        subscribers: { status: 'error' },
        expedientes: { status: 'error' },
      }));
      const user = setup();
      render(<GlobalSearch />);
      await typeAndSettle(user, 'ana');

      expect(await screen.findByRole('alert')).toHaveTextContent(
        'No pudimos completar la búsqueda. Revisa tu conexión e inténtalo de nuevo.',
      );
      expect(screen.getByRole('option', { name: 'Reintentar' })).toBeInTheDocument();
      expect(screen.queryByText(/No encontramos resultados/)).not.toBeInTheDocument();
    });

    it('sin coincidencias muestra el mensaje y la sugerencia según lo escrito', async () => {
      searchMock.mockImplementation(async (query: string) => ({
        query,
        subscribers: { status: 'ok', data: [], total: 0 },
        expedientes: { status: 'ok', data: [], total: 0 },
      }));
      const user = setup();
      render(<GlobalSearch />);
      await typeAndSettle(user, 'zzzq');

      expect(await screen.findByText('No encontramos resultados para “zzzq”.')).toBeInTheDocument();
      expect(
        screen.getByText('Revisa la ortografía o prueba con el apellido o la razón social.'),
      ).toBeInTheDocument();
    });

    it('Búsqueda CA-9: los resultados abren por id y sin correo, nombre ni término en la ruta', async () => {
      const user = setup();
      render(<GlobalSearch />);
      await typeAndSettle(user, 'ana');
      await screen.findByRole('option', { name: /Ana Gómez/ });

      const hrefs = screen.getAllByRole('option').map((option) => option.getAttribute('href'));
      expect(hrefs).toContain('/dashboard/crm/subscribers/sub-1');
      expect(hrefs).toContain('/dashboard/crm/expedientes/exp-1');
      for (const href of hrefs) {
        expect(href).not.toMatch(/@|search=|\?|ana/i);
      }
      expect(
        searchMock.mock.calls.every(([, , options]) => !options.groups.includes('users')),
      ).toBe(true);
    });

    it('Búsqueda CA-14: muestra etiquetas en español y no valores crudos', async () => {
      const user = setup();
      render(<GlobalSearch />);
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
        AccessPermissionKey.CRM_SUBSCRIBERS_READ,
        AccessPermissionKey.SETTINGS_READ,
      ]);
      render(<GlobalSearch />);
      await user.click(input());

      const options = screen.getAllByRole('option');
      expect(
        options.map((option) => [option.getAttribute('aria-label'), option.getAttribute('href')]),
      ).toEqual([
        ['Inicio, Módulo', '/dashboard'],
        ['Suscriptores, Módulo', '/dashboard/crm/subscribers'],
        ['Configuración, Módulo', '/dashboard/settings'],
      ]);
      expect(screen.getByRole('group', { name: 'Ir a, Ventas y atención' })).toBeInTheDocument();
      expect(document.body.textContent).not.toMatch(/\bCRM\b|Comercial|Usuarios/);
    });

    it('Búsqueda CA-6: con otro rol cambian los módulos y siguen el orden del menú', async () => {
      const user = setup();
      mockAccess(UserRole.ADMIN, Object.values(AccessPermissionKey));
      render(<GlobalSearch />);
      await user.click(input());

      const labels = screen
        .getAllByRole('option')
        .map((option) => option.getAttribute('aria-label')?.replace(', Módulo', ''));
      expect(labels.slice(0, 4)).toEqual([
        'Inicio',
        'Oportunidades',
        'Suscriptores',
        'Mesa de ayuda',
      ]);
      expect(labels).toContain('Usuarios');
      expect(labels).toContain('Comercial');
    });

    it('con permisos en carga solo ofrece el módulo que el menú ya muestra', async () => {
      const user = setup();
      usePermissionsMock.mockReturnValue({
        status: 'loading',
        effectivePermissions: new Set(),
        hasAnyPermission: () => false,
      });
      render(<GlobalSearch />);
      await user.click(input());

      expect(screen.getAllByRole('option').map((option) => option.textContent)).toEqual(['Inicio']);
    });

    it('encuentra un módulo por su nombre y lo abre sin consultar si el rol no ve listados', async () => {
      mockAccess(UserRole.SUPPORT, [AccessPermissionKey.SETTINGS_READ]);
      const user = setup();
      render(<GlobalSearch />);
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
      render(<GlobalSearch />);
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
      render(<GlobalSearch />);
      await typeAndSettle(user, 'ana');
      await screen.findByRole('option', { name: /Ana Gómez/ });
      await user.keyboard('{ArrowDown}');

      await expectNoAxeViolations();
    });

    it('Búsqueda CA-7: sin violaciones de ARIA (axe) en el estado inicial, sin resultados y con error', async () => {
      const user = setup();
      render(<GlobalSearch />);
      await user.click(input());
      await expectNoAxeViolations();

      searchMock.mockImplementation(async (query: string) => ({
        query,
        subscribers: { status: 'ok', data: [], total: 0 },
        expedientes: { status: 'ok', data: [], total: 0 },
      }));
      await user.type(input(), 'zzzq');
      await waitDebounce();
      await screen.findByText(/No encontramos resultados/);
      await expectNoAxeViolations();

      searchMock.mockImplementation(async (query: string) => ({
        query,
        subscribers: { status: 'error' },
        expedientes: { status: 'error' },
      }));
      await user.type(input(), 'x');
      await waitDebounce();
      await screen.findByRole('alert');
      await expectNoAxeViolations();
    });

    it('Búsqueda CA-5: un rechazo genérico de search deja el error total visible, no «sin resultados»', async () => {
      searchMock.mockRejectedValue(new Error('boom'));
      const user = setup();
      render(<GlobalSearch />);
      await typeAndSettle(user, 'ana');

      expect(await screen.findByRole('alert')).toHaveTextContent(
        'No pudimos completar la búsqueda.',
      );
      expect(screen.getByRole('option', { name: 'Reintentar' })).toBeInTheDocument();
      expect(screen.queryByText(/No encontramos resultados/)).not.toBeInTheDocument();
      expect(screen.getByRole('listbox')).toHaveAttribute('aria-busy', 'false');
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
      render(<GlobalSearch />);
      await typeAndSettle(user, 'ana');

      await user.type(input(), 'x');
      await waitDebounce();

      expect(await screen.findByRole('option', { name: /Ana Gómez/ })).toBeInTheDocument();
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
      expect(screen.queryByText(/No pudimos/)).not.toBeInTheDocument();
      expect(screen.getByRole('listbox')).toHaveAttribute('aria-busy', 'false');
    });

    it('un 401 no pinta nada propio ni deja aria-busy colgado', async () => {
      searchMock.mockRejectedValue(new ApiError(401, 'UNAUTHORIZED', 'Sesión vencida'));
      const user = setup();
      render(<GlobalSearch />);
      await typeAndSettle(user, 'ana');

      await waitFor(() =>
        expect(screen.getByRole('listbox')).toHaveAttribute('aria-busy', 'false'),
      );
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
      expect(screen.queryByText(/No pudimos|No encontramos/)).not.toBeInTheDocument();
      expect(screen.queryAllByRole('option')).toHaveLength(0);
      expect(screen.getByRole('status')).toBeEmptyDOMElement();
    });

    it('Enter sobre «Reintentar» reintenta solo ese listado', async () => {
      searchMock.mockImplementation(async (query: string) => ({
        query,
        subscribers: { status: 'ok', data: [subscriberFixture], total: 1 },
        expedientes: { status: 'error' },
      }));
      const user = setup();
      render(<GlobalSearch />);
      await typeAndSettle(user, 'ana');
      await screen.findByRole('option', { name: /Ana Gómez/ });
      searchMock.mockClear();

      await user.keyboard('{ArrowDown}{ArrowDown}{Enter}');
      await waitDebounce(0);

      expect(searchMock).toHaveBeenCalledWith(
        'ana',
        5,
        expect.objectContaining({ groups: ['expedientes'] }),
      );
    });

    it('en la hoja móvil el listbox va en línea, sin pie de teclas ni atajo, y Esc lo atiende la hoja', async () => {
      const user = setup();
      render(<GlobalSearch variant="sheet" />);

      expect(screen.getByRole('listbox')).toBeInTheDocument();
      expect(input()).not.toHaveAttribute('aria-describedby');
      expect(screen.queryByText(/Esc para cerrar/)).not.toBeInTheDocument();
      expect(screen.queryByText('Ctrl')).not.toBeInTheDocument();

      await user.type(input(), 'ana');
      await user.keyboard('{Escape}');
      expect(input()).toHaveValue('ana');
    });

    it('Búsqueda CA-8: Enter con texto sin respuesta no abre el resultado anterior y pide la búsqueda ya', async () => {
      const user = setup();
      render(<GlobalSearch />);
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
      render(<GlobalSearch />);
      await typeAndSettle(user, 'ana');
      await screen.findByRole('option', { name: /Ana Gómez/ });

      await user.keyboard('{ArrowDown}{ArrowUp}');
      expect(input()).not.toHaveAttribute('aria-activedescendant');

      await user.keyboard('{ArrowDown}{Enter}');
      expect(pushMock).toHaveBeenCalledWith('/dashboard/crm/subscribers/sub-1');
      await waitFor(() => expect(input()).toHaveValue(''));
    });

    it('sin opción activa Enter no navega y lo anuncia por la región en vivo', async () => {
      const user = setup();
      render(<GlobalSearch />);
      await typeAndSettle(user, 'ana');
      await screen.findByRole('option', { name: /Ana Gómez/ });

      await user.keyboard('{Enter}');

      expect(pushMock).not.toHaveBeenCalled();
      expect(screen.getByRole('status')).toHaveTextContent('Elige un resultado con las flechas');
    });

    it('Ctrl+Enter abre la opción activa en una pestaña nueva', async () => {
      const openMock = jest.spyOn(window, 'open').mockImplementation(() => null);
      const user = setup();
      render(<GlobalSearch />);
      await typeAndSettle(user, 'ana');
      await screen.findByRole('option', { name: /Ana Gómez/ });

      await user.keyboard('{ArrowDown}{Control>}{Enter}{/Control}');

      expect(openMock).toHaveBeenCalledWith(
        '/dashboard/crm/subscribers/sub-1',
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
      render(<GlobalSearch />);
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
      render(<GlobalSearch />);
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
      searchMock.mockImplementation(async (query: string) => ({
        query,
        subscribers: {
          status: 'ok',
          data: Array.from({ length: 5 }, (_, index) => ({
            ...subscriberFixture,
            id: `sub-${index}`,
          })),
          total: 12,
        },
      }));
      const user = setup();
      render(<GlobalSearch />);
      await typeAndSettle(user, 'ana');

      expect(
        await screen.findByRole('group', { name: /^Suscriptores\s*,\s*5 de 12$/ }),
      ).toBeInTheDocument();
      expect(screen.getByText('Hay 7 más. Afina la búsqueda para verlos.')).toBeInTheDocument();
      expect(screen.getByRole('status')).toHaveTextContent('5 resultados en 1 grupo');
    });

    it('la región en vivo anuncia «Buscando» solo pasados 300 ms', async () => {
      let release: (value: unknown) => void = () => undefined;
      searchMock.mockImplementation(
        (query: string) =>
          new Promise((resolve) => (release = () => resolve(remoteResponse(query)))),
      );
      const user = setup();
      render(<GlobalSearch />);
      await typeAndSettle(user, 'ana');
      expect(screen.getByRole('status')).toBeEmptyDOMElement();

      await waitDebounce(300);
      expect(screen.getByRole('status')).toHaveTextContent('Buscando');
      await act(async () => release(undefined));
      await screen.findByRole('option', { name: /Ana Gómez/ });
    });

    it('Esc cierra la lista y conserva el texto; con la lista cerrada borra el texto', async () => {
      const user = setup();
      render(<GlobalSearch />);
      await user.click(input());
      await user.type(input(), 'ana');

      await user.keyboard('{Escape}');
      expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
      expect(input()).toHaveValue('ana');

      await user.keyboard('{Escape}');
      expect(input()).toHaveValue('');
    });

    it('Ctrl+K abre la búsqueda y enfoca el campo; fuera de Apple el atajo dice Ctrl', async () => {
      render(<GlobalSearch />);
      expect(screen.getByText('Ctrl')).toBeInTheDocument();
      expect(document.activeElement).not.toBe(input());

      await act(async () => {
        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', ctrlKey: true }));
      });

      await waitFor(() => expect(document.activeElement).toBe(input()));
    });

    it('limpia el texto, cierra el popover y avisa con onNavigate al cambiar de ruta', async () => {
      const user = setup();
      const onNavigate = jest.fn();
      const { rerender } = render(<GlobalSearch onNavigate={onNavigate} />);
      await user.click(input());
      await user.type(input(), 'ana');
      expect(input()).toHaveValue('ana');

      pathnameMock = '/dashboard/users';
      searchParamsMock = new URLSearchParams('search=ana');
      expect(onNavigate).not.toHaveBeenCalled();
      expect(input()).toHaveAttribute('aria-expanded', 'true');
      rerender(<GlobalSearch onNavigate={onNavigate} />);

      await waitFor(() => expect(input()).toHaveValue(''));
      expect(input()).toHaveAttribute('aria-expanded', 'false');
      expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
      expect(onNavigate).toHaveBeenCalledTimes(1);
    });

    it('«Borrar búsqueda» limpia el campo y devuelve el foco', async () => {
      const user = setup();
      render(<GlobalSearch />);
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
      const { container } = render(<GlobalSearch />);
      await user.click(input());
      await user.type(input(), 'ana');
      await waitDebounce();
      await screen.findByRole('option', { name: /Ana Gómez/ });
      await user.keyboard('{ArrowDown}');

      expect(container.innerHTML).not.toContain('gray-400');
      expect(input()).toHaveClass('placeholder:text-gray-500');
    });

    it('Búsqueda CA-11: la opción activa se marca con barra y anillo, no solo con color', async () => {
      const user = setup();
      render(<GlobalSearch />);
      await typeAndSettle(user, 'ana');
      await screen.findByRole('option', { name: /Ana Gómez/ });
      await user.keyboard('{ArrowDown}');

      const active = screen.getByRole('option', { selected: true });
      expect(active).toHaveClass('ring-2', 'bg-iwana-surface-soft');
      expect(active.querySelector('span[aria-hidden="true"].bg-iwana-secondary')).not.toBeNull();
    });

    it('Búsqueda CA-12: filas, borrar y cerrar miden 44 px en móvil y 24 px como mínimo en escritorio', async () => {
      const user = setup();
      render(<GlobalSearch />);
      await typeAndSettle(user, 'ana');
      await screen.findByRole('option', { name: /Ana Gómez/ });

      for (const option of screen.getAllByRole('option')) {
        expect(option).toHaveClass('min-h-11');
      }
      const clear = screen.getByRole('button', { name: 'Borrar búsqueda' });
      expect(clear).toHaveClass('h-11', 'w-11', 'lg:h-8', 'lg:w-8');
    });
  });
});
