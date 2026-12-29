import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, EntityManager, In } from 'typeorm';
import {
  PurchaseOrder,
  PurchaseOrderLine,
  PurchaseRequest,
  PurchaseRequestLine,
  PurchaseRequestLineAward,
  PurchaseRfq,
  PurchaseRfqInvitation,
  SupplierQuote,
  SupplierQuoteLine,
  SupplierQuoteTax,
  SupplierProfile,
  TenantContext,
  runInTenantSchema,
} from '@iwana/db';
import {
  PURCHASE_REQUEST_KPI_PRESETS,
  type PurchaseRequestKpiPreset,
  type PurchaseRequestSummary,
  PurchaseOrderStatus,
  PurchaseRequestAwardCoverage,
  PurchaseRequestFulfillmentStatus,
  PurchaseRequestLineStatus,
  PurchaseRfqStatus,
  PurchaseRequestPriority,
  PurchaseRequestStatus,
  TaxContext,
  TaxQuoteEffect,
} from '@iwana/shared';
import {
  TaxCatalogReadPort,
  type TaxDefinitionSnapshot,
} from '../../taxation/ports/tax-catalog-read.port';
import { type SupplierQuoteTaxApiSnapshot } from '../utils/quote-tax-calc';
import { resolvePurchaseRequestFulfillment } from '../utils/purchase-request-fulfillment';
import { resolveAwardCoverage } from '../utils/purchase-request-award-coverage';
import { resolvePurchaseRequestEstimate } from '../utils/purchase-request-estimate';
import {
  ListPurchaseRequestsQueryInput,
  ListPurchaseRequestsQuerySchema,
  SearchSuppliersQueryInput,
} from '../dto';
import { SupplierPartyPort, type SupplierPartySummary } from '../ports/supplier-party.port';
import {
  assertExclusivePageCursor,
  buildCursorMeta,
  buildPageMeta,
  clampInventoryLimit,
  dateIdDescCursorParams,
  dateIdDescCursorWhere,
  sliceDateIdDescPage,
} from '../../../common/pagination';
import { clampPage } from '../../../common/pagination/clamp-page';
import type { ListResponse } from '@iwana/shared';
import { PurchasingPolicyService } from './purchasing-policy.service';
import { ACTIVE_RFQ_STATUSES } from './rfq.service';

function toNumeric(value: string | number | null | undefined): number {
  if (typeof value === 'number') {
    return value;
  }

  return Number.parseFloat(value ?? '0');
}

function toPresetBaseRate(value: string | null): number | null {
  if (value == null || String(value).trim() === '') {
    return null;
  }
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function mapPurchaseTaxPreset(snapshot: TaxDefinitionSnapshot) {
  return {
    code: snapshot.code,
    name: snapshot.name,
    category: snapshot.category,
    baseRate: toPresetBaseRate(snapshot.baseRate),
    treatment: snapshot.treatment,
    context: snapshot.context,
  };
}

function resolveQuotePayableAmount(quote: SupplierQuote): string {
  if (quote.payableAmount != null && String(quote.payableAmount).trim() !== '') {
    return String(quote.payableAmount);
  }
  const amount = toNumeric(quote.amount);
  const shipping = toNumeric(quote.shippingCost);
  if (quote.shippingArrangement === 'PAY_CARRIER' || quote.shippingArrangement === 'FREE') {
    return amount.toFixed(2);
  }
  return (amount + shipping).toFixed(2);
}

function mapPersistedQuoteTax(
  row: SupplierQuoteTax,
  catalogByCode: Map<string, TaxDefinitionSnapshot>,
): SupplierQuoteTaxApiSnapshot {
  const preset = catalogByCode.get(row.taxCode);
  const effect =
    row.effect === TaxQuoteEffect.ADD || row.effect === TaxQuoteEffect.WITHHOLD
      ? row.effect
      : TaxQuoteEffect.WITHHOLD;
  return {
    code: row.taxCode,
    name: preset?.name ?? row.taxCode,
    category: row.taxCategory,
    effect,
    applies: true,
    rate: row.rate,
    baseAmount: row.baseAmount,
    taxAmount: row.taxAmount,
  };
}

/** Normaliza columnas `date` de TypeORM/pg a YYYY-MM-DD. */
function toDateOnlyString(value: string | Date | null | undefined): string | null {
  if (value == null || value === '') {
    return null;
  }
  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) {
      return null;
    }
    return value.toISOString().slice(0, 10);
  }
  const trimmed = String(value).trim();
  return trimmed.length >= 10 ? trimmed.slice(0, 10) : null;
}

