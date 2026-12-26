import { fireEvent, render, screen, within } from '@testing-library/react';
import { AccessPermissionKey as P } from '@iwana/shared';
import { useLeaveGuard } from '@iwana/ui';
import { SettingsShell } from './SettingsShell';

const usePathnameMock = jest.fn();
const useSearchParamsMock = jest.fn();
const usePermissionsMock = jest.fn();

jest.mock('next/navigation', () => ({
  usePathname: () => usePathnameMock(),
  useSearchParams: () => useSearchParamsMock(),
}));
jest.mock('next/link', () => ({
  __esModule: true,
  default: ({ href, children, ...props }: React.AnchorHTMLAttributes<HTMLAnchorElement>) => (
    <a
      href={typeof href === 'string' ? href : '#'}
      {...props}
      onClick={(event) => event.preventDefault()}
    >
      {children}
    </a>
  ),
}));
jest.mock('@/components/access-control/permissions-context', () => ({
  usePermissions: () => usePermissionsMock(),
}));

function grant(keys: P[], status: 'loading' | 'ready' | 'degraded' = 'ready') {
  usePermissionsMock.mockReturnValue({ status, hasPermission: (key: P) => keys.includes(key) });
}

function visit(path: string, query = '') {
  window.history.replaceState({}, '', `/dashboard/settings${path}${query}`);
  usePathnameMock.mockReturnValue(`/dashboard/settings${path.split('#')[0]}`);
  useSearchParamsMock.mockReturnValue(new URLSearchParams(query));
  return render(
    <SettingsShell>
      <h1>Pantalla</h1>
    </SettingsShell>,
  );
}

const rail = () => screen.getByRole('navigation', { name: 'Configuración' });
const current = () =>
  within(rail())
    .queryAllByRole('link', { current: 'page' })
    .map((link) => link.textContent);

describe('SettingsShell', () => {
  beforeEach(() => grant(Object.values(P)));

  it.each([
    ['/branding', '', 'Marca'],
    ['/imports/lote-1', '', 'Importaciones'],
    ['/organization#sedes', '', 'Sedes'],
    ['/rules', '?tab=tax-simulator', 'Simulador'],
    ['/rules', '?tab=compatibility', 'Reemplazos de catálogo'],
  ])('en %s%s marca %s', (path, query, label) => {
    visit(path, query);
    expect(current()).toEqual([label]);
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

  it('pinta solo las filas permitidas y el retorno a Configuración', () => {
    grant([P.TENANT_READ]);
    visit('/branding');
    expect(
      within(rail())
        .getAllByRole('link')
        .map((link) => link.textContent),
    ).toEqual(['Datos de la empresa', 'Marca']);
    expect(screen.getByRole('link', { name: 'Volver a Configuración' })).toHaveAttribute(
      'href',
      '/dashboard/settings',
    );
  });

  it('dentro de la misma ruta, el enlace con ancla cambia el ítem activo', () => {
    visit('/access');
    fireEvent.click(within(rail()).getByRole('link', { name: 'Verificación en dos pasos' }));
    expect(current()).toEqual(['Verificación en dos pasos']);
  });

  it('sin permiso muestra la página prohibida, sin ítem activo y sin montar la pantalla', () => {
    grant([P.TENANT_READ]);
    visit('/subscriber-tags');
    expect(
      screen.getByRole('heading', { name: 'No tienes permiso para ver esta página' }),
    ).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Pantalla' })).not.toBeInTheDocument();
    expect(current()).toEqual([]);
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
    ['desde el raíl', 'Sedes'],
    ['desde «‹ Configuración»', 'Volver a Configuración'],
  ])('con cambios sin guardar, salir %s pide confirmación', (_from, name) => {
    function Dirty() {
      const { dialog } = useLeaveGuard(true);
      return <>{dialog}</>;
    }
    window.history.replaceState({}, '', '/dashboard/settings/branding');
    usePathnameMock.mockReturnValue('/dashboard/settings/branding');
    useSearchParamsMock.mockReturnValue(new URLSearchParams());
    render(
      <SettingsShell>
        <Dirty />
      </SettingsShell>,
    );

    fireEvent.click(screen.getByRole('link', { name }));

    expect(screen.getByText('¿Salir sin guardar?')).toBeInTheDocument();
  });
});
