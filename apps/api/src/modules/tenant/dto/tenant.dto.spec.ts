import { BadRequestException } from '@nestjs/common';
import { createGlobalValidationPipe } from '../../../common/pipes/global-validation.pipe';
import { UpdateTenantDto } from './tenant.dto';
import { UpdateTenantSettingsDto } from './tenant-settings.dto';
import { UpdateTenantSelfSettingsDto } from './tenant-self-update.dto';

/** Cuerpo de `PATCH /tenants/:id` con el pipe global real (conversión implícita incluida). */
const patchTenant = (settings: unknown): Promise<UpdateTenantDto> =>
  createGlobalValidationPipe().transform(
    { settings },
    { type: 'body', metatype: UpdateTenantDto },
  ) as Promise<UpdateTenantDto>;

describe('UpdateTenantDto.settings', () => {
  it('acepta un cambio parcial y no inventa claves', async () => {
    const dto = await patchTenant({ currency: 'USD', features: { mfa_required_all: true } });

    expect(JSON.parse(JSON.stringify(dto))).toEqual({
      settings: { currency: 'USD', features: { mfa_required_all: true } },
    });
  });

  it.each([
    ['settings nulo', null],
    ['settings como lista', [{ currency: 'USD' }]],
    ['settings como texto', 'x'],
    ['clave desconocida', { otra: 1 }],
    ['cupo de suscriptores, que es un campo propio de la empresa', { maxSubscribers: 5 }],
    ['código del CUN, que lo gestiona la empresa', { pqrOperatorCode: '0042' }],
    ['moneda nula', { currency: null }],
    ['moneda con formato inválido', { currency: 'pesos' }],
    ['zona horaria nula', { timezone: null }],
    ['features nulo', { features: null }],
    ['features como lista', { features: [] }],
    ['features como texto', { features: 'x' }],
    ['clave desconocida en features', { features: { otra: true } }],
    ['política nula', { features: { mfa_required_all: null } }],
    // El pipe global convierte: sin leer el valor crudo, '' y 0 apagarían la política.
    ['política como texto vacío', { features: { mfa_required_all: '' } }],
    ['política como número', { features: { mfa_required_all: 0 } }],
  ])('rechaza %s', async (_name, settings) => {
    await expect(patchTenant(settings)).rejects.toBeInstanceOf(BadRequestException);
  });

  it('PATCH /tenants/:id/settings conserva el cupo de suscriptores nulo (sin límite)', async () => {
    await expect(
      createGlobalValidationPipe().transform(
        { maxSubscribers: null, features: { billing: true, mfa_required_all: false } },
        { type: 'body', metatype: UpdateTenantSettingsDto },
      ),
    ).resolves.toMatchObject({ maxSubscribers: null });
  });
});

describe('UpdateTenantSelfSettingsDto.features (PATCH /tenants/me/settings)', () => {
  const patchSelf = (body: unknown): Promise<UpdateTenantSelfSettingsDto> =>
    createGlobalValidationPipe().transform(body, {
      type: 'body',
      metatype: UpdateTenantSelfSettingsDto,
    }) as Promise<UpdateTenantSelfSettingsDto>;

  it.each([[{ features: { mfa_required_all: false } }], [{ features: {} }], [{ currency: 'USD' }]])(
    'acepta %j sin inventar claves',
    async (body) => {
      expect(JSON.parse(JSON.stringify(await patchSelf(body)))).toEqual(body);
    },
  );

  it.each([
    ['features nulo', null],
    ['features como lista', []],
    ['política nula', { mfa_required_all: null }],
    ['política como texto vacío', { mfa_required_all: '' }],
    ['política como número', { mfa_required_all: 0 }],
    ['facturación, que gestiona la plataforma', { billing: true }],
  ])('rechaza %s', async (_name, features) => {
    await expect(patchSelf({ features })).rejects.toBeInstanceOf(BadRequestException);
  });
});
