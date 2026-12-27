import { EventEmitter2 } from '@nestjs/event-emitter';
import { SECTION_CHANGED } from '@iwana/shared';
import { createGlobalValidationPipe } from '../../common/pipes/global-validation.pipe';
import { requestChangedFields } from '../audit/audit-changed-fields';
import {
  UpdateTenantSelfProfileDto,
  UpdateTenantSelfSettingsDto,
} from './dto/tenant-self-update.dto';
import type { Tenant } from '@iwana/db';
import { TenantController } from './tenant.controller';
import { TenantService } from './tenant.service';

/** Spec 2026-12-26 §15: la empresa compara el contenido de los campos enviados. */
describe('Empresa — precondición de sección', () => {
  const conflict = {
    status: 409,
    response: { code: SECTION_CHANGED, message: expect.any(String) },
  };
  const audit = { log: jest.fn() };
  const events = new EventEmitter2();
  const emit = jest.spyOn(events, 'emitAsync');
  const redisMulti = { set: jest.fn().mockReturnThis(), exec: jest.fn().mockResolvedValue([]) };
  const repo = { findOne: jest.fn(), save: jest.fn(async (value: Tenant) => value) };
  const service = new TenantService(
    repo as never,
    {
      transaction: async (work: (manager: unknown) => unknown) =>
        work({ query: jest.fn(), getRepository: () => repo }),
    } as never,
    { multi: () => redisMulti, get: jest.fn(), set: jest.fn() } as never,
    audit as never,
    {} as never,
    {} as never,
    {} as never,
    events,
  );
  let row: Tenant;

  beforeEach(() => {
    jest.clearAllMocks();
    row = {
      id: 'tenant-1',
      slug: 'isp',
      schemaName: 'tenant_isp',
      contactEmail: 'ops@example.test',
      city: ' Bogotá ',
      countryCode: 'co',
      nit: null,
      settings: {},
    } as unknown as Tenant;
    repo.findOne.mockImplementation(async () => row);
  });

  const expectNothingWritten = () => {
    expect(repo.save).not.toHaveBeenCalled();
    expect(audit.log).not.toHaveBeenCalled();
    expect(emit).not.toHaveBeenCalled();
  };

  it('perfil: 409 si un campo enviado cambió; suelta la caché para que la relectura sea fresca', async () => {
    await expect(
      service.updateTenantSelfProfile('tenant-1', { city: 'Cali', expected: { city: 'Tunja' } }),
    ).rejects.toMatchObject(conflict);

    expectNothingWritten();
    expect(redisMulti.exec).toHaveBeenCalledTimes(1);
  });

  it('perfil: valores sin normalizar, null frente a vacío y cambios de otros campos no dan 409', async () => {
    const body = {
      city: 'Cali',
      nit: '900000001',
      countryCode: 'CO',
      // Lo que devolvió el GET, tal cual, o el portal ya lo recortó.
      expected: { city: 'Bogotá', nit: '', countryCode: 'co', phone: 'no se envía phone' },
    };

    const result = await service.updateTenantSelfProfile('tenant-1', body);

    expect(result).toMatchObject({ city: 'Cali', nit: '900000001' });
    expect(requestChangedFields(body, result)).not.toContain('expected');
  });

  // La exigencia vive en la ruta: las escrituras internas no llevan precondición.
  const controller = new TenantController(service, {} as never, {} as never, {} as never);
  const user = { tenantId: 'tenant-1', sub: 'usr-1' } as never;

  it.each([
    ['sin expected', { city: 'Cali' }],
    [
      'sin la clave de un campo enviado',
      { city: 'Cali', nit: '900000001', expected: { city: '' } },
    ],
  ])('perfil: 400 %s, sin nombrar valores', async (_case, dto) => {
    const failure = controller.patchMeProfile(user, dto);

    await expect(failure).rejects.toMatchObject({ status: 400 });
    await expect(failure).rejects.not.toThrow(/900000001|Cali/u);
    expectNothingWritten();
  });

  it('preferencias: ida y vuelta con los valores por defecto del GET', async () => {
    const loaded = await service.getTenantSelfSettings('tenant-1');
    const expected = {
      timezone: loaded.timezone,
      currency: loaded.currency,
      language: loaded.language,
      country: loaded.country,
      pqrOperatorCode: loaded.pqrOperatorCode,
    };

    const saved = await service.updateTenantSelfSettings('tenant-1', {
      timezone: 'America/Lima',
      currency: 'PEN',
      language: 'es-PE',
      country: 'PE',
      pqrOperatorCode: '0042',
      expected,
    });

    expect(saved).toMatchObject({ currency: 'PEN', pqrOperatorCode: '0042' });
  });

  it('preferencias: 409 sin escribir, auditar ni emitir el código de operador', async () => {
    row.settings = { pqrOperatorCode: '0001' };

    await expect(
      service.updateTenantSelfSettings('tenant-1', {
        pqrOperatorCode: '0042',
        expected: { pqrOperatorCode: null },
      }),
    ).rejects.toMatchObject(conflict);

    expectNothingWritten();
  });

  it('preferencias: solo `features` no exige expected', async () => {
    await expect(
      controller.patchMeSettings(user, { features: { mfa_required_all: true } }),
    ).resolves.toMatchObject({ data: { features: { mfa_required_all: true } } });
  });

  it('perfil: la escritura interna, sin expected, guarda', async () => {
    await expect(
      service.updateTenantSelfProfile('tenant-1', { contactEmail: 'nuevo@example.test' }),
    ).resolves.toMatchObject({ contactEmail: 'nuevo@example.test' });
  });

  it('preferencias: 400 sin la precondición de un campo comparable', async () => {
    await expect(controller.patchMeSettings(user, { currency: 'USD' })).rejects.toMatchObject({
      status: 400,
    });
    expectNothingWritten();
  });

  describe('contrato del cuerpo con el pipe global', () => {
    const pipe = createGlobalValidationPipe();
    const validate = (metatype: typeof UpdateTenantSelfProfileDto, body: object) =>
      pipe.transform(body, { type: 'body', metatype });

    it('conserva null y no convierte los valores cargados', async () => {
      const dto = (await validate(UpdateTenantSelfProfileDto, {
        city: 'Cali',
        expected: { city: null, contactEmail: 'valor guardado no válido' },
      })) as UpdateTenantSelfProfileDto;

      expect(dto.expected).toMatchObject({ city: null, contactEmail: 'valor guardado no válido' });
      expect(dto.expected?.nit).toBeUndefined();
    });

    it.each([
      ['expected null', UpdateTenantSelfProfileDto, { expected: null }],
      ['clave ajena', UpdateTenantSelfProfileDto, { expected: { name: 'x' } }],
      ['features en expected', UpdateTenantSelfSettingsDto, { expected: { features: {} } }],
    ])('400 con %s', async (_case, metatype, body) => {
      await expect(validate(metatype as never, body)).rejects.toMatchObject({ status: 400 });
    });
  });
});
