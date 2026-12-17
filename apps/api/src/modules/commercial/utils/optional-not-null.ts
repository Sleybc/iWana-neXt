import { ValidateIf } from 'class-validator';

/**
 * Campo opcional que no admite `null`: omitido (`undefined`) se salta la validación, pero `null`
 * llega a los validadores y responde 400. `@IsOptional()` deja pasar `null`, y un `null` en una
 * columna NOT NULL termina en 500 o, en una fecha, en `new Date(null)` = 1970.
 */
export const IsOptionalNotNull = (): PropertyDecorator =>
  ValidateIf((_object, value: unknown) => value !== undefined);
