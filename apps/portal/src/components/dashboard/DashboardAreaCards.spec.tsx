import { render, screen } from '@testing-library/react';
import { DashboardAreaCards, type DashboardAreaCardsProps } from './DashboardAreaCards';

const idle = { status: 'idle', data: null } as const;

// Solo el área de facturación; el resto de las fuentes no se consulta.
const props = {
  areaIds: ['billing'],
  health: { billing: { label: 'Facturación', status: 'ok', href: '/dashboard/billing' } },
  billing: {
    status: 'success',
    data: { overdue: { amount: '1500000', buckets: [], subscriberCount: 2, documentCount: 3 } },
  },
  assurance: idle,
  wfm: idle,
  pipeline: idle,
  subscribers: idle,
  provisioning: idle,
  inventory: idle,
  onRetrySource: jest.fn(),
} as unknown as DashboardAreaCardsProps;

it('CA-PA-03: con cartera vencida el enlace de Facturación es neutro, no lima', () => {
  render(<DashboardAreaCards {...props} />);
  const link = screen.getByRole('link', { name: 'Abrir Facturación' });
  expect(link.className).not.toMatch(/iwana-secondary/);
});
