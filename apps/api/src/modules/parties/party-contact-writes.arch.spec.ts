import { RequestMethod } from '@nestjs/common';
import { METHOD_METADATA, PATH_METADATA } from '@nestjs/common/constants';
import { PartiesController } from './parties.controller';
import { PartyContactService } from './services/party-contact.service';

jest.mock('@iwana/db', () => ({
  ...(jest.requireActual('@iwana/db') as object),
  TenantContext: { getOrThrow: () => ({ schemaName: 'tenant_test', tenantId: 'tid' }) },
  runInTenantSchema: (_ds: unknown, _schema: string, work: (qr: unknown) => unknown) =>
    work(anonymizedPartyRunner),
}));

const anonymizedPartyRunner = {
  query: async () => [{ anonymized_at: new Date(), deleted_at: null }],
  manager: {},
};

/** Métodos del servicio que no escriben: la lectura y los internos de la comprobación. */
const NOT_WRITES = [
  'constructor',
  'list',
  'readProtected',
  'assertWritable',
  'findParty',
  'isBlocked',
  'auditBlockedRead',
];

describe('Escrituras de contacto de Parties — control del titular', () => {
  const methods = Object.getOwnPropertyNames(PartyContactService.prototype).filter(
    (name) => !NOT_WRITES.includes(name),
  );

  it('las rutas que escriben contactos son las conocidas', () => {
    const prototype = PartiesController.prototype as unknown as Record<string, object>;
    const writes = Object.getOwnPropertyNames(prototype).filter((name) => {
      const handler = prototype[name]!;
      const method = Reflect.getMetadata(METHOD_METADATA, handler) as RequestMethod | undefined;
      const path = String(Reflect.getMetadata(PATH_METADATA, handler) ?? '');
      return method !== undefined && method !== RequestMethod.GET && path.includes('contacts');
    });
    // Una ruta nueva debe escribir por PartyContactService y sumarse aquí.
    expect(writes.sort()).toEqual(['deleteContact', 'upsertContact']);
    expect(methods.sort()).toEqual(['delete', 'upsert']);
  });

  it.each(methods)('%s rechaza a un titular suprimido antes de tocar nada', async (name) => {
    const service = new PartyContactService(
      {} as never,
      { getOrThrow: () => '0123456789abcdef'.repeat(4), get: () => undefined } as never,
      {} as never,
      {} as never,
    );
    const write = (service as unknown as Record<string, (...args: unknown[]) => Promise<unknown>>)[
      name
    ]!;

    await expect(write.call(service, 'party-id', { type: 'EMAIL' })).rejects.toMatchObject({
      response: { code: 'PRIVACY_TITULAR_ANONYMIZED' },
    });
  });
});
