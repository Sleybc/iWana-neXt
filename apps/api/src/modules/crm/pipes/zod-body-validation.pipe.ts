import { BadRequestException, Injectable, PipeTransform } from '@nestjs/common';
import { ZodError, type ZodSchema } from 'zod';

@Injectable()
export class ZodBodyValidationPipe<T> implements PipeTransform<unknown, T> {
  constructor(private readonly schema: ZodSchema<T>) {}

  transform(value: unknown): T {
    const result = this.schema.safeParse(value);
    if (!result.success) {
      throw new BadRequestException({
        code: 'VALIDATION_ERROR',
        message: 'Payload invalido para el boundary externo de CRM.',
        // Tope de issues: sin él, un cuerpo con miles de elementos inválidos amplifica la respuesta.
        details: new ZodError(result.error.issues.slice(0, 50)).flatten(),
      });
    }

    return result.data;
  }
}
