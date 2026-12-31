import { ConflictException } from '@nestjs/common';
import { Injectable } from '@nestjs/common';
import { EntityManager } from 'typeorm';
import {
  PartyType,
  DocumentTypeParty,
  PartyContactType,
  PartyRoleType,
  PartyStatus,
} from '@iwana/shared';

export interface EnsurePartyInput {
  partyType: PartyType;
  documentType: DocumentTypeParty;
  documentNumber: string;
  displayName: string;
  legalName?: string | null;
  contacts?: Array<{
    type: PartyContactType;
    value: string;
    isPrimary?: boolean;
    metadata?: Record<string, unknown> | null;
  }>;
  address?: string | null;
  latitude?: number | null;
  longitude?: number | null;
  city?: string | null;
  department?: string | null;
}

export interface PartyWriteContext {
  manager: EntityManager;
  actorUserId?: string;
}

/**
 * El documento pertenece a un tercero con datos bloqueados: no se le agrega ni reactiva un rol.
 * El mensaje no dice nada de la persona. Los llamantes HTTP la dejan subir como 409.
 */
export class PartyDataBlockedException extends ConflictException {
  constructor() {
    super({
      code: 'PRIVACY_DATA_BLOCKED',
      message: 'Los datos de esta persona o empresa están bloqueados. No es posible registrarla.',
    });
  }
}

/**
 * Contacto de la identidad leido dentro de la MISMA transaccion que asegura el Party.
 * Permite componer el resumen de identidad sin abrir una conexion nueva (que no veria
 * datos aun no confirmados). Ref: ADR-052 §D3, remediacion A1.
 */
export interface PartyIdentityContactSnapshot {
  type: PartyContactType;
  value: string;
  isPrimary: boolean;
  metadata?: Record<string, unknown> | null;
}

/**
 * Snapshot de identidad del Party asegurado, leido dentro del EntityManager transaccional
 * del llamante. Los modulos consumidores lo mapean a su propio resumen sin tocar tablas `party*`.
 */
export interface PartyIdentitySnapshot {
  partyId: string;
  displayName: string;
  legalName: string | null;
  partyType: PartyType;
  documentType: DocumentTypeParty;
  status: PartyStatus;
  contacts: PartyIdentityContactSnapshot[];
}

export interface EnsurePartyResult {
  partyId: string;
  partyRoleId: string;
  partyCreated: boolean;
  roleAdded: boolean;
  /** Identidad leida en la transaccion del alta — evita el defecto A1 (`party` null). */
  identity: PartyIdentitySnapshot;
}

/** Puerto de comando de Parties — dual de IPartyReadPort. Ref: ADR-052 §D2 */
@Injectable()
export abstract class IPartyWritePort {
  abstract ensurePartyWithRole(
    input: EnsurePartyInput,
    role: PartyRoleType,
    ctx: PartyWriteContext,
  ): Promise<EnsurePartyResult>;

  /**
   * Agrega contactos no principales a un party existente si su valor (por HMAC) no está ya
   * (importación que complementa un titular, spec 2026-11-15 §2.4). Devuelve los ids creados.
   */
  abstract addContactsIfAbsent(
    partyId: string,
    contacts: Array<{
      type: PartyContactType;
      value: string;
      metadata?: Record<string, unknown> | null;
    }>,
    ctx: PartyWriteContext,
  ): Promise<string[]>;

  /** Retira contactos por id de un party (reversión de ese complemento). Devuelve cuántos. */
  abstract removeContacts(
    partyId: string,
    contactIds: string[],
    ctx: PartyWriteContext,
  ): Promise<number>;

  /** De esos contactos, cuántos se editaron después de crearse. Bloquea la fila del tercero. */
  abstract countEditedContacts(
    partyId: string,
    contactIds: string[],
    ctx: PartyWriteContext,
  ): Promise<number>;

  /** Bloquea (FOR UPDATE, orden por id) las fichas hasta el fin de la transacción. */
  abstract lockParties(partyIds: string[], ctx: Pick<PartyWriteContext, 'manager'>): Promise<void>;

  /**
   * Retira los party que creó una importación (ADR-110 D7) si quedaron huérfanos: sin rol
   * distinto de `onlyRole` y sin ninguna FK que los referencie (cada borrado va en su propio
   * savepoint; un 23503 o 23001 deja ese party intacto). Devuelve los ids retirados.
   */
  abstract removeOrphanImportedParties(
    partyIds: string[],
    onlyRole: PartyRoleType,
    ctx: PartyWriteContext,
  ): Promise<string[]>;
}
