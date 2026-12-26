import '@testing-library/jest-dom';
import React from 'react';
import { act, render as renderComponent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { TooltipProvider } from '@iwana/ui';
import { NotificationBell } from './NotificationBell';
import { platformAuditApi } from '@/lib/api-client';

jest.mock('next/link', () => ({
  __esModule: true,
  default: ({
    children,
    href,
    ...props
  }: {
    children?: React.ReactNode;
    href: string;
  } & React.AnchorHTMLAttributes<HTMLAnchorElement>) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
}));

jest.mock('@/lib/api-client', () => {
  class MockApiError extends Error {
    status: number;
    constructor(status: number, message: string) {
      super(message);
      Object.setPrototypeOf(this, MockApiError.prototype);
      this.name = 'ApiError';
      this.status = status;
    }
  }
  return { ApiError: MockApiError, platformAuditApi: { list: jest.fn() } };
});

const listMock = platformAuditApi.list as jest.Mock;
const { ApiError } = jest.requireMock('@/lib/api-client') as {
  ApiError: new (status: number, message: string) => Error;
};

const render = (element: React.ReactElement) =>
  renderComponent(element, { wrapper: TooltipProvider });

/** Datos ficticios; la IP, los valores y el agente de usuario nunca deben llegar a la pantalla. */
const entry = (overrides: Record<string, unknown> = {}) => ({
  id: 'a-1',
  userId: 'u-1',
  actor: { id: 'u-1', type: 'platform', displayName: 'Ana Plataforma' },
  action: 'UPDATE',
  entityType: 'Tenant',
  entityId: 'tenant-uuid-1',
  oldValue: { secreto: 'valor-anterior' },
  newValue: { secreto: 'valor-nuevo' },
  ipAddress: '203.0.113.7',
  userAgent: 'AgenteDePrueba/1.0',
  requestId: null,
  createdAt: new Date().toISOString(),
  ...overrides,
});

const page = (data: unknown[]) => ({ data, nextCursor: null, total: data.length });
const bellTrigger = () => screen.getByRole('button', { name: /^Actividad reciente/ });

describe('NotificationBell de la consola (ActivityBell, §3.26 y §3.38)', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    listMock.mockResolvedValue(page([entry()]));
  });

  it('pide los últimos 5 cambios de la plataforma sin consultas de acceso', async () => {
    render(<NotificationBell />);

    await waitFor(() => expect(listMock).toHaveBeenCalledTimes(1));
    expect(listMock).toHaveBeenCalledWith({ limit: 5, excludeAccessEvents: true });
  });

  it('el nombre lleva el estado y no hay «Avisos del directorio» ni empresas en atención', async () => {
    render(<NotificationBell />);

    expect(await screen.findByRole('button', { name: 'Actividad reciente, 1 evento reciente' }));
    expect(screen.queryByText(/Avisos del directorio/)).not.toBeInTheDocument();
    expect(screen.queryByText(/requieren atención/)).not.toBeInTheDocument();
  });

  it('la fila dice acción, entidad, actor y enlaza a la empresa, sin IP, valores ni agente', async () => {
    const user = userEvent.setup();
    render(<NotificationBell />);
    await screen.findByRole('button', { name: 'Actividad reciente, 1 evento reciente' });

    await user.click(bellTrigger());

    const dialog = await screen.findByRole('dialog', { name: 'Actividad reciente' });
    const list = within(dialog).getByRole('list', { name: 'Últimos eventos' });
    expect(within(list).getByText(/Cambio · empresa/)).toBeInTheDocument();
    expect(within(list).getByText('Ana Plataforma')).toBeInTheDocument();
    expect(within(list).getByRole('link', { name: /Cambio · empresa/ })).toHaveAttribute(
      'href',
      '/tenants/tenant-uuid-1/settings',
    );
    for (const hidden of ['203.0.113.7', 'AgenteDePrueba', 'valor-nuevo', 'valor-anterior']) {
      expect(dialog.textContent).not.toContain(hidden);
    }
    expect(dialog.textContent).not.toContain('tenant-uuid-1');
  });

  it('omite el actor cuando solo hay un correo y no enlaza entidades que no son empresa', async () => {
    const user = userEvent.setup();
    listMock.mockResolvedValue(
      page([
        entry({
          actor: { id: 'u-1', type: 'platform', displayName: 'ana@example.com' },
          entityType: 'PlatformUser',
        }),
      ]),
    );
    render(<NotificationBell />);
    await screen.findByRole('button', { name: 'Actividad reciente, 1 evento reciente' });

    await user.click(bellTrigger());

    const dialog = await screen.findByRole('dialog', { name: 'Actividad reciente' });
    expect(dialog.textContent).not.toContain('ana@example.com');
    expect(within(dialog).queryByRole('link', { name: /Cambio/ })).not.toBeInTheDocument();
  });

  it('«Ver todo» va al Registro de actividad desde el día del cambio más antiguo', async () => {
    const user = userEvent.setup();
    listMock.mockResolvedValue(
      page([entry({ createdAt: new Date(2026, 4, 9, 23, 30).toISOString() })]),
    );
    render(<NotificationBell />);
    await screen.findByRole('button', { name: 'Actividad reciente, 1 evento reciente' });
    await user.click(bellTrigger());

    const link = await screen.findByRole('link', { name: /Ver todo/ });
    expect(link).toHaveAttribute('href', '/audit-logs?from=2026-05-09');
    expect(link).toHaveAccessibleName(/Ver todo\s*,\s*Registro de actividad/);
  });

  it('sin eventos muestra el vacío propio de la consola', async () => {
    const user = userEvent.setup();
    listMock.mockResolvedValue(page([]));
    render(<NotificationBell />);
    await screen.findByRole('button', { name: 'Actividad reciente, sin eventos' });
    await user.click(bellTrigger());

    expect(
      await screen.findByText('Cuando el equipo de la plataforma haga cambios, aparecerán aquí.'),
    ).toBeVisible();
  });

  it('con 403 no se dibuja la campana', async () => {
    listMock.mockRejectedValue(new ApiError(403, 'Sin permiso'));
    render(<NotificationBell />);

    await waitFor(() => expect(listMock).toHaveBeenCalled());
    await waitFor(() =>
      expect(screen.queryByRole('button', { name: /^Actividad reciente/ })).not.toBeInTheDocument(),
    );
  });

  it('con un fallo muestra el error con «Reintentar», que vuelve a pedir', async () => {
    const user = userEvent.setup();
    listMock.mockRejectedValueOnce(new ApiError(500, 'Error interno de prueba'));
    render(<NotificationBell />);
    await screen.findByRole('button', { name: 'Actividad reciente, no se pudo cargar' });
    await user.click(bellTrigger());

    expect(await screen.findByText('No pudimos cargar la actividad')).toBeVisible();
    expect(screen.queryByText('Error interno de prueba')).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Reintentar' }));

    await waitFor(() => expect(listMock).toHaveBeenCalledTimes(2));
    expect(
      await screen.findByRole('button', { name: 'Actividad reciente, 1 evento reciente' }),
    ).toBeInTheDocument();
  });

  it('abrirla y pulsar Escape la cierra devolviendo el foco', async () => {
    const user = userEvent.setup();
    render(<NotificationBell />);
    await screen.findByRole('button', { name: 'Actividad reciente, 1 evento reciente' });
    const trigger = bellTrigger();
    act(() => trigger.focus());
    expect(trigger).toHaveAttribute('aria-expanded', 'false');

    await user.click(trigger);
    expect(trigger).toHaveAttribute('aria-expanded', 'true');
    await user.keyboard('{Escape}');

    expect(trigger).toHaveAttribute('aria-expanded', 'false');
    expect(trigger).toHaveFocus();
  });
});
