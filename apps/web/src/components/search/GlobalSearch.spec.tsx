import '@testing-library/jest-dom';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { useRef, useState } from 'react';
import { PlatformRole } from '@iwana/shared';
import { useGlobalSearchShortcut, type GlobalSearchHandle } from '@iwana/ui';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { GlobalSearch } from './GlobalSearch';
import {
  searchResponse,
  tenantItem,
  tenantsGroup,
  userItem,
  usersGroup,
} from './search-test-fixtures';
import { ApiError, globalSearchApi } from '@/lib/api-client';
import { setLeaveInterceptor } from '@/lib/leave-guard';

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
  globalSearchApi: { search: jest.fn() },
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
jest.mock('@/components/auth/AuthProvider', () => ({ useAuth: () => useAuthMock() }));

const searchMock = globalSearchApi.search as jest.Mock;

/** El resaltado parte el título en nodos y el nombre accesible lo lee con un espacio («Lil iana»). */
const LILIANA = /Lil\s?iana Ruiz/;

const input = () => screen.getByRole('combobox', { name: 'Buscar en la plataforma' });
const setup = () => userEvent.setup({ advanceTimers: jest.advanceTimersByTime });

/** Texto de la fila sin las comas `sr-only` que `ListboxOption` intercala entre las partes del detalle. */
const rowText = (option: Element) => (option.textContent ?? '').replace(/·\s*,\s*/g, '· ');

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

function respondWith(...groups: Parameters<typeof searchResponse>[1]) {
  searchMock.mockImplementation(async (query: string) => searchResponse(query, groups));
}

/** Estado de apertura que en producción pone `TopHeader` (§3.38): aquí lo lleva un contenedor mínimo. */
function Harness() {
  const [open, setOpen] = useState(false);
  const ref = useRef<GlobalSearchHandle>(null);
  useGlobalSearchShortcut(ref);
  return <GlobalSearch ref={ref} open={open} onOpenChange={setOpen} />;
}

