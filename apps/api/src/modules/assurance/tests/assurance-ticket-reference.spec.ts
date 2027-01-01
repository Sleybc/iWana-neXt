// El módulo fino arrastra `SubscribersModule`, y con él `otplib` (ESM).
jest.mock('otplib', () => ({
  TOTP: class {},
  NobleCryptoPlugin: class {},
  ScureBase32Plugin: class {},
}));

import { AssuranceSubscriberTicketsReadModule } from '../ports/assurance-subscriber-tickets-read.module';
import {
  AssuranceTicketReferenceReadPort,
  requireTicketId,
} from '../ports/assurance-ticket-reference-read.port';

const TICKET_ID = '11111111-1111-4111-8111-111111111111';
const qr = {} as never;

describe('requireTicketId', () => {
  const portFinding = (found: { id: string; number: string } | null) =>
    ({ findTicketReference: jest.fn().mockResolvedValue(found) }) as never;

  it('devuelve el id canónico del ticket, sin los espacios de la referencia', async () => {
    const port = { findTicketReference: jest.fn().mockResolvedValue({ id: TICKET_ID }) };

    await expect(requireTicketId(port as never, ` ${TICKET_ID} `, qr)).resolves.toBe(TICKET_ID);
    expect(port.findTicketReference).toHaveBeenCalledWith(TICKET_ID, qr);
  });

  it('responde 422 sin repetir la referencia si no es un ticket de la empresa', async () => {
    const error = await requireTicketId(portFinding(null), 'TCK-sintético', qr).catch(
      (caught: unknown) => caught,
    );

    expect(error).toMatchObject({
      status: 422,
      response: { code: 'TICKET_REFERENCE_NOT_FOUND' },
    });
    expect(JSON.stringify(error)).not.toContain('TCK-sintético');
  });

  it('sin el puerto cableado falla cerrado', async () => {
    await expect(requireTicketId(undefined, TICKET_ID, qr)).rejects.toMatchObject({ status: 503 });
  });

  // El puerto llega opcional a WFM: si el módulo dejara de exportarlo, toda alta daría 503.
  it('el módulo fino que importa WFM exporta la lectura por id', () => {
    expect(Reflect.getMetadata('exports', AssuranceSubscriberTicketsReadModule)).toContain(
      AssuranceTicketReferenceReadPort,
    );
  });
});
