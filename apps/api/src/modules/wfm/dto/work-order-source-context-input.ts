import { WorkOrderSourceContext } from '@iwana/shared';
import { z } from 'zod';

/**
 * Orígenes que un cliente HTTP puede declarar al crear. `MIGRATION` solo lo escribe la
 * importación (migración 222) y se rechaza en toda entrada de escritura.
 */
export const CLIENT_WORK_ORDER_SOURCE_CONTEXTS: readonly WorkOrderSourceContext[] = Object.values(
  WorkOrderSourceContext,
).filter((value) => value !== WorkOrderSourceContext.MIGRATION);

/** Zod: `nativeEnum(WorkOrderSourceContext)` sin `MIGRATION`. */
export const clientWorkOrderSourceContextSchema = z
  .nativeEnum(WorkOrderSourceContext)
  .refine((value): boolean => value !== WorkOrderSourceContext.MIGRATION, {
    message: 'El origen MIGRATION solo lo declara la importación.',
    params: { code: 'ORIGIN_RESERVED_FOR_IMPORT' },
  });
