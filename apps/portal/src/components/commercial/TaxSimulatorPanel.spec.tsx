import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { AccessPermissionKey as K } from '@iwana/shared';
import { renderWithTooltips as render } from '@/test-utils/render-with-tooltips';
import { usePermissions } from '@/components/access-control/permissions-context';
import { TaxSimulatorPanel } from './TaxSimulatorPanel';

const mockListTaxDefinitions = jest.fn();
const mockSimulateTax = jest.fn();

jest.mock('@/components/access-control/permissions-context', () => ({ usePermissions: jest.fn() }));
jest.mock('@/lib/api-client', () => ({
  ApiError: class ApiError extends Error {},
  COMMERCIAL_PICKER_LIMIT: 100,
  commercialApi: {
    listTaxDefinitions: (...a: unknown[]) => mockListTaxDefinitions(...a),
    simulateTax: (...a: unknown[]) => mockSimulateTax(...a),
  },
}));

function grant(keys: K[]) {
  (usePermissions as jest.Mock).mockReturnValue({
    status: 'ready',
    hasPermission: (key: K) => keys.includes(key),
  });
}

describe('TaxSimulatorPanel', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockListTaxDefinitions.mockResolvedValue({ data: [] });
    mockSimulateTax.mockResolvedValue({ applications: [] });
  });

  it('con solo taxation.simulate no consulta definiciones, avisa y simula', async () => {
    grant([K.TAXATION_SIMULATE]);
    render(<TaxSimulatorPanel />);

    expect(screen.getByText('Nombres de reglas no disponibles')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: /Simular/ }));
    expect(mockSimulateTax).toHaveBeenCalledTimes(1);
    expect(mockListTaxDefinitions).not.toHaveBeenCalled();
  });

  it('con taxation.read consulta las definiciones y no muestra el aviso', async () => {
    grant([K.TAXATION_SIMULATE, K.TAXATION_READ]);
    render(<TaxSimulatorPanel />);

    await screen.findByRole('button', { name: /Simular/ });
    expect(mockListTaxDefinitions).toHaveBeenCalledTimes(1);
    expect(screen.queryByText('Nombres de reglas no disponibles')).not.toBeInTheDocument();
  });
});
