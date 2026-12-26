import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { TenantContext, runInTenantSchema } from '@iwana/db';
import { ConfigService } from '@nestjs/config';
import {
  decryptAes256Gcm,
  encryptAes256Gcm,
  loadPiiAesGcmKeyPair,
} from '../../../common/crypto/aes-gcm.util';
import { SubscriberContact } from './entities/subscriber-contact.entity';
import { CreateContactDto } from './dto/create-contact.dto';
import { UpdateContactDto } from './dto/update-contact.dto';
import { declareAuditChanges } from '../../audit/audit-changed-fields';

@Injectable()
export class ContactsService {
  private readonly encryptionKey: Buffer;
  private readonly previousEncryptionKey: ReturnType<typeof loadPiiAesGcmKeyPair>['previousKey'];

  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly configService: ConfigService,
  ) {
    const keys = loadPiiAesGcmKeyPair(this.configService);
    this.encryptionKey = keys.activeKey;
    this.previousEncryptionKey = keys.previousKey;
  }

  async create(subscriberId: string, dto: CreateContactDto): Promise<SubscriberContact> {
    const { schemaName, tenantId } = TenantContext.getOrThrow();

    return runInTenantSchema(this.dataSource, schemaName, async (qr) => {
      const entity = qr.manager.create(SubscriberContact, {
        tenantId,
        subscriberId,
        fullName: dto.fullName.trim(),
        emailEncrypted: this.encryptValue(dto.email.toLowerCase().trim()),
        phoneEncrypted: this.encryptValue(dto.phone.trim()),
        role: dto.role?.trim() ?? null,
        isPrimary: dto.isPrimary ?? false,
      });

      return qr.manager.save(SubscriberContact, entity);
    });
  }

  async findBySubscriber(subscriberId: string): Promise<SubscriberContact[]> {
    const { schemaName } = TenantContext.getOrThrow();
    return runInTenantSchema(this.dataSource, schemaName, async (qr) =>
      qr.manager.find(SubscriberContact, {
        where: { subscriberId },
        order: { createdAt: 'DESC' },
      }),
    );
  }

  async update(id: string, dto: UpdateContactDto): Promise<SubscriberContact> {
    const { schemaName } = TenantContext.getOrThrow();
    return runInTenantSchema(this.dataSource, schemaName, async (qr) => {
      const entity = await qr.manager.findOne(SubscriberContact, { where: { id } });
      if (!entity) {
        throw new NotFoundException(`Contacto ${id} no encontrado.`);
      }

      // El cifrado cambia en cada escritura: se compara el texto en claro, que no sale de aquí.
      const before = {
        ...entity,
        emailEncrypted: null,
        phoneEncrypted: null,
        email: dto.email !== undefined ? this.readValue(entity.emailEncrypted) : null,
        phone: dto.phone !== undefined ? this.readValue(entity.phoneEncrypted) : null,
      };
      if (dto.fullName !== undefined) entity.fullName = dto.fullName.trim();
      if (dto.email !== undefined)
        entity.emailEncrypted = this.encryptValue(dto.email.toLowerCase().trim());
      if (dto.phone !== undefined) entity.phoneEncrypted = this.encryptValue(dto.phone.trim());
      if (dto.role !== undefined) entity.role = dto.role?.trim() ?? null;
      if (dto.isPrimary !== undefined) entity.isPrimary = dto.isPrimary;

      return declareAuditChanges(await qr.manager.save(SubscriberContact, entity), before, {
        ...entity,
        emailEncrypted: null,
        phoneEncrypted: null,
        email: dto.email?.toLowerCase().trim() ?? null,
        phone: dto.phone?.trim() ?? null,
      });
    });
  }

  async remove(id: string): Promise<void> {
    const { schemaName } = TenantContext.getOrThrow();
    await runInTenantSchema(this.dataSource, schemaName, async (qr) => {
      await qr.manager.softDelete(SubscriberContact, { id });
    });
  }

  /** `null` si no se puede leer: el dato cuenta como cambiado. */
  private readValue(encrypted: string): string | null {
    try {
      return decryptAes256Gcm(encrypted, this.encryptionKey, this.previousEncryptionKey);
    } catch {
      return null;
    }
  }

  private encryptValue(plaintext: string): string {
    return encryptAes256Gcm(plaintext, this.encryptionKey);
  }
}
