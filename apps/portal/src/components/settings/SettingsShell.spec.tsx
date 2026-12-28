import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { AccessPermissionKey as P } from '@iwana/shared';
import { useLeaveGuard } from '@iwana/ui';
import { SettingsShell } from './SettingsShell';

const usePathnameMock = jest.fn();
const useSearchParamsMock = jest.fn();
const usePermissionsMock = jest.fn();
const pushMock = jest.fn();

jest.mock('next/navigation', () => ({
  usePathname: () => usePathnameMock(),
  useSearchParams: () => useSearchParamsMock(),
}));
// Como `next/link`: avisa al `onClick` recibido y navega por el router, sin recarga.
jest.mock('next/link', () => ({
  __esModule: true,
  default: ({ href, onClick, ...props }: React.AnchorHTMLAttributes<HTMLAnchorElement>) => (
    <a
      href={typeof href === 'string' ? href : '#'}
      {...props}
      onClick={(event) => {
        onClick?.(event);
        if (event.defaultPrevented) return;
        event.preventDefault();
        pushMock(href);
      }}
    />
  ),
}));
jest.mock('@/components/access-control/permissions-context', () => ({
  usePermissions: () => usePermissionsMock(),
}));

function grant(keys: P[], status: 'loading' | 'ready' | 'degraded' = 'ready') {
  usePermissionsMock.mockReturnValue({ status, hasPermission: (key: P) => keys.includes(key) });
}

function visit(path: string, query = '', children: React.ReactNode = null) {
  window.history.replaceState({}, '', `/dashboard/settings${path}${query}`);
  usePathnameMock.mockReturnValue(`/dashboard/settings${path.split('#')[0]}`);
  useSearchParamsMock.mockReturnValue(new URLSearchParams(query));
  return render(
    <SettingsShell>
      <h1>Pantalla</h1>
      {children}
    </SettingsShell>,
  );
}

const selector = (group: string) =>
  screen.getByRole('button', { name: `Cambiar de grupo: ${group}` });
const tabs = (group: string) => screen.getByRole('navigation', { name: `Secciones de ${group}` });
const names = (elements: HTMLElement[]) => elements.map((element) => element.getAttribute('href'));
const currentPages = () => screen.queryAllByRole('link', { current: 'page' });

