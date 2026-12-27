import { z } from 'zod';

export const RETENTION_MAX_YEARS = 20;

export const retentionPolicySchema = z
  .object({
    category: z.string().trim().min(1),
    // 0 = categoría sin plazo definido.
    years: z.number().int().nonnegative(),
    startEvent: z.string().trim().min(1),
    legalBasis: z.string().trim().min(1),
    isLegalMinimum: z.boolean(),
  })
  .strict();

export const updateRetentionPolicySchema = z
  .object({
    category: z.string().trim().min(1),
    // Tope técnico de producto (el cálculo de fechas falla con miles de años); no es una cifra legal.
    years: z.number().int().positive().max(RETENTION_MAX_YEARS),
  })
  .strict();

export type RetentionPolicy = z.infer<typeof retentionPolicySchema>;
export type UpdateRetentionPolicy = z.infer<typeof updateRetentionPolicySchema>;
