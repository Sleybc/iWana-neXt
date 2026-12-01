import { BadRequestException } from '@nestjs/common';
import { z } from 'zod';
import { ZodBodyValidationPipe } from '../../modules/crm/pipes/zod-body-validation.pipe';
import { ZodValidationPipe } from './zod-validation.pipe';

const schema = z.object({ items: z.array(z.object({ n: z.number() })) });
const invalid = { items: Array.from({ length: 500 }, () => ({ n: 'x' })) };

function details(run: () => unknown): { fieldErrors: Record<string, string[]> } {
  try {
    run();
  } catch (error) {
    const body = (error as BadRequestException).getResponse() as {
      details: { fieldErrors: Record<string, string[]> };
    };
    return body.details;
  }
  throw new Error('no lanzó');
}

describe.each([
  ['ZodValidationPipe', () => new ZodValidationPipe(schema)],
  ['ZodBodyValidationPipe', () => new ZodBodyValidationPipe(schema)],
])('%s', (_name, build) => {
  it('limita los issues de la respuesta 400 a 50 conservando la forma', () => {
    const result = details(() => build().transform(invalid));
    expect(Object.keys(result)).toEqual(expect.arrayContaining(['formErrors', 'fieldErrors']));
    expect(result.fieldErrors['items']).toHaveLength(50);
  });

  it('deja pasar un cuerpo válido', () => {
    expect(build().transform({ items: [{ n: 1 }] })).toEqual({ items: [{ n: 1 }] });
  });
});
