import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { createGlobalValidationPipe } from '../../../../common/pipes/global-validation.pipe';
import { CreateContractDto } from './create-contract.dto';
import { CreateContractFromExpedienteDto } from './create-contract-from-expediente.dto';
import { UpdateContractDto } from './update-contract.dto';
import { CONTRACT_PLAN_ID_MAX_LENGTH } from '../utils/contract-plan-id.util';

/** Pasa por plainToInstance, como el ValidationPipe, para que el recorte de planId se aplique. */
function buildCreateDto(planId: unknown): CreateContractDto {
  return plainToInstance(CreateContractDto, {
    subscriberId: '00000000-0000-4000-8000-000000000001',
    planId,
    expectedMonthlyPrice: 80000,
  });
}

function planIdErrors(errors: Awaited<ReturnType<typeof validate>>) {
  return errors.filter((error) => error.property === 'planId');
}

describe('CreateContractDto', () => {
  it('rechaza planId vacío, igual que la ruta desde expediente rechaza un plan ausente', async () => {
    const errors = await validate(buildCreateDto(''));

    expect(planIdErrors(errors)[0]?.constraints).toHaveProperty('minLength');
  });

  it('rechaza un planId formado solo por espacios, porque tras recortarlo queda vacío', async () => {
    const errors = await validate(buildCreateDto('   '));

    expect(planIdErrors(errors)[0]?.constraints).toHaveProperty('minLength');
  });

  it('recorta los espacios alrededor del planId antes de validarlo', async () => {
    const dto = buildCreateDto('  plan-fibra-300  ');

    expect(dto.planId).toBe('plan-fibra-300');
    expect(planIdErrors(await validate(dto))).toEqual([]);
  });

  it('no intenta recortar un planId que no es texto y lo rechaza por tipo', async () => {
    const errors = await validate(buildCreateDto(123));

    expect(planIdErrors(errors)[0]?.constraints).toHaveProperty('isString');
  });

  it('rechaza un planId de más de 120 caracteres', async () => {
    const errors = await validate(buildCreateDto('p'.repeat(CONTRACT_PLAN_ID_MAX_LENGTH + 1)));

    expect(planIdErrors(errors)[0]?.constraints).toHaveProperty('maxLength');
  });

  it('acepta un planId de exactamente 120 caracteres', async () => {
    const errors = await validate(buildCreateDto('p'.repeat(CONTRACT_PLAN_ID_MAX_LENGTH)));

    expect(planIdErrors(errors)).toEqual([]);
  });

  it.each([undefined, -1, '80000x', Number.NaN, Number.POSITIVE_INFINITY])(
    'rechaza un expectedMonthlyPrice inválido: %p',
    async (value) => {
      const dto = buildCreateDto('plan-fibra-300');
      (dto as unknown as Record<string, unknown>).expectedMonthlyPrice = value;

      const errors = await validate(dto);

      expect(errors.some((error) => error.property === 'expectedMonthlyPrice')).toBe(true);
    },
  );

  it('acepta un expectedMonthlyPrice de 0 (plan de cortesía)', async () => {
    const dto = buildCreateDto('plan-fibra-300');
    dto.expectedMonthlyPrice = 0;

    expect(await validate(dto)).toEqual([]);
  });

  it('responde 400 si el cliente envía un segmento (siempre es el del titular)', async () => {
    await expect(
      createGlobalValidationPipe().transform(
        {
          subscriberId: '00000000-0000-4000-8000-000000000001',
          planId: 'plan-fibra-300',
          expectedMonthlyPrice: 80000,
          customerSegment: 'PYME',
        },
        { type: 'body', metatype: CreateContractDto },
      ),
    ).rejects.toMatchObject({ status: 400 });
  });

  it('responde 400 si el cliente envía la copia del plan (la arma el servidor)', async () => {
    const pipe = createGlobalValidationPipe();

    await expect(
      pipe.transform(
        {
          subscriberId: '00000000-0000-4000-8000-000000000001',
          planId: 'plan-fibra-300',
          expectedMonthlyPrice: 80000,
          planSnapshotJson: { monthlyPrice: 1 },
        },
        { type: 'body', metatype: CreateContractDto },
      ),
    ).rejects.toMatchObject({ status: 400 });
  });

  it('responde 400 en el PATCH si el cliente envía la copia del plan', async () => {
    await expect(
      createGlobalValidationPipe().transform(
        { planSnapshotJson: { monthlyPrice: 1 } },
        { type: 'body', metatype: UpdateContractDto },
      ),
    ).rejects.toMatchObject({ status: 400 });
  });

  it.each([
    ['PATCH', UpdateContractDto],
    ['alta desde expediente', CreateContractFromExpedienteDto],
  ])('responde 400 en %s si el cliente envía un segmento', async (_name, metatype) => {
    await expect(
      createGlobalValidationPipe().transform(
        { customerSegment: 'PYME' },
        { type: 'body', metatype },
      ),
    ).rejects.toMatchObject({ status: 400 });
  });

  it('con la config global, un expectedMonthlyPrice numérico en texto se convierte a número', async () => {
    const dto = await createGlobalValidationPipe().transform(
      {
        subscriberId: '00000000-0000-4000-8000-000000000001',
        planId: 'plan-fibra-300',
        expectedMonthlyPrice: '80000', // solo confirma: se compara con la tarifa vigente, no fija precio
      },
      { type: 'body', metatype: CreateContractDto },
    );

    expect(dto.expectedMonthlyPrice).toBe(80000);
  });
});
