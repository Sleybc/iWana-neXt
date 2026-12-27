import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { AccessPermissionKey, UserRole } from '@iwana/shared';
import { usePermissions } from '@/components/access-control/permissions-context';
import { RulesSettingsClient } from './RulesSettingsClient';

const replaceMock = jest.fn();

jest.mock('next/navigation', () => ({
  useRouter: (() => {
    let router: Record<string, unknown> | undefined;
    return () => (router ??= { replace: replaceMock, push: jest.fn() });
  })(),
  useSearchParams: () => new URLSearchParams(),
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
    replaceMock.mockReset();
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

  it('muestra los cuatro destinos y aterriza en Impuestos', async () => {
    render(<RulesSettingsClient />);

    expect(screen.getByRole('heading', { name: 'Impuestos' })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Reemplazos' })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Impuestos' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByRole('tab', { name: 'Aplicación de impuestos' })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Simulador' })).toBeInTheDocument();
    expect(await screen.findByTestId('tax-catalog-panel')).toBeInTheDocument();
  });

  it('navega a Aplicación de impuestos', async () => {
    render(<RulesSettingsClient />);

    fireEvent.click(screen.getByRole('tab', { name: 'Aplicación de impuestos' }));

    expect(replaceMock).toHaveBeenCalledWith('/dashboard/settings/rules?tab=tax-rules-app', {
      scroll: false,
    });
  });

  it('contable: edita impuestos y no los reemplazos; ve solo las pestañas de su lectura', async () => {
    setPermissions(ACCOUNTANT_KEYS);
    render(<RulesSettingsClient />);

    expect(screen.queryByRole('tab', { name: 'Reemplazos' })).not.toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Simulador' })).toBeInTheDocument();
    expect(await screen.findByTestId('tax-catalog-panel')).toHaveAttribute('data-can-edit', 'true');
  });

  it('ventas: ve el simulador y no la edición tributaria ni las pestañas de impuestos', async () => {
    setPermissions([
      AccessPermissionKey.TAXATION_SIMULATE,
      AccessPermissionKey.COMMERCIAL_COMPATIBILITY_READ,
    ]);
    render(<RulesSettingsClient />);

    expect(screen.getByRole('tab', { name: 'Simulador' })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Reemplazos' })).toBeInTheDocument();
    expect(screen.queryByRole('tab', { name: 'Impuestos' })).not.toBeInTheDocument();
    expect(screen.queryByRole('tab', { name: 'Aplicación de impuestos' })).not.toBeInTheDocument();
    // Sin lectura de impuestos, aterriza en la primera pestaña visible y sin edición.
    expect(await screen.findByTestId('compatibility-panel')).toHaveAttribute(
      'data-can-edit',
      'false',
    );
    expect(screen.queryByTestId('tax-catalog-panel')).not.toBeInTheDocument();
  });

  it('soporte y auditoría: solo compatibilidad, en lectura', async () => {
    setPermissions([AccessPermissionKey.COMMERCIAL_COMPATIBILITY_READ]);
    render(<RulesSettingsClient />);

    expect(screen.getByRole('tab', { name: 'Reemplazos' })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    expect(screen.queryByRole('tab', { name: 'Simulador' })).not.toBeInTheDocument();
    expect(await screen.findByTestId('compatibility-panel')).toHaveAttribute(
      'data-can-edit',
      'false',
    );
  });

  it('sin ninguna lectura muestra la página restringida', () => {
    setPermissions([AccessPermissionKey.COMMERCIAL_CATALOG_READ]);
    render(<RulesSettingsClient />);

    expect(screen.queryByRole('tablist')).not.toBeInTheDocument();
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
