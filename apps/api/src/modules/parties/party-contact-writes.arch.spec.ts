import { RequestMethod } from '@nestjs/common';
import { METHOD_METADATA } from '@nestjs/common/constants';
import { PartiesController } from './parties.controller';
import { PartyContactService } from './services/party-contact.service';
import { PartyRoleService } from './services/party-role.service';
import { PartyService } from './services/party.service';
import { PartyTitularAccessService } from './services/party-titular-access.service';

jest.mock('@iwana/db', () => ({
  ...(jest.requireActual('@iwana/db') as object),
  TenantContext: { getOrThrow: () => ({ schemaName: 'tenant_test', tenantId: 'tid' }) },
  runInTenantSchema: (_ds: unknown, _schema: string, work: (qr: unknown) => unknown) =>
    work(mockRunner),
}));

// Sin `manager` utilizable: leer o escribir antes del control revienta la prueba.
let anonymizedAt: Date | null = null;
const mockRunner = {
  query: async () => [{ anonymized_at: anonymizedAt, deleted_at: null }],
  manager: {},
};

const config = { getOrThrow: () => '0123456789abcdef'.repeat(4), get: () => undefined } as never;
const access = new PartyTitularAccessService(
  {} as never,
  { activeMarks: async () => ({ 'party-id': ['DATOS_BLOQUEADOS'] }) } as never,
  {} as never,
);
const controller = new PartiesController(
  new PartyService({} as never, config),
  new PartyRoleService({} as never),
  new PartyContactService({} as never, config, access),
  access,
) as unknown as Record<string, (...args: unknown[]) => Promise<unknown>>;

/** El alta no actúa sobre un tercero existente: no hay titular que comprobar. */
const WITHOUT_TITULAR = ['create'];

describe('Escrituras de Parties — control del titular', () => {
  const prototype = PartiesController.prototype as unknown as Record<string, object>;
  const writes = Object.getOwnPropertyNames(prototype).filter((name) => {
    const method = Reflect.getMetadata(METHOD_METADATA, prototype[name]!) as
      | RequestMethod
      | undefined;
    return method !== undefined && method !== RequestMethod.GET;
  });
  const guarded = writes.filter((name) => !WITHOUT_TITULAR.includes(name));

  it('las rutas de escritura son las conocidas', () => {
    // Una ruta nueva se suma aquí y queda cubierta por los dos casos de abajo.
    expect(writes.sort()).toEqual([
      'assignRole',
      'create',
      'deactivateRole',
      'deleteContact',
      'softDelete',
      'update',
      'upsertContact',
    ]);
  });

  it.each(guarded)('%s rechaza a un titular suprimido antes de tocar nada', async (name) => {
    anonymizedAt = new Date();

    await expect(controller[name]!('party-id', { type: 'EMAIL' })).rejects.toMatchObject({
      response: { code: 'PRIVACY_TITULAR_ANONYMIZED' },
    });
  });

  it.each(guarded)('%s rechaza a un titular bloqueado antes de tocar nada', async (name) => {
    anonymizedAt = null;

    await expect(controller[name]!('party-id', { type: 'EMAIL' })).rejects.toMatchObject({
      response: { code: 'PRIVACY_DATA_BLOCKED' },
    });
  });
});
