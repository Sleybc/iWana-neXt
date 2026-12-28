import { BadRequestException, ConflictException } from '@nestjs/common';
import { SECTION_CHANGED, SECTION_CHANGED_MESSAGE } from '@iwana/shared';

/**
 * Edición simultánea por campo (spec 2026-12-26 §15): se compara el contenido de los campos
 * enviados con la fila bloqueada, no `updatedAt`. Los mensajes nombran campos,
 * nunca valores.
 */
type SectionBody<K extends string> = Partial<Record<K, unknown>> & {
  expected?: Partial<Record<K, string | boolean | null | undefined>> | undefined;
};

const UPPERCASE_FIELDS = new Set(['countryCode', 'currency', 'country']);

/** Ausente, `null` y vacío son lo mismo; recorte y mayúsculas como los aplica el DTO. */
function canonical(field: string, value: unknown): unknown {
  if (typeof value !== 'string') return value ?? null;
  const trimmed = value.trim();
  if (trimmed === '') return null;
  return UPPERCASE_FIELDS.has(field) ? trimmed.toUpperCase() : trimmed;
}

/**
 * 400 si algún campo enviado llega sin su valor cargado. La exige la ruta HTTP: las escrituras
 * internas (sincronizar el contacto al cambiar el correo del administrador) no la llevan.
 */
export function requireSectionPrecondition<K extends string>(
  fields: readonly K[],
  dto: SectionBody<K>,
): void {
  const missing = fields.filter(
    (field) => dto[field] !== undefined && dto.expected?.[field] === undefined,
  );
  if (missing.length > 0) {
    throw new BadRequestException(
      `Falta en «expected» el valor cargado de: ${missing.join(', ')}.`,
    );
  }
}

/** 409 si la fila vigente (ya bloqueada) no muestra lo que el cliente tenía cargado. */
export function assertSectionUnchanged<K extends string>(
  fields: readonly K[],
  dto: SectionBody<K>,
  current: Partial<Record<K, unknown>>,
): void {
  const { expected } = dto;
  if (!expected) return;
  const changed = fields.some(
    (field) =>
      dto[field] !== undefined &&
      canonical(field, current[field]) !== canonical(field, expected[field]),
  );
  if (changed) {
    throw new ConflictException({ code: SECTION_CHANGED, message: SECTION_CHANGED_MESSAGE });
  }
}