/**
 * Fila de listado: la entidad tal cual más los ejes derivados de abastecimiento
 * y de cobertura de adjudicación. Ninguno se persiste (ver
 * `resolvePurchaseRequestFulfillment` y `resolveAwardCoverage`).
 */
interface RequestFulfillment {
  fulfillmentStatus: PurchaseRequestFulfillmentStatus;
  /** Alguna orden se cerró con cantidades sin recibir. */
  closedWithShortage: boolean;
}

export type PurchaseRequestListRow = PurchaseRequest &
  RequestFulfillment & {
    awardCoverage: PurchaseRequestAwardCoverage;
  };

type WhereClause = [sql: string, params?: Record<string, unknown>];

/**
 * Única definición de cada preset KPI, compartida por el listado y el resumen.
 * Los nombres de parámetro no se repiten entre presets: el resumen los une en una consulta.
 */
function kpiPresetClauses(preset: PurchaseRequestKpiPreset, tenantId: string): WhereClause[] {
  switch (preset) {
    case 'pendingQuotes':
      return [
        [
          'request.status IN (:...pendingQuoteStatuses)',
          {
            pendingQuoteStatuses: [
              PurchaseRequestStatus.DRAFT,
              PurchaseRequestStatus.PENDING_QUOTES,
            ],
          },
        ],
      ];
    case 'pendingApproval':
      return [
        [
          'request.status = :pendingApprovalStatus',
          { pendingApprovalStatus: PurchaseRequestStatus.PENDING_APPROVAL },
        ],
      ];
    case 'readyForPo':
      return [
        [
          'request.status = :readyForPoStatus',
          { readyForPoStatus: PurchaseRequestStatus.APPROVED },
        ],
      ];
    case 'pendingReceipt':
      // Por recibir = CONVERTED_TO_PO con al menos una orden recepcionable.
      // Sin este EXISTS, una PR totalmente recibida (PO FULLY_RECEIVED/CLOSED)
      // seguía contando como "Por recibir" aunque el workbench ya la muestra
      // como cerrada (ver getPurchaseNextAction). Misma definición que el
      // workbench: órdenes en APPROVED o PARTIALLY_RECEIVED.
      return [
        [
          'request.status = :pendingReceiptStatus',
          { pendingReceiptStatus: PurchaseRequestStatus.CONVERTED_TO_PO },
        ],
        [
          `EXISTS (SELECT 1 FROM purchase_orders po WHERE po.purchase_request_id = request.id AND po.tenant_id = :pendingReceiptTenantId AND po.status IN (:...pendingReceiptOrderStatuses))`,
          {
            pendingReceiptTenantId: tenantId,
            pendingReceiptOrderStatuses: [
              PurchaseOrderStatus.APPROVED,
              PurchaseOrderStatus.PARTIALLY_RECEIVED,
            ],
          },
        ],
      ];
    case 'urgent': {
      // Urgentes en trámite: ni canceladas, ni rechazadas, ni recibidas por completo.
      // Completa = CONVERTED_TO_PO y RECEIVED según `resolvePurchaseRequestFulfillment`: con
      // cobertura parcial (ADR-087 D3/D6) puede haber órdenes recibidas y líneas por ordenar.
      const orderExists = (statusesParam: string) =>
        `EXISTS (SELECT 1 FROM purchase_orders po WHERE po.purchase_request_id = request.id AND po.tenant_id = :urgentTenantId AND po.status IN (:...${statusesParam}))`;
      return [
        ['request.priority = :urgentPriority', { urgentPriority: PurchaseRequestPriority.URGENT }],
        [
          'request.status NOT IN (:...urgentDiscardedStatuses)',
          {
            urgentDiscardedStatuses: [
              PurchaseRequestStatus.CANCELLED,
              PurchaseRequestStatus.REJECTED,
            ],
          },
        ],
        [
          `NOT (request.status = :urgentConvertedStatus AND ${orderExists('urgentReceivedOrderStatuses')} AND NOT ${orderExists('urgentInTransitOrderStatuses')})`,
          {
            urgentTenantId: tenantId,
            urgentConvertedStatus: PurchaseRequestStatus.CONVERTED_TO_PO,
            urgentReceivedOrderStatuses: [
              PurchaseOrderStatus.FULLY_RECEIVED,
              PurchaseOrderStatus.CLOSED,
            ],
            urgentInTransitOrderStatuses: [
              PurchaseOrderStatus.APPROVED,
              PurchaseOrderStatus.PARTIALLY_RECEIVED,
            ],
          },
        ],
      ];
    }
    case 'overdue':
      return [
        ['request.needed_by_date IS NOT NULL'],
        ['request.needed_by_date < CURRENT_DATE'],
        [
          'request.status NOT IN (:...overdueTerminalStatuses)',
          {
            overdueTerminalStatuses: [
              PurchaseRequestStatus.CONVERTED_TO_PO,
              PurchaseRequestStatus.CANCELLED,
              PurchaseRequestStatus.REJECTED,
            ],
          },
        ],
      ];
  }
}

