import type { EntityManager } from 'typeorm';

export const NON_REALIZATION_CAUSE_READ_PORT = Symbol('NON_REALIZATION_CAUSE_READ_PORT');

/** Lectura de MOD09 usada por el cierre «No ejecutada» de MOD11 (ADR-099 D2). */
export interface NonRealizationCauseReadPort {
  /** `null` si la causa no existe, está inactiva o eliminada, o es de otra empresa. */
  findActiveWithManager(
    manager: EntityManager,
    tenantId: string,
    causeId: string,
  ): Promise<{ requiresEvidence: boolean } | null>;
}
