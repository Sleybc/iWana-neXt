import type { QueryRunner } from 'typeorm';
import type { CrmTicketPartyLookup, CrmTicketPartySnapshot } from './crm-subscriber-read.port';
import { withoutProtectedTitulars } from './without-protected-titulars';

const UUID_A = '00000000-0000-4000-8000-00000000000a';
const UUID_B = '00000000-0000-4000-8000-00000000000b';
const qr = {} as QueryRunner;

const subscriber = (id: string): CrmTicketPartyLookup => ({ type: 'SUBSCRIBER', id });
const answer = (
  reference: CrmTicketPartyLookup,
  state: CrmTicketPartySnapshot['state'],
): CrmTicketPartySnapshot => ({ ...reference, state, displayName: null, profile: null });

function crmReturning(
  states: (references: CrmTicketPartyLookup[]) => CrmTicketPartySnapshot[],
): Parameters<typeof withoutProtectedTitulars>[2] {
  return { resolveTicketParties: jest.fn(async (references) => states(references)) };
}

describe('withoutProtectedTitulars (ADR-119 D5, falla cerrado)', () => {
  const rows = [{ id: 'visible' }, { id: 'protegida' }, { id: 'borrada' }, { id: 'externa' }];
  const refs: Record<string, CrmTicketPartyLookup[]> = {
    visible: [subscriber(UUID_A)],
    protegida: [subscriber(UUID_B)],
    borrada: [subscriber('00000000-0000-4000-8000-00000000000c')],
    externa: [subscriber('CRM-EXTERNO-1')],
  };
  const referencesOf = (row: { id: string }) => refs[row.id]!;

  it('sirve lo disponible y lo externo; descarta protegido y UUID no encontrado', async () => {
    const crm = crmReturning((references) =>
      references.map((reference) =>
        answer(
          reference,
          reference.id === UUID_A
            ? 'AVAILABLE'
            : reference.id === UUID_B
              ? 'PROTECTED'
              : 'NOT_FOUND',
        ),
      ),
    );

    const served = await withoutProtectedTitulars(rows, referencesOf, crm, qr);

    expect(served.map((row) => row.id)).toEqual(['visible', 'externa']);
  });

  it('descarta un NOT_FOUND con forma de UUID aunque venga con espacios, en mayúsculas o sin guiones', async () => {
    const uuid = '00000000-0000-4000-8000-00000000000c';
    const variants = {
      conEspacios: ` ${uuid} `,
      enMayusculas: uuid.toUpperCase(),
      sinGuiones: uuid.replaceAll('-', ''),
      sinGuionesConEspacios: `\t${uuid.replaceAll('-', '').toUpperCase()}\n`,
      externa: 'CRM-EXTERNO-1',
    };
    const crm = crmReturning((references) => references.map((r) => answer(r, 'NOT_FOUND')));

    const served = await withoutProtectedTitulars(
      Object.keys(variants),
      (key) => [subscriber(variants[key as keyof typeof variants])],
      crm,
      qr,
    );

    expect(served).toEqual(['externa']);
  });

  it('un contrato y un expediente no encontrados con forma de UUID tampoco se sirven', async () => {
    const uuid = '00000000-0000-4000-8000-00000000000d';
    const crm = crmReturning((references) => references.map((r) => answer(r, 'NOT_FOUND')));
    const served = await withoutProtectedTitulars(
      ['contrato', 'expediente'],
      (key) => [
        { type: key === 'contrato' ? 'CONTRACT' : 'EXPEDIENTE', id: ` ${uuid.toUpperCase()}` },
      ],
      crm,
      qr,
    );
    expect(served).toEqual([]);
  });

  it('si el CRM responde con menos referencias de las pedidas, lanza en vez de servir', async () => {
    const crm = crmReturning((references) =>
      references.slice(1).map((r) => answer(r, 'AVAILABLE')),
    );

    await expect(withoutProtectedTitulars(rows, referencesOf, crm, qr)).rejects.toThrow(
      'menos titulares',
    );
  });

  it('si el CRM falla, la excepción llega al llamante', async () => {
    const crm = {
      resolveTicketParties: jest.fn().mockRejectedValue(new Error('marcas no disponibles')),
    };
    await expect(withoutProtectedTitulars(rows, referencesOf, crm, qr)).rejects.toThrow(
      'marcas no disponibles',
    );
  });

  it('sin referencias no consulta al CRM y sirve todo', async () => {
    const crm = crmReturning(() => []);
    const served = await withoutProtectedTitulars(rows, () => [], crm, qr);
    expect(served).toHaveLength(rows.length);
    expect(crm.resolveTicketParties).not.toHaveBeenCalled();
  });
});
