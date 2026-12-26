import { BadRequestException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, IsNull, SelectQueryBuilder } from 'typeorm';
import { TenantContext, runInTenantSchema, summarizeErrorForLog } from '@iwana/db';
import {
  CatalogItemType,
  CustomerSegment,
  DEFAULT_CATALOG_ITEM_VAT_LEGAL_BASIS,
  DEFAULT_CATALOG_ITEM_VAT_TREATMENT,
  InstallationRule,
  NetworkType,
  VatTreatment,
  type ListResponse,
} from '@iwana/shared';
import { CatalogItem } from '../entities/catalog-item.entity';
import { PlanDetail } from '../entities/plan-detail.entity';
import { ProductDetail } from '../entities/product-detail.entity';
import { ServiceDetail } from '../entities/service-detail.entity';
import { CatalogPriceHistory } from '../entities/catalog-price-history.entity';
import { CreateCatalogItemDto } from '../dto/create-catalog-item.dto';
import { UpdateCatalogItemDto } from '../dto/update-catalog-item.dto';
import {
  CATALOG_CATEGORY_SORT_ORDER,
  CatalogQueryDto,
  CatalogSortMode,
  PLAN_CATALOG_SORTABLE_FIELDS,
  isPlanCatalogSortField,
} from '../dto/catalog-query.dto';
import { COMMERCIAL_EVENTS } from '../events/commercial.events';
import { PlanActiveContractsCountReadPort } from '../ports/plan-active-contracts-count-read.port';
import {
  assertExclusivePageCursor,
  buildActiveNameIdNextCursor,
  buildCategoryRankNameIdNextCursor,
  buildCursorMeta,
  buildDateIdNextCursor,
  buildNameIdNextCursor,
  buildPageMeta,
  clampLimit,
  clampPickerSearchLimit,
  decodeActiveNameIdCursor,
  decodeCategoryRankNameIdCursor,
  dateIdDescCursorParams,
  dateIdDescCursorWhere,
  decodeNameIdCursor,
  escapePickerLikePattern,
  normalizePickerQuery,
  type PickerSearchResult,
} from '../../../common/pagination';
import { clampPage } from '../../../common/pagination/clamp-page';
import { declareAuditChanges } from '../../audit/audit-changed-fields';

export interface CatalogItemWithDetail extends CatalogItem {
  downloadSpeedMbps?: number | undefined;
  uploadSpeedMbps?: number | undefined;
  technology?: string | undefined;
  installationRule?: string | undefined;
  networkType?: NetworkType | undefined;
  category?: string | undefined;
  isLoan?: boolean | undefined;
  requiresInventory?: boolean | undefined;
  chargeType?: string | undefined;
  currentPrice?: string | null | undefined;
  installationFee?: string | null | undefined;
  /** Solo planes: IVA del cargo de instalación (spec MOD14 2026-11-12 R2); null en los demás. */
  installationVatTreatment?: VatTreatment | null | undefined;
  installationVatLegalBasis?: string | null | undefined;
  /**
   * Solo planes en `findAll` y `findOne`: contratos ACTIVE sin borrar de la empresa. `null` si la
   * lectura falló (el listado responde igual); ausente en productos, servicios y otras respuestas.
   */
  activeContractsCount?: number | null | undefined;
}

interface ItemVatValue {
  treatment: VatTreatment;
  legalBasis: string;
}

/**
 * Tratamiento resultante de crear o editar el IVA de un ítem (spec MOD14 2026-11-12 R1/R2).
 * Sin cambios devuelve el actual (o STANDARD/ET_468 si no hay). Pasar a STANDARD sin base usa
 * ET_468; EXEMPT o EXCLUDED exigen base legal, salvo que el tratamiento no cambie y ya la tenga.
 */
export function resolveItemVatInput(
  current: { treatment: VatTreatment | null; legalBasis: string | null },
  treatmentInput: VatTreatment | undefined,
  legalBasisInput: string | null | undefined,
  field: string,
): ItemVatValue {
  const currentTreatment = current.treatment ?? DEFAULT_CATALOG_ITEM_VAT_TREATMENT;
  const treatment = treatmentInput ?? currentTreatment;
  let legalBasis: string | null;
  if (legalBasisInput !== undefined) {
    legalBasis = legalBasisInput;
  } else if (treatment === currentTreatment && current.legalBasis) {
    legalBasis = current.legalBasis;
  } else {
    legalBasis = null;
  }
  if (!legalBasis) {
    if (treatment !== VatTreatment.STANDARD) {
      throw new BadRequestException({
        code: 'VAT_LEGAL_BASIS_REQUIRED',
        message: `Un tratamiento exento o excluido exige la base legal (${field}).`,
      });
    }
    legalBasis = DEFAULT_CATALOG_ITEM_VAT_LEGAL_BASIS;
  }
  return { treatment, legalBasis };
}