describe('SettingsShell', () => {
  beforeEach(() => grant(Object.values(P)));

  it.each([
    ['/branding', '', 'Empresa', 'Marca'],
    ['/calendar', '', 'Empresa', 'Horarios y calendario'],
    ['/organization', '', 'Empresa', 'Datos y sedes'],
    ['/organization#sedes', '', 'Empresa', 'Datos y sedes'],
    ['/imports', '', 'Datos y cumplimiento', 'Importaciones'],
    ['/imports/lote-1', '', 'Datos y cumplimiento', 'Importaciones'],
    ['/retention', '', 'Datos y cumplimiento', 'Conservación de datos'],
    ['/billing', '', 'Facturación e impuestos', 'Política de facturación'],
    ['/rules', '', 'Facturación e impuestos', 'Impuestos'],
    ['/rules', '?tab=tax-rules-app', 'Facturación e impuestos', 'Aplicación de impuestos'],
    ['/rules', '?tab=tax-simulator', 'Facturación e impuestos', 'Simulador'],
    ['/rules', '?tab=compatibility', 'Clientes y ventas', 'Reemplazos de catálogo'],
    ['/subscriber-tags', '', 'Clientes y ventas', 'Etiquetas de suscriptor'],
  ])('en %s%s marca el grupo %s y la pestaña %s', (path, query, group, tab) => {
    visit(path, query);
    expect(selector(group)).toHaveTextContent(group);
    expect(currentPages()).toHaveLength(1);
    expect(within(tabs(group)).getByRole('link', { current: 'page' })).toHaveAccessibleName(tab);
  });

  it.each([
    ['/access', 'Equipo y seguridad'],
    ['/access#politicas-de-autenticacion', 'Equipo y seguridad'],
    ['/service-times', 'Atención'],
    ['/work-templates', 'Campo'],
  ])('en %s marca el grupo %s, sin pestañas', (path, group) => {
    visit(path);
    expect(selector(group)).toBeInTheDocument();
    expect(screen.queryByRole('navigation')).not.toBeInTheDocument();
  });

  it('el selector ofrece los grupos con pantalla, en orden y sin Red', () => {
    visit('/billing');
    fireEvent.click(selector('Facturación e impuestos'));

    const menu = screen.getByRole('menu', { name: 'Grupos de Configuración' });
    const items = within(menu).getAllByRole('menuitem');
    expect(items.map((item) => item.textContent)).toEqual([
      'Empresa',
      'Equipo y seguridad',
      'Clientes y ventas',
      'Atención',
      'Campo',
      'Facturación e impuestos',
      'Datos y cumplimiento',
    ]);
    expect(names(items)).toEqual([
      '/dashboard/settings/organization',
      '/dashboard/settings/access',
      '/dashboard/settings/subscriber-tags',
      '/dashboard/settings/service-times',
      '/dashboard/settings/work-templates',
      '/dashboard/settings/billing',
      '/dashboard/settings/imports',
    ]);
  });

  it.each([
    ['/branding', true],
    ['/calendar', true],
    ['/access', true],
    ['/rules', true],
    ['/organization', false],
    ['/billing', false],
    ['/imports', false],
    ['/subscriber-tags', false],
  ])('en %s la columna ancha es %s', (path, wide) => {
    visit(path);
    const column = screen
      .getByRole('heading', { name: 'Pantalla' })
      .closest('[class*="@container"]');
    expect(column?.classList.contains('max-w-3xl')).toBe(!wide);
  });

  it('pinta solo las pestañas permitidas y el retorno a Configuración', () => {
    grant([P.TENANT_READ]);
    visit('/branding');
    expect(
      within(tabs('Empresa'))
        .getAllByRole('link')
        .map((link) => link.getAttribute('href')),
    ).toEqual(['/dashboard/settings/organization', '/dashboard/settings/branding']);
    // Sin sedes, la pestaña lleva el nombre de la fila que sí se ve.
    expect(screen.getByRole('link', { name: 'Datos de la empresa' })).toBeInTheDocument();
    // Con un solo grupo, su nombre no es un botón.
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Volver a Configuración' })).toHaveAttribute(
      'href',
      '/dashboard/settings',
    );
  });

  it('dentro de la misma ruta, un enlace con ancla lleva el foco a su sección', () => {
    visit(
      '/access',
      '',
      <>
        <a
          href="/dashboard/settings/access#politicas-de-autenticacion"
          // Como el router: sin la navegación del navegador.
          onClick={(event) => event.preventDefault()}
        >
          Ir a la sección
        </a>
        <section id="politicas-de-autenticacion">
          <h2>Verificación en dos pasos</h2>
        </section>
      </>,
    );
    fireEvent.click(screen.getByRole('link', { name: 'Ir a la sección' }));
    expect(screen.getByRole('heading', { level: 2 })).toHaveFocus();
  });

  it('sin permiso muestra la página prohibida, solo con el retorno y sin montar la pantalla', () => {
    grant([P.TENANT_READ]);
    visit('/subscriber-tags');
    expect(
      screen.getByRole('heading', { name: 'No tienes permiso para ver esta página' }),
    ).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Pantalla' })).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Volver a Configuración' })).toBeInTheDocument();
    expect(screen.queryByRole('navigation')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Cambiar de grupo/ })).not.toBeInTheDocument();
    expect(currentPages()).toEqual([]);
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
  });

  it.each(['loading', 'degraded'] as const)(
    'con los permisos sin confirmar (%s) decide la pantalla',
    (status) => {
      grant([], status);
      visit('/subscriber-tags');
      expect(screen.getByRole('heading', { name: 'Pantalla' })).toBeInTheDocument();
    },
  );

  it.each([
    [
      'desde una pestaña',
      () => fireEvent.click(screen.getByRole('link', { name: 'Datos y sedes' })),
      '/dashboard/settings/organization',
    ],
    [
      'desde «‹ Configuración»',
      () => fireEvent.click(screen.getByRole('link', { name: 'Volver a Configuración' })),
      '/dashboard/settings',
    ],
    [
      'desde el selector',
      () => {
        fireEvent.click(selector('Empresa'));
        fireEvent.click(screen.getByRole('menuitem', { name: 'Campo' }));
      },
      '/dashboard/settings/work-templates',
    ],
  ])(
    'con cambios sin guardar, salir %s pide confirmación y después navega por el router',
    async (_from, leave, destination) => {
      pushMock.mockClear();
      function Dirty() {
        const { dialog } = useLeaveGuard(true);
        return <>{dialog}</>;
      }
      visit('/branding', '', <Dirty />);

      leave();

      expect(screen.getByText('¿Salir sin guardar?')).toBeInTheDocument();
      // La lista se cierra cuando la confirmación toma el foco, un fotograma después.
      await waitFor(() => expect(screen.queryByRole('menu')).not.toBeInTheDocument());
      expect(pushMock).not.toHaveBeenCalled();

      fireEvent.click(screen.getByRole('button', { name: 'Salir sin guardar' }));

      await waitFor(() => expect(pushMock).toHaveBeenCalledWith(destination));
      expect(pushMock).toHaveBeenCalledTimes(1);
    },
  );
});
