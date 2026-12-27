import { z } from 'zod';
import { TicketPriority, TicketType } from '../../enums/assurance';

/** Tiempos de atención (MOD00 §14.2). Los minutos son corridos; el tope es un año. */
export const SLA_POLICY_MAX_MINUTES = 525_600;

/** La PQR tiene plazo legal y nunca toma estas reglas. */
export const SLA_POLICY_TICKET_TYPES = Object.values(TicketType).filter(
  (type) => type !== TicketType.PQR,
);

export const SLA_POLICY_ERROR_CODES = {
  CHANGED: 'SLA_POLICY_CHANGED',
  SCOPE_TAKEN: 'SLA_POLICY_SCOPE_TAKEN',
  SCOPE_NOT_ALLOWED: 'SLA_POLICY_SCOPE_NOT_ALLOWED',
  RESOLUTION_BEFORE_RESPONSE: 'SLA_POLICY_RESOLUTION_BEFORE_RESPONSE',
} as const;

export const SLA_POLICY_RESOLUTION_BEFORE_RESPONSE_MESSAGE =
  'La solución no puede ser menor que la primera respuesta.';

const minutes = z
  .number()
  .int('Escribe un número entero de minutos.')
  .min(1, 'Escribe un número mayor que cero.')
  .max(SLA_POLICY_MAX_MINUTES, 'El plazo no puede pasar de un año (8.760 horas).');

/** `null` u omitido en tipo o prioridad = «cualquiera». */
export const CreateSlaPolicySchema = z
  .object({
    /** Opcional: si falta, el servidor lo deriva del tipo y la prioridad. */
    name: z.string().trim().min(1).max(100).optional(),
    appliesToType: z
      .nativeEnum(TicketType)
      .refine((type) => type !== TicketType.PQR, 'Las reglas no aplican a las PQR.')
      .nullable()
      .optional(),
    appliesToPriority: z.nativeEnum(TicketPriority).nullable().optional(),
    firstResponseMinutes: minutes,
    resolutionMinutes: minutes,
    isActive: z.boolean().optional().default(true),
  })
  .strict()
  .refine((value) => value.resolutionMinutes >= value.firstResponseMinutes, {
    message: SLA_POLICY_RESOLUTION_BEFORE_RESPONSE_MESSAGE,
    path: ['resolutionMinutes'],
  });
export type CreateSlaPolicyInput = z.input<typeof CreateSlaPolicySchema>;

/** Tipo y prioridad no se editan: se desactiva la regla y se crea otra. */
export const UpdateSlaPolicySchema = z
  .object({
    expectedUpdatedAt: z.string().datetime({ offset: true }),
    firstResponseMinutes: minutes.optional(),
    resolutionMinutes: minutes.optional(),
    isActive: z.boolean().optional(),
  })
  .strict()
  .refine(
    (value) =>
      value.firstResponseMinutes !== undefined ||
      value.resolutionMinutes !== undefined ||
      value.isActive !== undefined,
    'Envía al menos un cambio.',
  );
export type UpdateSlaPolicyInput = z.input<typeof UpdateSlaPolicySchema>;

export interface SlaPolicy {
  id: string;
  tenantId: string;
  name: string;
  appliesToType: TicketType | null;
  appliesToPriority: TicketPriority | null;
  firstResponseMinutes: number;
  resolutionMinutes: number;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}
