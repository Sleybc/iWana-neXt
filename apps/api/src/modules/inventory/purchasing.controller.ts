import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  Res,
  StreamableFile,
  UseGuards,
  HttpCode,
  HttpStatus,
} from '@nestjs/common';
import type { Response } from 'express';
import {
  ApiBearerAuth,
  ApiBody,
  ApiExtraModels,
  ApiOperation,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { AccessPermissionKey } from '@iwana/shared';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { AuditOmitResponseFields } from '../audit/decorators/audit-omit-response-fields.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { Permissions } from '../access-control/decorators/permissions.decorator';
import { PermissionsGuard } from '../access-control/guards/permissions.guard';
import { RequestPermissions } from '../access-control/decorators/request-permissions.decorator';
import { JwtPayload } from '../auth/interfaces/jwt-payload.interface';
import {
  AddSupplierQuoteDto,
  AddSupplierQuoteTaxDto,
  AddSupplierQuoteSchema,
  UpdateSupplierQuoteDto,
  UpdateSupplierQuoteSchema,
  PurchaseRequestFulfillmentDto,
  PurchaseRequestAwardCoverageDto,
  PurchaseTaxPresetDto,
  SupplierQuoteTaxSnapshotDto,
  ApprovePurchaseRequestDto,
  ApprovePurchaseRequestSchema,
  CancelPurchaseOrderDto,
  CancelPurchaseOrderSchema,
  CancelPurchaseRequestDto,
  CancelPurchaseRequestSchema,
  ClosePurchaseOrderDto,
  ClosePurchaseOrderSchema,
  CreatePurchaseRequestAwardsDto,
  CreatePurchaseRequestAwardsSchema,
  CreatePurchaseOrderDto,
  CreatePurchaseOrderSchema,
  CreatePurchaseRequestDto,
  CreatePurchaseRequestSchema,
  CreateRfqDto,
  CreateRfqSchema,
  CreateSupplierDto,
  CreateSupplierSchema,
  DeclineInvitationDto,
  DeclineInvitationSchema,
  InviteSuppliersDto,
  InviteSuppliersSchema,
  ListPurchaseOrdersQueryDto,
  ListPurchaseOrdersQuerySchema,
  ListPurchaseRequestsQueryDto,
  ListPurchaseRequestsQuerySchema,
  InventoryListMetaDto,
  ListSuppliersQueryDto,
  ListSuppliersQuerySchema,
  LookupSupplierDocumentQueryDto,
  LookupSupplierDocumentSchema,
  ReceivePurchaseOrderDto,
  ReceivePurchaseOrderSchema,
  RejectPurchaseRequestDto,
  RejectPurchaseRequestSchema,
  SearchSuppliersQueryInput,
  SearchSuppliersQuerySchema,
  SetSupplierStatusDto,
  SetSupplierStatusSchema,
  PurchaseRequestSummaryDto,
  UpdatePurchaseRequestDto,
  UpdatePurchaseRequestSchema,
  UpdateSupplierDto,
  UpdateSupplierSchema,
} from './dto';
import { GoodsReceiptService } from './services/goods-receipt.service';
import { PurchasingQueryService } from './services/purchasing-query.service';
import { PurchasingService } from './services/purchasing.service';
import { PurchaseOrderPdfService } from './services/purchase-order-pdf.service';
import { RfqPdfService } from './services/rfq-pdf.service';
import { RfqService } from './services/rfq.service';
import { SupplierProfileService } from './services/supplier-profile.service';
import { AudienceGuard } from '../auth/guards/audience.guard';
import { TenantAudience } from '../auth/decorators/audience.decorator';

/**
 * La auditoría no conserva identidad, contacto ni notas del proveedor: llegan en la respuesta con
 * el resumen de Parties y el perfil, y el registro no se puede depurar después.
 */
const SUPPLIER_AUDIT_OMITTED = [
  'party',
  'purchasingContactName',
  'purchasingContactEmail',
  'purchasingContactPhone',
  'notes',
] as const;

@ApiTags('purchasing')
@ApiExtraModels(
  InventoryListMetaDto,
  AddSupplierQuoteTaxDto,
  UpdateSupplierQuoteDto,
  SupplierQuoteTaxSnapshotDto,
  PurchaseTaxPresetDto,
  PurchaseRequestFulfillmentDto,
  PurchaseRequestAwardCoverageDto,
)
@ApiBearerAuth('access-token')
@UseGuards(JwtAuthGuard, AudienceGuard, RolesGuard, PermissionsGuard)
@Controller('purchasing')
@TenantAudience()
export class PurchasingController {
  constructor(
    private readonly purchasingService: PurchasingService,
    private readonly purchasingQueryService: PurchasingQueryService,
    private readonly goodsReceiptService: GoodsReceiptService,
    private readonly rfqService: RfqService,
    private readonly rfqPdfService: RfqPdfService,
    private readonly purchaseOrderPdfService: PurchaseOrderPdfService,
    private readonly supplierProfileService: SupplierProfileService,
  ) {}

  @Get('tax-presets')
  @Permissions(AccessPermissionKey.INVENTORY_PURCHASING_MANAGE)
  @ApiOperation({ summary: 'Listar presets de tributos de compra' })
  @ApiResponse({
    status: 200,
    description:
      'Presets del catálogo PURCHASE `{ code, name, category, baseRate, treatment, context }[]`',
  })
  listTaxPresets() {
    return this.purchasingQueryService.listTaxPresets();
  }

  @Get('requests')
  @Permissions(AccessPermissionKey.INVENTORY_PURCHASING_READ)
  @ApiOperation({
    summary: 'Listar solicitudes de compra',
    description:
      'ADR-064/065: limit default 20, max 100; cursor o page (excluyentes). ' +
      'Filtros Ola 6: search, kpiPreset, status, requestType, priority. Orden: createdAt DESC, id DESC. ' +
      'Cada fila incluye fulfillmentStatus: eje de abastecimiento derivado en servidor de las ' +
      'órdenes de compra vivas, que distingue mercancía en tránsito de mercancía ya recibida ' +
      'cuando status se queda en CONVERTED_TO_PO, y closedWithShortage: true si alguna orden se ' +
      'cerró con cantidades sin recibir. Incluye también awardCoverage: eje derivado de ' +
      'cobertura de adjudicación (ADR-087, propuesto) calculado desde los lineStatus de las líneas.',
  })
  @ApiResponse({
    status: 200,
    description:
      'Lista paginada `{ data, meta }` (ListMeta: mode page|cursor). ' +
      'Cada elemento de `data` agrega `fulfillmentStatus` (PurchaseRequestFulfillmentStatus), ' +
      '`closedWithShortage` (boolean) y ' +
      '`awardCoverage` (PurchaseRequestAwardCoverage).',
  })
  listRequests(
    @Query(new ZodValidationPipe(ListPurchaseRequestsQuerySchema))
    query: ListPurchaseRequestsQueryDto,
  ) {
    return this.purchasingQueryService.listRequests(ListPurchaseRequestsQuerySchema.parse(query));
  }

  @Get('requests/summary')
  @Permissions(AccessPermissionKey.INVENTORY_PURCHASING_READ)
  @ApiOperation({
    summary: 'Totales de solicitudes de compra por indicador',
    description:
      'Total del tenant, sin filtros. Cada cifra es igual al meta.total de ' +
      'GET /purchasing/requests?kpiPreset=<clave>.',
  })
  @ApiResponse({ status: 200, type: PurchaseRequestSummaryDto })
  getRequestSummary() {
    return this.purchasingQueryService.getRequestSummary();
  }

  @Get('requests/:id')
  @Permissions(AccessPermissionKey.INVENTORY_PURCHASING_READ)
  @ApiOperation({
    summary: 'Obtener detalle completo de una solicitud de compra',
    description:
      'Incluye cotizaciones con payableAmount y taxes, y purchaseTaxPresets del catálogo PURCHASE. ' +
      'request.fulfillmentStatus expone el eje de abastecimiento derivado de las órdenes de compra, ' +
      'request.closedWithShortage si alguna se cerró con cantidades sin recibir y ' +
      'request.awardCoverage el eje de cobertura de adjudicación (ADR-087, propuesto); el mismo ' +
      'valor awardCoverage viaja en la raíz de la respuesta. awards[].orderedQuantity es lo ya ' +
      'ordenado de esa adjudicación en órdenes no canceladas; lines[].orderedQuantity, lo de toda ' +
      'la línea, con o sin adjudicación y de cualquier proveedor (lo que cuenta el tope al ' +
      'ordenar). Ambas son cadenas con dos decimales. estimatedAmount es lo adjudicado si ' +
      'ya hay adjudicaciones; si no, la oferta más alta de un solo proveedor con su envío.',
  })
  getRequest(@Param('id', ParseUUIDPipe) id: string) {
    return this.purchasingQueryService.getRequestDetail(id);
  }

  @Post('requests')
  @Permissions(AccessPermissionKey.INVENTORY_PURCHASING_MANAGE)
  @ApiOperation({ summary: 'Crear solicitud de compra' })
  createRequest(
    @Body(new ZodValidationPipe(CreatePurchaseRequestSchema)) body: CreatePurchaseRequestDto,
    @CurrentUser() actor: JwtPayload,
  ) {
    return this.purchasingService.createPurchaseRequest(
      CreatePurchaseRequestSchema.parse(body),
      actor,
    );
  }

  @Post('requests/:id/rfq')
  @Permissions(AccessPermissionKey.INVENTORY_PURCHASING_MANAGE)
  @ApiOperation({ summary: 'Crear solicitud de cotización (RFQ) desde una solicitud de compra' })
  createRfq(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(CreateRfqSchema)) body: CreateRfqDto,
    @CurrentUser() actor: JwtPayload,
  ) {
    return this.rfqService.createFromRequest(id, CreateRfqSchema.parse(body), actor);
  }

  @Post('requests/:id/quotes')
  @Permissions(AccessPermissionKey.INVENTORY_PURCHASING_MANAGE)
  @ApiOperation({
    summary: 'Registrar cotización para una solicitud',
    description:
      'El servidor calcula tributos. taxes[] envía code, applies y rate opcional; ignora montos tributarios del cliente. shippingArrangement indica si el flete es gratis, va en esta cotización o se paga al transportador.',
  })
  @ApiResponse({
    status: 201,
    description: 'Cotización persistida con payableAmount y taxes calculados',
  })
  @ApiResponse({
    status: 400,
    description:
      'La solicitud ya está aprobada, rechazada o cancelada; o la invitación fue declinada, ' +
      'venció o se canceló.',
  })
  @ApiResponse({
    status: 409,
    description:
      '`PRIVACY_DATA_BLOCKED` o `PRIVACY_TITULAR_ANONYMIZED`: sin `rfqInvitationId`, el proveedor tiene datos bloqueados o fue suprimido.',
  })
  addQuote(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(AddSupplierQuoteSchema)) body: AddSupplierQuoteDto,
    @CurrentUser() actor: JwtPayload,
  ) {
    return this.purchasingService.addSupplierQuote(id, AddSupplierQuoteSchema.parse(body), actor);
  }

  @Patch('requests/:id/quotes/:quoteId')
  @Permissions(AccessPermissionKey.INVENTORY_PURCHASING_MANAGE)
  @ApiOperation({
    summary: 'Corregir una cotización registrada',
    description:
      'Actualiza número, montos, envío y tributos de una cotización existente. El servidor recalcula el neto. No cambia el proveedor ni la invitación. Solo mientras la solicitud no esté aprobada y, si hay ronda, mientras reciba respuestas.',
  })
  @ApiResponse({
    status: 200,
    description: 'Cotización actualizada con payableAmount y taxes recalculados',
  })
  updateQuote(
    @Param('id', ParseUUIDPipe) id: string,
    @Param('quoteId', ParseUUIDPipe) quoteId: string,
    @Body(new ZodValidationPipe(UpdateSupplierQuoteSchema)) body: UpdateSupplierQuoteDto,
    @CurrentUser() actor: JwtPayload,
  ) {
    return this.purchasingService.updateSupplierQuote(
      id,
      quoteId,
      UpdateSupplierQuoteSchema.parse(body),
      actor,
    );
  }

  @Post('requests/:id/approve')
  @Permissions(AccessPermissionKey.INVENTORY_PURCHASING_MANAGE)
  @ApiOperation({
    summary: 'Aprobar solicitud de compra',
    description:
      'La aprueba una persona distinta de quien la solicitó y de quien la editó por última vez ' +
      '(lastEditedByUserId), también si es administradora.',
  })
  @ApiResponse({
    status: 400,
    description:
      'Quien aprueba es quien la solicitó o la editó por última vez, o la solicitud ya no admite ' +
      'aprobación.',
  })
  approveRequest(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(ApprovePurchaseRequestSchema)) body: ApprovePurchaseRequestDto,
    @CurrentUser() actor: JwtPayload,
  ) {
    return this.purchasingService.approvePurchaseRequest(
      id,
      ApprovePurchaseRequestSchema.parse(body),
      actor,
    );
  }

  @Post('requests/:id/reject')
  @Permissions(AccessPermissionKey.INVENTORY_PURCHASING_MANAGE)
  @ApiOperation({ summary: 'Rechazar solicitud de compra' })
  rejectRequest(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(RejectPurchaseRequestSchema)) body: RejectPurchaseRequestDto,
    @CurrentUser() actor: JwtPayload,
  ) {
    return this.purchasingService.rejectPurchaseRequest(
      id,
      RejectPurchaseRequestSchema.parse(body),
      actor,
    );
  }

  @Post('requests/:id/cancel')
  @Permissions(AccessPermissionKey.INVENTORY_PURCHASING_MANAGE)
  @ApiOperation({ summary: 'Cancelar solicitud de compra' })
  @ApiResponse({
    status: 409,
    description:
      'REQUEST_HAS_LIVE_ORDERS: tiene órdenes sin aprobar, sin recibir o recibidas en parte.',
  })
  cancelRequest(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(CancelPurchaseRequestSchema)) body: CancelPurchaseRequestDto,
    @CurrentUser() actor: JwtPayload,
  ) {
    return this.purchasingService.cancelPurchaseRequest(
      id,
      CancelPurchaseRequestSchema.parse(body),
      actor,
    );
  }

  @Patch('requests/:id')
  @Permissions(AccessPermissionKey.INVENTORY_PURCHASING_MANAGE)
  @ApiOperation({
    summary:
      'Editar cabecera y líneas de una solicitud de compra (solo en borrador/sin cotizaciones)',
  })
  updateRequest(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(UpdatePurchaseRequestSchema)) body: UpdatePurchaseRequestDto,
    @CurrentUser() actor: JwtPayload,
  ) {
    return this.purchasingService.updatePurchaseRequest(
      id,
      UpdatePurchaseRequestSchema.parse(body),
      actor,
    );
  }

  @Post('orders/:id/approve')
  @HttpCode(HttpStatus.OK)
  @Permissions(AccessPermissionKey.INVENTORY_PURCHASING_MANAGE)
  @ApiOperation({
    summary: 'Aprobar orden de compra (PENDING_APPROVAL → APPROVED)',
    description: 'La aprueba una persona distinta de quien la creó, también si es administradora.',
  })
  @ApiResponse({
    status: 400,
    description:
      'Quien aprueba es quien la creó, no quedó registrado quién la creó, el proveedor no puede ' +
      'usarse, o la orden no está pendiente de aprobación. No cambia nada.',
  })
  approveOrder(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() actor: JwtPayload) {
    return this.purchasingService.approvePurchaseOrder(id, actor);
  }

  @Post('orders/:id/cancel')
  @HttpCode(HttpStatus.OK)
  @Permissions(AccessPermissionKey.INVENTORY_PURCHASING_MANAGE)
  @ApiOperation({
    summary: 'Cancelar orden de compra con motivo (no permitido si hay recepción parcial)',
  })
  cancelOrder(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(CancelPurchaseOrderSchema)) body: CancelPurchaseOrderDto,
    @CurrentUser() actor: JwtPayload,
  ) {
    return this.purchasingService.cancelPurchaseOrder(
      id,
      CancelPurchaseOrderSchema.parse(body),
      actor,
    );
  }

  @Post('orders/:id/close')
  @HttpCode(HttpStatus.OK)
  @Permissions(AccessPermissionKey.INVENTORY_PURCHASING_MANAGE)
  @ApiOperation({
    summary: 'Cerrar orden de compra recibida en todo o en parte (→ CLOSED)',
    description:
      'Con cantidades sin recibir exige reason; ese saldo deja de contar como pendiente en la ' +
      'solicitud y en la reposición. Una orden sin nada recibido se cancela, no se cierra.',
  })
  @ApiBody({ type: ClosePurchaseOrderDto, required: false })
  @ApiResponse({
    status: 400,
    description: 'Falta el motivo con cantidades sin recibir, o la orden no tiene nada recibido.',
  })
  closeOrder(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(ClosePurchaseOrderSchema)) body: ClosePurchaseOrderDto,
    @CurrentUser() actor: JwtPayload,
  ) {
    return this.purchasingService.closePurchaseOrder(id, body, actor);
  }

  @Post('requests/:id/awards')
  @Permissions(AccessPermissionKey.INVENTORY_PURCHASING_MANAGE)
  @ApiOperation({
    summary: 'Registrar adjudicaciones por línea',
    description:
      'Creación en lote contra el contrato congelado purchase-award-matrix (Fase 30). Con ' +
      'supplierQuoteId el servidor valida pertenencia (400 AWARD_QUOTE_MISMATCH), proveedor ' +
      '(400 AWARD_SUPPLIER_MISMATCH) y línea de cotización (400 AWARD_QUOTE_LINE_MISSING), y congela ' +
      'el snapshot unitCost/currency desde supplier_quote_lines. Un producto queda en un solo ' +
      'proveedor salvo PROJECT: conflicto → 409 AWARD_PARTY_CONFLICT. Reenviar el mismo payload es ' +
      'un NO-OP idempotente (CA-306). La respuesta trae los awards persistidos y la cobertura ' +
      'derivada resultante (ADR-087, propuesto).',
  })
  @ApiResponse({
    status: 201,
    description:
      'CreateAwardsResponse `{ awards: PurchaseRequestLineAwardRecord[], coverage }`: awards con ' +
      'snapshot económico cuando derivan de cotización, y cobertura de la solicitud tras el lote.',
  })
  @ApiResponse({
    status: 400,
    description:
      'Cotización o cantidad no válidas. AWARD_EXCEEDS_REQUEST: con lo ya ordenado a otro ' +
      'proveedor sin adjudicación se supera lo solicitado.',
  })
  @ApiResponse({
    status: 409,
    description:
      'AWARD_PARTY_CONFLICT: producto ya adjudicado a otro proveedor en un tipo no PROJECT. ' +
      'AWARD_ALREADY_ORDERED: la adjudicación que se quiere cambiar ya tiene una orden viva. ' +
      'PRIVACY_DATA_BLOCKED o PRIVACY_TITULAR_ANONYMIZED: adjudicación nueva y sin cotización a ' +
      'un proveedor con datos bloqueados o suprimido.',
  })
  createAwards(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(CreatePurchaseRequestAwardsSchema))
    body: CreatePurchaseRequestAwardsDto,
    @CurrentUser() actor: JwtPayload,
  ) {
    return this.purchasingService.createLineAwards(
      id,
      CreatePurchaseRequestAwardsSchema.parse(body),
      actor,
    );
  }

  @Delete('requests/:id/awards/:awardId')
  @Permissions(AccessPermissionKey.INVENTORY_PURCHASING_MANAGE)
  @ApiOperation({
    summary: 'Revocar una adjudicación de línea',
    description:
      'Elimina la adjudicación indicada (spec §6.5; el servidor es la autoridad). Si existe una ' +
      'línea de orden de compra viva para ese producto y proveedor responde 409 ' +
      'AWARD_ALREADY_ORDERED. La línea se reabre — PENDING_QUOTE con cotizaciones registradas, ' +
      'OPEN sin ellas — solo desde AWARDED; si conserva otros awards vigentes (reparto PROJECT) ' +
      'permanece en su estado actual. awardId que no existe o pertenece a otra solicitud → 404.',
  })
  @ApiResponse({
    status: 200,
    description:
      'RevokeAwardResponse `{ awardId, lineStatusAfter, coverage }` con la cobertura derivada ' +
      'resultante para la solicitud (ADR-087, propuesto).',
  })
  @ApiResponse({
    status: 409,
    description: 'AWARD_ALREADY_ORDERED: hay orden de compra viva que consume la adjudicación.',
  })
  revokeAward(
    @Param('id', ParseUUIDPipe) id: string,
    @Param('awardId', ParseUUIDPipe) awardId: string,
    @CurrentUser() actor: JwtPayload,
  ) {
    return this.purchasingService.revokeLineAward(id, awardId, actor);
  }

  @Get('orders')
  @Permissions(AccessPermissionKey.INVENTORY_PURCHASING_READ)
  @ApiOperation({ summary: 'Listar órdenes de compra' })
  listOrders(
    @Query(new ZodValidationPipe(ListPurchaseOrdersQuerySchema)) query: ListPurchaseOrdersQueryDto,
  ) {
    return this.purchasingService.listOrders(ListPurchaseOrdersQuerySchema.parse(query));
  }

  @Get('orders/:id')
  @Permissions(AccessPermissionKey.INVENTORY_PURCHASING_READ)
  @ApiOperation({
    summary: 'Obtener orden de compra con líneas',
    description:
      'lines[].shortageQuantity y lines[].damagedQuantity suman lo reportado como faltante y ' +
      'dañado en las recepciones de la línea; no reducen lo pendiente por recibir.',
  })
  getOrder(@Param('id', ParseUUIDPipe) id: string) {
    return this.purchasingService.getOrderById(id);
  }

  @Get('providers')
  @Permissions(AccessPermissionKey.INVENTORY_PURCHASING_READ)
  @ApiOperation({ summary: 'Buscar proveedores disponibles para compras' })
  @ApiResponse({
    status: 200,
    description:
      '`data[]`: `partyRefId`, `displayName`, `status`, `privacyRestricted` y `supplierCode` (`string | null`, `null` sin perfil comercial). El código no amplía la búsqueda.',
  })
  searchProviders(
    @Query(new ZodValidationPipe(SearchSuppliersQuerySchema)) query: SearchSuppliersQueryInput,
  ) {
    return this.purchasingQueryService.searchSuppliers(query);
  }

  @Get('providers/:partyRefId/summary')
  @Permissions(AccessPermissionKey.INVENTORY_PURCHASING_READ)
  @ApiOperation({
    summary: 'Obtener ficha resumida de proveedor',
    description:
      'Con datos bloqueados: `displayName` «Datos bloqueados», sin contacto, teléfono, correo ni ciudad, y `privacyRestricted: true`. Igual en `party` de los perfiles y en los listados, donde además no coincide al buscar por nombre.',
  })
  @ApiResponse({ status: 404, description: 'El tercero no existe o nunca fue proveedor.' })
  getProviderSummary(@Param('partyRefId', ParseUUIDPipe) partyRefId: string) {
    return this.purchasingQueryService.getProviderSummary(partyRefId);
  }

  @Post('suppliers')
  @Permissions(AccessPermissionKey.INVENTORY_PURCHASING_MANAGE)
  @AuditOmitResponseFields(...SUPPLIER_AUDIT_OMITTED)
  @ApiOperation({ summary: 'Dar de alta un proveedor con perfil comercial' })
  @ApiResponse({
    status: 409,
    description:
      'Ya existe un perfil para el tercero, o `PRIVACY_DATA_BLOCKED`: el documento es de un tercero con datos bloqueados; no se escribe nada.',
  })
  createSupplier(
    @Body(new ZodValidationPipe(CreateSupplierSchema)) body: CreateSupplierDto,
    @CurrentUser() actor: JwtPayload,
  ) {
    return this.supplierProfileService.create(CreateSupplierSchema.parse(body), actor);
  }

  @Get('suppliers')
  @Permissions(AccessPermissionKey.INVENTORY_PURCHASING_READ)
  @ApiOperation({
    summary: 'Listar proveedores con perfil comercial',
    description:
      'ADR-065: paginación offset (`page`/`limit`). Emite ListMeta completo + dual-emit legacy ' +
      '`total`/`page`/`limit` planos. `sortableFields: []` (sin p95). Orden: createdAt DESC, id DESC.',
  })
  @ApiResponse({
    status: 200,
    description:
      'Lista `{ data, meta }` (ListMeta mode=page) + campos planos legacy total/page/limit',
  })
  listSuppliers(
    @Query(new ZodValidationPipe(ListSuppliersQuerySchema)) query: ListSuppliersQueryDto,
  ) {
    return this.supplierProfileService.list(ListSuppliersQuerySchema.parse(query));
  }

  @Get('suppliers/lookup')
  @Permissions(AccessPermissionKey.INVENTORY_PURCHASING_READ)
  @ApiOperation({
    summary: 'Buscar tercero por documento para reutilizar su identidad en el alta',
    description:
      'E-4 dual-emit / gap: este lookup es por documento (alta de proveedor), NO typeahead `q`. ' +
      'El typeahead de pickers usa `GET /purchasing/suppliers` (list/search, limit≤20) vía ' +
      '`purchasingApi.searchSuppliers`. No romper este contrato; uniformizar a `{ id, label, sublabel, total }` ' +
      'queda como residual FE/API en migración SupplierPicker → SearchablePicker.',
  })
  lookupSupplierByDocument(
    @Query(new ZodValidationPipe(LookupSupplierDocumentSchema))
    query: LookupSupplierDocumentQueryDto,
    @RequestPermissions() permissions: readonly AccessPermissionKey[] | undefined,
  ) {
    const parsed = LookupSupplierDocumentSchema.parse(query);
    return this.supplierProfileService.lookupByDocument(
      parsed.documentType,
      parsed.documentNumber,
      // B-20: la identidad de una persona natural por su documento es solo para quien da de alta.
      permissions?.includes(AccessPermissionKey.INVENTORY_PURCHASING_MANAGE) === true,
    );
  }

  @Get('suppliers/:partyRefId')
  @Permissions(AccessPermissionKey.INVENTORY_PURCHASING_READ)
  @ApiOperation({ summary: 'Obtener detalle de proveedor con perfil comercial' })
  getSupplier(@Param('partyRefId', ParseUUIDPipe) partyRefId: string) {
    return this.supplierProfileService.get(partyRefId);
  }

  @Patch('suppliers/:partyRefId')
  @Permissions(AccessPermissionKey.INVENTORY_PURCHASING_MANAGE)
  @AuditOmitResponseFields(...SUPPLIER_AUDIT_OMITTED)
  @ApiOperation({ summary: 'Actualizar datos comerciales del proveedor' })
  @ApiResponse({
    status: 409,
    description:
      '`PRIVACY_DATA_BLOCKED`: el tercero tiene datos bloqueados y el cuerpo trae `purchasingContact*` o `notes` (también `null`). El resto se puede editar.',
  })
  updateSupplier(
    @Param('partyRefId', ParseUUIDPipe) partyRefId: string,
    @Body(new ZodValidationPipe(UpdateSupplierSchema)) body: UpdateSupplierDto,
    @CurrentUser() actor: JwtPayload,
  ) {
    return this.supplierProfileService.update(partyRefId, UpdateSupplierSchema.parse(body), actor);
  }

  @Post('suppliers/:partyRefId/status')
  @Permissions(AccessPermissionKey.INVENTORY_PURCHASING_MANAGE)
  @AuditOmitResponseFields(...SUPPLIER_AUDIT_OMITTED)
  @ApiOperation({ summary: 'Cambiar estado del perfil comercial del proveedor' })
  setSupplierStatus(
    @Param('partyRefId', ParseUUIDPipe) partyRefId: string,
    @Body(new ZodValidationPipe(SetSupplierStatusSchema)) body: SetSupplierStatusDto,
    @CurrentUser() actor: JwtPayload,
  ) {
    return this.supplierProfileService.setStatus(
      partyRefId,
      SetSupplierStatusSchema.parse(body),
      actor,
    );
  }

  @Post('orders')
  @Permissions(AccessPermissionKey.INVENTORY_PURCHASING_MANAGE)
  @ApiOperation({
    summary: 'Crear orden de compra desde solicitud aprobada',
    description:
      'Para líneas con adjudicación, el costo unitario lo deriva el servidor (spec §6.4): primero ' +
      'el snapshot del award, si no la línea de su cotización; solo la escotilla de proveedor sin ' +
      'cotización toma el valor del cliente, y un valor divergente del resuelto en más de un ' +
      'céntimo responde 400 UNIT_COST_MISMATCH (CA-308). Ninguna orden se crea con costo cero por ' +
      'falta de dato. La orden nace PENDING_APPROVAL aunque se pida APPROVED si alguna línea no ' +
      'viene de la solicitud, o si su adjudicación no es de una cotización de esa solicitud con ' +
      'el mismo proveedor y precio; si nace aprobada, su aprobador es el de la solicitud. Un ' +
      'producto que está en la solicitud siempre queda ligado a su línea: si se omite ' +
      'purchaseRequestLineId lo resuelve el servidor. Una línea sin ninguna adjudicación admite ' +
      'la orden manual, con unitCost obligatorio, hasta lo solicitado menos lo ya ordenado.',
  })
  @ApiResponse({
    status: 400,
    description:
      'El producto no es el de su línea de solicitud, ORDER_EXCEEDS_AWARD, UNIT_COST_MISMATCH, ' +
      'ORDER_EXCEEDS_REQUEST (sin adjudicación, supera lo que falta por ordenar) o ' +
      'REQUEST_LINE_REQUIRED (el producto está en varias líneas y falta purchaseRequestLineId).',
  })
  @ApiResponse({
    status: 409,
    description:
      '`PRIVACY_DATA_BLOCKED` o `PRIVACY_TITULAR_ANONYMIZED`: el proveedor tiene datos bloqueados o fue suprimido, y alguna línea no viene de una adjudicación suya en la solicitud. En un lote no se crea ninguna orden.',
  })
  createOrder(
    @Body(new ZodValidationPipe(CreatePurchaseOrderSchema)) body: CreatePurchaseOrderDto,
    @CurrentUser() actor: JwtPayload,
  ) {
    return this.purchasingService.createPurchaseOrderFromRequest(
      CreatePurchaseOrderSchema.parse(body),
      actor,
    );
  }

  @Post('orders/:id/receipts')
  @Permissions(AccessPermissionKey.INVENTORY_PURCHASING_MANAGE)
  @ApiOperation({ summary: 'Registrar recepción de una orden de compra' })
  @ApiResponse({
    status: 400,
    description:
      'La bodega destino no está activa, una línea no es válida, o UNIT_COST_MISMATCH: su costo ' +
      'no es el de la orden.',
  })
  @ApiResponse({ status: 404, description: 'La orden o la bodega destino no existe.' })
  @ApiResponse({
    status: 409,
    description: 'La `idempotencyKey` ya registró una recepción con otros datos o de otra orden.',
  })
  receiveOrder(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(ReceivePurchaseOrderSchema)) body: ReceivePurchaseOrderDto,
    @CurrentUser() actor: JwtPayload,
  ) {
    return this.goodsReceiptService.receivePurchaseOrder(
      id,
      ReceivePurchaseOrderSchema.parse(body),
      actor,
    );
  }

  @Post('rfqs/:rfqId/invitations')
  @Permissions(AccessPermissionKey.INVENTORY_PURCHASING_MANAGE)
  @ApiOperation({ summary: 'Invitar proveedores a una solicitud de cotización' })
  @ApiResponse({
    status: 409,
    description:
      '`PRIVACY_DATA_BLOCKED` o `PRIVACY_TITULAR_ANONYMIZED`: algún proveedor por invitar tiene datos bloqueados o fue suprimido; no se invita a ninguno.',
  })
  inviteSuppliers(
    @Param('rfqId', ParseUUIDPipe) rfqId: string,
    @Body(new ZodValidationPipe(InviteSuppliersSchema)) body: InviteSuppliersDto,
    @CurrentUser() actor: JwtPayload,
  ) {
    return this.rfqService.invite(rfqId, InviteSuppliersSchema.parse(body), actor);
  }

  @Post('rfqs/:rfqId/send')
  @Permissions(AccessPermissionKey.INVENTORY_PURCHASING_MANAGE)
  @ApiOperation({ summary: 'Enviar solicitud de cotización a proveedores invitados' })
  sendRfq(@Param('rfqId', ParseUUIDPipe) rfqId: string, @CurrentUser() actor: JwtPayload) {
    return this.rfqService.send(rfqId, actor);
  }

  @Post('rfqs/:rfqId/invitations/:invId/decline')
  @Permissions(AccessPermissionKey.INVENTORY_PURCHASING_MANAGE)
  @ApiOperation({ summary: 'Registrar declinación de una invitación de cotización' })
  declineInvitation(
    @Param('rfqId', ParseUUIDPipe) rfqId: string,
    @Param('invId', ParseUUIDPipe) invId: string,
    @Body(new ZodValidationPipe(DeclineInvitationSchema)) body: DeclineInvitationDto,
    @CurrentUser() actor: JwtPayload,
  ) {
    return this.rfqService.decline(rfqId, invId, DeclineInvitationSchema.parse(body), actor);
  }

  @Post('rfqs/:rfqId/close')
  @Permissions(AccessPermissionKey.INVENTORY_PURCHASING_MANAGE)
  @ApiOperation({ summary: 'Cerrar ronda de cotización' })
  @ApiResponse({ status: 400, description: 'La ronda está cancelada.' })
  closeRfq(@Param('rfqId', ParseUUIDPipe) rfqId: string, @CurrentUser() actor: JwtPayload) {
    return this.rfqService.close(rfqId, actor);
  }

  @Get('rfqs/:rfqId')
  @Permissions(AccessPermissionKey.INVENTORY_PURCHASING_READ)
  @ApiOperation({ summary: 'Obtener detalle de solicitud de cotización' })
  getRfq(@Param('rfqId', ParseUUIDPipe) rfqId: string) {
    return this.rfqService.getById(rfqId);
  }

  @Get('rfqs/:rfqId/invitations/pdf.zip')
  @Permissions(AccessPermissionKey.INVENTORY_PURCHASING_READ)
  @ApiOperation({ summary: 'Descargar un ZIP con un PDF personalizado por proveedor invitado' })
  async downloadRfqInvitationsZip(
    @Param('rfqId', ParseUUIDPipe) rfqId: string,
    @Res({ passthrough: true }) response: Response,
  ): Promise<StreamableFile> {
    const { buffer, filename } = await this.rfqPdfService.renderAllInvitationsZip(rfqId);
    response.set({
      'Content-Type': 'application/zip',
      'Content-Disposition': `attachment; filename="${filename}"`,
    });
    return new StreamableFile(buffer);
  }

  @Get('rfqs/:rfqId/invitations/:invitationId/pdf')
  @Permissions(AccessPermissionKey.INVENTORY_PURCHASING_READ)
  @ApiOperation({ summary: 'Descargar PDF de RFQ personalizado para un proveedor' })
  async downloadRfqInvitationPdf(
    @Param('rfqId', ParseUUIDPipe) rfqId: string,
    @Param('invitationId', ParseUUIDPipe) invitationId: string,
    @Res({ passthrough: true }) response: Response,
  ): Promise<StreamableFile> {
    const { buffer, filename } = await this.rfqPdfService.renderForInvitation(rfqId, invitationId);
    response.set({
      'Content-Type': 'application/pdf',
      'Content-Disposition': `attachment; filename="${filename}"`,
    });
    return new StreamableFile(buffer);
  }

  @Get('orders/:purchaseOrderId/pdf')
  @Permissions(AccessPermissionKey.INVENTORY_PURCHASING_READ)
  @ApiOperation({
    summary: 'Descargar el PDF de una orden de compra',
    description:
      'Documento para enviar al proveedor por el canal habitual (Fase 31): membrete iWana, ' +
      'datos de la orden, proveedor, líneas con costo e importe, subtotal y contacto del tenant. ' +
      '404 si la orden no existe o pertenece a otro tenant.',
  })
  @ApiResponse({
    status: 200,
    description: 'Binario `application/pdf` con `Content-Disposition: attachment`.',
  })
  async downloadPurchaseOrderPdf(
    @Param('purchaseOrderId', ParseUUIDPipe) purchaseOrderId: string,
    @Res({ passthrough: true }) response: Response,
  ): Promise<StreamableFile> {
    const { buffer, filename } = await this.purchaseOrderPdfService.renderForOrder(purchaseOrderId);
    response.set({
      'Content-Type': 'application/pdf',
      'Content-Disposition': `attachment; filename="${filename}"`,
    });
    return new StreamableFile(buffer);
  }

  @Get('requests/:requestId/orders/pdf.zip')
  @Permissions(AccessPermissionKey.INVENTORY_PURCHASING_READ)
  @ApiOperation({
    summary: 'Descargar un ZIP con el PDF de cada orden viva de la solicitud',
    description:
      'Un PDF por orden no cancelada de la solicitud (Fase 31). 404 si la solicitud no tiene ' +
      'órdenes vivas.',
  })
  @ApiResponse({
    status: 200,
    description: 'Binario `application/zip` con `Content-Disposition: attachment`.',
  })
  async downloadRequestOrdersZip(
    @Param('requestId', ParseUUIDPipe) requestId: string,
    @Res({ passthrough: true }) response: Response,
  ): Promise<StreamableFile> {
    const { buffer, filename } =
      await this.purchaseOrderPdfService.renderRequestOrdersZip(requestId);
    response.set({
      'Content-Type': 'application/zip',
      'Content-Disposition': `attachment; filename="${filename}"`,
    });
    return new StreamableFile(buffer);
  }
}
