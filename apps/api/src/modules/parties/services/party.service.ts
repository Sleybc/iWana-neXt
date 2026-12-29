import {
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { ConfigService } from '@nestjs/config';
import { DataSource, IsNull, Not, type EntityManager, type QueryRunner } from 'typeorm';
import { runInTenantSchema, TenantContext } from '@iwana/db';
import { PartyStatus, PartyRoleStatus } from '@iwana/shared';
import { createPartyPiiCrypto } from '../party-pii.util';
import { toPartyContactResponse } from '../dto/party-contact-response.dto';
import { Party } from '../entities/party.entity';
import { PartyRole } from '../entities/party-role.entity';
import { CreatePartyDto, CreatePartySchema } from '../dto/create-party.dto';
import { UpdatePartyDto } from '../dto/update-party.dto';
import { ListPartiesDto } from '../dto/list-parties.dto';
import { clampPage } from '../../../common/pagination/clamp-page';
import { applySort } from '../../../common/pagination/apply-sort';
import { buildPageMeta } from '../../../common/pagination/build-page-meta';
import type { ListMeta } from '@iwana/shared';
import type { PartyListGuard, PartyListRow, PartyWriteGuard } from './party-titular-access.service';

export interface PaginatedParties<T = Party> {
  data: T[];
  /** @deprecated Usar meta.total */
  total: number;
  /** @deprecated Usar meta.page */
  page: number;
  /** @deprecated Usar meta.limit */
  limit: number;
  meta: ListMeta;
}

/**
 * Campos ordenables del recurso Party.
 * Vacío hasta Ola 2 (creación de índices compuestos).
 * ADR-065 Ola 1.
 */
const SORTABLE_FIELDS: string[] = [];

@Injectable()
export class PartyService {
  private readonly logger = new Logger(PartyService.name);
  private readonly pii: ReturnType<typeof createPartyPiiCrypto>;

  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    configService: ConfigService,
  ) {
    this.pii = createPartyPiiCrypto(configService);
  }

  async create(dto: CreatePartyDto): Promise<Party> {
    // Validación Zod en boundary
    const validated = CreatePartySchema.parse(dto);
    const { schemaName } = TenantContext.getOrThrow();

    return runInTenantSchema(this.dataSource, schemaName, async (qr) => {
      const documentNumberHmac = this.pii.documentHmac(
        validated.documentType,
        validated.documentNumber,
      );
      await qr.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [
        `party:${validated.documentType}:${documentNumberHmac}`,
      ]);

      // Verificar unicidad por HMAC, compatible con uq_party_document_hmac_active.
      const existing = await qr.manager.findOne(Party, {
        where: {
          documentType: validated.documentType,
          documentNumberHmac,
          deletedAt: IsNull(),
          status: Not(PartyStatus.MERGED),
        },
      });

      if (existing) {
        // PII: no loguear documentNumber
        this.logger.warn(
          `[PartyService] Conflicto de documento tipo=${validated.documentType} — party ya existe`,
        );
        throw new ConflictException(
          `Ya existe un party activo con ese documento (${validated.documentType})`,
        );
      }

      const party = qr.manager.create(Party, {
        partyType: validated.partyType,
        documentType: validated.documentType,
        documentNumber: this.pii.encrypt(validated.documentNumber),
        documentNumberHmac,
        verificationDigit: validated.verificationDigit ?? null,
        displayName: validated.displayName,
        legalName: validated.legalName ?? null,
        birthDate: validated.birthDate ? new Date(validated.birthDate) : null,
        incorporationDate: validated.incorporationDate
          ? new Date(validated.incorporationDate)
          : null,
        notes: validated.notes ?? null,
        status: PartyStatus.ACTIVE,
      });

      await qr.manager.save(Party, party);
      this.logger.log(`[PartyService] Party creado id=${party.id} tipo=${party.partyType}`);
      return this.decryptParty(party);
    });
  }

  async findByDocument(documentType: CreatePartyDto['documentType'], documentNumber: string) {
    const { schemaName } = TenantContext.getOrThrow();
    const documentNumberHmac = this.pii.documentHmac(documentType, documentNumber);

    const party = await runInTenantSchema(this.dataSource, schemaName, async (qr) =>
      qr.manager.findOne(Party, {
        where: {
          documentType,
          documentNumberHmac,
          deletedAt: IsNull(),
          status: Not(PartyStatus.MERGED),
        },
      }),
    );

    return party ? this.decryptParty(party) : null;
  }

  async findAll(
    dto: ListPartiesDto,
    guard: PartyListGuard,
  ): Promise<PaginatedParties<PartyListRow>> {
    const { schemaName } = TenantContext.getOrThrow();
    // D-5 / R-4: validar paginación antes de ocupar conexión del pool.
    const { page, limit } = clampPage(dto.page ?? 1, dto.limit ?? 20);
    const skip = (page - 1) * limit;

    return runInTenantSchema(this.dataSource, schemaName, async (qr) => {
      const qb = qr.manager.createQueryBuilder(Party, 'p').where('p.deleted_at IS NULL');

      if (dto.status) qb.andWhere('p.status = :status', { status: dto.status });
      if (dto.documentType)
        qb.andWhere('p.document_type = :docType', { docType: dto.documentType });
      if (dto.search) qb.andWhere('p.display_name ILIKE :search', { search: `%${dto.search}%` });
      if (dto.role) {
        qb.innerJoin(
          'party_role',
          'pr',
          "pr.party_id = p.id AND pr.role = :role AND pr.status = 'ACTIVE'",
          {
            role: dto.role,
          },
        );
      }

      // Nombre y tipo de documento de un titular oculto no se deducen por coincidencia ni total.
      if (dto.search || dto.documentType) {
        const hidden = await guard.unmatchable(qr);
        if (hidden.length > 0) qb.andWhere('p.id NOT IN (:...hidden)', { hidden });
      }

      // Default primero: TypeORM orderBy() reemplaza el ORDER BY acumulado (O-7(b)).
      qb.orderBy('p.createdAt', 'DESC').addOrderBy('p.id', 'DESC');
      const sortResult = applySort(qb, SORTABLE_FIELDS, dto.sortBy, dto.sortDir);

      const [data, total] = await qb.skip(skip).take(limit).getManyAndCount();
      const views = data.map((party) => this.decryptParty(party));
      return {
        data: await guard.serve(qr, views),
        total,
        page,
        limit,
        meta: buildPageMeta({
          total,
          page,
          limit,
          randomAccess: true,
          sortableFields: SORTABLE_FIELDS,
          sortBy: sortResult.appliedSortBy ?? undefined,
          sortDir: sortResult.appliedSortDir ?? undefined,
        }),
      };
    });
  }

  /** Lectura de la ficha; el control del titular lo pone quien abre la transacción. */
  async findOneWithin(manager: EntityManager, id: string): Promise<Party> {
    const party = await manager.findOne(Party, {
      where: { id, deletedAt: IsNull() },
      relations: ['contacts', 'roles'],
    });

    if (!party) {
      throw new NotFoundException(`Party ${id} no encontrado`);
    }

    // Los contactos salen sin el valor cifrado ni su huella.
    const contacts = (party.contacts ?? []).map((contact) =>
      toPartyContactResponse(
        contact,
        contact.valueEncrypted ? this.pii.decrypt(contact.valueEncrypted) : '',
      ),
    );
    return Object.assign(this.decryptParty(party), { contacts });
  }

  async update(id: string, dto: UpdatePartyDto, guard: PartyWriteGuard): Promise<Party> {
    const { schemaName } = TenantContext.getOrThrow();

    return runInTenantSchema(this.dataSource, schemaName, async (qr) => {
      // Mismo orden que el alta: advisory lock del documento y después la fila (la toma el guard).
      await this.lockTargetDocument(qr, id, dto);
      await guard(qr);
      const party = await qr.manager.findOne(Party, { where: { id, deletedAt: IsNull() } });

      if (!party) {
        throw new NotFoundException(`Party ${id} no encontrado`);
      }

      // No permitir cambiar documento si tiene roles activos
      const hasActiveRoles = await qr.manager.count(PartyRole, {
        where: { partyId: id, status: PartyRoleStatus.ACTIVE },
      });

      if (
        hasActiveRoles > 0 &&
        party.status === PartyStatus.ACTIVE &&
        (dto.documentType || dto.documentNumber)
      ) {
        throw new ForbiddenException(
          'No se puede cambiar el documento de un party activo con roles activos',
        );
      }

      const changesDocument = dto.documentType !== undefined || dto.documentNumber !== undefined;
      const targetDocumentType = dto.documentType ?? party.documentType;
      const targetDocumentNumber = dto.documentNumber ?? this.pii.decrypt(party.documentNumber);
      const documentNumberHmac = this.pii.documentHmac(targetDocumentType, targetDocumentNumber);
      if (changesDocument) {
        // Reentrante: ya se tomó arriba salvo que el documento haya cambiado entre medias.
        await this.lockDocument(qr, targetDocumentType, documentNumberHmac);
        const duplicate = await qr.manager.findOne(Party, {
          where: {
            documentType: targetDocumentType,
            documentNumberHmac,
            deletedAt: IsNull(),
            status: Not(PartyStatus.MERGED),
          },
        });
        if (duplicate && duplicate.id !== id) {
          throw new ConflictException('Ya existe un party activo con ese documento.');
        }
      }

      Object.assign(party, {
        ...(dto.displayName && { displayName: dto.displayName }),
        ...(dto.legalName !== undefined && { legalName: dto.legalName }),
        ...(dto.birthDate !== undefined && {
          birthDate: dto.birthDate ? new Date(dto.birthDate) : null,
        }),
        ...(dto.incorporationDate !== undefined && {
          incorporationDate: dto.incorporationDate ? new Date(dto.incorporationDate) : null,
        }),
        ...(dto.notes !== undefined && { notes: dto.notes }),
        ...(dto.verificationDigit !== undefined && { verificationDigit: dto.verificationDigit }),
        ...(hasActiveRoles === 0 &&
          changesDocument && {
            documentType: targetDocumentType,
            documentNumberHmac,
            ...(dto.documentNumber !== undefined && {
              documentNumber: this.pii.encrypt(targetDocumentNumber),
            }),
          }),
      });

      await qr.manager.save(Party, party);
      this.logger.log(`[PartyService] Party actualizado id=${id}`);
      return this.decryptParty(party);
    });
  }

  private async lockDocument(qr: QueryRunner, type: string, hmac: string): Promise<void> {
    await qr.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [
      `party:${type}:${hmac}`,
    ]);
  }

  /** Lee sin bloquear la fila. Lo que no se pueda calcular lo rechaza `update` como siempre. */
  private async lockTargetDocument(
    qr: QueryRunner,
    id: string,
    dto: UpdatePartyDto,
  ): Promise<void> {
    if (dto.documentType === undefined && dto.documentNumber === undefined) return;
    const current = await qr.manager.findOne(Party, { where: { id, deletedAt: IsNull() } });
    if (!current) return;
    const type = dto.documentType ?? current.documentType;
    let hmac: string;
    try {
      hmac = this.pii.documentHmac(
        type,
        dto.documentNumber ?? this.pii.decrypt(current.documentNumber),
      );
    } catch {
      return;
    }
    await this.lockDocument(qr, type, hmac);
  }

  async softDelete(id: string, guard: PartyWriteGuard): Promise<void> {
    const { schemaName } = TenantContext.getOrThrow();

    return runInTenantSchema(this.dataSource, schemaName, async (qr) => {
      await guard(qr);
      const party = await qr.manager.findOne(Party, { where: { id, deletedAt: IsNull() } });

      if (!party) {
        throw new NotFoundException(`Party ${id} no encontrado`);
      }

      party.status = PartyStatus.INACTIVE;
      party.deletedAt = new Date();
      await qr.manager.save(Party, party);
      this.logger.log(`[PartyService] Party soft-deleted id=${id}`);
    });
  }

  /** Copia que sale del servicio: documento descifrado y sin la huella de búsqueda. */
  private decryptParty(party: Party): Party {
    const view = Object.assign(new Party(), party, {
      documentNumber: this.pii.decrypt(party.documentNumber),
    });
    delete (view as Partial<Party>).documentNumberHmac;
    return view;
  }
}
