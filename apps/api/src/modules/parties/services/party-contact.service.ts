import {
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, type QueryRunner } from 'typeorm';
import { runInTenantSchema, TenantContext } from '@iwana/db';
import { AccessPermissionKey, AuditAction } from '@iwana/shared';
import { AuditService } from '../../audit/audit.service';
import { titularAnonymizedConflict } from '../../crm/subscribers/guards/titular-anonymized-conflict';
import { IPrivacyMarksReadPort } from '../../privacy/ports/privacy-marks-read.port';
import {
  toPartyContactResponse,
  type PartyContactResponseDto,
} from '../dto/party-contact-response.dto';
import { PartyContact } from '../entities/party-contact.entity';
import { UpsertContactDto } from '../dto/upsert-contact.dto';
import { createPartyPiiCrypto, partyContactStorageValue } from '../party-pii.util';

/** Quién lee: decide si ve los contactos de un titular bloqueado y queda en la auditoría. */
export interface PartyContactReader {
  userId: string;
  role: string;
  permissions: readonly string[];
}

@Injectable()
export class PartyContactService {
  private readonly logger = new Logger(PartyContactService.name);
  private readonly pii: ReturnType<typeof createPartyPiiCrypto>;

  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    configService: ConfigService,
    @Inject(IPrivacyMarksReadPort) private readonly privacyMarks: IPrivacyMarksReadPort,
    private readonly auditService: AuditService,
  ) {
    this.pii = createPartyPiiCrypto(configService);
  }

  async upsert(partyId: string, dto: UpsertContactDto): Promise<PartyContactResponseDto> {
    const { schemaName } = TenantContext.getOrThrow();

    return runInTenantSchema(this.dataSource, schemaName, async (qr) => {
      await this.assertWritable(qr, partyId);

      // Si isPrimary=true, limpiar isPrimary anterior del mismo tipo
      if (dto.isPrimary) {
        await qr.manager.update(
          PartyContact,
          { partyId, type: dto.type, isPrimary: true },
          { isPrimary: false },
        );
      }

      // Buscar contacto existente del mismo tipo para hacer upsert real
      const existing = await qr.manager.findOne(PartyContact, {
        where: { partyId, type: dto.type },
      });

      if (existing) {
        // PII: no loguear value
        existing.value = partyContactStorageValue();
        existing.valueEncrypted = this.pii.encrypt(dto.value);
        existing.valueHmac = this.pii.contactHmac(dto.type, dto.value);
        existing.isPrimary = dto.isPrimary;
        existing.metadata = dto.metadata ?? null;
        await qr.manager.save(PartyContact, existing);
        this.logger.log(
          `[PartyContactService] Contacto tipo=${dto.type} actualizado para party=${partyId}`,
        );
        return toPartyContactResponse(existing, dto.value);
      }

      const contact = qr.manager.create(PartyContact, {
        partyId,
        type: dto.type,
        value: partyContactStorageValue(),
        valueEncrypted: this.pii.encrypt(dto.value),
        valueHmac: this.pii.contactHmac(dto.type, dto.value),
        isPrimary: dto.isPrimary,
        metadata: dto.metadata ?? null,
      });

      await qr.manager.save(PartyContact, contact);
      this.logger.log(
        `[PartyContactService] Contacto tipo=${dto.type} creado para party=${partyId}`,
      );
      return toPartyContactResponse(contact, dto.value);
    });
  }

  async list(partyId: string, reader: PartyContactReader): Promise<PartyContactResponseDto[]> {
    return this.readProtected(
      partyId,
      reader,
      'PartyContact',
      async (qr) => {
        const contacts = await qr.manager.find(PartyContact, { where: { partyId } });
        return contacts.map((contact) =>
          toPartyContactResponse(
            contact,
            contact.valueEncrypted ? this.pii.decrypt(contact.valueEncrypted) : null,
          ),
        );
      },
      (contacts) => contacts.length,
    );
  }

  /**
   * Control de las lecturas de un tercero: 404 si no existe, 403 si está bloqueado y falta
   * `privacy.read`, y constancia de la lectura protegida antes de entregar lo leído.
   */
  async readProtected<T>(
    partyId: string,
    reader: PartyContactReader,
    resource: 'Party' | 'PartyContact',
    load: (qr: QueryRunner) => Promise<T>,
    served: (data: T) => number,
  ): Promise<T> {
    const { schemaName } = TenantContext.getOrThrow();

    return runInTenantSchema(this.dataSource, schemaName, async (qr) => {
      const party = await this.findParty(qr, partyId, false);
      const blocked = await this.isBlocked(qr, partyId, party);
      // ADR-120 no fija la política de Parties: solo `privacy.read`, sin el permiso de CRM.
      if (blocked && !reader.permissions.includes(AccessPermissionKey.PRIVACY_READ)) {
        throw new ForbiddenException({
          code: 'PRIVACY_DATA_BLOCKED',
          message: 'Los datos de este titular están bloqueados para lectura.',
        });
      }

      const data = await load(qr);
      if (blocked) await this.auditBlockedRead(qr, partyId, reader, resource, served(data));
      return data;
    });
  }

  async delete(partyId: string, contactId: string): Promise<void> {
    const { schemaName } = TenantContext.getOrThrow();

    return runInTenantSchema(this.dataSource, schemaName, async (qr) => {
      await this.assertWritable(qr, partyId);
      const contact = await qr.manager.findOne(PartyContact, {
        where: { id: contactId, partyId },
      });

      if (!contact) {
        throw new NotFoundException(`Contacto ${contactId} no encontrado para party ${partyId}`);
      }

      await qr.manager.remove(PartyContact, contact);
      // PII: no loguear value
      this.logger.log(
        `[PartyContactService] Contacto tipo=${contact.type} eliminado de party=${partyId}`,
      );
    });
  }

  /**
   * Toda escritura de contactos pasa por aquí: bloquea la fila del tercero hasta el fin de la
   * transacción y relee la supresión y la marca, para no cruzarse con ninguna de las dos.
   */
  private async assertWritable(qr: QueryRunner, partyId: string): Promise<void> {
    const party = await this.findParty(qr, partyId, true);
    if (await this.isBlocked(qr, partyId, party)) {
      throw new ConflictException({
        code: 'PRIVACY_DATA_BLOCKED',
        message: 'Los datos de este titular están bloqueados para edición.',
      });
    }
  }

  /** Para escribir, un tercero suprimido responde 409 aunque además esté dado de baja. */
  private async findParty(
    qr: QueryRunner,
    partyId: string,
    forWrite: boolean,
  ): Promise<{ anonymized: boolean }> {
    const rows = (await qr.query(
      `SELECT anonymized_at, deleted_at FROM party WHERE id = $1${forWrite ? ' FOR UPDATE' : ''}`,
      [partyId],
    )) as Array<{ anonymized_at: Date | null; deleted_at: Date | null }>;
    const row = rows[0];
    const anonymized = row?.anonymized_at != null;
    if (forWrite && anonymized) throw titularAnonymizedConflict();
    if (!row || row.deleted_at != null) {
      throw new NotFoundException(`Party ${partyId} no encontrado`);
    }
    return { anonymized };
  }

  private async isBlocked(
    qr: QueryRunner,
    partyId: string,
    party: { anonymized: boolean },
  ): Promise<boolean> {
    if (party.anonymized) return false;
    const marks = await this.privacyMarks.activeMarks([partyId], { manager: qr.manager });
    return (marks[partyId] ?? []).includes('DATOS_BLOQUEADOS');
  }

  /** Sin constancia de la lectura no se entrega el dato. */
  private async auditBlockedRead(
    qr: QueryRunner,
    partyId: string,
    reader: PartyContactReader,
    resource: 'Party' | 'PartyContact',
    blockedServed: number,
  ): Promise<void> {
    try {
      await this.auditService.logWithin(
        {
          action: AuditAction.LIST_ACCESS,
          entityType: 'Party',
          entityId: partyId,
          userId: reader.userId,
          newValue: {
            role: reader.role,
            resource,
            privacyMark: 'DATOS_BLOQUEADOS',
            grantedBy: 'PRIVACY_READ',
            blockedServed,
          },
        },
        qr.manager,
      );
    } catch {
      throw new ServiceUnavailableException({
        code: 'PRIVACY_AUDIT_UNAVAILABLE',
        message: 'No se pudo registrar el acceso a los datos protegidos.',
      });
    }
  }
}
