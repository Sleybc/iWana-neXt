import { ForbiddenException } from '@nestjs/common';
import { z } from 'zod';
import { ACCESS_CONTROL_ERROR_CODES, DocumentType } from '@iwana/shared';
import { ZodValidationPipe } from '../../../common/pipes/zod-validation.pipe';
import { USER_FIELD_MAX, USER_PHONE_E164_PATTERN } from './user-field-constraints';

/**
 * Lista cerrada de `PATCH /users/:id/profile` (ADR-120 D-2): datos de la persona, nunca de
 * gobierno. `undefined` = no tocar, `null` = borrar.
 */
export const USER_PROFILE_DATA_FIELDS = [
  'firstName',
  'lastName',
  'phone',
  'jobTitle',
  'documentType',
  'documentNumber',
  'avatarUrl',
] as const;

const text = (max: number) => z.string().max(max).nullable().optional();

export const userProfileDataSchema = z
  .object({
    firstName: text(USER_FIELD_MAX.firstName),
    lastName: text(USER_FIELD_MAX.lastName),
    phone: z
      .string()
      .max(USER_FIELD_MAX.phone)
      .regex(USER_PHONE_E164_PATTERN, 'phone debe estar en formato E.164 (ej: +573001234567).')
      .nullable()
      .optional(),
    jobTitle: text(USER_FIELD_MAX.jobTitle),
    documentType: z.nativeEnum(DocumentType).nullable().optional(),
    documentNumber: text(USER_FIELD_MAX.documentNumber),
    avatarUrl: z
      .string()
      .max(USER_FIELD_MAX.avatarUrl)
      .url('avatarUrl debe ser una URL válida.')
      // SEC7-02: solo http(s); `javascript:`, `data:` y `ftp:` pasaban `.url()`.
      .refine((value) => /^https?:\/\//iu.test(value), 'avatarUrl debe usar http o https.')
      .nullable()
      .optional(),
  })
  .strict();

export type UserProfileData = z.infer<typeof userProfileDataSchema>;

const ALLOWED = new Set<string>(USER_PROFILE_DATA_FIELDS);

/**
 * SR7-02: cualquier clave fuera de la lista cerrada, incluso en `null`, es un intento de tocar el
 * gobierno de la cuenta: 403 sin escribir. La presencia de la clave decide, no su valor. Va antes
 * de validar los valores para que un cuerpo mixto no se confunda con un error de formato (400).
 */
export function parseUserProfileDataBody(body: unknown): UserProfileData {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) {
    return new ZodValidationPipe(userProfileDataSchema).transform(body);
  }
  if (Object.keys(body).some((key) => !ALLOWED.has(key))) {
    throw new ForbiddenException({
      code: ACCESS_CONTROL_ERROR_CODES.USER_GOVERNANCE_FIELD_FORBIDDEN,
      message: 'Este cambio solo admite datos de la persona, no categoría, estado ni seguridad.',
    });
  }
  return new ZodValidationPipe(userProfileDataSchema).transform(body);
}
