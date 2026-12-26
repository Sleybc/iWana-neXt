import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { TenantContext, runInTenantSchema } from '@iwana/db';
import { CatalogPromotion } from '../entities/catalog-promotion.entity';
import { CreatePromotionDto, UpdatePromotionDto } from '../dto/promotion.dto';
import { CommercialOfferListQueryDto } from '../dto/commercial-offer-list-query.dto';
import { COMMERCIAL_EVENTS } from '../events/commercial.events';
import {
  PROMOTION_EXPIRING_SQL,
  commercialExpiringParams,
  offerActiveStateSql,
} from '../utils/commercial-offer-filters';
import { isPostgresUniqueViolation } from '../utils/postgres-unique';
import {
  buildDateIdNextCursor,
  clampCommercialLimit,
  CommercialPaginatedResult,
  dateIdDescCursorParams,
  dateIdDescCursorWhere,
} from '../../../common/pagination';
import { declareAuditChanges } from '../../audit/audit-changed-fields';

@Injectable()
export class PromotionService {
  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly eventEmitter: EventEmitter2,
  ) {}

  /**
   * Lista promociones con paginación cursor (ADR-064); `status` elige activas (default),
   * inactivas o todas. Orden: validFrom DESC, id DESC.
   * `offerStatus=expiring` → activas con vigencia en ≤7 días o cerca del límite de usos.
   */
  async findAll(
    query: CommercialOfferListQueryDto = {},
  ): Promise<CommercialPaginatedResult<CatalogPromotion>> {
    const { schemaName, tenantId } = TenantContext.getOrThrow();
    const limit = clampCommercialLimit(query.limit);
    const { cursor, offerStatus, status } = query;

    return runInTenantSchema(this.dataSource, schemaName, async (qr) => {
      const qb = qr.manager
        .createQueryBuilder(CatalogPromotion, 'promo')
        .where('promo.tenant_id = :tenantId', { tenantId });
      const stateSql = offerActiveStateSql('promo', status);
      if (stateSql) qb.andWhere(stateSql);

      if (offerStatus === 'expiring') {
        qb.andWhere(PROMOTION_EXPIRING_SQL, commercialExpiringParams());
      }

      const total = await qb.clone().getCount();

      if (cursor) {
        qb.andWhere(
          dateIdDescCursorWhere('catalog_promotions', 'promo', 'valid_from'),
          dateIdDescCursorParams(cursor),
        );
      }

      const rows = await qb
        .orderBy('promo.valid_from', 'DESC')
        .addOrderBy('promo.id', 'DESC')
        .take(limit + 1)
        .getMany();

      const hasNext = rows.length > limit;
      const page = hasNext ? rows.slice(0, limit) : rows;
      const last = page[page.length - 1];

      return {
        data: page,
        meta: {
          nextCursor: buildDateIdNextCursor(
            hasNext,
            last ? { date: last.validFrom, id: last.id } : undefined,
          ),
          total,
        },
      };
    });
  }

  async findOne(id: string): Promise<CatalogPromotion> {
    const { schemaName, tenantId } = TenantContext.getOrThrow();
    const entity = await runInTenantSchema(this.dataSource, schemaName, async (qr) =>
      qr.manager.findOne(CatalogPromotion, { where: { id, tenantId } }),
    );
    if (!entity) throw new NotFoundException(`Promoción ${id} no encontrada`);
    return entity;
  }

  async create(dto: CreatePromotionDto, createdBy: string): Promise<CatalogPromotion> {
    const { schemaName, tenantId } = TenantContext.getOrThrow();

    return runInTenantSchema(this.dataSource, schemaName, async (qr) => {
      // Verificar código único por tenant
      const existing = await qr.manager.findOne(CatalogPromotion, {
        where: { tenantId, code: dto.code.toUpperCase() },
      });
      if (existing) {
        throw new ConflictException(
          `Ya existe una promoción con código '${dto.code}' en este tenant`,
        );
      }

      const entity = qr.manager.create(CatalogPromotion, {
        tenantId,
        name: dto.name,
        code: dto.code.toUpperCase(),
        description: dto.description ?? null,
        discountType: dto.discountType,
        discountValue: dto.discountValue,
        appliesTo: dto.appliesTo,
        targetItemId: dto.targetItemId ?? null,
        targetBundleId: dto.targetBundleId ?? null,
        targetSegments: dto.targetSegments ?? null,
        maxUses: dto.maxUses ?? null,
        currentUses: 0,
        validFrom: new Date(dto.validFrom),
        validTo: new Date(dto.validTo),
        isActive: true,
        createdBy,
      });

      try {
        const saved = await qr.manager.save(CatalogPromotion, entity);
        this.eventEmitter.emit(COMMERCIAL_EVENTS.PROMOTION_STARTED, {
          promotionId: saved.id,
          code: saved.code,
          validFrom: saved.validFrom,
          validTo: saved.validTo,
          tenantId,
        });
        return saved;
      } catch (error) {
        if (isPostgresUniqueViolation(error)) {
          throw new ConflictException(
            `Ya existe una promoción con código '${dto.code}' en este tenant`,
          );
        }
        throw error;
      }
    });
  }

  async update(id: string, dto: UpdatePromotionDto): Promise<CatalogPromotion> {
    const { schemaName, tenantId } = TenantContext.getOrThrow();
    return runInTenantSchema(this.dataSource, schemaName, async (qr) => {
      const entity = await qr.manager.findOne(CatalogPromotion, { where: { id, tenantId } });
      if (!entity) throw new NotFoundException(`Promoción ${id} no encontrada`);
      // `maxUses` no se edita: reactivar una promoción agotada nunca tendría efecto.
      if (
        dto.isActive === true &&
        !entity.isActive &&
        entity.maxUses != null &&
        entity.currentUses >= entity.maxUses
      ) {
        throw new ConflictException({
          code: 'PROMOTION_USES_EXHAUSTED',
          message: 'La promoción agotó sus usos y no se puede activar',
        });
      }
      const before = { ...entity };
      Object.assign(entity, {
        ...(dto.name !== undefined && { name: dto.name }),
        ...(dto.description !== undefined && { description: dto.description }),
        ...(dto.isActive !== undefined && { isActive: dto.isActive }),
        ...(dto.validTo !== undefined && { validTo: new Date(dto.validTo) }),
      });
      return declareAuditChanges(await qr.manager.save(CatalogPromotion, entity), before, entity);
    });
  }

  async deactivate(id: string): Promise<void> {
    const { schemaName, tenantId } = TenantContext.getOrThrow();
    await runInTenantSchema(this.dataSource, schemaName, async (qr) => {
      const entity = await qr.manager.findOne(CatalogPromotion, { where: { id, tenantId } });
      if (!entity) throw new NotFoundException(`Promoción ${id} no encontrada`);
      // No escribe fecha de fin: al reactivarla volvería vencida.
      entity.isActive = false;
      await qr.manager.save(CatalogPromotion, entity);
    });
  }

  /**
   * Incrementa el contador de usos de una promoción.
   * Si se alcanza maxUses, la desactiva automáticamente.
   * Debe llamarse dentro de una transacción externa de facturación.
   */
  async incrementUse(id: string): Promise<CatalogPromotion> {
    const { schemaName, tenantId } = TenantContext.getOrThrow();
    let expiredPayload: {
      promotionId: string;
      code: string;
      totalUses: number;
      tenantId: string;
    } | null = null;

    const updated = await runInTenantSchema(this.dataSource, schemaName, async (qr) => {
      const rows = (await qr.manager.query(
        `
        UPDATE catalog_promotions
        SET current_uses = current_uses + 1,
            is_active = CASE
              WHEN max_uses IS NOT NULL AND current_uses + 1 >= max_uses THEN false
              ELSE is_active
            END
        WHERE id = $1
          AND tenant_id = $2
          AND is_active = true
          AND valid_from <= NOW()
          AND valid_to >= NOW()
          AND (max_uses IS NULL OR current_uses < max_uses)
        RETURNING id
        `,
        [id, tenantId],
      )) as Array<{ id: string }>;

      if (!rows[0]) {
        const promotion = await qr.manager.findOne(CatalogPromotion, { where: { id, tenantId } });
        if (!promotion || !promotion.isActive) {
          throw new NotFoundException(`Promoción activa ${id} no encontrada`);
        }
        const now = new Date();
        if (now < promotion.validFrom || now > promotion.validTo) {
          throw new BadRequestException('La promoción está fuera de su período de vigencia');
        }
        throw new BadRequestException('La promoción alcanzó el límite de usos');
      }

      const promotion = await qr.manager.findOne(CatalogPromotion, {
        where: { id: rows[0].id, tenantId },
      });
      if (!promotion) {
        throw new NotFoundException(`Promoción activa ${id} no encontrada`);
      }
      if (!promotion.isActive) {
        expiredPayload = {
          promotionId: promotion.id,
          code: promotion.code,
          totalUses: promotion.currentUses,
          tenantId,
        };
      }
      return promotion;
    });

    if (expiredPayload) {
      this.eventEmitter.emit(COMMERCIAL_EVENTS.PROMOTION_EXPIRED, expiredPayload);
    }
    return updated;
  }
}
