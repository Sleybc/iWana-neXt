import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { AccessPermissionKey, UserRole } from '@iwana/shared';
import { usePermissions } from '@/components/access-control/permissions-context';
import { RulesSettingsClient } from './RulesSettingsClient';

let mockQuery = '';

jest.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams(mockQuery),
}));

jest.mock('@/components/auth/AuthProvider', () => ({
  useAuth: (() => {
    let ctx: Record<string, unknown> | undefined;
    return () =>
      (ctx ??= {
        user: { id: 'user-1', role: UserRole.ADMIN, tenantId: 'tenant-1' },
        isLoading: false,
      });
  })(),
}));

jest.mock('@/components/access-control/permissions-context', () => ({
  usePermissions: jest.fn(),
}));

function setPermissions(keys: AccessPermissionKey[], status: 'loading' | 'ready' = 'ready') {
  (usePermissions as jest.Mock).mockReturnValue({
    status,
    hasPermission: (key: AccessPermissionKey) => keys.includes(key),
  });
}

const ACCOUNTANT_KEYS = [
  AccessPermissionKey.TAXATION_READ,
  AccessPermissionKey.TAXATION_MANAGE,
  AccessPermissionKey.TAXATION_SIMULATE,
];

jest.mock('next/dynamic', () => ({
  __esModule: true,
  default: (loader: () => Promise<React.ComponentType<Record<string, unknown>>>) =>
    function DynamicTestStub(props: Record<string, unknown>) {
      const [Comp, setComp] = React.useState<React.ComponentType<Record<string, unknown>> | null>(
        null,
      );

      React.useEffect(() => {
        let cancelled = false;
        void loader().then((Resolved) => {
          if (cancelled) {
            return;
          }
          void import('@testing-library/react').then(({ act }) => {
            act(() => {
              if (!cancelled) {
                setComp(() => Resolved);
              }
            });
          });
        });
        return () => {
          cancelled = true;
        };
      }, []);

      if (!Comp) {
        return <div data-testid="rules-tab-loading" />;
      }

      return <Comp {...props} />;
    },
}));

jest.mock('@/components/commercial/CompatibilityRulesManager', () => ({
  CompatibilityRulesManager: ({ canEdit }: { canEdit: boolean }) => (
    <div data-testid="compatibility-panel" data-can-edit={String(canEdit)}>
      Reemplazos
    </div>
  ),
}));
jest.mock('@/components/commercial/TaxCatalogManager', () => ({
  TaxCatalogManager: ({ canEdit }: { canEdit: boolean }) => (
    <div data-testid="tax-catalog-panel" data-can-edit={String(canEdit)}>
      Impuestos
    </div>
  ),
}));
jest.mock('@/components/commercial/TaxApplicationRulesManager', () => ({
  TaxApplicationRulesManager: () => <div data-testid="tax-rules-app-panel">Aplicación</div>,
}));
jest.mock('@/components/commercial/TaxSimulatorPanel', () => ({
  TaxSimulatorPanel: () => <div data-testid="tax-simulator-panel">Simulador</div>,
}));

