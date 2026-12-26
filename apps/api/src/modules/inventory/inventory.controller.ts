import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiExtraModels,
  ApiOkResponse,
  ApiOperation,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { AccessPermissionKey } from '@iwana/shared';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import { PickerSearchResponseDto } from '../../common/pagination';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { Permissions } from '../access-control/decorators/permissions.decorator';
import { RequestPermissions } from '../access-control/decorators/request-permissions.decorator';
import { PermissionsGuard } from '../access-control/guards/permissions.guard';
import { JwtPayload } from '../auth/interfaces/jwt-payload.interface';
import {
  CreateInventoryItemDto,
  CreateInventoryItemSchema,
  CreateInventoryCategoryDto,
  CreateInventoryCategorySchema,
  CreateStockIssueDto,
  CreateStockIssueSchema,
  DispatchStockIssueDto,
  DispatchStockIssueSchema,
  CancelStockIssueDto,
  CancelStockIssueSchema,
  CreateCounterPurchaseDto,
  CreateCounterPurchaseSchema,
  AddCounterPurchaseTaxDto,
  CreateStockAdjustmentDto,
  CreateStockAdjustmentSchema,
  CreateStockCountDto,
  CreateStockCountSchema,
  CloseStockCountDto,
  CloseStockCountSchema,
  CreateStockLocationDto,
  CreateStockLocationSchema,
  ListStockCountsQueryDto,
  ListStockCountsQuerySchema,
  UpdateStockCountDto,
  UpdateStockCountSchema,
  ExecutionOrderMovementDto,
  ExecutionOrderMovementSchema,
  InternalConsumptionDto,
  InternalConsumptionSchema,
  ListCatalogOptionsQueryDto,
  ListCatalogOptionsQuerySchema,
  ListInventoryCategoriesQueryDto,
  ListInventoryCategoriesQuerySchema,
  SuggestInventoryCategoryPrefixQueryDto,
  SuggestInventoryCategoryPrefixQuerySchema,
  SuggestInventoryCategoryPrefixResponseDto,
  ListInventoryItemsQueryDto,
  ListInventoryItemsQuerySchema,
  InventoryPickerSearchQueryDto,
  InventoryPickerSearchQuerySchema,
  ListLoansQueryDto,
  ListLoansQuerySchema,
  GetSubscriberEquipmentQueryDto,
  GetSubscriberEquipmentQuerySchema,
  ListSerializedAssetsQueryDto,
  ListSerializedAssetsQuerySchema,
  SerializedAssetPickerSearchQueryDto,
  SerializedAssetPickerSearchQuerySchema,
  GetSerializedAssetDetailQueryDto,
  GetSerializedAssetDetailQuerySchema,
  ListUsefulLifeAlertsQueryDto,
  ListUsefulLifeAlertsQuerySchema,
  ListStockBalancesQueryDto,
  ListStockBalancesQuerySchema,
  ListExecutorCustodyQueryDto,
  ListExecutorCustodyQuerySchema,
  ListStockIssuesQueryDto,
  ListStockIssuesQuerySchema,
  StockIssueSummaryDto,
  ListStockIssuePickableItemsQueryDto,
  ListStockIssuePickableItemsQuerySchema,
  ListStockLocationsQueryDto,
  ListStockLocationsQuerySchema,
  StockLocationPickerSearchQueryDto,
  StockLocationPickerSearchQuerySchema,
  ListStockMovementsQueryDto,
  ListStockMovementsQuerySchema,
  ReturnAssetDto,
  ReturnAssetSchema,
  SaleMovementDto,
  SaleMovementSchema,
  TransferStockDto,
  TransferStockSchema,
  UpdateInventoryItemDto,
  UpdateInventoryItemSchema,
  UpdateInventoryCategoryDto,
  UpdateInventoryCategorySchema,
  UpdateStockIssueDto,
  UpdateStockIssueSchema,
  UpdateStockLocationDto,
  UpdateStockLocationSchema,
  WriteOffAssetDto,
  WriteOffAssetSchema,
  ListWriteOffsQueryDto,
  ListWriteOffsQuerySchema,
  InventoryListMetaDto,
  ApproveWriteOffDto,
  ApproveWriteOffSchema,
  RejectWriteOffDto,
  RejectWriteOffSchema,
} from './dto';
import { SerializedAssetDetailResponseDto } from './dto/serialized-asset-detail-response.dto';
import { ExecutorCustodyResponseDto } from './dto/executor-custody-response.dto';
import { SubscriberEquipmentResponseDto } from './dto/subscriber-equipment-response.dto';
import {
  CustodySummaryResponseDto,
  ListCustodySummaryQueryDto,
  ListCustodySummaryQuerySchema,
  ListStockOverviewQueryDto,
  ListStockOverviewQuerySchema,
  StockBreakdownResponseDto,
  StockOverviewResponseDto,
} from './dto/stock-overview.dto';
import { StockOverviewService } from './services/stock-overview.service';
import { InventoryDashboardService } from './services/inventory-dashboard.service';
import { ExecutorCustodyService } from './services/executor-custody.service';
import { AssetLoanService } from './services/asset-loan.service';
import { InventoryCategoryService } from './services/inventory-category.service';
import { InventoryItemService } from './services/inventory-item.service';
import { ReplenishmentService } from './services/replenishment.service';
import { canReadNaturalSupplierIdentity } from './utils/supplier-identity-access';
import { SerializedAssetService } from './services/serialized-asset.service';
import { StockBalanceService } from './services/stock-balance.service';
import { StockLedgerService } from './services/stock-ledger.service';
import { StockMovementQueryService } from './services/stock-movement-query.service';
import { StockLocationService } from './services/stock-location.service';
import { StockIssueService } from './services/stock-issue.service';
import { StockIssuePickingService } from './services/stock-issue-picking.service';
import { CounterPurchaseService } from './services/counter-purchase.service';
import { CycleCountService } from './services/cycle-count.service';
import { WriteOffService } from './services/write-off.service';
import { AudienceGuard } from '../auth/guards/audience.guard';
import { TenantAudience } from '../auth/decorators/audience.decorator';
import {
  AssetReviewResponseDto,
  FinishRepairDto,
  FinishRepairSchema,
  FinishTestingDto,
  FinishTestingSchema,
} from './dto/asset-review.dto';

