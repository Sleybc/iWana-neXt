import type { EntityManager } from 'typeorm';
import type { TitularDocument, UnlinkedSubscriber } from '../../ports/personal-data-erasure.port';

export interface ProspectDiscardRow {
  expedienteId: string;
  /** Instante del descarte solo si el estado es DESCARTADO; nunca se inventa. */
  discardedAt: string | null;
  hasContract: boolean;
  /** Algún suscriptor lo enlaza, con contrato o sin él. */
  hasSubscriber: boolean;
}

export abstract class IContractStandingReadPort {
  /**
   * Suma los suscriptores sin ficha que se prueba que son de quien tiene ese documento. `unlinked`
   * son los que ya se buscaron, con ficha o sin ella: leerlos otra vez por persona es costoso.
   */
  abstract standing(
    partyId: string | null,
    ctx: {
      manager: EntityManager;
      document: TitularDocument | null;
      unlinked?: UnlinkedSubscriber[];
    },
  ): Promise<{
    subscriberIds: string[];
    contractIds: string[];
    expedienteIds: string[];
    openContractIds: string[];
    lastTerminatedAt: string | null;
    /**
     * Reloj contractual sin conciliar (H-EXP B2-R3 P1, D-EXP-1, B-2):
     * algún contrato terminal carece de `terminated_at` válido (basta uno:
     * `terminalWithClock < terminalCount`). Obligatorio: todo puerto lo
     * informa siempre y ningún camino lo interpreta como plazo cero.
     */
    unreconciledContractClock: boolean;
  }>;

  /**
   * ¿Los expedientes candidatos son del titular y no falta ninguno? Falso si alguno está enlazado
   * al suscriptor de otra ficha (o sin ficha), o si un suscriptor del titular enlaza un expediente
   * sin anonimizar que no es candidato. Con `partyId` null, cualquier suscriptor enlazado es ajeno.
   * `additionalPartyIds` son otras fichas del mismo titular.
   */
  abstract isErasureScopeReconciled(
    partyId: string | null,
    expedienteIds: string[],
    ctx: { manager: EntityManager; additionalPartyIds?: readonly string[] },
  ): Promise<boolean>;

  /**
   * Descarte verificable del prospecto (H-EXP, D-EXP-1). Obligatorio: un puerto
   * sin este método no compila, así ningún camino omite la prueba del descarte.
   */
  abstract findProspectDiscard(
    expedienteIds: string[],
    ctx: { manager: EntityManager },
  ): Promise<ProspectDiscardRow[]>;

  /**
   * Barrido de prospectos descartados (H-EXP B2-R3 B1). El motor enumera y
   * revalida prospectos solo por este puerto, nunca con SQL directo a
   * `expediente_records` (boundary CRM). Obligatorio, por la misma razón.
   */
  abstract listProspectDiscard(ctx: { manager: EntityManager }): Promise<ProspectDiscardRow[]>;
}
