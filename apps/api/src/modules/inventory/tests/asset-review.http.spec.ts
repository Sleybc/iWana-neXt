/**
 * Contrato HTTP de terminar pruebas y reparación, con la validación global de main.ts.
 */
import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { createAppWithGlobalPipes } from '../../../common/testing/create-app-with-global-pipes';
import { PermissionsGuard } from '../../access-control/guards/permissions.guard';
import { AudienceGuard } from '../../auth/guards/audience.guard';
import { JwtAuthGuard } from '../../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../../auth/guards/roles.guard';
import { InventoryController } from '../inventory.controller';
import { StockLedgerService } from '../services/stock-ledger.service';

const ID = 'ecbdb6de-4e3e-4e50-8c92-4f6ca738a1d7';
const RESPONSE = { id: ID, currentStatus: 'AVAILABLE_REFURBISHED', currentLocationId: ID };

describe('InventoryController · terminar pruebas y reparación', () => {
  const ledger = {
    finishAssetTesting: jest.fn().mockResolvedValue(RESPONSE),
    finishAssetRepair: jest.fn().mockResolvedValue(RESPONSE),
  };
  const open = { canActivate: () => true };
  let app: INestApplication;

  const post = (path: string, body: object) =>
    request(app.getHttpServer()).post(`/api/v1/inventory/assets/${path}`).send(body);

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ controllers: [InventoryController] })
      .useMocker((token) => (token === StockLedgerService ? ledger : {}))
      .overrideGuard(JwtAuthGuard)
      .useValue(open)
      .overrideGuard(AudienceGuard)
      .useValue(open)
      .overrideGuard(RolesGuard)
      .useValue(open)
      .overrideGuard(PermissionsGuard)
      .useValue(open)
      .compile();
    app = await createAppWithGlobalPipes(moduleRef);
  });

  afterAll(async () => {
    await app?.close();
  });

  beforeEach(() => jest.clearAllMocks());

  it('responde 200 y entrega la nota recortada', async () => {
    const response = await post(`${ID}/finish-testing`, {
      outcome: 'NEEDS_REPAIR',
      notes: '  No enciende  ',
    });

    expect([response.status, response.body]).toEqual([200, RESPONSE]);
    expect(ledger.finishAssetTesting.mock.calls[0][1]).toEqual({
      outcome: 'NEEDS_REPAIR',
      notes: 'No enciende',
    });
  });

  it.each([{}, { notes: '   ' }, { notes: null }])(
    'al terminar la reparación, %j equivale a sin nota',
    async (body) => {
      await post(`${ID}/finish-repair`, body).expect(200);

      expect(ledger.finishAssetRepair.mock.calls[0][1].notes).toBeUndefined();
    },
  );

  it.each([
    ['finish-testing', {}],
    ['finish-testing', { outcome: 'BROKEN' }],
    ['finish-testing', { outcome: 'NEEDS_REPAIR', notes: ' ' }],
    ['finish-testing', { outcome: 'WORKS', notes: 'x'.repeat(501) }],
    ['finish-testing', { outcome: 'WORKS', extra: true }],
    ['finish-repair', { outcome: 'WORKS' }],
  ])('rechaza con 400 %s %j', async (path, body) => {
    await post(`${ID}/${path}`, body).expect(400);

    expect(ledger.finishAssetTesting).not.toHaveBeenCalled();
    expect(ledger.finishAssetRepair).not.toHaveBeenCalled();
  });

  it('rechaza con 400 un id que no es UUID', async () => {
    await post('no-es-uuid/finish-repair', {}).expect(400);
  });
});