@ApiTags('inventory')
@ApiExtraModels(InventoryListMetaDto, PickerSearchResponseDto, AddCounterPurchaseTaxDto)
@ApiBearerAuth('access-token')
@UseGuards(JwtAuthGuard, AudienceGuard, RolesGuard, PermissionsGuard)
@Controller('inventory')
@TenantAudience()
export class InventoryController {
  constructor(
    private readonly inventoryItemService: InventoryItemService,
    private readonly inventoryCategoryService: InventoryCategoryService,
    private readonly stockLocationService: StockLocationService,
    private readonly serializedAssetService: SerializedAssetService,
    private readonly stockBalanceService: StockBalanceService,
    private readonly executorCustodyService: ExecutorCustodyService,
    private readonly stockLedgerService: StockLedgerService,
    private readonly stockMovementQueryService: StockMovementQueryService,
    private readonly stockIssueService: StockIssueService,
    private readonly stockIssuePickingService: StockIssuePickingService,
    private readonly counterPurchaseService: CounterPurchaseService,
    private readonly inventoryDashboardService: InventoryDashboardService,
    private readonly replenishmentService: ReplenishmentService,
    private readonly cycleCountService: CycleCountService,
    private readonly assetLoanService: AssetLoanService,
    private readonly writeOffService: WriteOffService,
    private readonly stockOverviewService: StockOverviewService,
  ) {}

  @Get('stock-overview')
  @Permissions(AccessPermissionKey.INVENTORY_STOCK_READ)
  @ApiOperation({
    summary: 'Existencias por producto',
    description:
      'ADR-065: solo modo page. El nivel se calcula sobre el disponible de planeación del ' +
      'producto (sin lo no utilizable ni los equipos en pruebas o en reparación, ADR-055) y el filtro de ' +
      'ubicación no lo cambia. ' +
      '`levelCounts` aplica los filtros salvo `level`. Sin costos.',
  })
  @ApiOkResponse({ type: StockOverviewResponseDto })
  listStockOverview(
    @Query(new ZodValidationPipe(ListStockOverviewQuerySchema)) query: ListStockOverviewQueryDto,
  ) {
    return this.stockOverviewService.list(ListStockOverviewQuerySchema.parse(query));
  }

  @Get('stock-overview/:itemId/breakdown')
  @Permissions(AccessPermissionKey.INVENTORY_STOCK_READ)
  @ApiOperation({ summary: 'Desglose de existencias de un producto por ubicación' })
  @ApiOkResponse({ type: StockBreakdownResponseDto })
  @ApiResponse({ status: 404, description: 'El producto no existe.' })
  getStockBreakdown(@Param('itemId', ParseUUIDPipe) itemId: string) {
    return this.stockOverviewService.getBreakdown(itemId);
  }

  @Get('custody/summary')
  @Permissions(AccessPermissionKey.INVENTORY_STOCK_READ)
  @ApiOperation({ summary: 'Resumen de custodia por bodega móvil activa con existencias' })
  @ApiOkResponse({ type: CustodySummaryResponseDto })
  getCustodySummary(
    @Query(new ZodValidationPipe(ListCustodySummaryQuerySchema)) query: ListCustodySummaryQueryDto,
  ) {
    return this.stockOverviewService.getCustodySummary(ListCustodySummaryQuerySchema.parse(query));
  }

  @Get('items')
  @Permissions(AccessPermissionKey.INVENTORY_STOCK_READ)
  @ApiOperation({
    summary: 'Listar items del inventario',
    description:
      'ADR-064/065: limit default 20, max 100; cursor o page (excluyentes). ' +
      'Filtros Ola 6: `belowMinimum` (+ `stockLocationId` opcional) para overview «solo bajo mínimo». ' +
      '`belowMinimum` evalúa el disponible de planeación, sin lo no utilizable ni los equipos ' +
      'en pruebas o en reparación (ADR-055). ' +
      '`total` = tamaño del conjunto filtrado. Orden: createdAt DESC, id DESC.',
  })
  @ApiResponse({
    status: 200,
    description: 'Lista paginada `{ data, meta }` (ListMeta: mode page|cursor)',
  })
  listItems(
    @Query(new ZodValidationPipe(ListInventoryItemsQuerySchema)) query: ListInventoryItemsQueryDto,
  ) {
    return this.inventoryItemService.list(ListInventoryItemsQuerySchema.parse(query));
  }

  @Get('items/search')
  @Permissions(AccessPermissionKey.INVENTORY_STOCK_READ)
  @ApiOperation({
    summary: 'Buscar ítems de inventario para picker (typeahead)',
    description:
      'Lookup E-4: `q` sobre nombre/SKU/marca/modelo. Máx. 20. `{ data: { id, label, sublabel }[], total }`.',
  })
  @ApiResponse({ status: 200, type: PickerSearchResponseDto })
  searchItems(
    @Query(new ZodValidationPipe(InventoryPickerSearchQuerySchema))
    query: InventoryPickerSearchQueryDto,
  ) {
    return this.inventoryItemService.searchForPicker(InventoryPickerSearchQuerySchema.parse(query));
  }

  @Get('items/catalog/options')
  @Permissions(AccessPermissionKey.INVENTORY_STOCK_READ)
  @ApiOperation({ summary: 'Obtener opciones de catalogo para Compras' })
  listCatalogOptions(
    @Query(new ZodValidationPipe(ListCatalogOptionsQuerySchema)) query: ListCatalogOptionsQueryDto,
    @CurrentUser() actor: JwtPayload,
    @RequestPermissions() permissions: readonly AccessPermissionKey[] | undefined,
  ) {
    return this.inventoryItemService.listCatalogOptions(
      ListCatalogOptionsQuerySchema.parse(query),
      actor,
      canReadNaturalSupplierIdentity(permissions),
    );
  }

  @Get('items/:id')
  @Permissions(AccessPermissionKey.INVENTORY_STOCK_READ)
  @ApiOperation({ summary: 'Obtener detalle de item del inventario' })
  getItem(@Param('id', ParseUUIDPipe) id: string) {
    return this.inventoryItemService.getById(id);
  }

  @Post('items')
  @Permissions(AccessPermissionKey.INVENTORY_STOCK_MANAGE)
  @ApiOperation({ summary: 'Crear item del inventario' })
  createItem(
    @Body(new ZodValidationPipe(CreateInventoryItemSchema)) body: CreateInventoryItemDto,
    @CurrentUser() actor: JwtPayload,
  ) {
    return this.inventoryItemService.create(CreateInventoryItemSchema.parse(body), actor);
  }

