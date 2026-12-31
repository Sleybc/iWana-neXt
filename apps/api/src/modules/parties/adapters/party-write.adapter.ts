import { Inject, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { IsNull } from 'typeorm';
import {
  DocumentTypeParty,
  PartyContactType,
  PartyStatus,
  PartyRoleStatus,
  PartyRoleType,
} from '@iwana/shared';
import { Party } from '../entities/party.entity';
import { PartyRole } from '../entities/party-role.entity';
import { PartyContact } from '../entities/party-contact.entity';
import { createPartyPiiCrypto, partyContactStorageValue } from '../party-pii.util';
import { calculateNitVerificationDigit } from '../../../common/crypto/nit-verification-digit.adapter';
import {
  IPartyWritePort,
  EnsurePartyInput,
  PartyWriteContext,
  EnsurePartyResult,
  PartyIdentitySnapshot,
  PartyDataBlockedException,
} from '../ports/party-write.port';
import { IPrivacyMarksReadPort } from '../../privacy/ports/privacy-marks-read.port';
import { blockedPartyIds, protectedPartyIds } from '../privacy/protected-party-ids';

const NON_MERGED_PARTY_STATUSES = Object.values(PartyStatus).filter(
  (status) => status !== PartyStatus.MERGED,
);

/**
 * Implementación del puerto de escritura de Parties.
 * Opera exclusivamente sobre el EntityManager del llamante (participa en su transacción).
 * Ref: ADR-052 §D2
 */
@Injectable()
export class PartyWriteAdapter extends IPartyWritePort {
  private readonly logger = new Logger(PartyWriteAdapter.name);
  private readonly pii: ReturnType<typeof createPartyPiiCrypto>;

  constructor(
    configService: ConfigService,
    @Inject(IPrivacyMarksReadPort) private readonly privacyMarks?: IPrivacyMarksReadPort,
  ) {
    super();
    this.pii = createPartyPiiCrypto(configService);
  }

  async ensurePartyWithRole(
    input: EnsurePartyInput,
    role: PartyRoleType,
    ctx: PartyWriteContext,
  ): Promise<EnsurePartyResult> {
    const { manager } = ctx;
    let partyCreated = false;
    const documentNumberHmac = this.pii.documentHmac(input.documentType, input.documentNumber);

    // Serializa por HMAC para cerrar la carrera antes de alcanzar el índice único.
    await manager.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [
      `party:${input.documentType}:${documentNumberHmac}`,
    ]);

    let party: Party | null = null;
    for (const status of NON_MERGED_PARTY_STATUSES) {
      party = await manager.findOne(Party, {
        where: {
          documentType: input.documentType,
          documentNumberHmac,
          deletedAt: IsNull(),
          status,
        },
        // La fila queda tomada hasta el commit: el rol no se cruza con una supresión ni con la
        // limpieza de terceros huérfanos. Siempre advisory lock primero y fila después.
        // `NO KEY UPDATE`: no frena a quien solo referencia al tercero (p. ej. un retiro de
        // autorización, que toma otro advisory lock antes y se cruzaría en un interbloqueo).
        lock: { mode: 'for_no_key_update' },
      });
      if (party) break;
    }

    if (!party) {
      party = manager.create(Party, {
        partyType: input.partyType,
        documentType: input.documentType,
        documentNumber: this.pii.encrypt(input.documentNumber),
        documentNumberHmac,
        verificationDigit:
          input.documentType === DocumentTypeParty.NIT
            ? calculateNitVerificationDigit(input.documentNumber)
            : null,
        displayName: input.displayName,
        legalName: input.legalName ?? null,
        status: PartyStatus.ACTIVE,
        address: input.address ?? null,
        latitude: input.latitude ?? null,
        longitude: input.longitude ?? null,
        city: input.city ?? null,
        department: input.department ?? null,
      });
      await manager.save(Party, party);
      partyCreated = true;

      if (input.contacts?.length) {
        await this.createContacts(manager, party.id, input.contacts);
      }

      // PII: no loguear documentNumber
      this.logger.log(
        `[PartyWriteAdapter] Party creado id=${party.id} tipo=${input.partyType} rol=${role}`,
      );
    } else {
      // Antes de cualquier escritura, también de la idempotente: un bloqueado no se reutiliza.
      if ((await blockedPartyIds(this.privacyMarks, manager, [party.id])).has(party.id)) {
        throw new PartyDataBlockedException();
      }
      this.logger.log(
        `[PartyWriteAdapter] Party reutilizado id=${party.id} tipo=${party.partyType} rol=${role}`,
      );
    }

    const existingRole = await manager.findOne(PartyRole, {
      where: { partyId: party.id, role },
    });

    let roleAdded = false;
    let partyRole: PartyRole;

    if (!existingRole) {
      partyRole = manager.create(PartyRole, {
        partyId: party.id,
        role,
        status: PartyRoleStatus.ACTIVE,
        validFrom: new Date(),
        validTo: null,
        createdBy: ctx.actorUserId ?? null,
      });
      await manager.save(PartyRole, partyRole);
      roleAdded = true;
      this.logger.log(`[PartyWriteAdapter] Rol ${role} asignado a party=${party.id}`);
    } else if (existingRole.status === PartyRoleStatus.INACTIVE) {
      existingRole.status = PartyRoleStatus.ACTIVE;
      existingRole.validFrom = new Date();
      existingRole.validTo = null;
      await manager.save(PartyRole, existingRole);
      partyRole = existingRole;
      roleAdded = true;
      this.logger.log(`[PartyWriteAdapter] Rol ${role} reactivado para party=${party.id}`);
    } else {
      partyRole = existingRole;
      this.logger.log(
        `[PartyWriteAdapter] Rol ${role} ya activo para party=${party.id} — idempotente`,
      );
    }

    const identity = await this.buildIdentitySnapshot(manager, party, partyCreated);

    return {
      partyId: party.id,
      partyRoleId: partyRole.id,
      partyCreated,
      roleAdded,
      identity,
    };
  }

  /**
   * Lee la identidad (incluidos contactos) dentro del mismo EntityManager transaccional,
   * de modo que el llamante vea los datos recien creados sin abrir otra conexion.
   * Ref: ADR-052 §D3, remediacion A1.
   */
  private async buildIdentitySnapshot(
    manager: PartyWriteContext['manager'],
    party: Party,
    partyCreated: boolean,
  ): Promise<PartyIdentitySnapshot> {
    // Un tercero reutilizado puede estar bloqueado: sus contactos no vuelven al llamante.
    const hidden =
      !partyCreated &&
      (await protectedPartyIds(this.privacyMarks, manager, [party.id])).has(party.id);
    const contacts = hidden
      ? []
      : await manager.find(PartyContact, { where: { partyId: party.id } });

    return {
      partyId: party.id,
      displayName: party.displayName,
      legalName: party.legalName ?? null,
      partyType: party.partyType,
      documentType: party.documentType,
      status: party.status,
      contacts: contacts.map((contact) => ({
        type: contact.type,
        value: contact.valueEncrypted ? this.pii.decrypt(contact.valueEncrypted) : '',
        isPrimary: contact.isPrimary,
        metadata: contact.metadata ?? null,
      })),
    };
  }

  /** Crea contactos opcionales al dar de alta un party nuevo. */
  private async createContacts(
    manager: PartyWriteContext['manager'],
    partyId: string,
    contacts: NonNullable<EnsurePartyInput['contacts']>,
  ): Promise<void> {
    for (const contactInput of contacts) {
      const contact = manager.create(PartyContact, {
        partyId,
        type: contactInput.type,
        value: partyContactStorageValue(),
        valueEncrypted: this.pii.encrypt(contactInput.value),
        valueHmac: this.pii.contactHmac(contactInput.type, contactInput.value),
        isPrimary: contactInput.isPrimary ?? false,
        metadata: contactInput.metadata ?? null,
      });
      await manager.save(PartyContact, contact);
    }
  }

  async addContactsIfAbsent(
    partyId: string,
    contacts: Array<{
      type: PartyContactType;
      value: string;
      metadata?: Record<string, unknown> | null;
    }>,
    ctx: PartyWriteContext,
  ): Promise<string[]> {
    const created: string[] = [];
    if (contacts.length === 0) return created;
    // Fila bloqueada: ni supresión ni escritura manual se cruzan con la importación.
    await ctx.manager.query(`SELECT 1 FROM party WHERE id = $1 FOR UPDATE`, [partyId]);
    const hidden = await protectedPartyIds(this.privacyMarks, ctx.manager, [partyId]);
    if (hidden.has(partyId)) {
      this.logger.warn(
        `[PartyWriteAdapter] Contactos omitidos=${contacts.length}: titular protegido party=${partyId}`,
      );
      return created;
    }
    for (const input of contacts) {
      const valueHmac = this.pii.contactHmac(input.type, input.value);
      const existing = (await ctx.manager.query(
        `SELECT 1 FROM party_contact WHERE party_id = $1 AND type = $2 AND value_hmac = $3 LIMIT 1`,
        [partyId, input.type, valueHmac],
      )) as unknown[];
      if (existing.length > 0) continue;
      const saved = await ctx.manager.save(
        PartyContact,
        ctx.manager.create(PartyContact, {
          partyId,
          type: input.type,
          value: partyContactStorageValue(),
          valueEncrypted: this.pii.encrypt(input.value),
          valueHmac,
          isPrimary: false,
          metadata: input.metadata ?? null,
        }),
      );
      created.push(saved.id);
    }
    return created;
  }

  async removeContacts(
    partyId: string,
    contactIds: string[],
    ctx: PartyWriteContext,
  ): Promise<number> {
    if (contactIds.length === 0) return 0;
    // Primero el tercero y después sus contactos, igual que las escrituras por HTTP.
    await ctx.manager.query(`SELECT 1 FROM party WHERE id = $1 FOR UPDATE`, [partyId]);
    const rows = (await ctx.manager.query(
      `DELETE FROM party_contact WHERE party_id = $1 AND id = ANY($2::uuid[]) RETURNING id`,
      [partyId, contactIds],
    )) as unknown;
    return Array.isArray(rows) && Array.isArray(rows[0])
      ? (rows[0] as unknown[]).length
      : Array.isArray(rows)
        ? rows.length
        : 0;
  }

  async countEditedContacts(
    partyId: string,
    contactIds: string[],
    ctx: PartyWriteContext,
  ): Promise<number> {
    if (contactIds.length === 0) return 0;
    // El tercero bloqueado primero: una edición simultánea espera o ya se ve aquí.
    await ctx.manager.query(`SELECT 1 FROM party WHERE id = $1 FOR UPDATE`, [partyId]);
    const rows = (await ctx.manager.query(
      // Solo las escrituras por la entidad mueven `updated_at`; el recifrado de claves no.
      `SELECT COUNT(*)::int AS total FROM party_contact
        WHERE party_id = $1 AND id = ANY($2::uuid[]) AND updated_at > created_at`,
      [partyId, contactIds],
    )) as Array<{ total: number }>;
    return rows[0]?.total ?? 0;
  }

  async lockParties(partyIds: string[], ctx: Pick<PartyWriteContext, 'manager'>): Promise<void> {
    await ctx.manager.query(
      `SELECT 1 FROM party WHERE id = ANY($1::uuid[]) ORDER BY id FOR UPDATE`,
      [partyIds],
    );
  }

  async removeOrphanImportedParties(
    partyIds: string[],
    onlyRole: PartyRoleType,
    ctx: PartyWriteContext,
  ): Promise<string[]> {
    const { manager } = ctx;
    if (partyIds.length === 0) return [];
    const candidates = (await manager.query(
      `SELECT p.id::text AS id FROM party p
        WHERE p.id = ANY($1::uuid[])
          AND NOT EXISTS (SELECT 1 FROM party_role r WHERE r.party_id = p.id AND r.role <> $2)
        ORDER BY p.id
          FOR UPDATE`,
      [[...new Set(partyIds)], onlyRole],
    )) as Array<{ id: string }>;
    // La consulta anterior pudo esperar el bloqueo de un alta que agregó otro rol: PostgreSQL no
    // reevalúa el `NOT EXISTS` de una fila que solo se bloqueó, así que se relee con ella tomada.
    const shared = new Set(
      (
        (await manager.query(
          `SELECT party_id::text AS id FROM party_role
            WHERE party_id = ANY($1::uuid[]) AND role <> $2`,
          [candidates.map((row) => row.id), onlyRole],
        )) as Array<{ id: string }>
      ).map((row) => row.id),
    );
    const removed: string[] = [];
    for (const { id } of candidates.filter((row) => !shared.has(row.id))) {
      await manager.query('SAVEPOINT party_orphan_removal');
      try {
        await manager.query(`DELETE FROM party_contact WHERE party_id = $1`, [id]);
        await manager.query(`DELETE FROM party_role WHERE party_id = $1`, [id]);
        await manager.query(`DELETE FROM party WHERE id = $1`, [id]);
        await manager.query('RELEASE SAVEPOINT party_orphan_removal');
        removed.push(id);
      } catch (error) {
        await manager.query('ROLLBACK TO SAVEPOINT party_orphan_removal');
        // PostgreSQL 18 reporta `ON DELETE RESTRICT` como 23001; 23503 es el NO ACTION.
        const code = (error as { code?: string }).code;
        if (code !== '23503' && code !== '23001') throw error;
      }
    }
    return removed;
  }
}
