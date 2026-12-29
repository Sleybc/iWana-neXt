import { Injectable } from '@nestjs/common';
import type { EntityManager } from 'typeorm';
import {
  DocumentTypeParty,
  PartyContactType,
  PartyRoleType,
  PartyStatus,
  PartyType,
} from '@iwana/shared';
import { IPartyReadPort } from '../../parties/ports/party-read.port';
import { PartyIdentitySnapshot } from '../../parties/ports/party-write.port';

export interface SupplierPartySummary {
  partyRefId: string;
  displayName: string;
  /** Persona natural u organización. El adaptador siempre lo informa; B-19 lo usa para proyectar. */
  partyType?: PartyType;
  primaryContact: string | null;
  phone: string | null;
  email: string | null;
  city: string | null;
  status: PartyStatus;
  /** Datos bloqueados: `displayName` es el texto fijo y el resto de la identidad llega vacío. */
  privacyRestricted: boolean;
}

export interface SupplierPartyListItem {
  partyRefId: string;
  displayName: string;
  status: PartyStatus;
  privacyRestricted: boolean;
}

export const SUPPLIER_RESTRICTED_DISPLAY_NAME = 'Datos bloqueados';

/** Coincidencia de identidad por documento — habilita la reutilizacion real en el alta (A2). */
export interface SupplierIdentityMatch {
  partyRefId: string;
  partyType: PartyType;
  documentType: DocumentTypeParty;
  displayName: string;
  legalName: string | null;
  summary: SupplierPartySummary;
}

/** Contacto minimo para componer un resumen — comun a lectura por id y a la identidad transaccional. */
interface SummaryContactInput {
  type: PartyContactType;
  value: string;
  isPrimary: boolean;
  metadata?: Record<string, unknown> | null;
}

export const SUPPLIER_WITHOUT_ACTIVE_ROLE_MESSAGE =
  'El proveedor no existe o no tiene rol de proveedor activo.';

/** Lo único que sale de un proveedor con datos bloqueados. */
export function restrictedSupplierSummary(
  partyRefId: string,
  partyType: PartyType | undefined,
  status: PartyStatus,
): SupplierPartySummary {
  return {
    partyRefId,
    displayName: SUPPLIER_RESTRICTED_DISPLAY_NAME,
    ...(partyType ? { partyType } : {}),
    primaryContact: null,
    phone: null,
    email: null,
    city: null,
    status,
    privacyRestricted: true,
  };
}

@Injectable()
export abstract class SupplierPartyPort {
  abstract getSupplierSummary(partyRefId: string): Promise<SupplierPartySummary | null>;
  /** Carga resúmenes de múltiples proveedores en dos queries (batch), eliminando el N+1 del listado. */
  abstract getSupplierSummariesBatch(
    partyRefIds: string[],
  ): Promise<Map<string, SupplierPartySummary>>;
  /**
   * Resuelve, en una sola consulta, qué referencias corresponden a terceros existentes con rol
   * SUPPLIER activo en MOD08. Guarda de invitación: un `partyRefId` arbitrario no puede convertirse
   * en proveedor invitado solo por ser un UUID bien formado.
   */
  abstract filterActiveSupplierRefs(partyRefIds: string[]): Promise<Set<string>>;
  abstract searchSuppliers(
    query?: string,
    page?: number,
  ): Promise<{ data: SupplierPartyListItem[]; total: number; page: number; limit: number }>;
  /** Todas las referencias de proveedores activos cuyo nombre contiene el texto, sin paginar. */
  abstract searchSupplierRefs(query: string): Promise<string[]>;
  /** De las referencias dadas, las de terceros suprimidos o bloqueados. */
  abstract filterProtectedRefs(
    partyRefIds: string[],
    ctx: { manager: EntityManager },
  ): Promise<Set<string>>;

  /**
   * De las referencias dadas, las de terceros con datos bloqueados. Con `ctx` lee la marca en la
   * transacción del llamante.
   */
  abstract filterPrivacyRestrictedRefs(
    partyRefIds: string[],
    ctx?: { manager: EntityManager },
  ): Promise<Set<string>>;
  /** Si el tercero tiene o tuvo rol de proveedor, en cualquier estado. */
  abstract hasSupplierRole(partyRefId: string): Promise<boolean>;
  /**
   * Compone el resumen a partir de la identidad leida dentro de la transaccion del alta,
   * sin abrir una conexion nueva (evita el defecto A1: `party` null en el response de create).
   */
  abstract summaryFromIdentity(identity: PartyIdentitySnapshot): SupplierPartySummary;
  /**
   * Busca un tercero por (tipo, numero) de documento para reutilizar su identidad (A2).
   * Uno bloqueado responde como si no existiera.
   */
  abstract findIdentityByDocument(
    documentType: DocumentTypeParty,
    documentNumber: string,
  ): Promise<SupplierIdentityMatch | null>;
}

@Injectable()
export class SupplierPartyPortAdapter extends SupplierPartyPort {
  private static readonly SEARCH_LIMIT = 20;

  constructor(private readonly partyReadPort: IPartyReadPort) {
    super();
  }

  async getSupplierSummary(partyRefId: string): Promise<SupplierPartySummary | null> {
    const party = await this.partyReadPort.getById(partyRefId);
    if (!party) {
      return null;
    }

    if ((await this.partyReadPort.listPrivacyRestrictedIds([party.id])).has(party.id)) {
      return restrictedSupplierSummary(party.id, party.partyType, party.status);
    }

    const contacts = await this.partyReadPort.listContacts(partyRefId);
    return this.composeSummary(
      party.id,
      party.displayName,
      party.partyType,
      party.status,
      contacts,
      party.city,
    );
  }