  @Patch('items/:id')
  @Permissions(AccessPermissionKey.INVENTORY_STOCK_MANAGE)
  @ApiOperation({ summary: 'Actualizar item del inventario' })
  updateItem(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(UpdateInventoryItemSchema)) body: UpdateInventoryItemDto,
    @CurrentUser() actor: JwtPayload,
  ) {
    return this.inventoryItemService.update(id, UpdateInventoryItemSchema.parse(body), actor);
  }

  @Delete('items/:id')
  @HttpCode(204)
  @Permissions(AccessPermissionKey.INVENTORY_STOCK_MANAGE)
  @ApiOperation({ summary: 'Eliminar item del inventario' })
  deleteItem(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() actor: JwtPayload) {
    return this.inventoryItemService.delete(id, actor);
  }

  @Get('categories')
  @Permissions(AccessPermissionKey.INVENTORY_STOCK_READ)
  @ApiOperation({
    summary: 'Listar categorias de inventario',
    description:
      'Paginación cursor (ADR-064): `limit` default 20, max 100; `cursor` = meta.nextCursor previo. ' +
      '`total` = conjunto filtrado. Orden: sortOrder ASC, name ASC, id ASC. Filtros: search, status.',
  })
  @ApiResponse({
    status: 200,
    description: 'Lista paginada `{ data, meta: { nextCursor, total } }`',
  })
  listCategories(
    @Query(new ZodValidationPipe(ListInventoryCategoriesQuerySchema))
    query: ListInventoryCategoriesQueryDto,
  ) {
    return this.inventoryCategoryService.list(ListInventoryCategoriesQuerySchema.parse(query));
  }

  @Get('categories/suggest-prefix')
  @Permissions(AccessPermissionKey.INVENTORY_STOCK_READ)
  @ApiOperation({ summary: 'Sugerir codigo y prefijo de categoria de inventario' })
  suggestCategoryPrefix(
    @Query(new ZodValidationPipe(SuggestInventoryCategoryPrefixQuerySchema))
    query: SuggestInventoryCategoryPrefixQueryDto,
  ): Promise<SuggestInventoryCategoryPrefixResponseDto> {
    return this.inventoryCategoryService.suggestPrefix(
      SuggestInventoryCategoryPrefixQuerySchema.parse(query),
    );
  }

  @Get('categories/:id')
  @Permissions(AccessPermissionKey.INVENTORY_STOCK_READ)
  @ApiOperation({ summary: 'Obtener detalle de categoria de inventario' })
  getCategory(@Param('id', ParseUUIDPipe) id: string) {
    return this.inventoryCategoryService.getById(id);
  }

  @Post('categories')
  @Permissions(AccessPermissionKey.INVENTORY_STOCK_MANAGE)
  @ApiOperation({ summary: 'Crear categoria de inventario' })
  createCategory(
    @Body(new ZodValidationPipe(CreateInventoryCategorySchema)) body: CreateInventoryCategoryDto,
    @CurrentUser() actor: JwtPayload,
  ) {
    return this.inventoryCategoryService.create(CreateInventoryCategorySchema.parse(body), actor);
  }

  @Patch('categories/:id')
  @Permissions(AccessPermissionKey.INVENTORY_STOCK_MANAGE)
  @ApiOperation({ summary: 'Actualizar categoria de inventario' })
  @ApiResponse({
    status: 409,
    description:
      'El código ya existe, o se intentó cambiar el código `CPE`, que la instalación exige.',
  })
  updateCategory(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(UpdateInventoryCategorySchema)) body: UpdateInventoryCategoryDto,
    @CurrentUser() actor: JwtPayload,
  ) {
    return this.inventoryCategoryService.update(
      id,
      UpdateInventoryCategorySchema.parse(body),
      actor,
    );
  }

  @Get('locations')
  @Permissions(AccessPermissionKey.INVENTORY_STOCK_READ)
  @ApiOperation({
    summary: 'Listar ubicaciones de stock',
    description:
      'ADR-064: limit default 20, max 100; meta.nextCursor + meta.total. Orden: createdAt DESC, id DESC. ' +
      'Filtros Ola 6 (matriz): search, custody=mobile, statusGroup=inactive_group, withStock.',
  })
  @ApiResponse({
    status: 200,
    description: 'Lista paginada `{ data, meta: { nextCursor, total } }`',
  })
  listLocations(
    @Query(new ZodValidationPipe(ListStockLocationsQuerySchema)) query: ListStockLocationsQueryDto,
  ) {
    return this.stockLocationService.list(ListStockLocationsQuerySchema.parse(query));
  }

  @Get('locations/search')
  @Permissions(AccessPermissionKey.INVENTORY_STOCK_READ)
  @ApiOperation({
    summary: 'Buscar ubicaciones de stock para picker (typeahead)',
    description:
      'Lookup E-4: `q` sobre nombre/código. Máx. 20. `{ data: { id, label, sublabel }[], total }`.',
  })
  @ApiResponse({ status: 200, type: PickerSearchResponseDto })
  searchLocations(
    @Query(new ZodValidationPipe(StockLocationPickerSearchQuerySchema))
    query: StockLocationPickerSearchQueryDto,
  ) {
    return this.stockLocationService.searchForPicker(
      StockLocationPickerSearchQuerySchema.parse(query),
    );
  }

  @Post('locations')
  @Permissions(AccessPermissionKey.INVENTORY_STOCK_MANAGE)
  @ApiOperation({ summary: 'Crear ubicación de stock' })
  createLocation(
    @Body(new ZodValidationPipe(CreateStockLocationSchema)) body: CreateStockLocationDto,
  ) {
    return this.stockLocationService.create(CreateStockLocationSchema.parse(body));
  }

  @Patch('locations/:id')
  @Permissions(AccessPermissionKey.INVENTORY_STOCK_MANAGE)
  @ApiOperation({ summary: 'Actualizar ubicación de stock' })
  updateLocation(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(UpdateStockLocationSchema)) body: UpdateStockLocationDto,
  ) {
    return this.stockLocationService.update(id, UpdateStockLocationSchema.parse(body));
  }

  @Get('assets')
  @Permissions(AccessPermissionKey.INVENTORY_STOCK_READ)
  @ApiOperation({
    summary: 'Listar activos serializados',
    description:
      'ADR-064/065: limit default 20, max 100; cursor o page (excluyentes). ' +
      'Orden: updatedAt DESC, id DESC. Desbloquea lista de activos diferida Ola 5.',
  })
  @ApiResponse({
    status: 200,
    description: 'Lista paginada `{ data, meta }` (ListMeta: mode page|cursor)',
  })
  listAssets(
    @Query(new ZodValidationPipe(ListSerializedAssetsQuerySchema))
    query: ListSerializedAssetsQueryDto,
  ) {
    return this.serializedAssetService.list(ListSerializedAssetsQuerySchema.parse(query));
  }

  @Get('assets/search')
  @Permissions(AccessPermissionKey.INVENTORY_STOCK_READ)
  @ApiOperation({
    summary: 'Buscar activos serializados para picker (typeahead)',
    description: 'Lookup E-4: `q` sobre serial/asset tag/MAC/SKU. Máx. 20. `{ data, total }`.',
  })
  @ApiResponse({ status: 200, type: PickerSearchResponseDto })
  searchAssets(
    @Query(new ZodValidationPipe(SerializedAssetPickerSearchQuerySchema))
    query: SerializedAssetPickerSearchQueryDto,
  ) {
    return this.serializedAssetService.searchForPicker(
      SerializedAssetPickerSearchQuerySchema.parse(query),
    );
  }

  @Get('assets/useful-life-alerts')
  @Permissions(AccessPermissionKey.INVENTORY_STOCK_READ)
  @ApiOperation({
    summary: 'Listar alertas de vida útil de activos',
    description:
      'Devuelve activos con vida útil por vencer o vencida. Predicado, COUNT y paginación en SQL; excluye WRITTEN_OFF, LOST y SOLD. Cálculo on-read sin tabla materializada.',
  })
  listUsefulLifeAlerts(
    @Query(new ZodValidationPipe(ListUsefulLifeAlertsQuerySchema))
    query: ListUsefulLifeAlertsQueryDto,
  ) {
    return this.serializedAssetService.listUsefulLifeAlerts(
      ListUsefulLifeAlertsQuerySchema.parse(query),
    );
  }

  @Get('assets/:id')
  @Permissions(AccessPermissionKey.INVENTORY_STOCK_READ)
  @ApiOperation({
    summary: 'Obtener ficha 360 de activo serializado',
    description:
      'Devuelve el activo con secciones compuestas: ítem, ubicación, origen de compra, vida útil, ciclo de vida, movimientos y comodatos.',
  })
  @ApiOkResponse({ type: SerializedAssetDetailResponseDto })
  getAsset(
    @Param('id', ParseUUIDPipe) id: string,
    @Query(new ZodValidationPipe(GetSerializedAssetDetailQuerySchema))
    query: GetSerializedAssetDetailQueryDto,
    @RequestPermissions() permissions: readonly AccessPermissionKey[] | undefined,
  ) {
    return this.serializedAssetService.getById(
      id,
      GetSerializedAssetDetailQuerySchema.parse(query),
      canReadNaturalSupplierIdentity(permissions),
    );
  }

  @Post('assets/:id/finish-testing')
  @HttpCode(200)
  @Permissions(AccessPermissionKey.INVENTORY_STOCK_MANAGE)
  @ApiOperation({
    summary: 'Terminar las pruebas de un equipo',
    description:
      'El equipo en pruebas queda reacondicionado (`WORKS`) o pasa a reparación ' +
      '(`NEEDS_REPAIR`). No mueve existencias.',
  })
  @ApiOkResponse({ type: AssetReviewResponseDto })
  @ApiResponse({ status: 400, description: 'Datos no válidos; la reparación exige una nota.' })
  @ApiResponse({ status: 404, description: 'El equipo no existe.' })
  @ApiResponse({
    status: 409,
    description:
      'El equipo no está en pruebas, tiene una baja pendiente o un comodato activo, o no figura ' +
      'en una ubicación.',
  })
  finishAssetTesting(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(FinishTestingSchema)) body: FinishTestingDto,
    @CurrentUser() actor: JwtPayload,
  ) {
    return this.stockLedgerService.finishAssetTesting(id, FinishTestingSchema.parse(body), actor);
  }

  @Post('assets/:id/finish-repair')
  @HttpCode(200)
  @Permissions(AccessPermissionKey.INVENTORY_STOCK_MANAGE)
  @ApiOperation({
    summary: 'Terminar la reparación de un equipo',
    description: 'El equipo en reparación queda reacondicionado. No mueve existencias.',
  })
  @ApiOkResponse({ type: AssetReviewResponseDto })
  @ApiResponse({ status: 400, description: 'Datos no válidos.' })
  @ApiResponse({ status: 404, description: 'El equipo no existe.' })
  @ApiResponse({
    status: 409,
    description:
      'El equipo no está en reparación, tiene una baja pendiente o un comodato activo, o no ' +
      'figura en una ubicación.',
  })
  finishAssetRepair(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(FinishRepairSchema)) body: FinishRepairDto,
    @CurrentUser() actor: JwtPayload,
  ) {
    return this.stockLedgerService.finishAssetRepair(id, FinishRepairSchema.parse(body), actor);
  }

  @Get('loans')
  @Permissions(AccessPermissionKey.INVENTORY_STOCK_READ)
  @ApiOperation({
    summary: 'Listar comodatos de activos',
    description:
      'Lista comodatos abiertos o cerrados con filtros por suscriptor, contrato y activo serializado.',
  })
  listLoans(@Query(new ZodValidationPipe(ListLoansQuerySchema)) query: ListLoansQueryDto) {
    return this.assetLoanService.list(ListLoansQuerySchema.parse(query));
  }

  @Get('subscribers/:subscriberRefId/equipment')
  @Permissions(AccessPermissionKey.INVENTORY_STOCK_READ)
  @ApiOperation({
    summary: 'Consultar los equipos de un suscriptor',
    description:
      'Consulta de solo lectura (MOD12) para la ficha del suscriptor: `equipment` trae todos los ' +
      'comodatos (abiertos primero, luego por instalación descendente) con datos del equipo y ' +
      'vida útil derivada; `materials` las líneas positivas no serializadas en la ubicación del ' +
      'cliente; `history` los eventos de ciclo de vida recortados al periodo de cada comodato, ' +
      'sin notas. La primera llamada no envía parámetros; las páginas siguientes se piden al ' +
      'mismo endpoint con `materialsPage` o `historyPage` (+ `historyAssetId` opcional). ' +
      'Las referencias de OT y contrato son opacas. Otro tenant o sin datos: 200 con colecciones vacías.',
  })
  @ApiOkResponse({ type: SubscriberEquipmentResponseDto })
  @ApiResponse({ status: 400, description: 'UUID o paginación inválidos.' })
  @ApiResponse({ status: 401, description: 'No autenticado.' })
  @ApiResponse({ status: 403, description: 'Sin permisos de lectura de inventario.' })
  getSubscriberEquipment(
    @Param('subscriberRefId', ParseUUIDPipe) subscriberRefId: string,
    @Query(new ZodValidationPipe(GetSubscriberEquipmentQuerySchema))
    query: GetSubscriberEquipmentQueryDto,
  ) {
    return this.assetLoanService.getSubscriberEquipment(
      subscriberRefId,
      GetSubscriberEquipmentQuerySchema.parse(query),
    );
  }

  @Get('balances')
  @Permissions(AccessPermissionKey.INVENTORY_STOCK_READ)
  @ApiOperation({
    summary: 'Consultar balances de stock',
    description:
      'ADR-064: limit default 20, max 100; meta.nextCursor + meta.total. Orden: updatedAt DESC, id DESC.',
  })
  @ApiResponse({
    status: 200,
    description: 'Lista paginada `{ data, meta: { nextCursor, total } }`',
  })
  listBalances(
    @Query(new ZodValidationPipe(ListStockBalancesQuerySchema)) query: ListStockBalancesQueryDto,
  ) {
    return this.stockBalanceService.list(ListStockBalancesQuerySchema.parse(query));
  }

  @Get('custody')
  @Permissions(AccessPermissionKey.INVENTORY_STOCK_READ)
  @ApiOperation({
    summary: 'Consultar la custodia activa del ejecutor',
    description:
      'Agregado de solo lectura (MOD12): resuelve la bodega móvil ACTIVE del responsable ' +
      '(índice único parcial por tenant + responsibleRefId) y devuelve en paralelo sus equipos ' +
      'serializados (por currentLocationId) y materiales con stock disponible ' +
      '(por locationId, disponible = on_hand − reserved > 0). ' +
      'Paginación compartida por ambas colecciones (page 1-based, limit default 25, max 100). ' +
      'Sin custodia activa responde 200 con location null y colecciones vacías (estado normal). ' +
      'El portal resuelve responsibleRefId desde order.assignee.id; MOD12 no lee tablas de otros módulos.',
  })
  @ApiOkResponse({
    type: ExecutorCustodyResponseDto,
    description: 'Custodia activa del responsable; location null sin custodia activa.',
  })
  @ApiResponse({ status: 400, description: 'Parámetros inválidos (UUID requerido, paginación).' })
  @ApiResponse({ status: 401, description: 'No autenticado.' })
  @ApiResponse({ status: 403, description: 'Sin permisos de lectura de inventario.' })
  getCustody(
    @Query(new ZodValidationPipe(ListExecutorCustodyQuerySchema))
    query: ListExecutorCustodyQueryDto,
  ) {
    return this.executorCustodyService.getCustody(ListExecutorCustodyQuerySchema.parse(query));
  }

  @Get('movements')
  @Permissions(AccessPermissionKey.INVENTORY_STOCK_READ)
  @ApiOperation({ summary: 'Consultar kardex de movimientos de stock' })
  listMovements(
    @Query(new ZodValidationPipe(ListStockMovementsQuerySchema))
    query: ListStockMovementsQueryDto,
  ) {
    return this.stockMovementQueryService.list(ListStockMovementsQuerySchema.parse(query));
  }

  @Get('movements/:id')
  @Permissions(AccessPermissionKey.INVENTORY_STOCK_READ)
  @ApiOperation({ summary: 'Obtener detalle de movimiento de stock' })
  getMovement(@Param('id', ParseUUIDPipe) id: string) {
    return this.stockMovementQueryService.getById(id);
  }

  @Post('adjustments')
  @Permissions(AccessPermissionKey.INVENTORY_STOCK_ADJUST)
  @ApiOperation({ summary: 'Registrar ajuste manual de inventario' })
  createAdjustment(
    @Body(new ZodValidationPipe(CreateStockAdjustmentSchema)) body: CreateStockAdjustmentDto,
    @CurrentUser() actor: JwtPayload,
  ) {
    return this.stockLedgerService.recordAdjustment(CreateStockAdjustmentSchema.parse(body), actor);
  }

  @Get('issues')
  @Permissions(AccessPermissionKey.INVENTORY_STOCK_READ)
  @ApiOperation({
    summary: 'Listar salidas (StockIssue)',
    description:
      'ADR-064/065: limit default 20, max 100; cursor o page (excluyentes). ' +
      'Filtros Ola 6: type, status, search (bodegas/refs). Orden: createdAt DESC, id DESC.',
  })
  @ApiResponse({
    status: 200,
    description: 'Lista paginada `{ data, meta }` (ListMeta: mode page|cursor)',
  })
  listIssues(
    @Query(new ZodValidationPipe(ListStockIssuesQuerySchema)) query: ListStockIssuesQueryDto,
  ) {
    return this.stockIssueService.list(ListStockIssuesQuerySchema.parse(query));
  }

  @Post('issues')
  @Permissions(AccessPermissionKey.INVENTORY_STOCK_MANAGE)
  @ApiOperation({
    summary: 'Crear salida (StockIssue)',
    description:
      'Reserva la cantidad solicitada por línea; con seriales múltiples (MOD12 S2 · serializedAssetIds) ' +
      'la cantidad debe coincidir con el número de seriales del grupo y la reserva es N. ' +
      'Responde 400 si no hay disponible suficiente (existencia − comprometido) o si un serial ' +
      'es de otro artículo, de otra bodega, no está disponible o ya está comprometido. ' +
      'Repetir la misma petición con su `idempotencyKey` devuelve la salida ya creada.',
  })
  @ApiResponse({
    status: 409,
    description: 'La `idempotencyKey` ya registró una salida con otros datos.',
  })
  createIssue(
    @Body(new ZodValidationPipe(CreateStockIssueSchema)) body: CreateStockIssueDto,
    @CurrentUser() actor: JwtPayload,
  ) {
    return this.stockIssueService.create(CreateStockIssueSchema.parse(body), actor);
  }

  @Get('issues/pickable-items')
  @Permissions(AccessPermissionKey.INVENTORY_STOCK_READ)
  @ApiOperation({
    summary: 'Listar ítems elegibles para salida con existencias',
    description:
      'MOD12 S1 · picking de salidas (D1/D3): precarga paginada del material con ' +
      'disponible por condición en la bodega de origen, lotes con saldo y conteo de ' +
      'seriales despachables. `scope=with-stock` (default) solo trae disponible > 0; ' +
      '`scope=catalog` trae el catálogo completo. `q` vacía = sin filtro. ' +
      'Paginación solo por `page` (default 25, max 100): el orden por disponible ' +
      'calculado no admite cursor. Orden: totalAvailable DESC, name ASC. El disponible (total, ' +
      'por condición y por lote) no cuenta los equipos en pruebas o en reparación.',
  })
  @ApiResponse({
    status: 200,
    description: 'Lista paginada `{ data, meta }` (ListMeta modo page)',
  })
  @ApiResponse({
    status: 400,
    description: 'Bodega inválida, paginación inválida o cursor no soportado.',
  })
  @ApiResponse({ status: 401, description: 'No autenticado.' })
  @ApiResponse({ status: 403, description: 'Sin permisos de lectura de inventario.' })
  listPickableIssueItems(
    @Query(new ZodValidationPipe(ListStockIssuePickableItemsQuerySchema))
    query: ListStockIssuePickableItemsQueryDto,
  ) {
    return this.stockIssuePickingService.listPickableItems(
      ListStockIssuePickableItemsQuerySchema.parse(query),
    );
  }

  @Get('issues/summary')
  @Permissions(AccessPermissionKey.INVENTORY_STOCK_READ)
  @ApiOperation({
    summary: 'Totales de salidas por estado',
    description:
      'Total del tenant, sin filtros. Cada cifra es igual al meta.total de ' +
      'GET /inventory/issues?status=<clave>.',
  })
  @ApiResponse({ status: 200, type: StockIssueSummaryDto })
  getIssueSummary() {
    return this.stockIssueService.getSummary();
  }

  @Get('issues/:id')
  @Permissions(AccessPermissionKey.INVENTORY_STOCK_READ)
  @ApiOperation({
    summary: 'Obtener detalle de salida (StockIssue)',
    description:
      'Cada línea incluye serializedAssets (id + número de serie legible, MOD12 S2 · B5) ' +
      'para reconstruir el grupo de seriales sin heurística de reagrupación.',
  })
  getIssue(@Param('id', ParseUUIDPipe) id: string) {
    return this.stockIssueService.getById(id);
  }

  @Patch('issues/:id')
  @Permissions(AccessPermissionKey.INVENTORY_STOCK_MANAGE)
  @ApiOperation({
    summary: 'Actualizar salida (StockIssue)',
    description:
      'Si cambian líneas, ajusta reservas. Responde 400 al aumentar por encima del disponible.',
  })
  updateIssue(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(UpdateStockIssueSchema)) body: UpdateStockIssueDto,
    @CurrentUser() actor: JwtPayload,
  ) {
    return this.stockIssueService.update(id, UpdateStockIssueSchema.parse(body), actor);
  }

  @Post('issues/:id/cancel')
  @Permissions(AccessPermissionKey.INVENTORY_STOCK_MANAGE)
  @ApiOperation({ summary: 'Cancelar salida (StockIssue)' })
  cancelIssue(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(CancelStockIssueSchema)) body: CancelStockIssueDto,
    @CurrentUser() actor: JwtPayload,
  ) {
    CancelStockIssueSchema.parse(body);
    return this.stockIssueService.cancel(id, actor);
  }

  @Post('issues/:id/dispatch')
  @Permissions(AccessPermissionKey.INVENTORY_STOCK_MANAGE)
  @ApiOperation({
    summary: 'Despachar salida (StockIssue)',
    description:
      'Libera la reserva propia y descuenta existencia en la misma transacción. Idempotente por stockMovementId.',
  })
  @ApiResponse({
    status: 400,
    description:
      'La salida no puede despacharse; por ejemplo, un equipo ya no está en la bodega de origen o ' +
      'no está disponible.',
  })
  dispatchIssue(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(DispatchStockIssueSchema)) body: DispatchStockIssueDto,
    @CurrentUser() actor: JwtPayload,
  ) {
    return this.stockIssueService.dispatch(id, DispatchStockIssueSchema.parse(body), actor);
  }

  @Post('transfers')
  @Permissions(AccessPermissionKey.INVENTORY_STOCK_MANAGE)
  @ApiOperation({
    summary: 'Transferir stock entre ubicaciones',
    description:
      'Valida contra disponible (existencia − comprometido). No puede consumir stock reservado por otra salida. ' +
      'Repetir la misma petición con su `idempotencyKey` devuelve el movimiento registrado con `created: false`.' +
      ' Sin `lotId`, el material sin serial se reparte entre los lotes disponibles: ' +
      'primero el que vence antes y al final el saldo sin lote; si no alcanza, responde 400.',
  })
  @ApiResponse({
    status: 400,
    description:
      'Falta el serial de un producto controlado por serial, es de otro producto o `lotId` no es ' +
      'el del equipo; el equipo está reservado en una salida o instalado en un cliente; o la ' +
      'cantidad tiene más de dos decimales.',
  })
  @ApiResponse({
    status: 409,
    description: 'La `idempotencyKey` ya registró un movimiento con otros datos.',
  })
  transfer(
    @Body(new ZodValidationPipe(TransferStockSchema)) body: TransferStockDto,
    @CurrentUser() actor: JwtPayload,
  ) {
    return this.stockLedgerService.transfer(TransferStockSchema.parse(body), actor);
  }

  @Post('movements/execution-order')
  @Permissions(AccessPermissionKey.INVENTORY_STOCK_MANAGE)
  @ApiOperation({ summary: 'Registrar movimiento desde una OT' })
  movementFromExecutionOrder(
    @Body(new ZodValidationPipe(ExecutionOrderMovementSchema)) body: ExecutionOrderMovementDto,
    @CurrentUser() actor: JwtPayload,
  ) {
    return this.stockLedgerService.recordExecutionOrderMovement(
      ExecutionOrderMovementSchema.parse(body),
      actor,
    );
  }

  @Post('movements/sale')
  @Permissions(AccessPermissionKey.INVENTORY_STOCK_MANAGE)
  @ApiOperation({
    summary: 'Registrar salida por venta',
    description:
      'Cada petición sin `idempotencyKey` es una venta nueva. Repetir la misma petición con ' +
      'su clave devuelve el movimiento registrado, sin mover existencias.' +
      ' Sin `lotId`, el material sin serial se reparte entre los lotes disponibles: ' +
      'primero el que vence antes y al final el saldo sin lote; si no alcanza, responde 400.',
  })
  @ApiResponse({
    status: 400,
    description:
      'Falta el serial de un producto controlado por serial, el equipo es de otro producto, no ' +
      'figura en la ubicación indicada o está reservado en una salida, `lotId` no es el del ' +
      'equipo, o la cantidad tiene más de dos decimales. Sin `lotId` se usa el lote del equipo.',
  })
  @ApiResponse({
    status: 409,
    description: 'La `idempotencyKey` ya registró un movimiento con otros datos.',
  })
  sale(
    @Body(new ZodValidationPipe(SaleMovementSchema)) body: SaleMovementDto,
    @CurrentUser() actor: JwtPayload,
  ) {
    return this.stockLedgerService.recordSale(SaleMovementSchema.parse(body), actor);
  }

  @Post('movements/internal-consumption')
  @Permissions(AccessPermissionKey.INVENTORY_STOCK_MANAGE)
  @ApiOperation({
    summary: 'Registrar consumo interno',
    description:
      'Cada petición sin `idempotencyKey` es un consumo nuevo. Repetir la misma petición con ' +
      'su clave devuelve el movimiento registrado, sin mover existencias.' +
      ' Sin `lotId`, el material sin serial se reparte entre los lotes disponibles: ' +
      'primero el que vence antes y al final el saldo sin lote; si no alcanza, responde 400.',
  })
  @ApiResponse({
    status: 400,
    description:
      'Falta el serial de un producto controlado por serial, el equipo es de otro producto, no ' +
      'figura en la ubicación indicada o está reservado en una salida, `lotId` no es el del ' +
      'equipo, o la cantidad tiene más de dos decimales. Sin `lotId` se usa el lote del equipo.',
  })
  @ApiResponse({
    status: 409,
    description: 'La `idempotencyKey` ya registró un movimiento con otros datos.',
  })
  internalConsumption(
    @Body(new ZodValidationPipe(InternalConsumptionSchema)) body: InternalConsumptionDto,
    @CurrentUser() actor: JwtPayload,
  ) {
    return this.stockLedgerService.recordInternalConsumption(
      InternalConsumptionSchema.parse(body),
      actor,
    );
  }

  @Post('returns')
  @Permissions(AccessPermissionKey.INVENTORY_STOCK_MANAGE)
  @ApiOperation({
    summary: 'Registrar retorno de inventario o activo',
    description:
      'Cada petición sin `idempotencyKey` es una devolución nueva. Repetir la misma petición con ' +
      'su clave devuelve el movimiento registrado, sin mover existencias ni cerrar comodatos. ' +
      'Un equipo en tránsito ya salió del origen: recibirlo solo suma en el destino.' +
      ' Sin `lotId`, el material sin serial se reparte entre los lotes disponibles: ' +
      'primero el que vence antes y al final el saldo sin lote; si no alcanza, responde 400.',
  })
  @ApiResponse({
    status: 400,
    description:
      'Falta el serial de un producto controlado por serial, el equipo es de otro producto, no ' +
      'figura en el origen (salvo al recibirlo desde tránsito), ya figura devuelto o no se ' +
      'indicó su estado de llegada, `lotId` no es el del equipo o la cantidad tiene más de dos ' +
      'decimales. Sin `lotId` se usa el lote del equipo.',
  })
  @ApiResponse({
    status: 409,
    description: 'La `idempotencyKey` ya registró un movimiento con otros datos.',
  })
  registerReturn(
    @Body(new ZodValidationPipe(ReturnAssetSchema)) body: ReturnAssetDto,
    @CurrentUser() actor: JwtPayload,
  ) {
    return this.stockLedgerService.recordReturn(ReturnAssetSchema.parse(body), actor);
  }

  @Post('write-offs')
  @Permissions(AccessPermissionKey.INVENTORY_STOCK_MANAGE)
  @ApiOperation({ summary: 'Solicitar baja de inventario o activo (pendiente de aprobación)' })
  @ApiResponse({
    status: 400,
    description:
      'Un producto controlado por serial requiere su equipo (sin serial solo se admite la ' +
      'cantidad de esa ubicación sin equipo registrado), o el equipo es de otro producto, no ' +
      'figura en esa ubicación o está reservado en una salida; o la cantidad tiene más de dos ' +
      'decimales. El estado del equipo debe admitir la baja por ese motivo y la ubicación tener ' +
      'su existencia. Sin producto, se toma el del equipo.',
  })
  @ApiResponse({
    status: 409,
    description: 'La `idempotencyKey` ya es de una baja pendiente o completada con otros datos.',
  })
  createWriteOffRequest(
    @Body(new ZodValidationPipe(WriteOffAssetSchema)) body: WriteOffAssetDto,
    @CurrentUser() actor: JwtPayload,
  ) {
    return this.writeOffService.createRequest(WriteOffAssetSchema.parse(body), actor);
  }

  @Get('write-offs')
  @Permissions(AccessPermissionKey.INVENTORY_STOCK_READ)
  @ApiOperation({ summary: 'Listar solicitudes y documentos de baja' })
  listWriteOffs(
    @Query(new ZodValidationPipe(ListWriteOffsQuerySchema)) query: ListWriteOffsQueryDto,
  ) {
    return this.writeOffService.list(ListWriteOffsQuerySchema.parse(query));
  }

  @Get('write-offs/:id')
  @Permissions(AccessPermissionKey.INVENTORY_STOCK_READ)
  @ApiOperation({ summary: 'Obtener detalle de solicitud o documento de baja' })
  getWriteOff(@Param('id', ParseUUIDPipe) id: string) {
    return this.writeOffService.getById(id);
  }

  @Post('write-offs/:id/approve')
  @Permissions(AccessPermissionKey.INVENTORY_STOCK_ADJUST)
  @ApiOperation({
    summary: 'Aprobar solicitud de baja y aplicar al ledger',
    description:
      'Requiere el permiso inventory.stock.adjust (ADR-060 / D-H6-1, ADR-120). El aprobador debe ser distinto del solicitante.' +
      ' El material sin equipo se reparte entre los lotes disponibles; si no alcanza, responde 400.',
  })
  @ApiResponse({
    status: 400,
    description:
      'La solicitud no puede aplicarse; por ejemplo, ya no cumple el control por serial, el ' +
      'equipo cambió de ubicación o está reservado en una salida. ' +
      'Sigue pendiente y puede rechazarse.',
  })
  @ApiResponse({
    status: 409,
    description: 'La clave de la baja ya registró otro movimiento. Sigue pendiente.',
  })
  approveWriteOff(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(ApproveWriteOffSchema)) body: ApproveWriteOffDto,
    @CurrentUser() actor: JwtPayload,
  ) {
    void body;
    return this.writeOffService.approve(id, actor);
  }

  @Post('write-offs/:id/reject')
  @Permissions(AccessPermissionKey.INVENTORY_STOCK_ADJUST)
  @ApiOperation({
    summary: 'Rechazar solicitud de baja',
    description:
      'Requiere el permiso inventory.stock.adjust (ADR-060 / D-H6-1, ADR-120). El rechazante debe ser distinto del solicitante.',
  })
  rejectWriteOff(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(RejectWriteOffSchema)) body: RejectWriteOffDto,
    @CurrentUser() actor: JwtPayload,
  ) {
    return this.writeOffService.reject(id, RejectWriteOffSchema.parse(body), actor);
  }

  @Post('counter-purchases')
  @Permissions(AccessPermissionKey.INVENTORY_STOCK_MANAGE)
  @ApiOperation({
    summary: 'Registrar ingreso directo por compra de mostrador',
    description:
      'Registra ingreso directo con factura en mano. El servidor calcula tributos informativos ' +
      'a partir de taxes[] (code, applies, rate opcional) contra el catálogo PURCHASE; ' +
      'el costing sigue sobre base neta sin capitalizar tributos.',
  })
  @ApiResponse({
    status: 201,
    description: 'Movimiento con líneas, taxes calculados y payableAmount estimado',
  })
  createCounterPurchase(
    @Body(new ZodValidationPipe(CreateCounterPurchaseSchema)) body: CreateCounterPurchaseDto,
    @CurrentUser() actor: JwtPayload,
  ) {
    return this.counterPurchaseService.record(CreateCounterPurchaseSchema.parse(body), actor);
  }

  @Get('dashboard')
  @Permissions(AccessPermissionKey.INVENTORY_STOCK_READ)
  @ApiOperation({ summary: 'Obtener KPIs del dashboard de inventario' })
  getDashboard() {
    return this.inventoryDashboardService.getSummary();
  }

  @Get('replenishment/suggestions')
  @Permissions(AccessPermissionKey.INVENTORY_STOCK_READ)
  @ApiOperation({ summary: 'Consultar sugerencias de reposición de inventario' })
  listReplenishmentSuggestions(
    @RequestPermissions() permissions: readonly AccessPermissionKey[] | undefined,
  ) {
    return this.replenishmentService.listSuggestions(canReadNaturalSupplierIdentity(permissions));
  }

  @Get('counts')
  @Permissions(AccessPermissionKey.INVENTORY_STOCK_READ)
  @ApiOperation({
    summary: 'Listar conteos físicos de inventario',
    description:
      'ADR-064/065: limit default 20, max 100; cursor o page (excluyentes). Orden: createdAt DESC, id DESC. ' +
      'Filtro Ola 6: `status` en servidor (no filtrar en cliente sobre buffer paginado).',
  })
  @ApiResponse({
    status: 200,
    description: 'Lista paginada `{ data, meta }` (ListMeta: mode page|cursor)',
  })
  listCounts(
    @Query(new ZodValidationPipe(ListStockCountsQuerySchema)) query: ListStockCountsQueryDto,
  ) {
    return this.cycleCountService.list(ListStockCountsQuerySchema.parse(query));
  }

  @Post('counts')
  @Permissions(AccessPermissionKey.INVENTORY_STOCK_MANAGE)
  @ApiOperation({ summary: 'Crear conteo físico de inventario' })
  createCount(
    @Body(new ZodValidationPipe(CreateStockCountSchema)) body: CreateStockCountDto,
    @CurrentUser() actor: JwtPayload,
  ) {
    return this.cycleCountService.create(CreateStockCountSchema.parse(body), actor);
  }

  @Get('counts/:id')
  @Permissions(AccessPermissionKey.INVENTORY_STOCK_READ)
  @ApiOperation({ summary: 'Obtener detalle de conteo físico' })
  getCount(@Param('id', ParseUUIDPipe) id: string) {
    return this.cycleCountService.getById(id);
  }

  @Patch('counts/:id')
  @Permissions(AccessPermissionKey.INVENTORY_STOCK_MANAGE)
  @ApiOperation({ summary: 'Capturar cantidades de un conteo físico' })
  updateCount(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(UpdateStockCountSchema)) body: UpdateStockCountDto,
    @CurrentUser() actor: JwtPayload,
  ) {
    return this.cycleCountService.update(id, UpdateStockCountSchema.parse(body), actor);
  }

  @Post('counts/:id/close')
  @Permissions(AccessPermissionKey.INVENTORY_STOCK_ADJUST)
  @ApiOperation({ summary: 'Cerrar conteo físico y aplicar ajuste de inventario' })
  closeCount(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(CloseStockCountSchema)) body: CloseStockCountDto,
    @CurrentUser() actor: JwtPayload,
  ) {
    CloseStockCountSchema.parse(body);
    return this.cycleCountService.close(id, actor);
  }

  @Post('counts/:id/cancel')
  @Permissions(AccessPermissionKey.INVENTORY_STOCK_MANAGE)
  @ApiOperation({ summary: 'Cancelar conteo físico sin efecto en stock' })
  cancelCount(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() actor: JwtPayload) {
    return this.cycleCountService.cancel(id, actor);
  }
}