describe('RulesSettingsClient', () => {
  beforeEach(() => {
    mockQuery = '';
    setPermissions([
      ...ACCOUNTANT_KEYS,
      AccessPermissionKey.COMMERCIAL_COMPATIBILITY_READ,
      AccessPermissionKey.COMMERCIAL_CATALOG_MANAGE,
    ]);
    Object.defineProperty(window, 'matchMedia', {
      writable: true,
      value: (query: string) => ({
        matches: query.includes('1024'),
        media: query,
        onchange: null,
        addListener: jest.fn(),
        removeListener: jest.fn(),
        addEventListener: jest.fn(),
        removeEventListener: jest.fn(),
        dispatchEvent: jest.fn(),
      }),
    });
  });

  const SCREENS = {
    'tax-catalog': ['Impuestos', 'Tributos y tarifas'],
    'tax-rules-app': ['Aplicación de impuestos', 'A quién y cuándo se cobra cada impuesto'],
    compatibility: ['Reemplazos de catálogo', 'Qué producto puede sustituir a otro'],
    'tax-simulator': ['Simulador', 'Calcula un caso antes de facturar'],
  } as const;

  /** Encabezado y panel dicen cuál pantalla se pintó: las pestañas las pone el marco. */
  async function expectScreen(tab: keyof typeof SCREENS) {
    const [title, description] = SCREENS[tab];
    const panel = `${tab}-panel`;
    expect(screen.getByRole('heading', { level: 1, name: title })).toBeInTheDocument();
    expect(screen.getByText(description)).toBeInTheDocument();
    return screen.findByTestId(panel);
  }

  it('no pinta pestañas propias y aterriza en Impuestos', async () => {
    render(<RulesSettingsClient />);

    await expectScreen('tax-catalog');
    expect(screen.queryByRole('tablist')).not.toBeInTheDocument();
    expect(screen.queryByRole('tab')).not.toBeInTheDocument();
  });

  it.each(['tax-rules-app', 'compatibility', 'tax-simulator'] as const)(
    'con ?tab=%s pinta solo esa pantalla',
    async (tab) => {
      mockQuery = `tab=${tab}`;
      render(<RulesSettingsClient />);

      await expectScreen(tab);
      expect(screen.queryByTestId('tax-catalog-panel')).not.toBeInTheDocument();
    },
  );

  it('contable: edita impuestos y una pestaña sin lectura cae a Impuestos', async () => {
    setPermissions(ACCOUNTANT_KEYS);
    mockQuery = 'tab=compatibility';
    render(<RulesSettingsClient />);

    expect(await expectScreen('tax-catalog')).toHaveAttribute('data-can-edit', 'true');
    expect(screen.queryByTestId('compatibility-panel')).not.toBeInTheDocument();
  });

  it.each(['', 'tab=tax-rules-app'])(
    'ventas: sin lectura de impuestos (?%s) cae a la primera visible y sin edición',
    async (query) => {
      setPermissions([
        AccessPermissionKey.TAXATION_SIMULATE,
        AccessPermissionKey.COMMERCIAL_COMPATIBILITY_READ,
      ]);
      mockQuery = query;
      render(<RulesSettingsClient />);

      expect(await expectScreen('compatibility')).toHaveAttribute('data-can-edit', 'false');
      expect(screen.queryByTestId('tax-catalog-panel')).not.toBeInTheDocument();
      expect(screen.queryByTestId('tax-rules-app-panel')).not.toBeInTheDocument();
    },
  );

  it('soporte y auditoría: solo compatibilidad, en lectura', async () => {
    setPermissions([AccessPermissionKey.COMMERCIAL_COMPATIBILITY_READ]);
    mockQuery = 'tab=tax-simulator';
    render(<RulesSettingsClient />);

    expect(await expectScreen('compatibility')).toHaveAttribute('data-can-edit', 'false');
    expect(screen.queryByTestId('tax-simulator-panel')).not.toBeInTheDocument();
  });

  it('sin ninguna lectura muestra la página restringida', () => {
    setPermissions([AccessPermissionKey.COMMERCIAL_CATALOG_READ]);
    render(<RulesSettingsClient />);

    expect(screen.getByText(/Tu cuenta no incluye el acceso/)).toBeInTheDocument();
    expect(screen.queryByTestId('tax-catalog-panel')).not.toBeInTheDocument();
  });

  it('con los permisos sin resolver muestra la carga y no la restricción', () => {
    setPermissions([], 'loading');
    render(<RulesSettingsClient />);

    expect(screen.getByTestId('rules-tab-loading')).toBeInTheDocument();
  });

  it.each([
    ['con la clave de cambio no avisa', ACCOUNTANT_KEYS, false],
    ['sin ella avisa la solo lectura', [AccessPermissionKey.TAXATION_READ], true],
  ])('en impuestos, %s', async (_, keys, readOnly) => {
    setPermissions(keys);
    render(<RulesSettingsClient />);
    await screen.findByTestId('tax-catalog-panel');

    expect(screen.queryByText('Solo puedes consultar esta configuración') !== null).toBe(readOnly);
  });
});