  async getSupplierSummariesBatch(
    partyRefIds: string[],
  ): Promise<Map<string, SupplierPartySummary>> {
    if (partyRefIds.length === 0) return new Map();
    const [parties, contactsMap, restricted] = await Promise.all([
      this.partyReadPort.getByIds(partyRefIds),
      this.partyReadPort.listContactsForIds(partyRefIds),
      this.partyReadPort.listPrivacyRestrictedIds(partyRefIds),
    ]);
    const result = new Map<string, SupplierPartySummary>();
    for (const party of parties) {
      if (restricted.has(party.id)) {
        result.set(party.id, restrictedSupplierSummary(party.id, party.partyType, party.status));
        continue;
      }
      const contacts = contactsMap.get(party.id) ?? [];
      result.set(
        party.id,
        this.composeSummary(
          party.id,
          party.displayName,
          party.partyType,
          party.status,
          contacts,
          party.city,
        ),
      );
    }
    return result;
  }

  async filterActiveSupplierRefs(partyRefIds: string[]): Promise<Set<string>> {
    if (partyRefIds.length === 0) return new Set();
    const resolved = await this.partyReadPort.filterPartyIdsByActiveRole(
      PartyRoleType.SUPPLIER,
      partyRefIds,
    );
    return new Set(resolved);
  }

  async filterProtectedRefs(
    partyRefIds: string[],
    ctx: { manager: EntityManager },
  ): Promise<Set<string>> {
    return this.partyReadPort.listProtectedIds(partyRefIds, ctx);
  }

  async filterPrivacyRestrictedRefs(
    partyRefIds: string[],
    ctx?: { manager: EntityManager },
  ): Promise<Set<string>> {
    return this.partyReadPort.listPrivacyRestrictedIds(partyRefIds, ctx);
  }

  async searchSupplierRefs(query: string): Promise<string[]> {
    return this.partyReadPort.searchIdsByRole(PartyRoleType.SUPPLIER, query);
  }

  async hasSupplierRole(partyRefId: string): Promise<boolean> {
    const roles = await this.partyReadPort.listRoles(partyRefId);
    return roles.some(({ role }) => role === PartyRoleType.SUPPLIER);
  }

  summaryFromIdentity(identity: PartyIdentitySnapshot): SupplierPartySummary {
    return this.composeSummary(
      identity.partyId,
      identity.displayName,
      identity.partyType,
      identity.status,
      identity.contacts,
    );
  }

  async findIdentityByDocument(
    documentType: DocumentTypeParty,
    documentNumber: string,
  ): Promise<SupplierIdentityMatch | null> {
    const party = await this.partyReadPort.findByDocument(documentType, documentNumber);
    if (!party) {
      return null;
    }
    if ((await this.partyReadPort.listPrivacyRestrictedIds([party.id])).has(party.id)) {
      return null;
    }

    const contacts = await this.partyReadPort.listContacts(party.id);
    const summary = this.composeSummary(
      party.id,
      party.displayName,
      party.partyType,
      party.status,
      contacts,
      party.city,
    );

    return {
      partyRefId: party.id,
      partyType: party.partyType,
      documentType: party.documentType,
      displayName: party.displayName,
      legalName: party.legalName,
      summary,
    };
  }

  private composeSummary(
    partyRefId: string,
    displayName: string,
    partyType: PartyType,
    status: PartyStatus,
    contacts: SummaryContactInput[],
    partyCity: string | null = null,
  ): SupplierPartySummary {
    const primaryEmail = this.pickContact(contacts, PartyContactType.EMAIL);
    const primaryPhone = this.pickContact(contacts, PartyContactType.PHONE);
    const primaryAddress = this.pickContact(contacts, PartyContactType.ADDRESS);
    const primaryContact = primaryEmail?.value ?? primaryPhone?.value ?? null;
    // Un titular protegido llega sin contactos: su ciudad tampoco sale.
    const city = this.extractCity(primaryAddress) ?? (contacts.length > 0 ? partyCity : null);

    return {
      partyRefId,
      displayName,
      partyType,
      primaryContact,
      phone: primaryPhone?.value ?? null,
      email: primaryEmail?.value ?? null,
      city,
      status,
      privacyRestricted: false,
    };
  }

  async searchSuppliers(
    query?: string,
    page = 1,
  ): Promise<{ data: SupplierPartyListItem[]; total: number; page: number; limit: number }> {
    const result = await this.partyReadPort.searchByRole(PartyRoleType.SUPPLIER, {
      ...(query ? { search: query } : {}),
      page,
      limit: SupplierPartyPortAdapter.SEARCH_LIMIT,
    });

    const restricted = await this.partyReadPort.listPrivacyRestrictedIds(
      result.data.map((party) => party.id),
    );

    return {
      ...result,
      data: result.data.map((party) => ({
        partyRefId: party.id,
        displayName: restricted.has(party.id)
          ? SUPPLIER_RESTRICTED_DISPLAY_NAME
          : party.displayName,
        status: party.status,
        privacyRestricted: restricted.has(party.id),
      })),
    };
  }

  private pickContact(
    contacts: SummaryContactInput[],
    type: PartyContactType,
  ): SummaryContactInput | null {
    return (
      contacts.find((contact) => contact.type === type && contact.isPrimary) ??
      contacts.find((contact) => contact.type === type) ??
      null
    );
  }

  private extractCity(addressContact: SummaryContactInput | null): string | null {
    const city = addressContact?.metadata?.city;
    return typeof city === 'string' ? city.trim() || null : null;
  }
}
