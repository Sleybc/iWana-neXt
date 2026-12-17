import { AccessPermissionKey } from '@iwana/shared';
import type { JwtPayload } from '../auth/interfaces/jwt-payload.interface';
import { CommercialDashboardController } from './controllers/commercial-dashboard.controller';
import type { CommercialDashboardService } from './services/commercial-dashboard.service';

const actor = (type: 'tenant' | 'platform') => ({ sub: 'usr-1', type }) as JwtPayload;

describe('CommercialDashboardController · nombres de ofertas del resumen', () => {
  const getSummary = jest.fn().mockResolvedValue({});
  const controller = new CommercialDashboardController({
    getSummary,
  } as unknown as CommercialDashboardService);

  beforeEach(() => getSummary.mockClear());

  it.each([
    ['con commercial.offers.read', 'tenant', [AccessPermissionKey.COMMERCIAL_OFFERS_READ], true],
    [
      'solo con commercial.catalog.read',
      'tenant',
      [AccessPermissionKey.COMMERCIAL_CATALOG_READ],
      false,
    ],
    ['sin permisos efectivos en el request', 'tenant', undefined, false],
    ['con token de plataforma (el guard no trae permisos)', 'platform', undefined, true],
  ] as const)('%s → canReadOffers=%s', (_label, type, permissions, expected) => {
    controller.getSummary(actor(type), permissions);

    expect(getSummary).toHaveBeenCalledWith({ canReadOffers: expected });
  });
});