@Injectable()
export class CatalogService {
  private readonly logger = new Logger(CatalogService.name);

  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly eventEmitter: EventEmitter2,
    private readonly activeContractsCountPort: PlanActiveContractsCountReadPort,
  ) {}

  /**
   * Lista ítems del catálogo con paginación híbrida (ADR-064/065 Ola 6).
   * Orden default: name ASC, id ASC. Con `sort`: keyset coherente con el modo.
   * Planes en modo page: `sortBy`/`sortDir` sustituye el default si el campo está en lista blanca.
   * `total` = conjunto filtrado; cursor aplica después del filtro.
   * `page` y `cursor` excluyentes; sin ambos = primera página keyset.
   */
  async findAll(query: CatalogQueryDto): Promise<ListResponse<CatalogItemWithDetail>> {
    const { schemaName, tenantId } = TenantContext.getOrThrow();
    assertExclusivePageCursor(query);
    const {
      type,
      name,
      isActive,
      cursor,
      missingPrice,
      missingVatConcept,
      category,
      model,
      charge,
      sort,
      sortBy,
      sortDir,
    } = query;
    const limit = clampLimit(query.limit);
    const usePage = query.page !== undefined;
    const page = usePage ? clampPage(query.page!, limit).page : 1;
    const categoryRankSql = this._categoryRankSql('pd.category');

    const result = await runInTenantSchema(this.dataSource, schemaName, async (qr) => {
      const qb = qr.manager
        .createQueryBuilder(CatalogItem, 'ci')
        .where('ci.tenant_id = :tenantId', { tenantId })
        .andWhere('ci.deleted_at IS NULL');

      if (type) qb.andWhere('ci.type = :type', { type });
      if (name) {
        qb.andWhere('ci.name ILIKE :name ESCAPE :esc', {
          name: `%${escapePickerLikePattern(name)}%`,
          esc: '\\',
        });
      }
      if (isActive !== undefined) qb.andWhere('ci.is_active = :isActive', { isActive });

      // Chip «Sin precio vigente»: activos sin precio current RESIDENTIAL (misma semántica FE).
      if (missingPrice === true) {
        qb.andWhere('ci.is_active = true').andWhere(
          `NOT EXISTS (
            SELECT 1 FROM catalog_price_history ph
            WHERE ph.item_id = ci.id
              AND ph.is_current = true
              AND ph.customer_segment = :missingPriceSegment
          )`,
          { missingPriceSegment: CustomerSegment.RESIDENTIAL },
        );
      }

      if (missingVatConcept === true) {
        qb.andWhere('ci.vat_concept IS NULL');
      }

      const needsProductJoin =
        category !== undefined || model !== undefined || sort === 'CATEGORY_NAME';
      if (needsProductJoin) {
        // Filtro category/model: inner; solo sort CATEGORY_NAME: left (planes/servicios al final).
        if (category !== undefined || model !== undefined) {
          qb.innerJoin(ProductDetail, 'pd', 'pd.item_id = ci.id');
        } else {
          qb.leftJoin(ProductDetail, 'pd', 'pd.item_id = ci.id');
        }
        if (category !== undefined) {
          qb.andWhere('pd.category = :productCategory', { productCategory: category });
        }
        if (model === 'LOAN') {
          qb.andWhere('pd.is_loan = true');
        } else if (model === 'SALE') {
          qb.andWhere('pd.is_loan = false');
        }
      }

      if (charge !== undefined) {
        qb.innerJoin(ServiceDetail, 'sd', 'sd.item_id = ci.id').andWhere(
          'sd.charge_type = :chargeType',
          { chargeType: charge },
        );
      }

      const total = await qb.clone().getCount();

      if (usePage) {
        const planSort =
          type === CatalogItemType.PLAN
            ? this._applyPlanColumnSort(qb, sortBy, sortDir)
            : { appliedSortBy: null, appliedSortDir: null };

        if (!planSort.appliedSortBy) {
          this._applySortAndCursor(qb, sort, undefined, categoryRankSql);
        }

        // `offset`/`limit` y no `skip`/`take`: con joins, estos envuelven la consulta en un
        // SELECT DISTINCT que no resuelve columnas SQL ni expresiones en el ORDER BY. Los
        // detalles son 1:1 (UNIQUE item_id), así que el join no multiplica filas.
        const rows = await qb
          .offset((page - 1) * limit)
          .limit(limit)
          .getMany();
        const hydrated = await this._hydratePage(qr.manager, rows);
        return {
          data: hydrated,
          meta: buildPageMeta({
            total,
            page,
            limit,
            randomAccess: true,
            sortableFields: type === CatalogItemType.PLAN ? [...PLAN_CATALOG_SORTABLE_FIELDS] : [],
            sortBy: planSort.appliedSortBy ?? undefined,
            sortDir: planSort.appliedSortDir ?? undefined,
          }),
        };
      }

      this._applySortAndCursor(qb, sort, cursor, categoryRankSql);

      const rows = await qb.limit(limit + 1).getMany();

      const hasNext = rows.length > limit;
      const pageRows = hasNext ? rows.slice(0, limit) : rows;
      const hydrated = await this._hydratePage(qr.manager, pageRows);
      const last = pageRows[pageRows.length - 1];

      return {
        data: hydrated,
        meta: buildCursorMeta({
          nextCursor: this._buildNextCursor(sort, hasNext, last, hydrated[hydrated.length - 1]),
          total,
          limit,
          randomAccess: true,
        }),
      };
    });
    await this._attachActiveContractsCount(result.data);
    return result;
  }

  async findOne(id: string): Promise<CatalogItemWithDetail> {
    const { schemaName, tenantId } = TenantContext.getOrThrow();
    const entity = await runInTenantSchema(this.dataSource, schemaName, async (qr) => {
      const item = await qr.manager.findOne(CatalogItem, {
        where: { id, tenantId, deletedAt: IsNull() },
      });
      if (!item) return null;
      const [hydrated] = await this._hydratePage(qr.manager, [item]);
      return hydrated ?? { ...item };
    });
    if (!entity) throw new NotFoundException(`CatalogItem ${id} no encontrado`);
    await this._attachActiveContractsCount([entity]);
    return entity;
  }

  async create(dto: CreateCatalogItemDto): Promise<CatalogItemWithDetail> {
    const { schemaName, tenantId } = TenantContext.getOrThrow();
    if (!dto.vatConcept) {
      throw new BadRequestException('Para crear un ítem se requiere vatConcept');
    }
    this._validateDetailRequired(dto);
    this._assertVatFieldsMatchType(dto.type, dto);
    const isPlan = dto.type === CatalogItemType.PLAN;
    const itemVat = isPlan
      ? null
      : resolveItemVatInput(
          { treatment: null, legalBasis: null },
          dto.vatTreatment,
          dto.vatLegalBasis,
          'vatLegalBasis',
        );

    return runInTenantSchema(this.dataSource, schemaName, async (qr) => {
      const item = qr.manager.create(CatalogItem, {
        tenantId,
        type: dto.type,
        vatConcept: dto.vatConcept,
        vatTreatment: itemVat?.treatment ?? null,
        vatLegalBasis: itemVat?.legalBasis ?? null,
        name: dto.name,
        description: dto.description ?? null,
        taxClassificationId: dto.taxClassificationId ?? null,
        retentionApplicable: dto.retentionApplicable ?? false,
        isActive: true,
      });
      await qr.manager.save(CatalogItem, item);

      // Crear registro de detalle según el tipo
      const installationVat = await this._createDetail(qr.manager, item.id, dto);

      return {
        ...item,
        installationVatTreatment: installationVat?.treatment ?? null,
        installationVatLegalBasis: installationVat?.legalBasis ?? null,
        ...(isPlan && {
          networkType: dto.networkType ?? NetworkType.FIXED,
        }),
      };
    });
  }

  async update(id: string, dto: UpdateCatalogItemDto): Promise<CatalogItemWithDetail> {
    const { schemaName, tenantId } = TenantContext.getOrThrow();

    return runInTenantSchema(this.dataSource, schemaName, async (qr) => {
      const item = await qr.manager.findOne(CatalogItem, {
        where: { id, tenantId, deletedAt: IsNull() },
      });
      if (!item) throw new NotFoundException(`CatalogItem ${id} no encontrado`);

      this._assertVatFieldsMatchType(item.type, dto);
      const itemVat =
        item.type !== CatalogItemType.PLAN &&
        (dto.vatTreatment !== undefined || dto.vatLegalBasis !== undefined)
          ? resolveItemVatInput(
              { treatment: item.vatTreatment, legalBasis: item.vatLegalBasis },
              dto.vatTreatment,
              dto.vatLegalBasis,
              'vatLegalBasis',
            )
          : null;

      const wasActive = item.isActive;
      const before = { ...item };
      Object.assign(item, {
        ...(itemVat && { vatTreatment: itemVat.treatment, vatLegalBasis: itemVat.legalBasis }),
        ...(dto.name !== undefined && { name: dto.name }),
        ...(dto.vatConcept !== undefined && { vatConcept: dto.vatConcept }),
        ...(dto.description !== undefined && { description: dto.description }),
        ...(dto.taxClassificationId !== undefined && {
          taxClassificationId: dto.taxClassificationId,
        }),
        ...(dto.retentionApplicable !== undefined && {
          retentionApplicable: dto.retentionApplicable,
        }),
        ...(dto.isActive !== undefined && { isActive: dto.isActive }),
      });
      await qr.manager.save(CatalogItem, item);

      // Actualizar detalle específico — TypeORM lanza si se pasa un partial vacío {}; guardamos antes.
      if (item.type === CatalogItemType.PLAN) {
        let installationVat: ItemVatValue | null = null;
        if (
          dto.installationVatTreatment !== undefined ||
          dto.installationVatLegalBasis !== undefined
        ) {
          const currentDetail = await qr.manager.findOne(PlanDetail, { where: { itemId: id } });
          installationVat = resolveItemVatInput(
            {
              treatment: currentDetail?.installationVatTreatment ?? null,
              legalBasis: currentDetail?.installationVatLegalBasis ?? null,
            },
            dto.installationVatTreatment,
            dto.installationVatLegalBasis,
            'installationVatLegalBasis',
          );
        }
        const planUpdate = {
          ...(installationVat && {
            installationVatTreatment: installationVat.treatment,
            installationVatLegalBasis: installationVat.legalBasis,
          }),
          ...(dto.downloadSpeedMbps !== undefined && { downloadSpeedMbps: dto.downloadSpeedMbps }),
          ...(dto.uploadSpeedMbps !== undefined && { uploadSpeedMbps: dto.uploadSpeedMbps }),
          ...(dto.technology !== undefined && { technology: dto.technology }),
          ...(dto.installationRule !== undefined && { installationRule: dto.installationRule }),
          ...(dto.networkType !== undefined && { networkType: dto.networkType }),
        };
        if (Object.keys(planUpdate).length > 0) {
          await qr.manager.update(PlanDetail, { itemId: id }, planUpdate);
        }
      } else if (item.type === CatalogItemType.PRODUCT) {
        const productUpdate = {
          ...(dto.category !== undefined && { category: dto.category }),
          ...(dto.isLoan !== undefined && { isLoan: dto.isLoan }),
          ...(dto.requiresInventory !== undefined && { requiresInventory: dto.requiresInventory }),
        };
        if (Object.keys(productUpdate).length > 0) {
          await qr.manager.update(ProductDetail, { itemId: id }, productUpdate);
        }
      } else if (item.type === CatalogItemType.SERVICE) {
        const serviceUpdate = {
          ...(dto.chargeType !== undefined && { chargeType: dto.chargeType }),
        };
        if (Object.keys(serviceUpdate).length > 0) {
          await qr.manager.update(ServiceDetail, { itemId: id }, serviceUpdate);
        }
      }

      // Emitir evento si se desactivó el ítem
      if (wasActive && dto.isActive === false) {
        this.eventEmitter.emit(COMMERCIAL_EVENTS.ITEM_DEACTIVATED, {
          itemId: item.id,
          name: item.name,
          deactivatedBy: tenantId,
        });
      }

      const [hydrated] = await this._hydratePage(qr.manager, [item]);
      return declareAuditChanges(hydrated ?? item, before, item);
    });
  }

  /** Soft delete */
  async remove(id: string): Promise<void> {
    const { schemaName, tenantId } = TenantContext.getOrThrow();
    await runInTenantSchema(this.dataSource, schemaName, async (qr) => {
      const item = await qr.manager.findOne(CatalogItem, {
        where: { id, tenantId, deletedAt: IsNull() },
      });
      if (!item) throw new NotFoundException(`CatalogItem ${id} no encontrado`);
      item.deletedAt = new Date();
      item.isActive = false;
      await qr.manager.save(CatalogItem, item);
    });
  }

  // ─── Helpers ──────────────────────────────────────────────────────────────

  /**
   * Agrega `activeContractsCount` a las filas de plan con una sola consulta agrupada, fuera de la
   * transacción del listado: un error SQL del puerto abortaría esa transacción, y el puerto abre
   * la suya. Si falla, las filas llevan `null` y el listado responde igual. El log no lleva datos
   * personales ni ids.
   */
  private async _attachActiveContractsCount(rows: CatalogItemWithDetail[]): Promise<void> {
    const plans = rows.filter((row) => row.type === CatalogItemType.PLAN);
    if (plans.length === 0) return;
    try {
      const counts = await this.activeContractsCountPort.countActiveByPlanIds(
        plans.map((plan) => plan.id),
      );
      for (const plan of plans) plan.activeContractsCount = counts.get(plan.id.toLowerCase()) ?? 0;
    } catch (error) {
      this.logger.warn(
        `commercial.catalog.active_contracts_count_failed ${summarizeErrorForLog(error)}`,
      );
      for (const plan of plans) plan.activeContractsCount = null;
    }
  }

  /** CASE WHEN alineado a chips FE / ProductCategory. */
  private _categoryRankSql(columnExpr: string): string {
    const whens = CATALOG_CATEGORY_SORT_ORDER.map(
      (cat, index) => `WHEN '${cat}' THEN ${index}`,
    ).join(' ');
    return `CASE ${columnExpr} ${whens} ELSE ${CATALOG_CATEGORY_SORT_ORDER.length} END`;
  }

  /**
   * Precio vigente RESIDENTIAL (mismo criterio que la hidratación de listado).
   * Subconsulta: evita duplicar filas si se uniera `catalog_price_history`.
   */
  private _currentResidentialPriceExpr(column: 'base_price' | 'installation_fee'): string {
    return `(SELECT ph.${column} FROM catalog_price_history ph
      WHERE ph.item_id = ci.id
        AND ph.is_current = true
        AND ph.customer_segment = 'RESIDENTIAL'
      LIMIT 1)`;
  }

  /**
   * Columna de plan_details para ORDER BY.
   * Subconsulta: no depende de los joins que agregan los filtros de `findAll`.
   */
  private _planDetailSortExpr(column: 'technology' | 'download_speed_mbps'): string {
    return `(SELECT pld.${column} FROM plan_details pld WHERE pld.item_id = ci.id LIMIT 1)`;
  }

  private _applyPlanColumnSort(
    qb: SelectQueryBuilder<CatalogItem>,
    sortBy?: string,
    sortDir?: 'asc' | 'desc',
  ) {
    if (!isPlanCatalogSortField(sortBy)) {
      return { appliedSortBy: null, appliedSortDir: null };
    }

    const dir = sortDir ?? 'asc';
    const sqlDir = dir.toUpperCase() as 'ASC' | 'DESC';

    if (sortBy === 'downloadSpeedMbps' || sortBy === 'technology') {
      const column = sortBy === 'downloadSpeedMbps' ? 'download_speed_mbps' : 'technology';
      qb.orderBy(this._planDetailSortExpr(column), sqlDir, 'NULLS LAST');
      qb.addOrderBy('ci.id', sqlDir);
      return { appliedSortBy: sortBy, appliedSortDir: dir };
    }

    if (sortBy === 'basePrice' || sortBy === 'installationFee') {
      const priceColumn = sortBy === 'basePrice' ? 'base_price' : 'installation_fee';
      qb.orderBy(this._currentResidentialPriceExpr(priceColumn), sqlDir, 'NULLS LAST');
      qb.addOrderBy('ci.id', sqlDir);
      return { appliedSortBy: sortBy, appliedSortDir: dir };
    }

    const itemColumn =
      sortBy === 'isActive'
        ? 'ci.is_active'
        : sortBy === 'createdAt'
          ? 'ci.created_at'
          : sortBy === 'updatedAt'
            ? 'ci.updated_at'
            : `ci.${sortBy}`;
    if (sortBy === 'description') {
      qb.orderBy(itemColumn, sqlDir, 'NULLS LAST');
    } else {
      qb.orderBy(itemColumn, sqlDir);
    }
    qb.addOrderBy('ci.id', sqlDir);
    return { appliedSortBy: sortBy, appliedSortDir: dir };
  }

  private _applySortAndCursor(
    qb: SelectQueryBuilder<CatalogItem>,
    sort: CatalogSortMode | undefined,
    cursor: string | undefined,
    categoryRankSql: string,
  ): void {
    if (sort === 'RECENTLY_UPDATED') {
      if (cursor) {
        qb.andWhere(
          dateIdDescCursorWhere('catalog_items', 'ci', 'updated_at'),
          dateIdDescCursorParams(cursor),
        );
      }
      qb.orderBy('ci.updated_at', 'DESC').addOrderBy('ci.id', 'DESC');
      return;
    }

    if (sort === 'ACTIVE_NAME') {
      if (cursor) {
        const decoded = decodeActiveNameIdCursor(cursor);
        qb.andWhere(
          `(ci.is_active < :cursorActive
            OR (ci.is_active = :cursorActive AND ci.name > :cursorName)
            OR (ci.is_active = :cursorActive AND ci.name = :cursorName AND ci.id > :cursorId))`,
          {
            cursorActive: decoded.a === 1,
            cursorName: decoded.n,
            cursorId: decoded.i,
          },
        );
      }
      qb.orderBy('ci.is_active', 'DESC').addOrderBy('ci.name', 'ASC').addOrderBy('ci.id', 'ASC');
      return;
    }

    if (sort === 'CATEGORY_NAME') {
      if (cursor) {
        const decoded = decodeCategoryRankNameIdCursor(cursor);
        qb.andWhere(
          `((${categoryRankSql}) > :cursorRank
            OR ((${categoryRankSql}) = :cursorRank AND ci.name > :cursorName)
            OR ((${categoryRankSql}) = :cursorRank AND ci.name = :cursorName AND ci.id > :cursorId))`,
          {
            cursorRank: decoded.r,
            cursorName: decoded.n,
            cursorId: decoded.i,
          },
        );
      }
      qb.orderBy(categoryRankSql, 'ASC').addOrderBy('ci.name', 'ASC').addOrderBy('ci.id', 'ASC');
      return;
    }

    if (cursor) {
      const decoded = decodeNameIdCursor(cursor);
      qb.andWhere('(ci.name > :cursorName OR (ci.name = :cursorName AND ci.id > :cursorId))', {
        cursorName: decoded.n,
        cursorId: decoded.i,
      });
    }
    qb.orderBy('ci.name', 'ASC').addOrderBy('ci.id', 'ASC');
  }

  private _buildNextCursor(
    sort: CatalogSortMode | undefined,
    hasNext: boolean,
    last: CatalogItem | undefined,
    lastHydrated: CatalogItemWithDetail | undefined,
  ): string | null {
    if (!hasNext || !last) return null;

    if (sort === 'RECENTLY_UPDATED') {
      return buildDateIdNextCursor(true, { date: last.updatedAt, id: last.id });
    }

    if (sort === 'ACTIVE_NAME') {
      return buildActiveNameIdNextCursor(true, {
        isActive: last.isActive,
        name: last.name,
        id: last.id,
      });
    }

    if (sort === 'CATEGORY_NAME') {
      const category = lastHydrated?.category;
      const rank =
        category != null
          ? CATALOG_CATEGORY_SORT_ORDER.indexOf(
              category as (typeof CATALOG_CATEGORY_SORT_ORDER)[number],
            )
          : CATALOG_CATEGORY_SORT_ORDER.length;
      return buildCategoryRankNameIdNextCursor(true, {
        rank: rank < 0 ? CATALOG_CATEGORY_SORT_ORDER.length : rank,
        name: last.name,
        id: last.id,
      });
    }

    return buildNameIdNextCursor(true, last);
  }

  private _validateDetailRequired(dto: CreateCatalogItemDto): void {
    if (dto.type === CatalogItemType.PLAN) {
      if (!dto.downloadSpeedMbps || !dto.uploadSpeedMbps || !dto.technology) {
        throw new BadRequestException(
          'Para type=PLAN se requieren downloadSpeedMbps, uploadSpeedMbps y technology',
        );
      }
    } else if (dto.type === CatalogItemType.PRODUCT) {
      if (!dto.category) {
        throw new BadRequestException('Para type=PRODUCT se requiere category');
      }
    } else if (dto.type === CatalogItemType.SERVICE) {
      if (!dto.chargeType) {
        throw new BadRequestException('Para type=SERVICE se requiere chargeType');
      }
    }
  }

  /**
   * El IVA de producto o servicio no aplica a un plan (su internet sigue el estrato, ADR-093) y el
   * IVA de la instalación solo aplica a un plan (spec MOD14 2026-11-12 R1/R2).
   */
  private _assertVatFieldsMatchType(
    type: CatalogItemType,
    dto: Pick<
      CreateCatalogItemDto,
      'vatTreatment' | 'vatLegalBasis' | 'installationVatTreatment' | 'installationVatLegalBasis'
    >,
  ): void {
    const isPlan = type === CatalogItemType.PLAN;
    if (isPlan && (dto.vatTreatment !== undefined || dto.vatLegalBasis !== undefined)) {
      throw new BadRequestException({
        code: 'VAT_TREATMENT_NOT_APPLICABLE',
        message:
          'El IVA del internet de un plan sigue el estrato; para la instalación usa installationVatTreatment.',
      });
    }
    if (
      !isPlan &&
      (dto.installationVatTreatment !== undefined || dto.installationVatLegalBasis !== undefined)
    ) {
      throw new BadRequestException({
        code: 'INSTALLATION_VAT_NOT_APPLICABLE',
        message: 'El IVA de la instalación solo aplica a un plan.',
      });
    }
  }

  private async _createDetail(
    manager: DataSource['manager'],
    itemId: string,
    dto: CreateCatalogItemDto,
  ): Promise<ItemVatValue | null> {
    if (dto.type === CatalogItemType.PLAN) {
      const installationVat = resolveItemVatInput(
        { treatment: null, legalBasis: null },
        dto.installationVatTreatment,
        dto.installationVatLegalBasis,
        'installationVatLegalBasis',
      );
      const detail = manager.create(PlanDetail, {
        itemId,
        networkType: dto.networkType ?? NetworkType.FIXED,
        downloadSpeedMbps: dto.downloadSpeedMbps!,
        uploadSpeedMbps: dto.uploadSpeedMbps!,
        technology: dto.technology!,
        installationRule: dto.installationRule ?? InstallationRule.ALWAYS,
        installationVatTreatment: installationVat.treatment,
        installationVatLegalBasis: installationVat.legalBasis,
      });
      await manager.save(PlanDetail, detail);
      return installationVat;
    } else if (dto.type === CatalogItemType.PRODUCT) {
      const detail = manager.create(ProductDetail, {
        itemId,
        category: dto.category!,
        isLoan: dto.isLoan ?? false,
        requiresInventory: dto.requiresInventory ?? false,
      });
      await manager.save(ProductDetail, detail);
    } else if (dto.type === CatalogItemType.SERVICE) {
      const detail = manager.create(ServiceDetail, {
        itemId,
        chargeType: dto.chargeType!,
      });
      await manager.save(ServiceDetail, detail);
    }
    return null;
  }

  private async _hydratePage(
    manager: DataSource['manager'],
    items: CatalogItem[],
  ): Promise<CatalogItemWithDetail[]> {
    if (!items.length) return [];

    const ids = items.map((item) => item.id);
    const planDetails = await manager
      .createQueryBuilder(PlanDetail, 'pd')
      .where('pd.item_id = ANY(:ids)', { ids })
      .getMany();
    const productDetails = await manager
      .createQueryBuilder(ProductDetail, 'prd')
      .where('prd.item_id = ANY(:ids)', { ids })
      .getMany();
    const serviceDetails = await manager
      .createQueryBuilder(ServiceDetail, 'sd')
      .where('sd.item_id = ANY(:ids)', { ids })
      .getMany();
    const prices = await manager
      .createQueryBuilder(CatalogPriceHistory, 'ph')
      .where('ph.item_id = ANY(:ids)', { ids })
      .andWhere('ph.customer_segment = :segment', { segment: CustomerSegment.RESIDENTIAL })
      .andWhere('ph.is_current = true')
      .getMany();

    const planMap = new Map(planDetails.map((row) => [row.itemId, row]));
    const productMap = new Map(productDetails.map((row) => [row.itemId, row]));
    const serviceMap = new Map(serviceDetails.map((row) => [row.itemId, row]));
    const priceMap = new Map(prices.map((row) => [row.itemId, row]));

    return items.map((item) => {
      const price = priceMap.get(item.id);
      const isPlan = item.type === CatalogItemType.PLAN;
      const base: CatalogItemWithDetail = {
        ...item,
        // D2: un producto o servicio sin tratamiento propio se cobra a STANDARD 19 %.
        vatTreatment: isPlan ? null : (item.vatTreatment ?? DEFAULT_CATALOG_ITEM_VAT_TREATMENT),
        vatLegalBasis: isPlan ? null : (item.vatLegalBasis ?? DEFAULT_CATALOG_ITEM_VAT_LEGAL_BASIS),
        installationVatTreatment: null,
        installationVatLegalBasis: null,
        currentPrice: price?.basePrice ?? null,
        installationFee: price?.installationFee ?? null,
      };

      if (isPlan) {
        const detail = planMap.get(item.id);
        return {
          ...base,
          installationVatTreatment:
            detail?.installationVatTreatment ?? DEFAULT_CATALOG_ITEM_VAT_TREATMENT,
          installationVatLegalBasis:
            detail?.installationVatLegalBasis ?? DEFAULT_CATALOG_ITEM_VAT_LEGAL_BASIS,
          downloadSpeedMbps: detail?.downloadSpeedMbps,
          uploadSpeedMbps: detail?.uploadSpeedMbps,
          technology: detail?.technology,
          networkType: detail?.networkType ?? NetworkType.FIXED,
          installationRule: detail?.installationRule,
        };
      }

      if (item.type === CatalogItemType.PRODUCT) {
        const detail = productMap.get(item.id);
        return {
          ...base,
          category: detail?.category,
          isLoan: detail?.isLoan,
          requiresInventory: detail?.requiresInventory,
        };
      }

      const detail = serviceMap.get(item.id);
      return {
        ...base,
        chargeType: detail?.chargeType,
      };
    });
  }

  /**
   * Lookup typeahead E-4 para pickers de catálogo (planes / productos / servicios).
   * `q` vacío o ausente → listado top-N (máx. 20) del universo filtrado por tipo y
   * estado, ordenado por nombre: el FE despliega esa lista al abrir el picker.
   * `total` = coincidencias del filtro (con q vacío, universo completo del contexto).
   */
  async searchForPicker(params: {
    type: CatalogItemType;
    q?: string | undefined;
    isActive?: boolean | undefined;
    limit?: number | undefined;
  }): Promise<PickerSearchResult> {
    const { schemaName, tenantId } = TenantContext.getOrThrow();
    const limit = clampPickerSearchLimit(params.limit);
    const q = normalizePickerQuery(params.q);
    const isActive = params.isActive ?? true;

    return runInTenantSchema(this.dataSource, schemaName, async (qr) => {
      const like = `%${escapePickerLikePattern(q)}%`;
      const isPlan = params.type === CatalogItemType.PLAN;

      const qb = qr.manager
        .createQueryBuilder(CatalogItem, 'ci')
        .where('ci.tenant_id = :tenantId', { tenantId })
        .andWhere('ci.deleted_at IS NULL')
        .andWhere('ci.type = :type', { type: params.type })
        .andWhere('ci.is_active = :isActive', { isActive });

      if (isPlan) {
        // Planes se distinguen por tecnología y velocidades: busca también en plan_details.
        qb.leftJoin(PlanDetail, 'pd', 'pd.item_id = ci.id').andWhere(
          '(ci.name ILIKE :like ESCAPE :esc OR pd.technology ILIKE :like ESCAPE :esc)',
          { like, esc: '\\' },
        );
      } else {
        qb.andWhere('ci.name ILIKE :like ESCAPE :esc', { like, esc: '\\' });
      }

      const total = await qb.clone().getCount();

      const rows = await qb
        .orderBy('ci.name', 'ASC')
        .addOrderBy('ci.id', 'ASC')
        .take(limit)
        .getMany();

      // Sin coincidencias: evitar `IN ()` (error de sintaxis) en el detalle de planes.
      if (rows.length === 0) {
        return { data: [], total };
      }

      if (!isPlan) {
        return {
          data: rows.map((item) => ({
            id: item.id,
            label: item.name,
            sublabel: item.isActive ? 'Activo' : 'Inactivo',
          })),
          total,
        };
      }

      // Sublabel con tecnología y velocidades para distinguir planes homónimos.
      const planDetails = await qr.manager
        .createQueryBuilder(PlanDetail, 'pd')
        .where('pd.item_id IN (:...ids)', { ids: rows.map((item) => item.id) })
        .getMany();
      const detailByItemId = new Map(planDetails.map((detail) => [detail.itemId, detail]));

      return {
        data: rows.map((item) => {
          const detail = detailByItemId.get(item.id);
          return {
            id: item.id,
            label: item.name,
            sublabel: detail
              ? `${detail.technology} · ↓${detail.downloadSpeedMbps}Mbps · ↑${detail.uploadSpeedMbps}Mbps`
              : item.isActive
                ? 'Activo'
                : 'Inactivo',
          };
        }),
        total,
      };
    });
  }
}
