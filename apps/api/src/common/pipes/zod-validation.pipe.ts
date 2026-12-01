import { BadRequestException, Injectable, PipeTransform } from '@nestjs/common';
import { ZodError, type ZodType, type ZodTypeDef } from 'zod';

/**
 * Pipe genérico para validación Zod en boundaries HTTP.
 * Mapea ZodError a BadRequestException con mensaje y detalles.
 *
 * El parámetro acepta `ZodType<T, ZodTypeDef, unknown>` (entrada libre) y no
 * `ZodSchema<T>` (entrada = salida): los esquemas afirmados contra contratos
 * congelados con transformaciones (p. ej. MOD12 Fase 30, adjudicaciones —
 * cantidad número|cadena → cadena decimal) tienen Input ≠ Output y ese era el
 * único obstáculo para usarlos directamente en el boundary.
 */
@Injectable()
export class ZodValidationPipe<T> implements PipeTransform<unknown, T> {
  constructor(private readonly schema: ZodType<T, ZodTypeDef, unknown>) {}

  transform(value: unknown): T {
    const result = this.schema.safeParse(value);
    if (!result.success) {
      throw new BadRequestException({
        code: 'VALIDATION_ERROR',
        message: 'Los datos enviados no cumplen con las reglas de validación.',
        // Tope de issues: sin él, un cuerpo con miles de elementos inválidos amplifica la respuesta.
        details: new ZodError(result.error.issues.slice(0, 50)).flatten(),
      });
    }

    return result.data;
  }
}
