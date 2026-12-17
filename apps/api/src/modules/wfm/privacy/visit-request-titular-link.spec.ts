import { WorkOrderSourceContext } from '@iwana/shared';
import { originExpedienteId, originTicketId } from './visit-request-titular-link';

const ID = 'aaaaaaaa-1111-4111-8111-aaaaaaaaaaaa';

describe('visit-request-titular-link', () => {
  it.each([ID, ID.toUpperCase(), `  ${ID} `])('en CRM, «%s» es el expediente', (originRef) => {
    const visit = { originContext: WorkOrderSourceContext.CRM, originRef };

    expect(originExpedienteId(visit)).toBe(ID);
    expect(originTicketId(visit)).toBeNull();
  });

  it.each([ID.slice(0, 8), `Oportunidad ${ID.slice(0, 8)}`, `${ID}0`, 'texto libre', '', null])(
    'en CRM, «%s» no identifica un expediente',
    (originRef) => {
      expect(
        originExpedienteId({ originContext: WorkOrderSourceContext.CRM, originRef }),
      ).toBeNull();
    },
  );

  it('en Mesa de ayuda la referencia es el ticket y nunca un expediente', () => {
    const visit = { originContext: WorkOrderSourceContext.ASSURANCE, originRef: ID.toUpperCase() };

    expect(originTicketId(visit)).toBe(ID);
    expect(originExpedienteId(visit)).toBeNull();
  });

  it.each([WorkOrderSourceContext.MANUAL, WorkOrderSourceContext.TASKS])(
    'el origen %s no declara titular',
    (originContext) => {
      expect(originExpedienteId({ originContext, originRef: ID })).toBeNull();
      expect(originTicketId({ originContext, originRef: ID })).toBeNull();
    },
  );
});
