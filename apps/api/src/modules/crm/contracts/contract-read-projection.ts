import { ServiceUnavailableException } from '@nestjs/common';
import type { EntityManager } from 'typeorm';
import { In } from 'typeorm';
import type { PrivacyMark } from '@iwana/shared';
import {
  hydrateFiscalDocument,
  type FiscalDocumentCrypto,
} from '../../../common/crypto/fiscal-document.util';
import { IPrivacyMarksReadPort } from '../../privacy/ports/privacy-marks-read.port';
import { Subscriber } from '../subscribers/entities/subscriber.entity';
import { maskDocumentNumber } from '../subscribers/subscriber-projection';
import { ContractStatus } from '../enums/contract-status.enum';
import { Contract } from './entities/contract.entity';

export interface ContractReadProjection {
  data: Contract[];
  blockedServed: number;
}

/** Proyección canónica de lectura, compartida por Contracts y la ficha 360°. */
export async function projectContractsForRead(
  manager: EntityManager,
  contracts: Contract[],
  canSeeBlocked: boolean,
  fiscalDocumentCrypto: FiscalDocumentCrypto,
  privacyMarksReadPort?: IPrivacyMarksReadPort,
): Promise<ContractReadProjection> {
  const subscriberIds = [...new Set(contracts.map((contract) => contract.subscriberId))];
  const subscribers = subscriberIds.length
    ? await manager.find(Subscriber, {
        where: { id: In(subscriberIds) },
        select: ['id', 'partyId', 'anonymizedAt'],
      })
    : [];
  const subscriberById = new Map(subscribers.map((subscriber) => [subscriber.id, subscriber]));
  const partyIds = [
    ...new Set(
      subscribers.flatMap((subscriber) =>
        subscriber.anonymizedAt == null && subscriber.partyId ? [subscriber.partyId] : [],
      ),
    ),
  ];

  await hydrateContractFiscalDocuments(
    manager,
    contracts.filter((contract) => subscriberById.get(contract.subscriberId)?.anonymizedAt == null),
    fiscalDocumentCrypto,
  );

  if (partyIds.length > 0 && !privacyMarksReadPort) {
    throw new ServiceUnavailableException({
      code: 'PRIVACY_MARKS_UNAVAILABLE',
      message: 'No se pudo aplicar la protección de privacidad al contrato.',
    });
  }
  // `manager` es el de la transacción del llamante (listado, detalle, ficha 360°):
  // la lectura de marcas no abre una conexión nueva mientras ésta se retiene.
  const marksByParty = partyIds.length
    ? await privacyMarksReadPort!.activeMarks(partyIds, { manager })
    : {};

  let blockedServed = 0;
  const data = contracts.map((contract) => {
    const subscriber = subscriberById.get(contract.subscriberId);
    const anonymizedAt = subscriber?.anonymizedAt ?? null;
    const marks: PrivacyMark[] = subscriber?.partyId
      ? (marksByParty[subscriber.partyId] ?? [])
      : [];
    const blocked = anonymizedAt == null && marks.includes('DATOS_BLOQUEADOS');
    if (blocked && canSeeBlocked) blockedServed += 1;
    const projected = Object.assign(contract, {
      titularAnonymizedAt: anonymizedAt?.toISOString() ?? null,
      // Fase 2, bloque B (CA-2): borrador sin ciclo; la firma lo exige.
      billingCycleMissing:
        contract.status === ContractStatus.DRAFT && contract.billingCycleDay == null,
    });
    if (anonymizedAt != null) {
      Object.assign(projected, {
        quoteId: null,
        statusReasonCode: null,
        statusChangedAt: null,
        alias: 'Anonimizado',
        installationAddress: null,
        installationCity: null,
        installationDepartment: null,
        installationPostalCode: null,
        installationNotes: null,
        customerSegment: null,
        serviceUsage: null,
        installationStratum: null,
        stratumEvidenceMediaId: null,
        vatSnapshot: null,
        installationVatSnapshot: null,
        additionalVatSnapshot: [],
        additionalProductIds: [],
        additionalServiceIds: [],
        paymentMethod: null,
        billingCycle: null,
        fiscalName: null,
        fiscalDocument: null,
        fiscalAddress: null,
        startDate: null,
        endDate: null,
      });
    } else if (blocked && !canSeeBlocked) {
      Object.assign(projected, {
        alias: 'Datos bloqueados',
        installationAddress: null,
        installationCity: null,
        installationDepartment: null,
        installationPostalCode: null,
        installationNotes: null,
        installationStratum: null,
        stratumEvidenceMediaId: null,
        vatSnapshot: null,
        fiscalName: null,
        fiscalDocument: null,
        fiscalAddress: null,
      });
    }
    // F-15: se calcula al final, tras los null de anonimizado o bloqueado.
    projected.hasStratumEvidence = projected.stratumEvidenceMediaId != null;
    return projected;
  });
  return { data, blockedServed };
}

/**
 * Documento fiscal del contrato con la regla de `crm.subscribers.document.read` (S-13).
 * Se enmascara sin mirar el tipo de persona: el contrato no guarda `personType` y el campo
 * suele llevar la cédula del titular, así que ante la duda queda cerrado.
 */
export function maskContractFiscalDocument<T extends { fiscalDocument?: string | null }>(
  contract: T,
  canReadDocument: boolean,
): T {
  if (canReadDocument || !contract.fiscalDocument) return contract;
  return { ...contract, fiscalDocument: maskDocumentNumber(contract.fiscalDocument) };
}

export async function hydrateContractFiscalDocuments(
  manager: EntityManager,
  contracts: Contract[],
  fiscalDocumentCrypto: FiscalDocumentCrypto,
): Promise<void> {
  if (contracts.length === 0 || typeof manager.query !== 'function') return;
  const rows = (await manager.query(
    `SELECT id::text AS id, fiscal_document, fiscal_document_encrypted, fiscal_document_hmac
       FROM contracts WHERE id = ANY($1::uuid[])`,
    [contracts.map((contract) => contract.id)],
  )) as Array<{
    id: string;
    fiscal_document: string | null;
    fiscal_document_encrypted: string | null;
    fiscal_document_hmac: string | null;
  }>;
  const rowById = new Map(rows.map((row) => [row.id, row]));
  for (const contract of contracts) {
    const row = rowById.get(contract.id);
    if (!row) continue;
    hydrateFiscalDocument(
      contract,
      row.fiscal_document_encrypted,
      row.fiscal_document_hmac,
      row.fiscal_document,
      fiscalDocumentCrypto,
    );
  }
}
