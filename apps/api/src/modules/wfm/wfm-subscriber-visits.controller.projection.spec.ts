import { AccessPermissionKey } from '@iwana/shared';
import type { SubscriberUpcomingVisitsResponse } from '@iwana/shared';
import { WfmSubscriberVisitsController } from './wfm-subscriber-visits.controller';

const SUBSCRIBER_ID = '33333333-3333-4333-8333-333333333333';

describe('visitas próximas del suscriptor: dirección por address.list (SECD2-02)', () => {
  const response = {
    total: 1,
    truncated: false,
    items: [
      { key: 'REQUEST:1', kind: 'REQUEST', id: '1', workType: 'SUPPORT', address: 'Cra 1 # 2-3' },
    ],
  } as unknown as SubscriberUpcomingVisitsResponse;
  const controller = new WfmSubscriberVisitsController({
    list: jest.fn().mockResolvedValue(response),
  } as never);

  it('sin address.list (NOC) la dirección sale en null y el resto se conserva', async () => {
    const result = await controller.listUpcomingVisits(SUBSCRIBER_ID, [
      AccessPermissionKey.WFM_DISPATCH_READ,
      AccessPermissionKey.CRM_SUBSCRIBERS_LIST,
    ]);
    expect(result.items[0]).toMatchObject({ id: '1', workType: 'SUPPORT', address: null });
    expect(result.total).toBe(1);
  });

  it('con address.list conserva la dirección', async () => {
    const result = await controller.listUpcomingVisits(SUBSCRIBER_ID, [
      AccessPermissionKey.CRM_SUBSCRIBERS_ADDRESS_LIST,
    ]);
    expect(result.items[0]).toMatchObject({ address: 'Cra 1 # 2-3' });
  });
});