@Injectable()
export class PurchasingQueryService {
  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly supplierPartyPort: SupplierPartyPort,
    private readonly purchasingPolicyService: PurchasingPolicyService,
    @Inject(TaxCatalogReadPort) private readonly taxCatalogPort: TaxCatalogReadPort,
  ) {}

  /**
   * Resuelve el eje de abastecimiento de una página de solicitudes con UNA sola
   * consulta agregada sobre `purchase_orders` (nada de N+1). El agrupado por
   * solicitud+estado acota las filas a lo mínimo necesario para el resolutor.
   */
  private async resolveFulfillmentByRequestId(
    manager: EntityManager,
    tenantId: string,
    requestIds: readonly string[],
  ): Promise<Map<string, RequestFulfillment>> {
    if (requestIds.length === 0) {
      return new Map();
    }

    const rows = await manager
      .createQueryBuilder(PurchaseOrder, 'po')
      .select('po.purchase_request_id', 'purchaseRequestId')
      .addSelect('po.status', 'status')
      .addSelect(
        `BOOL_OR(po.status = 'CLOSED' AND EXISTS (
           SELECT 1 FROM purchase_order_lines pol
            WHERE pol.tenant_id = po.tenant_id AND pol.purchase_order_id = po.id
              AND pol.received_quantity < pol.quantity))`,
        'closedWithShortage',
      )
      .where('po.tenant_id = :tenantId', { tenantId })
      .andWhere('po.purchase_request_id IN (:...requestIds)', { requestIds })
      .groupBy('po.purchase_request_id')
      .addGroupBy('po.status')
      .getRawMany<{
        purchaseRequestId: string;
        status: PurchaseOrderStatus;
        closedWithShortage: boolean;
      }>();

    const rowsByRequestId = new Map<string, typeof rows>();
    for (const row of rows) {
      const bucket = rowsByRequestId.get(row.purchaseRequestId) ?? [];
      bucket.push(row);
      rowsByRequestId.set(row.purchaseRequestId, bucket);
    }

    const fulfillmentByRequestId = new Map<string, RequestFulfillment>();
    for (const [requestId, orders] of rowsByRequestId) {
      fulfillmentByRequestId.set(requestId, {
        fulfillmentStatus: resolvePurchaseRequestFulfillment(orders.map((order) => order.status)),
        closedWithShortage: orders.some((order) => order.closedWithShortage),
      });
    }

    return fulfillmentByRequestId;
  }

  /**
   * Resuelve el eje de cobertura de adjudicación (ADR-087, propuesto, D1) de
   * una página de solicitudes con UNA SOLA consulta agregada sobre
   * `purchase_request_lines` — nunca una consulta por solicitud
   * (Impacto/Escala). Agrupa por solicitud + estado de línea, bucketiza en Map
   * y resuelve con `resolveAwardCoverage` (el agrupado reduce las filas al
   * mínimo que el resolutor necesita).
   */
  private async resolveAwardCoverageByRequestId(
    manager: EntityManager,
    tenantId: string,
    requestIds: readonly string[],
  ): Promise<Map<string, PurchaseRequestAwardCoverage>> {
    if (requestIds.length === 0) {
      return new Map();
    }

    const rows = await manager
      .createQueryBuilder(PurchaseRequestLine, 'line')
      .select('line.purchase_request_id', 'purchaseRequestId')
      .addSelect('line.line_status', 'lineStatus')
      .where('line.tenant_id = :tenantId', { tenantId })
      .andWhere('line.purchase_request_id IN (:...requestIds)', { requestIds })
      .groupBy('line.purchase_request_id')
      .addGroupBy('line.line_status')
      .getRawMany<{ purchaseRequestId: string; lineStatus: PurchaseRequestLineStatus }>();

    const statusesByRequestId = new Map<string, PurchaseRequestLineStatus[]>();
    for (const row of rows) {
      const bucket = statusesByRequestId.get(row.purchaseRequestId) ?? [];
      bucket.push(row.lineStatus);
      statusesByRequestId.set(row.purchaseRequestId, bucket);
    }

    const coverageByRequestId = new Map<string, PurchaseRequestAwardCoverage>();
    for (const [requestId, lineStatuses] of statusesByRequestId) {
      coverageByRequestId.set(
        requestId,
        resolveAwardCoverage(lineStatuses.map((lineStatus) => ({ lineStatus }))),
      );
    }

    return coverageByRequestId;
  }

  /**
   * Adjunta AMBOS ejes derivados (abastecimiento + cobertura de adjudicación)
   * con dos consultas agregadas por página, sin alterar la forma del resto de
   * la entidad.
   */
  private async attachDerivedAxes(
    manager: EntityManager,
    tenantId: string,
    requests: PurchaseRequest[],
  ): Promise<PurchaseRequestListRow[]> {
    const requestIds = requests.map((request) => request.id);
    const fulfillmentByRequestId = await this.resolveFulfillmentByRequestId(
      manager,
      tenantId,
      requestIds,
    );
    const coverageByRequestId = await this.resolveAwardCoverageByRequestId(
      manager,
      tenantId,
      requestIds,
    );

    return requests.map((request) =>
      Object.assign(request, {
        ...(fulfillmentByRequestId.get(request.id) ?? {
          fulfillmentStatus: PurchaseRequestFulfillmentStatus.NOT_ORDERED,
          closedWithShortage: false,
        }),
        awardCoverage:
          coverageByRequestId.get(request.id) ?? PurchaseRequestAwardCoverage.NOT_AWARDED,
      }),
    );
  }

  async listRequests(
    query: ListPurchaseRequestsQueryInput,
  ): Promise<ListResponse<PurchaseRequestListRow>> {
    const { tenantId, schemaName } = TenantContext.getOrThrow();
    const validated = ListPurchaseRequestsQuerySchema.parse(query);
    assertExclusivePageCursor(validated);
    const limit = clampInventoryLimit(validated.limit);
    const usePage = validated.page !== undefined;
    const page = usePage ? clampPage(validated.page!, limit).page : 1;

    return runInTenantSchema(this.dataSource, schemaName, async (qr) => {
      const qb = qr.manager
        .createQueryBuilder(PurchaseRequest, 'request')
        .where('request.tenant_id = :tenantId', { tenantId });

      if (validated.requestType) {
        qb.andWhere('request.request_type = :requestType', { requestType: validated.requestType });
      }

      // Los cuatro presets por estado prevalecen sobre `status`.
      const { kpiPreset } = validated;
      const isStatusPreset =
        kpiPreset !== undefined && kpiPreset !== 'urgent' && kpiPreset !== 'overdue';

      if (!isStatusPreset && validated.status) {
        qb.andWhere('request.status = :status', { status: validated.status });
      }

      if (validated.priority) {
        qb.andWhere('request.priority = :priority', { priority: validated.priority });
      }

      // Otra prioridad explícita prevalece sobre `urgent`. `priority=URGENT` no lo anula:
      // el portal envía ambos y la lista debe coincidir con la cifra del resumen.
      const otherPriority =
        validated.priority !== undefined && validated.priority !== PurchaseRequestPriority.URGENT;
      if (kpiPreset && !(kpiPreset === 'urgent' && otherPriority)) {
        for (const clause of kpiPresetClauses(kpiPreset, tenantId)) {
          qb.andWhere(...clause);
        }
      }

      if (validated.requestingArea) {
        qb.andWhere('LOWER(request.requesting_area) LIKE :requestingArea', {
          requestingArea: `%${validated.requestingArea.trim().toLowerCase()}%`,
        });
      }

      if (validated.search) {
        const needle = `%${validated.search.trim().toLowerCase()}%`;
        qb.andWhere(
          `(LOWER(request.request_number) LIKE :purchaseSearch
            OR LOWER(request.title) LIKE :purchaseSearch
            OR LOWER(COALESCE(request.requesting_area, '')) LIKE :purchaseSearch)`,
          { purchaseSearch: needle },
        );
      }

      const total = await qb.clone().getCount();

      qb.orderBy('request.created_at', 'DESC').addOrderBy('request.id', 'DESC');

      if (usePage) {
        const rows = await qb
          .skip((page - 1) * limit)
          .take(limit)
          .getMany();
        return {
          data: await this.attachDerivedAxes(qr.manager, tenantId, rows),
          meta: buildPageMeta({
            total,
            page,
            limit,
            randomAccess: false,
            sortableFields: [],
          }),
        };
      }

      if (validated.cursor) {
        qb.andWhere(
          dateIdDescCursorWhere('purchase_requests', 'request', 'created_at'),
          dateIdDescCursorParams(validated.cursor),
        );
      }

      const rows = await qb.take(limit + 1).getMany();
      const { data, nextCursor } = sliceDateIdDescPage(rows, limit, (row) => row.createdAt);
      return {
        data: await this.attachDerivedAxes(qr.manager, tenantId, data),
        meta: buildCursorMeta({
          nextCursor,
          total,
          limit,
        }),
      };
    });
  }

  /** Totales del tenant por preset, sin filtros, en una sola consulta agregada. */
  async getRequestSummary(): Promise<PurchaseRequestSummary> {
    const { tenantId, schemaName } = TenantContext.getOrThrow();

    return runInTenantSchema(this.dataSource, schemaName, async (qr) => {
      const qb = qr.manager
        .createQueryBuilder(PurchaseRequest, 'request')
        .select([])
        .where('request.tenant_id = :tenantId', { tenantId });

      for (const preset of PURCHASE_REQUEST_KPI_PRESETS) {
        const clauses = kpiPresetClauses(preset, tenantId);
        const predicate = clauses.map(([sql]) => `(${sql})`).join(' AND ');
        qb.addSelect(`COUNT(*) FILTER (WHERE ${predicate})`, preset);
        for (const [, params] of clauses) {
          qb.setParameters(params ?? {});
        }
      }

      const row = await qb.getRawOne<Record<PurchaseRequestKpiPreset, string>>();

      return Object.fromEntries(
        PURCHASE_REQUEST_KPI_PRESETS.map((preset) => [preset, Number(row?.[preset] ?? 0)]),
      ) as PurchaseRequestSummary;
    });
  }

  async getRequestDetail(purchaseRequestId: string) {
    const { tenantId, schemaName } = TenantContext.getOrThrow();
    const catalog = await this.taxCatalogPort.listByContext(TaxContext.PURCHASE);
    const purchaseTaxPresets = catalog.map(mapPurchaseTaxPreset);
    const catalogByCode = new Map(catalog.map((entry) => [entry.code, entry]));

    const detail = await runInTenantSchema(this.dataSource, schemaName, async (qr) => {
      const request = await qr.manager.findOne(PurchaseRequest, {
        where: { id: purchaseRequestId, tenantId },
      });

      if (!request) {
        throw new NotFoundException('Solicitud de compra no encontrada.');
      }

      const lines = await qr.manager.find(PurchaseRequestLine, {
        where: { tenantId, purchaseRequestId },
        order: { createdAt: 'ASC' },
      });
      const quotes = await qr.manager.find(SupplierQuote, {
        where: { tenantId, purchaseRequestId },
        order: { createdAt: 'ASC' },
      });
      const orders = await qr.manager.find(PurchaseOrder, {
        where: { tenantId, purchaseRequestId },
        order: { createdAt: 'ASC' },
      });
      const activeRfq = await qr.manager
        .createQueryBuilder(PurchaseRfq, 'rfq')
        .where('rfq.tenant_id = :tenantId', { tenantId })
        .andWhere('rfq.purchase_request_id = :purchaseRequestId', { purchaseRequestId })
        .andWhere('rfq.status IN (:...statuses)', { statuses: ACTIVE_RFQ_STATUSES })
        .orderBy('rfq.created_at', 'DESC')
        .getOne();

      const lineIds = lines.map((line) => line.id);
      const quoteIds = quotes.map((quote) => quote.id);
      const awards = await (lineIds.length
        ? qr.manager.find(PurchaseRequestLineAward, {
            where: { tenantId, purchaseRequestLineId: In(lineIds) },
            order: { createdAt: 'ASC' },
          })
        : Promise.resolve([] as PurchaseRequestLineAward[]));
      const orderLines = await (orders.length
        ? qr.manager.find(PurchaseOrderLine, {
            where: { tenantId, purchaseOrderId: In(orders.map((order) => order.id)) },
          })
        : Promise.resolve([] as PurchaseOrderLine[]));
      const livePartyByOrderId = new Map(
        orders
          .filter((order) => order.status !== PurchaseOrderStatus.CANCELLED)
          .map((order) => [order.id, order.partyRefId]),
      );
      const quoteLines = await (quoteIds.length
        ? qr.manager.find(SupplierQuoteLine, {
            where: { tenantId, supplierQuoteId: In(quoteIds) },
            order: { createdAt: 'ASC' },
          })
        : Promise.resolve([] as SupplierQuoteLine[]));
      const quoteTaxes = await (quoteIds.length
        ? qr.manager.find(SupplierQuoteTax, {
            where: { tenantId, supplierQuoteId: In(quoteIds) },
            order: { createdAt: 'ASC' },
          })
        : Promise.resolve([] as SupplierQuoteTax[]));

      const quoteLinesByQuoteId = new Map<string, SupplierQuoteLine[]>();
      for (const quoteLine of quoteLines) {
        const bucket = quoteLinesByQuoteId.get(quoteLine.supplierQuoteId) ?? [];
        bucket.push(quoteLine);
        quoteLinesByQuoteId.set(quoteLine.supplierQuoteId, bucket);
      }

      const quoteTaxesByQuoteId = new Map<string, SupplierQuoteTaxApiSnapshot[]>();
      for (const taxRow of quoteTaxes) {
        const bucket = quoteTaxesByQuoteId.get(taxRow.supplierQuoteId) ?? [];
        bucket.push(mapPersistedQuoteTax(taxRow, catalogByCode));
        quoteTaxesByQuoteId.set(taxRow.supplierQuoteId, bucket);
      }

      const quotesWithLines = quotes.map((quote) => ({
        ...quote,
        lines: quoteLinesByQuoteId.get(quote.id) ?? [],
        taxes: quoteTaxesByQuoteId.get(quote.id) ?? [],
        payableAmount: resolveQuotePayableAmount(quote),
      }));

      const estimatedAmount = resolvePurchaseRequestEstimate(quotes, awards, quoteLines);
      const approvalPolicy = this.purchasingPolicyService.evaluateApproval({
        requestType: request.requestType,
        estimatedAmount,
        hasQuote: quotesWithLines.length > 0,
        hasException: Boolean(request.exceptionReason),
        exceptionReason: request.exceptionReason,
        justification: request.justification,
      });

      const rfqInvitations = activeRfq
        ? await qr.manager.find(PurchaseRfqInvitation, {
            where: { tenantId, rfqId: activeRfq.id },
            order: { createdAt: 'ASC' },
          })
        : [];

      const requestNeededBy = toDateOnlyString(request.neededByDate);
      const closedOrderIds = new Set(
        orders
          .filter((order) => order.status === PurchaseOrderStatus.CLOSED)
          .map((order) => order.id),
      );

      // Mismos ejes derivados que el listado, resueltos con los datos ya
      // cargados de esta solicitud (sin consultas extra).
      const requestWithAxes: PurchaseRequestListRow = Object.assign(request, {
        fulfillmentStatus: resolvePurchaseRequestFulfillment(orders.map((order) => order.status)),
        closedWithShortage: orderLines.some(
          (line) =>
            closedOrderIds.has(line.purchaseOrderId) &&
            toNumeric(line.receivedQuantity) < toNumeric(line.quantity),
        ),
        awardCoverage: resolveAwardCoverage(lines),
      });

      const orderedQuantity = (requestLineId: string, partyRefId?: string) =>
        orderLines
          .filter((line) => {
            const liveParty = livePartyByOrderId.get(line.purchaseOrderId);
            return (
              line.purchaseRequestLineId === requestLineId &&
              liveParty !== undefined &&
              (partyRefId === undefined || liveParty === partyRefId)
            );
          })
          .reduce((total, line) => total + toNumeric(line.quantity), 0)
          .toFixed(2);

      return {
        request: requestWithAxes,
        // Lo mismo que cuenta el tope al ordenar: con o sin adjudicación, de cualquier proveedor.
        lines: lines.map((line) => ({ ...line, orderedQuantity: orderedQuantity(line.id) })),
        quotes: quotesWithLines,
        // La línea repartida sigue abierta: sin esto se volvería a ofrecer lo ya ordenado.
        awards: awards.map((award) => ({
          ...award,
          orderedQuantity: orderedQuantity(award.purchaseRequestLineId, award.awardedPartyRefId),
        })),
        orders: orders.map((order) => ({
          ...order,
          expectedDeliveryDate: toDateOnlyString(order.expectedDeliveryDate) ?? requestNeededBy,
        })),
        estimatedAmount,
        approvalPolicy,
        purchaseTaxPresets,
        awardCoverage: requestWithAxes.awardCoverage,
        rfq: activeRfq ? { rfq: activeRfq, invitations: rfqInvitations } : null,
      };
    });

    const invitations = detail.rfq?.invitations ?? [];
    const partyRefIds = [...new Set(invitations.map((invitation) => invitation.partyRefId))];
    const supplierSummaries =
      partyRefIds.length > 0
        ? await this.supplierPartyPort.getSupplierSummariesBatch(partyRefIds)
        : new Map<string, SupplierPartySummary>();

    return {
      ...detail,
      rfq: detail.rfq
        ? {
            ...detail.rfq,
            invitations: invitations.map((invitation) => ({
              ...invitation,
              displayName: supplierSummaries.get(invitation.partyRefId)?.displayName ?? null,
              privacyRestricted:
                supplierSummaries.get(invitation.partyRefId)?.privacyRestricted ?? false,
            })),
          }
        : null,
    };
  }

  async listTaxPresets() {
    const catalog = await this.taxCatalogPort.listByContext(TaxContext.PURCHASE);
    return catalog.map(mapPurchaseTaxPreset);
  }

  async getProviderSummary(partyRefId: string) {
    // La ficha lleva datos de contacto: solo de quien es o fue proveedor, no de cualquier tercero.
    const summary = (await this.supplierPartyPort.hasSupplierRole(partyRefId))
      ? await this.supplierPartyPort.getSupplierSummary(partyRefId)
      : null;

    if (!summary) {
      throw new NotFoundException('Proveedor no encontrado.');
    }

    return summary;
  }

  async searchSuppliers(query: SearchSuppliersQueryInput) {
    const result = await this.supplierPartyPort.searchSuppliers(query.search, query.page);
    // El código distingue a dos bloqueados, que salen con el mismo nombre.
    const codes = await this.supplierCodes(result.data.map((item) => item.partyRefId));
    return {
      ...result,
      data: result.data.map((item) => ({
        ...item,
        supplierCode: codes.get(item.partyRefId) ?? null,
      })),
    };
  }

  private async supplierCodes(partyRefIds: string[]): Promise<Map<string, string>> {
    if (partyRefIds.length === 0) return new Map();
    const { tenantId, schemaName } = TenantContext.getOrThrow();
    const profiles = await runInTenantSchema(this.dataSource, schemaName, (qr) =>
      qr.manager.find(SupplierProfile, {
        select: { partyRefId: true, supplierCode: true },
        where: { tenantId, partyRefId: In(partyRefIds) },
      }),
    );
    return new Map(profiles.map((profile) => [profile.partyRefId, profile.supplierCode]));
  }
}
