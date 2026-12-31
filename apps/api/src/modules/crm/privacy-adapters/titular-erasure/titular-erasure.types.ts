import type { ErasureCategory } from '@iwana/shared';
import type { QueryRunner } from 'typeorm';
import type { ErasureKeys } from './titular-erasure-sql';

export interface TitularErasureScope {
  partyId: string | null;
  /** Otras fichas del mismo titular. */
  additionalPartyIds?: string[];
  subscriberIds: string[];
  expedienteIds: string[];
  userIds: string[];
  /** Contexto interno requerido para la marca inmutable de anonimización. */
  requestId?: string;
  requesterDocumentHmac?: string | null;
  tenantSchema?: string;
  /** Claves ya cargadas por el CLI; la API las carga desde ConfigService. */
  cryptoKeys?: ErasureKeys;
  /**
   * Lo que un participante publica para los siguientes: identificadores internos y, además, el
   * `external_id` y el HMAC del documento del titular, que son datos personales. No registrarlos.
   */
  relatedIds?: {
    contractIds?: string[];
    /** CRM los publica antes de anularlos; los usa migration para reconocer al titular. */
    subscriberExternalIds?: string[];
    titularDocumentHmacs?: string[];
    ticketIds?: string[];
    ticketWorkOrderIds?: string[];
    visitRequestIds?: string[];
    scheduleEventIds?: string[];
    workOrderIds?: string[];
    executionOrderIds?: string[];
    operationalTaskIds?: string[];
    privacyEvidenceMediaIds?: string[];
    stratumEvidenceMediaIds?: string[];
    executionEvidenceMediaIds?: string[];
    /** Archivos de los adjuntos de tickets del titular (Soporte los publica; Media los retira). */
    ticketAttachmentMediaIds?: string[];
    taskOriginRefIds?: string[];
  };
}

/** Todas las fichas del alcance. */
export function erasurePartyIds(
  scope: Pick<TitularErasureScope, 'partyId' | 'additionalPartyIds'>,
): string[] {
  return [...(scope.partyId ? [scope.partyId] : []), ...(scope.additionalPartyIds ?? [])];
}

export interface TitularErasureTableResult {
  table: string;
  category: ErasureCategory;
  selected: number;
  changed: number;
  residual: number;
  /** Archivos que quedaron sin fila: se borran con `removeFiles` al final de la transacción. */
  fileKeys?: string[];
}

export interface TitularErasureParticipant {
  resolveScope?(scope: TitularErasureScope, qr: QueryRunner): Promise<void>;
  plan(scope: TitularErasureScope, qr: QueryRunner): Promise<TitularErasureTableResult[]>;
  apply(
    scope: TitularErasureScope,
    qr: QueryRunner,
    mode: 'dry-run' | 'apply',
  ): Promise<TitularErasureTableResult[]>;
}