describe('GlobalSearch de la consola (§3.38)', () => {
  beforeAll(() => {
    Element.prototype.scrollIntoView = jest.fn();
  });

  beforeEach(() => {
    jest.useFakeTimers();
    jest.clearAllMocks();
    pathnameMock = '/dashboard';
    searchParamsMock = new URLSearchParams();
    useAuthMock.mockReturnValue({ user: { role: PlatformRole.SYSTEM_ADMIN } });
    respondWith();
  });

  afterEach(() => {
    jest.clearAllTimers();
    jest.useRealTimers();
  });

  describe('consulta y navegación', () => {
    it('con 2 caracteres no consulta y pide 3; con 3 espera 250 ms', async () => {
      const user = setup();
      render(<Harness />);
      await user.click(input());
      await user.type(input(), 'li');
      await waitDebounce(1000);

      expect(searchMock).not.toHaveBeenCalled();
      expect(screen.getAllByText('Escribe al menos 3 caracteres.')).toHaveLength(2);
      expect(screen.getByRole('status')).toHaveTextContent('Escribe al menos 3 caracteres.');

      await user.type(input(), 'l');
      await waitDebounce(249);
      expect(searchMock).not.toHaveBeenCalled();

      await waitDebounce(1);
      expect(searchMock).toHaveBeenCalledTimes(1);
      expect(searchMock).toHaveBeenCalledWith(
        'lil',
        5,
        expect.objectContaining({ signal: expect.any(AbortSignal) }),
      );
    });

    it('abre con las flechas y Enter el registro elegido', async () => {
      const user = setup();
      respondWith(
        usersGroup([
          userItem(),
          userItem({ id: 'user-2', title: 'Lina Rojas', route: '/users?openUser=user-2' }),
        ]),
      );
      render(<Harness />);
      await typeAndSettle(user, 'lil');
      await screen.findByRole('option', { name: LILIANA });

      await user.keyboard('{ArrowDown}{ArrowDown}{Enter}');

      expect(pushMock).toHaveBeenCalledWith('/users?openUser=user-2');
    });

    it('con cambios sin guardar, navegar a un resultado espera la confirmación', async () => {
      const user = setup();
      respondWith(usersGroup([userItem({ route: '/users?openUser=user-1' })]));
      let pending: (() => void) | null = null;
      const release = setLeaveInterceptor((proceed) => {
        pending = proceed;
        return true;
      });
      try {
        render(<Harness />);
        await typeAndSettle(user, 'lil');
        await screen.findByRole('option', { name: LILIANA });
        await user.keyboard('{ArrowDown}{Enter}');

        expect(pushMock).not.toHaveBeenCalled();
        expect(pending).not.toBeNull();
        act(() => pending?.());
        await waitFor(() => expect(pushMock).toHaveBeenCalledWith('/users?openUser=user-1'));
      } finally {
        release();
      }
    });

    it('Ctrl+K enfoca el campo desde el oyente único del shell', async () => {
      render(<Harness />);
      expect(document.activeElement).not.toBe(input());

      await act(async () => {
        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', ctrlKey: true }));
      });

      await waitFor(() => expect(document.activeElement).toBe(input()));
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

        pathnameMock = '/users';
        searchParamsMock = new URLSearchParams('tenant=empresa-demo');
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

    it('limpia la búsqueda al cambiar de ruta', async () => {
      const user = setup();
      const { rerender } = render(<Harness />);
      await user.click(input());
      await user.type(input(), 'lil');
      expect(input()).toHaveValue('lil');

      pathnameMock = '/users';
      searchParamsMock = new URLSearchParams('tenant=empresa-demo');
      rerender(<Harness />);

      await waitFor(() => expect(input()).toHaveValue(''));
    });
  });

  describe('resultados, privacidad y vocabulario', () => {
    it('agrupa en Empresas y Usuarios de empresa, en ese orden y en un solo listbox', async () => {
      const user = setup();
      // El servidor devuelve primero los usuarios: el orden de pantalla es el fijo de §3.38.
      respondWith(usersGroup([userItem()]), tenantsGroup([tenantItem()]));
      render(<Harness />);
      await typeAndSettle(user, 'dem');

      const listbox = await screen.findByRole('listbox');
      expect(screen.getAllByRole('listbox')).toHaveLength(1);
      const groups = Array.from(listbox.querySelectorAll('[role="group"]'), (group) =>
        group.getAttribute('aria-labelledby'),
      );
      expect(groups).toHaveLength(2);
      const labels = groups.map((id) => document.getElementById(id ?? '')?.textContent);
      expect(labels).toEqual(['Empresas', 'Usuarios de empresa']);
    });

    it('la fila de una persona no lleva el correo y «Coincide el correo» no dice el valor', async () => {
      const user = setup();
      respondWith(usersGroup([userItem({ matchedBy: 'email' })]));
      render(<Harness />);
      await typeAndSettle(user, 'lili.ruiz');

      const option = await screen.findByRole('option', { name: LILIANA });
      expect(rowText(option)).toContain('Coincide el correo');
      expect(rowText(option)).toContain('Empresa Demo');
      expect(option).toHaveAccessibleName(expect.stringContaining('Usuario de empresa'));
      expect(document.body.textContent).not.toContain('example.com');
      expect(document.body.textContent).not.toContain('@');
    });

    it('una persona sin nombre no pinta el correo del título', async () => {
      const user = setup();
      respondWith(usersGroup([userItem({ title: 'sin.nombre@example.com' })]));
      render(<Harness />);
      await typeAndSettle(user, 'sin');

      expect(await screen.findByRole('option', { name: /Usuario sin nombre/ })).toBeInTheDocument();
      expect(document.body.textContent).not.toContain('sin.nombre@example.com');
    });

    it('el rol sin traducir pasa por el catálogo y el estado de la empresa va en su Badge', async () => {
      const user = setup();
      respondWith(
        tenantsGroup([tenantItem({ meta: 'Provisioning failed' })]),
        usersGroup([userItem({ meta: 'ACCOUNTANT · Active' })]),
      );
      render(<Harness />);
      await typeAndSettle(user, 'dem');

      await screen.findAllByRole('option');
      const optionAt = (href: string) =>
        document.querySelector(`a[role="option"][href="${href}"]`)!;
      const tenant = optionAt('/tenants/tenant-1/settings');
      expect(rowText(tenant)).toContain('Empresa Demo S.A.S.');
      expect(rowText(tenant)).toContain('Con error');
      expect(rowText(tenant)).not.toMatch(/Provisioning|PROVISIONING/);
      const person = optionAt('/users?tenant=empresa-demo&search=user-1&openUser=user-1');
      expect(rowText(person)).toContain('Contabilidad');
      expect(rowText(person)).not.toContain('ACCOUNTANT');
    });

    it('resalta sin distinguir mayúsculas ni tildes y solo el título', async () => {
      const user = setup();
      respondWith(
        tenantsGroup([tenantItem({ title: 'Compañía Norte', subtitle: 'Compañía Norte' })]),
      );
      render(<Harness />);
      await typeAndSettle(user, 'COMPANIA');

      const option = await screen.findByRole('option', { name: /Compañía Norte/ });
      expect(Array.from(option.querySelectorAll('mark'), (mark) => mark.textContent)).toEqual([
        'Compañía',
      ]);
    });
  });

  describe('«Ir a» y estados', () => {
    it('con el campo vacío ofrece la ayuda y todas las secciones del menú que el rol ve', async () => {
      const user = setup();
      render(<Harness />);
      await user.click(input());

      expect(
        await screen.findByText(/Busca una empresa, una persona de una empresa/),
      ).toBeVisible();
      const options = screen.getAllByRole('option').map((option) => option.getAttribute('href'));
      expect(options).toEqual([
        '/dashboard',
        '/tenants',
        '/platform-users',
        '/users',
        '/audit-logs',
        '/settings',
      ]);
      expect(searchMock).not.toHaveBeenCalled();
    });

    it('«Ir a» sale del menú del shell: soporte no ve Usuarios de empresa', async () => {
      const user = setup();
      useAuthMock.mockReturnValue({ user: { role: PlatformRole.IWANA_SUPPORT } });
      render(<Harness />);
      await typeAndSettle(user, 'usuarios');

      await screen.findByRole('option', { name: /Usuarios internos/ });
      expect(screen.queryByRole('option', { name: /Usuarios de empresa/ })).not.toBeInTheDocument();
    });

    it('el texto que abre una etiqueta del menú sube «Ir a» al primer lugar', async () => {
      const user = setup();
      respondWith(tenantsGroup([tenantItem({ title: 'Empresas del sur' })]));
      render(<Harness />);
      await typeAndSettle(user, 'empresas');

      const listbox = await screen.findByRole('listbox');
      const first = listbox.querySelector('[role="group"]');
      expect(
        document.getElementById(first?.getAttribute('aria-labelledby') ?? ''),
      ).toHaveTextContent('Ir a');
    });

    it('sin resultados dice qué se buscó, sugiere y no usa el error', async () => {
      const user = setup();
      render(<Harness />);
      await typeAndSettle(user, 'zzzz');

      expect(await screen.findByText('No encontramos resultados para “zzzz”.')).toBeVisible();
      expect(
        screen.getByText('Revisa la ortografía o prueba con el nombre de la empresa.'),
      ).toBeVisible();
    });

    it('un error total muestra el aviso del primitive, nunca el texto del servidor, y reintenta', async () => {
      const user = setup();
      searchMock.mockRejectedValue(new Error('Typesense no disponible'));
      render(<Harness />);
      await typeAndSettle(user, 'lil');

      expect(await screen.findAllByText('No pudimos completar la búsqueda.')).not.toHaveLength(0);
      expect(document.body.textContent).not.toContain('Typesense');
      expect(screen.queryByText(/No encontramos resultados/)).not.toBeInTheDocument();

      respondWith(usersGroup([userItem()]));
      await user.click(screen.getByRole('button', { name: 'Reintentar' }));
      await waitDebounce(1);

      expect(searchMock).toHaveBeenCalledTimes(2);
      expect(await screen.findByRole('option', { name: LILIANA })).toBeInTheDocument();
    });

    it('con el límite de uso avisa, conserva lo anterior sin operarlo y no reintenta solo', async () => {
      const user = setup();
      respondWith(usersGroup([userItem()]));
      render(<Harness />);
      await typeAndSettle(user, 'lil');
      expect(await screen.findByRole('option', { name: LILIANA })).toBeInTheDocument();

      searchMock.mockRejectedValue(
        new ApiError(429, 'GLOBAL_SEARCH_RATE_LIMITED', 'Hiciste muchas búsquedas.', {
          code: 'GLOBAL_SEARCH_RATE_LIMITED',
          window: 'minute',
          retryAfterSeconds: 30,
        }),
      );
      await user.type(input(), 'i');
      await waitDebounce();

      expect(await screen.findAllByText('Hiciste muchas búsquedas seguidas.')).not.toHaveLength(0);
      expect(screen.getAllByText('Podrás volver a buscar en 30 segundos.')).not.toHaveLength(0);
      expect(screen.queryByText('No pudimos completar la búsqueda.')).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Reintentar' })).not.toBeInTheDocument();

      // Con el límite activo, seguir escribiendo no consulta de nuevo.
      const calls = searchMock.mock.calls.length;
      await user.type(input(), 'a');
      await waitDebounce(1000);
      expect(searchMock).toHaveBeenCalledTimes(calls);
    });

    it('con el límite por hora solo frena los textos con «@»', async () => {
      const user = setup();
      searchMock.mockRejectedValue(
        new ApiError(429, 'GLOBAL_SEARCH_RATE_LIMITED', 'Hiciste muchas búsquedas.', {
          code: 'GLOBAL_SEARCH_RATE_LIMITED',
          window: 'hour',
          retryAfterSeconds: 600,
        }),
      );
      render(<Harness />);
      await typeAndSettle(user, 'ana@');
      expect(
        await screen.findAllByText(
          'Llegaste al límite de búsquedas por documento, teléfono o correo.',
        ),
      ).not.toHaveLength(0);

      // Otro texto con «@» no llega al API y conserva el aviso.
      const calls = searchMock.mock.calls.length;
      await user.type(input(), 'x');
      await waitDebounce();
      expect(searchMock).toHaveBeenCalledTimes(calls);
      expect(
        screen.getAllByText('Llegaste al límite de búsquedas por documento, teléfono o correo.'),
      ).not.toHaveLength(0);

      // Un texto sin «@» sí consulta.
      respondWith(usersGroup([userItem()]));
      await user.clear(input());
      await user.type(input(), 'lil');
      await waitDebounce();
      expect(searchMock).toHaveBeenCalledTimes(calls + 1);
      expect(await screen.findByRole('option', { name: LILIANA })).toBeInTheDocument();
    });

    it('un 429 que no es el límite de la búsqueda es un error total', async () => {
      const user = setup();
      searchMock.mockRejectedValue(new ApiError(429, 'THROTTLED', 'Demasiadas peticiones'));
      render(<Harness />);
      await typeAndSettle(user, 'lil');

      expect(await screen.findAllByText('No pudimos completar la búsqueda.')).not.toHaveLength(0);
      expect(screen.queryByText('Hiciste muchas búsquedas seguidas.')).not.toBeInTheDocument();
    });

    it('con 401 la búsqueda no pinta ningún mensaje propio', async () => {
      const user = setup();
      searchMock.mockRejectedValue(new ApiError(401, 'UNAUTHORIZED', 'No autorizado'));
      render(<Harness />);
      await typeAndSettle(user, 'lil');

      expect(screen.queryByText('No pudimos completar la búsqueda.')).not.toBeInTheDocument();
      expect(screen.queryByText('No autorizado')).not.toBeInTheDocument();
      expect(screen.queryByText(/No encontramos resultados/)).not.toBeInTheDocument();
      // §3.38 «Sesión caducada»: el panel se cierra y la región viva queda vacía.
      await waitFor(() => expect(screen.queryByRole('listbox')).not.toBeInTheDocument());
      expect(screen.queryAllByRole('option')).toHaveLength(0);
      expect(screen.getByRole('status')).toBeEmptyDOMElement();
    });
  });

  describe('«Mejor coincidencia» (§3.38)', () => {
    const groupLabels = (listbox: HTMLElement) =>
      Array.from(
        listbox.querySelectorAll('[role="group"]'),
        (group) =>
          // El encabezado trae el conteo tras la coma (`sr-only`): solo importa el nombre.
          (
            document.getElementById(group.getAttribute('aria-labelledby') ?? '')?.textContent ?? ''
          ).split(',')[0],
      );

    const respondExact = (text: string, matchedBy: 'email' | 'slug' | null) =>
      searchMock.mockImplementation(async (query: string) => ({
        ...searchResponse(query, [
          tenantsGroup([tenantItem({ id: 'tenant-2', title: 'Empresa Sur' })], 3),
          usersGroup([userItem({ matchedBy })]),
        ]),
        exactMatch: text ? { type: 'users' as const, id: 'user-1' } : null,
      }));

    it('arma el grupo de una fila, ya activa, sin repetir el registro en su grupo', async () => {
      const user = setup();
      respondExact('x', 'email');
      render(<Harness />);
      await typeAndSettle(user, 'lili.ruiz');

      const listbox = await screen.findByRole('listbox');
      expect(groupLabels(listbox)).toEqual(['Mejor coincidencia', 'Empresas']);
      const options = within(listbox).getAllByRole('option');
      expect(options).toHaveLength(2);
      expect(options[0]).toHaveAccessibleName(expect.stringContaining('Usuario de empresa'));
      expect(rowText(options[0] as Element)).toContain('Coincide el correo');
      expect(input()).toHaveAttribute('aria-activedescendant', options[0]?.id);
      expect(document.body.textContent).not.toContain('@');
    });

    it('dice «Coincide el identificador» cuando coincidió el identificador', async () => {
      const user = setup();
      respondExact('x', 'slug');
      render(<Harness />);
      await typeAndSettle(user, 'empresa-demo');

      const option = (await screen.findAllByRole('option'))[0] as Element;
      expect(option).toHaveAccessibleName(expect.stringContaining('Usuario de empresa'));
      expect(rowText(option)).toContain('Coincide el identificador');
    });

    it('«Ir a» va primero solo si el texto empieza una etiqueta del menú; si no, al final', async () => {
      const user = setup();
      respondExact('x', 'email');
      render(<Harness />);
      await typeAndSettle(user, 'empresas');
      expect(groupLabels(await screen.findByRole('listbox'))).toEqual([
        'Ir a',
        'Mejor coincidencia',
        'Empresas',
      ]);

      await user.clear(input());
      await user.type(input(), 'mpresas');
      await waitDebounce();
      await waitFor(() =>
        expect(groupLabels(screen.getByRole('listbox'))).toEqual([
          'Mejor coincidencia',
          'Empresas',
          'Ir a',
        ]),
      );
    });
  });

  /**
   * Control negativo del cierre de C-7 (SECURITY-REVIEW-TRANSVERSAL-XSS-BUSQUEDA-GLOBAL-v1.0), antes en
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

    async function renderWithTitle(title: string, query = 'lili') {
      respondWith(usersGroup([userItem({ title })]));
      const user = setup();
      render(<Harness />);
      await typeAndSettle(user, query);
      return screen.findByRole('listbox');
    }

    it('renderiza una carga de script en el título como texto literal y conserva el resaltado', async () => {
      const listbox = await renderWithTitle(`lili${scriptPayload}`);

      expect(listbox.querySelector('script')).toBeNull();
      expect(listbox.textContent).toContain(scriptPayload);
      expect(listbox.querySelector('mark')).toHaveTextContent('lili');
      expect(probe()).toBeUndefined();
    });

    it('renderiza una carga basada en atributos como texto literal', async () => {
      const listbox = await renderWithTitle(`lili${attributePayload}`);

      expect(listbox.querySelector('img')).toBeNull();
      expect(listbox.querySelector('[onerror]')).toBeNull();
      expect(listbox.textContent).toContain(attributePayload);
      expect(probe()).toBeUndefined();
    });

    it('un `<mark>` literal en el título se muestra como texto y no se resalta nada', async () => {
      const listbox = await renderWithTitle('Ana <mark>VIP</mark> Gómez', 'gómez');

      expect(listbox.querySelector('mark')).toBeNull();
      expect(listbox.textContent).toContain('Ana <mark>VIP</mark> Gómez');
    });

    it('mantiene libres de sinks de HTML crudo los directorios del resaltado', () => {
      // Se compone en tiempo de ejecución para que este archivo no sea su propia coincidencia.
      // CA-XSS-01 / P5 del contrato DS.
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
