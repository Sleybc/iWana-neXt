'use client';

import { useEffect, useRef, useState, type ReactNode, type RefObject } from 'react';
import {
  Alert,
  AlertDescription,
  AlertTitle,
  Badge,
  Button,
  Card,
  CardContent,
  ConfirmDialog,
  DescriptionItem,
  DescriptionList,
  Disclosure,
  EmptyState,
  Input,
  OperationalSidePeek,
  Select,
  SkeletonBlock,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  Textarea,
} from '@iwana/ui';
import {
  PurchaseOrderStatus,
  PurchaseRequestLineSourceKind,
  PurchaseRequestStatus,
  PurchaseRfqStatus,
  getInventoryUnitOfMeasureLabelForQuantity,
} from '@iwana/shared';
import type { PurchaseRequestLineAwardInput as ContractAwardInput } from '@iwana/shared';
import type {
  AddSupplierQuoteDto,
  CancelPurchaseOrderDto,
  CancelPurchaseRequestDto,
  ClosePurchaseOrderDto,
  CreatePurchaseRequestLineDto,
  GoodsReceiptResultRecord,
  InventoryCatalogOptionRecord,
  InventoryItemRecord,
  PurchaseOrderLineRecord,
  PurchaseOrderRecord,
  PurchaseRequestDetailRecord,
  PurchaseRequestLineRecord,
  ReceivePurchaseOrderDto,
  RejectPurchaseRequestDto,
  StockLocationRecord,
  SupplierQuoteRecord,
  SupplierSummaryRecord,
  UpdateSupplierQuoteDto,
} from '@/lib/api-client';
import { ensureIdempotencyKey } from '@/lib/idempotency-key';
import {
  formatInventoryCurrency,
  formatInventoryDateOnly,
  formatInventoryQuantity,
  getPurchaseOrderStatusLabel,
  getPurchaseRequestLineSourceLabel,
  getPurchaseRequestLineStatusLabel,
  getPurchaseRequestPriorityBadgeVariant,
  getPurchaseRequestPriorityLabel,
  getPurchaseRequestDisplayStatus,
  getPurchaseRequestTypeLabel,
  getSupplierDisplayLabel,
  PURCHASE_CURRENCY_OPTIONS,
  type PurchaseCurrencyOption,
} from './inventory-labels';
import { ApprovalDecisionPanel } from './ApprovalDecisionPanel';
import { AwardMatrixPanel } from './AwardMatrixPanel';
import { GoodsReceiptPanel } from './GoodsReceiptPanel';
import { PurchaseLinesEditor } from './PurchaseLinesEditor';
import { PurchaseSectionHeader } from './PurchaseCreateParts';
import { purchaseRequestLinesToDraft, type PurchaseDraftState } from './purchase-request-draft';
import { mapDraftLinesToUpdatePayload } from './purchase-request-submit';
import {
  canVisitPurchaseWorkbenchPhase,
  getCotizarPrimarySection,
  getPurchaseNextAction,
  getPurchaseNextActionCtaLabel,
  getPurchaseWorkbenchPhase,
  PURCHASE_WORKBENCH_PHASE_LABELS,
  PURCHASE_WORKBENCH_PHASE_ORDER,
  PURCHASE_WORKBENCH_PHASE_TABS,
  PURCHASE_WORKBENCH_TAB_LABELS,
  resolveTabForPurchaseWorkbenchPhase,
  type PurchaseWorkbenchPhase,
  type PurchaseWorkbenchTab,
} from './purchase-workbench';
import { QuoteComparisonPanel } from './QuoteComparisonPanel';
import { RfqInvitationsPanel } from './RfqInvitationsPanel';
import {
  buildQuoteLinesPayload,
  sumQuoteLinesTotal,
  type QuoteLineUnitCostMap,
  SupplierQuoteLinesEditor,
} from './SupplierQuoteLinesEditor';
import { QuoteEconomicsFields } from './QuoteEconomicsFields';
import {
  INITIAL_QUOTE_SHIPPING,
  isQuoteShippingValid,
  resolveShippingCost,
  type QuoteShippingValue,
} from './QuoteShippingFields';
import { getQuoteSaveBlockers } from './quote-form-validity';
import {
  hydrateQuoteShipping,
  hydrateQuoteTaxes,
  hydrateQuoteUnitCosts,
} from './quote-form-hydrate';
import {
  areQuoteTaxesValid,
  buildQuoteTaxesPayload,
  createInitialQuoteTaxState,
  QUOTE_TAX_CODES,
  type QuoteTaxState,
} from './quote-tax-calc';
import { SupplierPicker } from './SupplierPicker';
import { SupplierSummaryCard } from './SupplierSummaryCard';
import { parseTypedNumber, typedNumberError, UNREADABLE_NUMBER_MESSAGE } from './decimal-cents';

interface PurchaseRequestWorkbenchDrawerProps {
  /** Quien solicitó o editó por última vez una compra (o creó una orden) no la aprueba. */
  currentUserId?: string;
  /** Destino del foco al cerrar si la fila que abrió la capa ya no existe (§3.16, req. 4). */
  returnFocusFallbackRef?: RefObject<HTMLElement | null> | undefined;
  open: boolean;
  detail: PurchaseRequestDetailRecord | null;
  items: InventoryItemRecord[];
  catalogOptions: InventoryCatalogOptionRecord[];
  isCatalogSearching?: boolean;
  onCatalogSearch?: (search: string) => Promise<InventoryCatalogOptionRecord[]>;
  isSubmittingUpdateLines: boolean;
  updateLinesError: string | null;
  onUpdateLines: (payload: { lines: CreatePurchaseRequestLineDto[] }) => Promise<{ ok: boolean }>;
  locations: StockLocationRecord[];
  latestOrder: PurchaseOrderRecord | null;
  latestOrderLines: PurchaseOrderLineRecord[];
  orderLoadError?: string | null;
  latestReceipt: GoodsReceiptResultRecord | null;
  activeTab: PurchaseWorkbenchTab;
  onActiveTabChange: (tab: PurchaseWorkbenchTab) => void;
  isLoading: boolean;
  error: string | null;
  supplierSummary: SupplierSummaryRecord | null;
  supplierLoading: boolean;
  supplierError: string | null;
  supplierLabels?: Record<string, string>;
  isSubmittingQuote: boolean;
  isSubmittingApprove: boolean;
  isSubmittingAwards: boolean;
  isSubmittingReject: boolean;
  isSubmittingCancel: boolean;
  isSubmittingReceipt: boolean;
  isSubmittingApproveOrder: boolean;
  isSubmittingCancelOrder: boolean;
  isSubmittingCloseOrder: boolean;
  quoteError: string | null;
  approveError: string | null;
  awardsError: string | null;
  rejectError: string | null;
  cancelError: string | null;
  receiptError: string | null;
  approveOrderError: string | null;
  cancelOrderError: string | null;
  closeOrderError: string | null;
  onClose: () => void;
  onAddQuote: (payload: AddSupplierQuoteDto) => Promise<boolean>;
  onUpdateQuote: (quoteId: string, payload: UpdateSupplierQuoteDto) => Promise<boolean>;
  onApprove: (payload?: { exceptionReason?: string; notes?: string }) => Promise<void>;
  /** Drafts en el modelo del contrato (cantidades string); el cliente mapea a número. */
  onCreateAwards: (awards: ContractAwardInput[]) => Promise<boolean>;
  onRevokeAward: (awardId: string) => Promise<boolean>;
  onReject: (payload: RejectPurchaseRequestDto) => Promise<void>;
  onCancel: (payload: CancelPurchaseRequestDto) => Promise<void>;
  onLoadSupplier: (partyRefId: string) => void;
  onOpenOrderFlow: () => void;
  /** `true` solo si la recepción quedó guardada. */
  onReceiveOrder: (purchaseOrderId: string, payload: ReceivePurchaseOrderDto) => Promise<boolean>;
  onSelectOrder: (orderId: string) => Promise<void>;
  onRefreshDetail: () => Promise<void>;
  onEditRequest: () => void;
  onApproveOrder: (orderId: string) => Promise<void>;
  onCancelOrder: (orderId: string, payload: CancelPurchaseOrderDto) => Promise<void>;
  onCloseOrder: (orderId: string, dto?: ClosePurchaseOrderDto) => Promise<void>;
  /**
   * Descarga el PDF de la orden para enviarla al proveedor (Fase 31); resuelve
   * el éxito para que el drawer muestre el error sin duplicarlo.
   */
  onDownloadOrderPdf?: ((orderId: string) => Promise<boolean>) | undefined;
  /** `inventory.purchasing.manage`: sin él la solicitud se consulta, no se cambia (B7). */
  canManage?: boolean | undefined;
}

function isOrderReceivable(status: PurchaseOrderStatus): boolean {
  return [PurchaseOrderStatus.APPROVED, PurchaseOrderStatus.PARTIALLY_RECEIVED].includes(status);
}

function getLineDisplayLabel(
  line: PurchaseRequestLineRecord,
  items: InventoryItemRecord[],
): string {
  if (line.freeTextDescription?.trim()) {
    return line.freeTextDescription.trim();
  }

  if (line.inventoryItemId) {
    const item = items.find((entry) => entry.id === line.inventoryItemId);
    if (item) {
      return `${item.sku} — ${item.name}`;
    }
  }

  return getPurchaseRequestLineSourceLabel(line.sourceKind);
}

function CotizarDisclosureSection({
  title,
  description,
  expanded,
  ariaLabel,
  children,
  plainExpanded = false,
}: {
  title: string;
  description?: string;
  expanded: boolean;
  ariaLabel: string;
  children: ReactNode;
  /** Cuando el panel hijo ya trae cabecera propia. */
  plainExpanded?: boolean;
}) {
  if (expanded) {
    return (
      <section className="space-y-4" aria-label={ariaLabel}>
        {!plainExpanded ? (
          <PurchaseSectionHeader title={title} {...(description ? { description } : {})} />
        ) : null}
        {children}
      </section>
    );
  }

  return (
    <Disclosure summary={title} {...(description ? { description } : {})}>
      <div className="space-y-4">{children}</div>
    </Disclosure>
  );
}

/** Igualdad estructural de las tasas: distingue «sembrado» de «tocado por el operador». */
function isSameQuoteTaxState(a: QuoteTaxState, b: QuoteTaxState): boolean {
  return QUOTE_TAX_CODES.every(
    (code) => a[code].applies === b[code].applies && a[code].rate === b[code].rate,
  );
}

function resolveOrderForReceipt(
  detail: PurchaseRequestDetailRecord | null,
  latestOrder: PurchaseOrderRecord | null,
): PurchaseOrderRecord | null {
  if (!detail?.request) {
    return null;
  }

  const fromDetail =
    detail.orders.find((order) => isOrderReceivable(order.status)) ?? detail.orders[0] ?? null;

  const base =
    latestOrder && latestOrder.purchaseRequestId === detail.request.id ? latestOrder : fromDetail;

  if (!base) {
    return null;
  }

  const matchingDetailOrder = detail.orders.find((order) => order.id === base.id) ?? fromDetail;
  const candidates = [
    base.expectedDeliveryDate,
    matchingDetailOrder?.expectedDeliveryDate,
    detail.request.neededByDate,
  ];
  const expectedDeliveryDate =
    candidates.find((value) => typeof value === 'string' && value.trim().length > 0)?.trim() ??
    null;

  return {
    ...base,
    expectedDeliveryDate,
  };
}

export function PurchaseRequestWorkbenchDrawer({
  open,
  returnFocusFallbackRef,
  detail,
  items,
  catalogOptions,
  isCatalogSearching = false,
  onCatalogSearch,
  isSubmittingUpdateLines,
  updateLinesError,
  onUpdateLines,
  locations,
  latestOrder,
  latestOrderLines,
  orderLoadError = null,
  latestReceipt,
  activeTab,
  onActiveTabChange,
  isLoading,
  error,
  supplierSummary,
  supplierLoading,
  supplierError,
  supplierLabels = {},
  isSubmittingQuote,
  isSubmittingApprove,
  isSubmittingAwards,
  isSubmittingReject,
  isSubmittingCancel,
  isSubmittingReceipt,
  isSubmittingApproveOrder,
  isSubmittingCancelOrder,
  isSubmittingCloseOrder,
  quoteError,
  approveError,
  awardsError,
  rejectError,
  cancelError,
  receiptError,
  approveOrderError,
  cancelOrderError,
  closeOrderError,
  onClose,
  onAddQuote,
  onUpdateQuote,
  onApprove,
  onCreateAwards,
  onRevokeAward,
  onReject,
  onCancel,
  onLoadSupplier,
  onOpenOrderFlow,
  currentUserId,
  onReceiveOrder,
  onSelectOrder,
  onRefreshDetail,
  onEditRequest,
  onApproveOrder,
  onCancelOrder,
  onCloseOrder,
  onDownloadOrderPdf,
  canManage = true,
}: PurchaseRequestWorkbenchDrawerProps) {
  const [selectedSupplierId, setSelectedSupplierId] = useState<string | null>(null);
  const [selectedSupplierName, setSelectedSupplierName] = useState<string | null>(null);
  const [quoteNumber, setQuoteNumber] = useState('');
  const [quoteAmount, setQuoteAmount] = useState('');
  const [quoteUnitCosts, setQuoteUnitCosts] = useState<QuoteLineUnitCostMap>({});
  const [quoteShipping, setQuoteShipping] = useState<QuoteShippingValue>(INITIAL_QUOTE_SHIPPING);
  const [quoteTaxes, setQuoteTaxes] = useState<QuoteTaxState>(() =>
    createInitialQuoteTaxState(detail?.purchaseTaxPresets),
  );
  const [quoteCurrency, setQuoteCurrency] = useState<PurchaseCurrencyOption>('COP');
  const [exceptionReason, setExceptionReason] = useState('');
  const [approvalNotes, setApprovalNotes] = useState('');
  // Drafts en el modelo del contrato congelado (cantidades como cadena
  // decimal, `@iwana/shared`); el mapeo string→number al DTO del api-client
  // vive en los handlers de envío de este drawer (punto de integración FE-3).
  const [awardDrafts, setAwardDrafts] = useState<ContractAwardInput[]>([]);
  const [focusedAwardQuoteId, setFocusedAwardQuoteId] = useState<string | null>(null);
  const [resolutionMode, setResolutionMode] = useState<'reject' | 'cancel' | null>(null);
  const [resolutionReason, setResolutionReason] = useState('');
  // El error del padre no se limpia al cambiar de solicitud: solo se muestra en la del intento.
  const [resolutionRequestId, setResolutionRequestId] = useState<string | null>(null);
  // Orden que se está cancelando o cerrando con motivo.
  const [orderReasonForm, setOrderReasonForm] = useState<{
    orderId: string;
    action: 'cancel' | 'close';
  } | null>(null);
  const [downloadingOrderPdfId, setDownloadingOrderPdfId] = useState<string | null>(null);
  const [orderPdfError, setOrderPdfError] = useState<string | null>(null);

  async function handleDownloadOrderPdf(orderId: string) {
    if (!onDownloadOrderPdf) {
      return;
    }
    setDownloadingOrderPdfId(orderId);
    setOrderPdfError(null);
    try {
      const ok = await onDownloadOrderPdf(orderId);
      if (!ok) {
        setOrderPdfError('No fue posible descargar el PDF de la orden.');
      }
    } catch {
      setOrderPdfError('No fue posible descargar el PDF de la orden.');
    } finally {
      setDownloadingOrderPdfId(null);
    }
  }
  const [orderReason, setOrderReason] = useState('');
  const [isEditingLines, setIsEditingLines] = useState(false);
  const [linesDraft, setLinesDraft] = useState<PurchaseDraftState | null>(null);
  const [linesValidationError, setLinesValidationError] = useState<string | null>(null);
  const [discardLinesConfirmOpen, setDiscardLinesConfirmOpen] = useState(false);
  const [editingQuoteId, setEditingQuoteId] = useState<string | null>(null);
  // El padre suelta `isSubmittingQuote` antes de terminar de recargar: se bloquea hasta el final.
  const [isSavingQuote, setIsSavingQuote] = useState(false);
  // Una por orden y aquí, no en el panel: cambiar de pestaña lo desmonta. Con la misma
  // clave la API devuelve la recepción ya registrada en vez de ingresarla otra vez.
  const receiptKeysRef = useRef(new Map<string, { current: string | null }>());

  async function handleReceiveOrder(orderId: string, payload: ReceivePurchaseOrderDto) {
    const keyRef = receiptKeysRef.current.get(orderId) ?? { current: null };
    receiptKeysRef.current.set(orderId, keyRef);
    const idempotencyKey = ensureIdempotencyKey(keyRef);
    const saved = await onReceiveOrder(orderId, { ...payload, idempotencyKey });
    if (saved) receiptKeysRef.current.delete(orderId);
    return saved;
  }

  // Un intento sin respuesta puede haber dejado la recepción registrada: se vuelve a leer.
  useEffect(() => {
    if (open) return;
    for (const orderId of receiptKeysRef.current.keys()) void onSelectOrder(orderId);
    receiptKeysRef.current.clear();
  }, [open, onSelectOrder]);

  useEffect(() => {
    if (!open) {
      setSelectedSupplierId(null);
      setSelectedSupplierName(null);
      setQuoteNumber('');
      setQuoteAmount('');
      setQuoteUnitCosts({});
      setQuoteShipping(INITIAL_QUOTE_SHIPPING);
      setQuoteTaxes(createInitialQuoteTaxState(detail?.purchaseTaxPresets));
      setQuoteCurrency('COP');
      setExceptionReason('');
      setApprovalNotes('');
      setAwardDrafts([]);
      setResolutionMode(null);
      setResolutionReason('');
      setOrderReasonForm(null);
      setOrderReason('');
      setIsEditingLines(false);
      setLinesDraft(null);
      setLinesValidationError(null);
      setDiscardLinesConfirmOpen(false);
      setEditingQuoteId(null);
      setFocusedAwardQuoteId(null);
    }
  }, [open]);

  useEffect(() => {
    setIsEditingLines(false);
    setLinesDraft(null);
    setLinesValidationError(null);
    setEditingQuoteId(null);
  }, [detail?.request.id]);

  // El drawer se monta con `detail === null`, así que la siembra perezosa del
  // useState usa las tasas por defecto del código, no las del tenant. Cuando el
  // detalle trae los presets hay que re-sembrar, pero solo si el operador aún no
  // tocó ninguna fila: de lo contrario se le pisaría lo que escribió.
  const purchaseTaxPresets = detail?.purchaseTaxPresets;
  const purchaseTaxPresetsSignature = JSON.stringify(purchaseTaxPresets ?? null);
  const seededQuoteTaxesRef = useRef<QuoteTaxState>(quoteTaxes);

  useEffect(() => {
    const reseeded = createInitialQuoteTaxState(purchaseTaxPresets);
    setQuoteTaxes((current) =>
      isSameQuoteTaxState(current, seededQuoteTaxesRef.current) ? reseeded : current,
    );
    seededQuoteTaxesRef.current = reseeded;
    // La dependencia es la firma serializada: el detalle se rehidrata con arrays
    // de identidad nueva pero contenido equivalente.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [purchaseTaxPresetsSignature]);

  const request = detail?.request;
  // Estado visible combinando ciclo administrativo y abastecimiento.
  const requestDisplayStatus = request ? getPurchaseRequestDisplayStatus(request) : null;
  const selfBlock = !currentUserId
    ? null
    : detail?.request.requestedByUserId === currentUserId
      ? 'requested'
      : detail?.request.lastEditedByUserId === currentUserId
        ? 'edited'
        : null;
  const nextAction =
    selfBlock && detail?.request.status === PurchaseRequestStatus.PENDING_APPROVAL
      ? {
          message: 'Otra persona con permiso de compras debe aprobar esta solicitud.',
          suggestedTab: 'approval' as const,
        }
      : getPurchaseNextAction(detail);
  const activePhase = getPurchaseWorkbenchPhase(activeTab);
  const phaseTabs = PURCHASE_WORKBENCH_PHASE_TABS[activePhase];
  const hasActiveRfq = Boolean(
    detail?.rfq &&
    [PurchaseRfqStatus.DRAFT, PurchaseRfqStatus.SENT, PurchaseRfqStatus.RECEIVING].includes(
      detail.rfq.rfq.status as PurchaseRfqStatus,
    ),
  );
  const canAddQuote =
    canManage &&
    request &&
    [PurchaseRequestStatus.PENDING_QUOTES, PurchaseRequestStatus.DRAFT].includes(request.status) &&
    !hasActiveRfq;
  const awardedQuoteIds = (detail?.awards ?? [])
    .map((award) => award.supplierQuoteId)
    .filter((id): id is string => Boolean(id));
  const awardedQuoteIdSet = new Set(awardedQuoteIds);
  const canModifyManualQuotes = Boolean(
    canManage &&
    request &&
    [
      PurchaseRequestStatus.DRAFT,
      PurchaseRequestStatus.PENDING_QUOTES,
      PurchaseRequestStatus.PENDING_APPROVAL,
    ].includes(request.status) &&
    !hasActiveRfq,
  );
  const showManualQuoteForm = Boolean(canAddQuote || (editingQuoteId && canModifyManualQuotes));
  const blockedByActiveRfq = Boolean(
    canManage &&
    request &&
    [PurchaseRequestStatus.PENDING_QUOTES, PurchaseRequestStatus.DRAFT].includes(request.status) &&
    hasActiveRfq,
  );
  const canApprove =
    canManage &&
    !selfBlock &&
    request &&
    [PurchaseRequestStatus.PENDING_APPROVAL, PurchaseRequestStatus.PENDING_QUOTES].includes(
      request.status,
    );
  const canReject =
    canManage &&
    request &&
    [PurchaseRequestStatus.PENDING_QUOTES, PurchaseRequestStatus.PENDING_APPROVAL].includes(
      request.status,
    );
  const canCancel =
    canManage &&
    request &&
    ![
      PurchaseRequestStatus.REJECTED,
      PurchaseRequestStatus.CANCELLED,
      PurchaseRequestStatus.CONVERTED_TO_PO,
    ].includes(request.status);
  const requestLines = detail?.lines ?? [];
  const usesQuoteLines = requestLines.length > 0;
  const quoteLinesPayload = buildQuoteLinesPayload(quoteUnitCosts, requestLines);
  const quoteAmountTouched = quoteAmount.trim().length > 0;
  const parsedQuoteAmount = quoteAmountTouched ? parseTypedNumber(quoteAmount) : NaN;
  const quoteAmountValid = Number.isFinite(parsedQuoteAmount) && parsedQuoteAmount > 0;
  const resolvedShippingCost = resolveShippingCost(quoteShipping);
  const quoteTaxesValid = areQuoteTaxesValid(quoteTaxes);
  const quoteFormValid =
    (usesQuoteLines ? quoteLinesPayload.length > 0 : quoteAmountValid) &&
    isQuoteShippingValid(quoteShipping) &&
    quoteTaxesValid;
  const quoteBaseAmount = usesQuoteLines
    ? sumQuoteLinesTotal(quoteUnitCosts, requestLines)
    : quoteAmountValid
      ? parsedQuoteAmount
      : 0;
  const quoteTaxesPayload = buildQuoteTaxesPayload(quoteTaxes);
  const quoteSaveBlockers = getQuoteSaveBlockers({
    quoteNumber,
    usesQuoteLines,
    hasQuotedLines: quoteLinesPayload.length > 0,
    quoteAmountValid,
    shippingValid: isQuoteShippingValid(quoteShipping),
    taxesValid: quoteTaxesValid,
  });
  const quoteNumberError =
    quoteNumber.trim().length === 0 && quoteFormValid
      ? 'Indica el número de cotización para guardar.'
      : undefined;
  const itemLabelsById = Object.fromEntries(
    items.map((item) => [item.id, item.name?.trim() || item.sku]),
  );
  const canCreateOrder = canManage && request?.status === PurchaseRequestStatus.APPROVED;
  const canEditRequest =
    canManage &&
    request &&
    [PurchaseRequestStatus.DRAFT, PurchaseRequestStatus.PENDING_QUOTES].includes(request.status) &&
    (detail?.quotes.length ?? 0) === 0 &&
    (detail?.awards.length ?? 0) === 0;
  const exceptionReady = exceptionReason.trim().length >= 20;
  const canSubmitApproval =
    detail?.approvalPolicy.canApprove === true ||
    (detail?.approvalPolicy.requiresException === true && exceptionReady);
  const orderForReceipt = resolveOrderForReceipt(detail, latestOrder);
  const resolutionMinLength = resolutionMode === 'reject' ? 10 : 5;
  const resolutionReady = resolutionReason.trim().length >= resolutionMinLength;
  const isResolving = isSubmittingReject || isSubmittingCancel;

  function handleStartEditingLines() {
    if (!detail) return;
    setLinesDraft(purchaseRequestLinesToDraft(detail.lines, supplierLabels, catalogOptions));
    setLinesValidationError(null);
    setIsEditingLines(true);
  }

  function handleCancelEditingLines() {
    if (linesDraft && linesDraft.lines.length > 0) {
      setDiscardLinesConfirmOpen(true);
      return;
    }

    setIsEditingLines(false);
    setLinesDraft(null);
    setLinesValidationError(null);
  }

  function confirmDiscardLines() {
    setIsEditingLines(false);
    setLinesDraft(null);
    setLinesValidationError(null);
    setDiscardLinesConfirmOpen(false);
  }

  function handleNextActionCta() {
    if (!nextAction || nextAction.terminal) {
      return;
    }
    if (nextAction.suggestedTab === 'orders' && canCreateOrder) {
      onOpenOrderFlow();
      return;
    }
    onActiveTabChange(nextAction.suggestedTab);
  }

  function handlePhaseChange(phase: PurchaseWorkbenchPhase) {
    if (!canVisitPurchaseWorkbenchPhase(phase, detail)) {
      return;
    }
    onActiveTabChange(resolveTabForPurchaseWorkbenchPhase(phase, detail, activeTab));
  }

  function resetManualQuoteForm() {
    setEditingQuoteId(null);
    setSelectedSupplierId(null);
    setSelectedSupplierName(null);
    setQuoteNumber('');
    setQuoteAmount('');
    setQuoteUnitCosts({});
    setQuoteShipping(INITIAL_QUOTE_SHIPPING);
    setQuoteTaxes(createInitialQuoteTaxState(detail?.purchaseTaxPresets));
    setQuoteCurrency('COP');
  }

  function openEditQuote(quote: SupplierQuoteRecord) {
    setEditingQuoteId(quote.id);
    setSelectedSupplierId(quote.partyRefId);
    setSelectedSupplierName(getSupplierDisplayLabel(quote.partyRefId, supplierLabels));
    setQuoteNumber(quote.quoteNumber);
    setQuoteAmount(quote.amount);
    setQuoteUnitCosts(hydrateQuoteUnitCosts(quote));
    setQuoteShipping(hydrateQuoteShipping(quote));
    setQuoteTaxes(hydrateQuoteTaxes(quote, detail?.purchaseTaxPresets));
    setQuoteCurrency(
      quote.currency === 'USD' || quote.currency === 'EUR' || quote.currency === 'COP'
        ? quote.currency
        : 'COP',
    );
  }

  async function handleSaveManualQuote() {
    if (!quoteFormValid || quoteNumber.trim().length === 0) {
      return;
    }

    const economicPayload = {
      quoteNumber,
      currency: quoteCurrency,
      shippingCost: resolvedShippingCost,
      shippingArrangement: quoteShipping.arrangement,
      ...(usesQuoteLines ? { lines: quoteLinesPayload } : { amount: parsedQuoteAmount }),
      ...(quoteTaxesPayload.length > 0 ? { taxes: quoteTaxesPayload } : {}),
    };

    setIsSavingQuote(true);
    try {
      if (editingQuoteId) {
        if (await onUpdateQuote(editingQuoteId, economicPayload)) resetManualQuoteForm();
      } else if (selectedSupplierId) {
        const added = await onAddQuote({ partyRefId: selectedSupplierId, ...economicPayload });
        if (added) resetManualQuoteForm();
      }
    } finally {
      setIsSavingQuote(false);
    }
  }

  // La ronda se puede abrir si no existe y la solicitud está en DRAFT o
  // PENDING_QUOTES (el backend nunca impuso la restricción a DRAFT).
  const canStartRfq =
    !detail?.rfq &&
    (request?.status === PurchaseRequestStatus.DRAFT ||
      request?.status === PurchaseRequestStatus.PENDING_QUOTES);
  const quotesCount = detail?.quotes.length ?? 0;
  // `getCotizarPrimarySection` evalúa `canStartRfq` antes que las cotizaciones
  // (contrato de la función). El llamador neutraliza la apertura de ronda en
  // cuanto hay cotizaciones registradas para que la comparación conserve la
  // prioridad (CA-24-06/CA-28-06). No se toca `canStartRfq` en sí: la sección
  // «Ronda» sigue ofreciendo el formulario de apertura.
  const cotizarPrimary = getCotizarPrimarySection({
    hasActiveRfq,
    canStartRfq: canStartRfq && quotesCount === 0,
    quotesCount,
    canAddQuote: Boolean(canAddQuote),
  });
  // Mostrar «Ronda» si existe o se puede crear. En ambos estados canStartRfq
  // rinde el formulario, de modo que el acordeón nunca queda vacío.
  const showRondaSection =
    Boolean(detail?.rfq) ||
    (canManage &&
      (request?.status === PurchaseRequestStatus.DRAFT ||
        request?.status === PurchaseRequestStatus.PENDING_QUOTES));

  async function handleSaveLines() {
    if (!linesDraft || linesDraft.lines.length === 0) {
      setLinesValidationError('La solicitud debe tener al menos una línea.');
      return;
    }

    // Sin esto el `|| 1` del payload convertiría lo ilegible en 1.
    if (linesDraft.lines.some((line) => typedNumberError(line.quantityRequested))) {
      setLinesValidationError(UNREADABLE_NUMBER_MESSAGE);
      return;
    }

    setLinesValidationError(null);
    const result = await onUpdateLines({ lines: mapDraftLinesToUpdatePayload(linesDraft.lines) });
    if (result.ok) {
      setIsEditingLines(false);
      setLinesDraft(null);
    }
  }

  /** «Adjudicar y continuar»: persiste el draft de la matriz y abre el flujo de órdenes. */
  async function handleSubmitAwards(drafts: ContractAwardInput[]) {
    if (drafts.length === 0) {
      return;
    }
    if (await onCreateAwards(drafts)) onOpenOrderFlow();
  }

  /** «Guardar adjudicación»: persiste el draft de la matriz sin avanzar. */
  async function handleSaveAwardsOnly(drafts: ContractAwardInput[]) {
    if (drafts.length === 0) {
      return;
    }
    await onCreateAwards(drafts);
  }

  /** Escotilla §7: adjudicación directa con costo obligatorio aportado. */
  async function handleDirectAward(draft: ContractAwardInput) {
    // La escotilla se cierra al resolver: sin guardar, debe conservar lo escrito.
    if (!(await onCreateAwards([draft]))) throw new Error('AWARD_NOT_SAVED');
  }

  /** Salto desde la comparación: abre la matriz con esa columna enfocada. */
  function handleAwardQuoteFromComparison(quoteId: string) {
    setFocusedAwardQuoteId(quoteId);
    onActiveTabChange('awards');
  }

  const footer =
    request && !isLoading ? (
      <div className="space-y-3">
        {/* Tras un rechazo o cancelación exitosos la solicitud queda en estado
                  terminal: el formulario desaparece y no se puede emitir un segundo POST. */}
        {resolutionMode && (canReject || canCancel) ? (
          <div className="space-y-3">
            {resolutionRequestId === request.id &&
            (resolutionMode === 'reject' ? rejectError : cancelError) ? (
              <Alert variant="error">
                <AlertTitle>
                  {resolutionMode === 'reject' ? 'No se pudo rechazar' : 'No se pudo cancelar'}
                </AlertTitle>
                <AlertDescription>
                  {resolutionMode === 'reject' ? rejectError : cancelError}
                </AlertDescription>
              </Alert>
            ) : null}
            <Textarea
              label={resolutionMode === 'reject' ? 'Motivo del rechazo' : 'Motivo de cancelación'}
              rows={3}
              placeholder={
                resolutionMode === 'reject'
                  ? 'Describe el motivo (mínimo 10 caracteres)'
                  : 'Describe el motivo (mínimo 5 caracteres)'
              }
              value={resolutionReason}
              onChange={(event) => setResolutionReason(event.target.value)}
            />
            <div className="flex flex-wrap gap-2">
              <Button
                type="button"
                variant="secondary"
                disabled={isResolving}
                onClick={() => {
                  setResolutionMode(null);
                  setResolutionReason('');
                }}
              >
                Volver
              </Button>
              <Button
                type="button"
                disabled={isResolving || !resolutionReady}
                onClick={() => {
                  const payload = { reason: resolutionReason.trim() };
                  setResolutionRequestId(request.id);
                  if (resolutionMode === 'reject') {
                    void onReject(payload);
                  } else {
                    void onCancel(payload);
                  }
                }}
              >
                {resolutionMode === 'reject' ? 'Confirmar rechazo' : 'Confirmar cancelación'}
              </Button>
            </div>
          </div>
        ) : (
          <>
            <div className="flex flex-wrap gap-2">
              {nextAction && !nextAction.terminal && activeTab !== nextAction.suggestedTab ? (
                <Button type="button" onClick={handleNextActionCta}>
                  {nextAction.suggestedTab === 'orders' && canCreateOrder
                    ? detail && detail.awards.length > 0
                      ? 'Generar órdenes desde adjudicación'
                      : 'Generar orden de compra'
                    : getPurchaseNextActionCtaLabel(nextAction)}
                </Button>
              ) : null}
              {activeTab === 'cotizar' && showManualQuoteForm ? (
                <div className="flex min-w-0 flex-col items-stretch gap-2 sm:items-end">
                  {quoteSaveBlockers[0] || (!editingQuoteId && !selectedSupplierId) ? (
                    <p
                      className="text-sm text-iwana-secondary-700 dark:text-iwana-secondary-400"
                      role="status"
                    >
                      {!editingQuoteId && !selectedSupplierId
                        ? 'Selecciona el proveedor de la cotización.'
                        : quoteSaveBlockers[0]}
                    </p>
                  ) : null}
                  <div className="flex flex-wrap justify-end gap-2">
                    {editingQuoteId ? (
                      <Button
                        type="button"
                        variant="ghost"
                        disabled={isSubmittingQuote}
                        onClick={resetManualQuoteForm}
                      >
                        Cancelar
                      </Button>
                    ) : null}
                    <Button
                      type="button"
                      loading={isSavingQuote}
                      disabled={
                        isSubmittingQuote ||
                        (!editingQuoteId && !selectedSupplierId) ||
                        !quoteFormValid ||
                        quoteNumber.trim().length === 0
                      }
                      onClick={() => {
                        void handleSaveManualQuote();
                      }}
                    >
                      {editingQuoteId ? 'Guardar cambios' : 'Registrar cotización'}
                    </Button>
                  </div>
                </div>
              ) : null}
              {activeTab === 'approval' && canApprove ? (
                <Button
                  type="button"
                  disabled={isSubmittingApprove || !canSubmitApproval}
                  onClick={() =>
                    void onApprove({
                      ...(exceptionReason.trim()
                        ? { exceptionReason: exceptionReason.trim() }
                        : {}),
                      ...(approvalNotes.trim() ? { notes: approvalNotes.trim() } : {}),
                    })
                  }
                >
                  Aprobar solicitud
                </Button>
              ) : null}
              {activeTab === 'awards' && awardDrafts.length > 0 ? (
                <p className="text-sm text-iwana-secondary-700 dark:text-iwana-neutral-300">
                  Usa «Adjudicar y continuar» o «Guardar adjudicación» en la matriz para persistir
                  la selección.
                </p>
              ) : null}
              {activeTab === 'orders' && canCreateOrder ? (
                <Button type="button" onClick={onOpenOrderFlow}>
                  {detail && detail.awards.length > 0
                    ? 'Generar órdenes desde adjudicación'
                    : 'Generar orden de compra'}
                </Button>
              ) : null}
              {canEditRequest ? (
                <Button type="button" variant="secondary" onClick={onEditRequest}>
                  Editar solicitud
                </Button>
              ) : null}
              {canReject ? (
                <Button
                  type="button"
                  variant="secondary"
                  disabled={isResolving}
                  onClick={() => setResolutionMode('reject')}
                >
                  Rechazar
                </Button>
              ) : null}
              {canCancel ? (
                <Button
                  type="button"
                  variant="ghost"
                  disabled={isResolving}
                  onClick={() => setResolutionMode('cancel')}
                >
                  Cancelar solicitud
                </Button>
              ) : null}
            </div>
            {activeTab === 'receipts' &&
            orderForReceipt &&
            (orderForReceipt.status === PurchaseOrderStatus.APPROVED ||
              orderForReceipt.status === PurchaseOrderStatus.PARTIALLY_RECEIVED) ? (
              <p className="text-sm text-iwana-neutral-800 dark:text-iwana-neutral-300">
                Usa el formulario de recepción para registrar cantidades recibidas.
              </p>
            ) : null}
          </>
        )}
      </div>
    ) : undefined;

  return (
    <>
      <OperationalSidePeek
        open={open}
        onOpenChange={(next) => {
          if (!next) onClose();
        }}
        size="wide"
        {...(returnFocusFallbackRef ? { returnFocusFallbackRef } : {})}
        title="Trabajar solicitud"
        footer={footer}
      >
        <div className="space-y-4">
          {isLoading ? <SkeletonBlock className="h-48 rounded-2xl" /> : null}
          {error ? (
            <Alert variant="error">
              <AlertTitle>No se pudo cargar la solicitud</AlertTitle>
              <AlertDescription>{error}</AlertDescription>
            </Alert>
          ) : null}

          {request && !isLoading ? (
            <div className="space-y-4">
              {nextAction ? (
                <Alert
                  variant={
                    !nextAction.terminal
                      ? 'info'
                      : requestDisplayStatus?.variant === 'warning'
                        ? 'warning'
                        : 'success'
                  }
                  action={
                    nextAction.terminal ? undefined : (
                      <Button
                        type="button"
                        variant="secondary"
                        size="sm"
                        onClick={() => onActiveTabChange(nextAction.suggestedTab)}
                      >
                        Ir a {PURCHASE_WORKBENCH_TAB_LABELS[nextAction.suggestedTab].toLowerCase()}
                      </Button>
                    )
                  }
                >
                  <AlertTitle>
                    {nextAction.terminal
                      ? 'Estado de la solicitud'
                      : 'Siguiente acción recomendada'}
                  </AlertTitle>
                  <AlertDescription>{nextAction.message}</AlertDescription>
                </Alert>
              ) : null}

              <nav aria-label="Fase del flujo" className="overflow-x-auto pb-1">
                <div className="flex w-max min-w-full gap-2">
                  {PURCHASE_WORKBENCH_PHASE_ORDER.map((phase) => {
                    const enabled = canVisitPurchaseWorkbenchPhase(phase, detail);
                    const isActive = phase === activePhase;
                    return (
                      <Button
                        key={phase}
                        type="button"
                        variant={isActive ? 'secondary' : 'ghost'}
                        size="lg"
                        disabled={!enabled}
                        aria-current={isActive ? 'step' : undefined}
                        onClick={() => handlePhaseChange(phase)}
                      >
                        {PURCHASE_WORKBENCH_PHASE_LABELS[phase]}
                      </Button>
                    );
                  })}
                </div>
              </nav>

              <Tabs
                value={activeTab}
                onValueChange={(value) => onActiveTabChange(value as PurchaseWorkbenchTab)}
              >
                <div className="overflow-x-auto pb-1">
                  <TabsList
                    aria-label={`Sección ${PURCHASE_WORKBENCH_PHASE_LABELS[activePhase]}`}
                    className="inline-flex min-w-full w-max gap-1"
                  >
                    {phaseTabs.map((tab) => (
                      <TabsTrigger key={tab} value={tab}>
                        {PURCHASE_WORKBENCH_TAB_LABELS[tab]}
                      </TabsTrigger>
                    ))}
                  </TabsList>
                </div>

                <TabsContent value="summary" className="mt-4 space-y-4">
                  <PurchaseSectionHeader
                    eyebrow="Resumen"
                    title={request.title}
                    description={request.requestNumber}
                  />
                  <div className="@container">
                    <DescriptionList>
                      <DescriptionItem label="Tipo de compra">
                        {getPurchaseRequestTypeLabel(request.requestType)}
                      </DescriptionItem>
                      <DescriptionItem label="Prioridad">
                        <Badge variant={getPurchaseRequestPriorityBadgeVariant(request.priority)}>
                          {getPurchaseRequestPriorityLabel(request.priority)}
                        </Badge>
                      </DescriptionItem>
                      <DescriptionItem label="Estado">
                        {requestDisplayStatus ? (
                          <Badge variant={requestDisplayStatus.variant}>
                            {requestDisplayStatus.label}
                          </Badge>
                        ) : null}
                      </DescriptionItem>
                      <DescriptionItem label="Fecha requerida">
                        {formatInventoryDateOnly(request.neededByDate)}
                      </DescriptionItem>
                      <DescriptionItem label="Monto estimado" numeric>
                        {formatInventoryCurrency(detail?.estimatedAmount ?? 0)}
                      </DescriptionItem>
                      <DescriptionItem label="Política">
                        {detail?.approvalPolicy.canApprove
                          ? 'Lista para aprobación'
                          : (detail?.approvalPolicy.blockingReason ?? 'Pendiente de requisitos')}
                      </DescriptionItem>
                    </DescriptionList>
                  </div>
                </TabsContent>

                <TabsContent value="lines" className="mt-4 space-y-3">
                  {isEditingLines && linesDraft ? (
                    <div className="space-y-4">
                      <PurchaseSectionHeader
                        eyebrow="Líneas"
                        title="Editar líneas"
                        description="Agrega, ajusta o quita productos sin salir de esta solicitud."
                      />
                      {linesValidationError || updateLinesError ? (
                        <Alert variant="error">
                          <AlertTitle>No se pudieron guardar las líneas</AlertTitle>
                          <AlertDescription>
                            {linesValidationError ?? updateLinesError ?? ''}
                          </AlertDescription>
                        </Alert>
                      ) : null}
                      <PurchaseLinesEditor
                        draft={linesDraft}
                        onDraftChange={(updater) =>
                          setLinesDraft((current) => (current ? updater(current) : current))
                        }
                        catalogOptions={catalogOptions}
                        supplierLabels={supplierLabels}
                        isCatalogSearching={isCatalogSearching}
                        isSubmitting={isSubmittingUpdateLines}
                        {...(onCatalogSearch ? { onCatalogSearch } : {})}
                      />
                      <div className="flex flex-wrap justify-end gap-2 border-t border-line pt-4">
                        <Button
                          type="button"
                          variant="secondary"
                          onClick={handleCancelEditingLines}
                          disabled={isSubmittingUpdateLines}
                        >
                          Cancelar
                        </Button>
                        <Button
                          type="button"
                          onClick={() => void handleSaveLines()}
                          loading={isSubmittingUpdateLines}
                        >
                          Guardar cambios
                        </Button>
                      </div>
                    </div>
                  ) : (
                    <>
                      <PurchaseSectionHeader
                        eyebrow="Líneas"
                        title="Necesidades abastecibles"
                        actions={
                          canEditRequest ? (
                            <Button
                              type="button"
                              variant="secondary"
                              size="sm"
                              onClick={handleStartEditingLines}
                            >
                              Editar líneas
                            </Button>
                          ) : undefined
                        }
                      />
                      <div className="space-y-2">
                        {detail?.lines.map((line) => (
                          <Card key={line.id} density="compact">
                            <CardContent>
                              <div className="text-sm">
                                <p className="font-medium text-iwana-primary dark:text-white/90">
                                  {getLineDisplayLabel(line, items)}
                                </p>
                                <p className="mt-1 text-iwana-neutral-800 dark:text-iwana-neutral-300">
                                  {formatInventoryQuantity(line.quantityRequested)}{' '}
                                  {getInventoryUnitOfMeasureLabelForQuantity(
                                    Number(line.quantityRequested),
                                    line.unitOfMeasure,
                                  )}{' '}
                                  · {getPurchaseRequestLineStatusLabel(line.lineStatus)}
                                </p>
                              </div>
                            </CardContent>
                          </Card>
                        ))}
                      </div>
                    </>
                  )}
                </TabsContent>

                <TabsContent value="cotizar" className="mt-4 space-y-4">
                  {showRondaSection ? (
                    <CotizarDisclosureSection
                      title="Ronda de cotización"
                      description="Invita proveedores y registra respuestas de la ronda."
                      expanded={cotizarPrimary === 'invitations'}
                      plainExpanded
                      ariaLabel="Invitar proveedores"
                    >
                      {request ? (
                        <RfqInvitationsPanel
                          purchaseRequestId={request.id}
                          requestStatus={request.status}
                          rfqDetail={detail?.rfq ?? null}
                          quotes={detail?.quotes ?? []}
                          requestLines={detail?.lines ?? []}
                          purchaseTaxPresets={detail?.purchaseTaxPresets}
                          awardedQuoteIds={awardedQuoteIds}
                          canManage={canManage}
                          onRefresh={onRefreshDetail}
                          supplierLabels={supplierLabels}
                        />
                      ) : null}
                    </CotizarDisclosureSection>
                  ) : null}

                  <CotizarDisclosureSection
                    title="Comparación de cotizaciones"
                    description="Compara ofertas por neto a pagar."
                    expanded={cotizarPrimary === 'comparison'}
                    ariaLabel="Cotizaciones"
                  >
                    <QuoteComparisonPanel
                      quotes={detail?.quotes ?? []}
                      supplierLabels={supplierLabels}
                      requestLines={detail?.lines ?? []}
                      items={items}
                      {...(canManage ? { onAwardQuote: handleAwardQuoteFromComparison } : {})}
                      {...(canModifyManualQuotes
                        ? {
                            onEditQuote: (quoteId: string) => {
                              const quote = detail?.quotes.find((entry) => entry.id === quoteId);
                              if (quote) {
                                openEditQuote(quote);
                              }
                            },
                            canEditQuote: (quoteId: string) => !awardedQuoteIdSet.has(quoteId),
                          }
                        : {})}
                    />
                  </CotizarDisclosureSection>

                  {blockedByActiveRfq ? (
                    <Alert variant="info">
                      <AlertTitle>Cotización manual no disponible</AlertTitle>
                      <AlertDescription>
                        Hay una ronda de cotización activa. Registra la cotización desde la
                        invitación correspondiente en «Ronda de cotización», o cierra la ronda
                        primero.
                      </AlertDescription>
                    </Alert>
                  ) : null}

                  {showManualQuoteForm ? (
                    <CotizarDisclosureSection
                      title={editingQuoteId ? 'Modificar cotización' : 'Nueva cotización'}
                      description={
                        editingQuoteId
                          ? 'Corrige la oferta registrada. El proveedor no cambia.'
                          : 'Registra una cotización sin ronda formal.'
                      }
                      expanded={cotizarPrimary === 'manual' || Boolean(editingQuoteId)}
                      ariaLabel={editingQuoteId ? 'Modificar cotización' : 'Nueva cotización'}
                    >
                      <Card>
                        <CardContent className="space-y-3">
                          {quoteError ? (
                            <Alert variant="error">
                              <AlertTitle>Error al registrar cotización</AlertTitle>
                              <AlertDescription>{quoteError}</AlertDescription>
                            </Alert>
                          ) : null}
                          <div className="grid gap-3 md:grid-cols-2">
                            <SupplierPicker
                              label="Proveedor de la cotización"
                              value={selectedSupplierId}
                              selectedLabel={selectedSupplierName}
                              disabled={Boolean(editingQuoteId)}
                              onChange={(partyRefId, displayName) => {
                                setSelectedSupplierId(partyRefId);
                                setSelectedSupplierName(displayName);
                              }}
                              onPreview={onLoadSupplier}
                            />
                            <Input
                              id="quote-number"
                              label="Número de cotización"
                              value={quoteNumber}
                              requiredIndicator
                              onChange={(e) => setQuoteNumber(e.target.value)}
                              error={quoteNumberError}
                            />
                            <Select
                              label="Moneda"
                              value={quoteCurrency}
                              onChange={(event) =>
                                setQuoteCurrency(event.target.value as PurchaseCurrencyOption)
                              }
                            >
                              {PURCHASE_CURRENCY_OPTIONS.map((currency) => (
                                <option key={currency} value={currency}>
                                  {currency}
                                </option>
                              ))}
                            </Select>
                            {!usesQuoteLines ? (
                              <Input
                                id="quote-amount"
                                label="Monto"
                                type="number"
                                inputMode="decimal"
                                min="0.01"
                                step="0.01"
                                value={quoteAmount}
                                onChange={(e) => setQuoteAmount(e.target.value)}
                                error={
                                  typedNumberError(quoteAmount) ??
                                  (quoteAmountTouched && !quoteAmountValid
                                    ? 'Ingresa un monto válido mayor a cero.'
                                    : undefined)
                                }
                              />
                            ) : null}
                          </div>
                          {usesQuoteLines ? (
                            <SupplierQuoteLinesEditor
                              requestLines={requestLines}
                              value={quoteUnitCosts}
                              onChange={setQuoteUnitCosts}
                              disabled={isSubmittingQuote}
                              itemLabelsById={itemLabelsById}
                            />
                          ) : null}
                          <QuoteEconomicsFields
                            shipping={quoteShipping}
                            onShippingChange={setQuoteShipping}
                            taxes={quoteTaxes}
                            onTaxesChange={setQuoteTaxes}
                            amount={quoteBaseAmount}
                            presets={detail?.purchaseTaxPresets}
                            disabled={isSubmittingQuote}
                            saveHint={quoteSaveBlockers[0] ?? null}
                          />
                        </CardContent>
                      </Card>
                      {supplierSummary || supplierLoading || supplierError ? (
                        <SupplierSummaryCard
                          summary={supplierSummary}
                          isLoading={supplierLoading}
                          error={supplierError}
                        />
                      ) : null}
                    </CotizarDisclosureSection>
                  ) : null}

                  {!showManualQuoteForm &&
                  !blockedByActiveRfq &&
                  (supplierSummary || supplierLoading || supplierError) ? (
                    <SupplierSummaryCard
                      summary={supplierSummary}
                      isLoading={supplierLoading}
                      error={supplierError}
                    />
                  ) : null}
                </TabsContent>

                <TabsContent value="approval" className="mt-4 space-y-3">
                  {detail ? (
                    <ApprovalDecisionPanel
                      detail={detail}
                      exceptionReason={exceptionReason}
                      onExceptionReasonChange={setExceptionReason}
                      approvalNotes={approvalNotes}
                      onApprovalNotesChange={setApprovalNotes}
                      approveError={approveError}
                      canApproveNow={Boolean(canApprove)}
                      selfBlock={selfBlock}
                      supplierLabels={supplierLabels}
                    />
                  ) : (
                    <EmptyState
                      variant="block"
                      title="Aprobación no disponible"
                      message="Carga el detalle de la solicitud para revisar la autorización."
                    />
                  )}
                </TabsContent>

                <TabsContent value="awards" className="mt-4 space-y-3">
                  {isLoading || !detail ? (
                    <SkeletonBlock className="h-48 rounded-2xl" />
                  ) : (
                    <AwardMatrixPanel
                      detail={detail}
                      items={items}
                      supplierLabels={supplierLabels}
                      disabled={isSubmittingAwards}
                      readOnly={!canManage}
                      error={awardsError}
                      submitting={isSubmittingAwards}
                      onDraftsChange={setAwardDrafts}
                      onSubmit={handleSubmitAwards}
                      onSaveOnly={handleSaveAwardsOnly}
                      onRevokeAward={onRevokeAward}
                      onDirectAward={handleDirectAward}
                      onGoToQuotes={() => onActiveTabChange('cotizar')}
                      focusedQuoteId={focusedAwardQuoteId}
                      onFocusedQuoteConsumed={() => setFocusedAwardQuoteId(null)}
                    />
                  )}
                </TabsContent>

                <TabsContent value="orders" className="mt-4 space-y-3">
                  <PurchaseSectionHeader eyebrow="Órdenes" title="Órdenes de compra derivadas" />
                  {orderReasonForm ? (
                    <Card>
                      <CardContent className="space-y-3">
                        {orderReasonForm.action === 'close' ? (
                          <p className="text-sm text-iwana-neutral-800 dark:text-iwana-neutral-300">
                            Lo que no se ha recibido deja de esperarse.
                          </p>
                        ) : null}
                        <Textarea
                          label={
                            orderReasonForm.action === 'close'
                              ? 'Motivo del cierre de la orden'
                              : 'Motivo de cancelación de la orden'
                          }
                          rows={3}
                          maxLength={4000}
                          placeholder="Describe el motivo (mínimo 5 caracteres)"
                          value={orderReason}
                          onChange={(e) => setOrderReason(e.target.value)}
                        />
                        <div className="flex flex-wrap gap-2">
                          <Button
                            type="button"
                            variant="secondary"
                            disabled={isSubmittingCancelOrder || isSubmittingCloseOrder}
                            onClick={() => {
                              setOrderReasonForm(null);
                              setOrderReason('');
                            }}
                          >
                            Volver
                          </Button>
                          <Button
                            type="button"
                            disabled={
                              isSubmittingCancelOrder ||
                              isSubmittingCloseOrder ||
                              orderReason.trim().length < 5
                            }
                            onClick={() => {
                              const { orderId, action } = orderReasonForm;
                              const payload = { reason: orderReason.trim() };
                              void (
                                action === 'close'
                                  ? onCloseOrder(orderId, payload)
                                  : onCancelOrder(orderId, payload)
                              ).then(() => {
                                setOrderReasonForm(null);
                                setOrderReason('');
                              });
                            }}
                          >
                            {orderReasonForm.action === 'close'
                              ? 'Confirmar cierre'
                              : 'Confirmar cancelación'}
                          </Button>
                        </div>
                      </CardContent>
                    </Card>
                  ) : null}
                  {/* El formulario de cancelación se desmonta al confirmar, incluso si la
                        cancelación falló: el error vive fuera para seguir visible. */}
                  {cancelOrderError ? (
                    <Alert variant="error">
                      <AlertTitle>No se pudo cancelar la orden</AlertTitle>
                      <AlertDescription>{cancelOrderError}</AlertDescription>
                    </Alert>
                  ) : null}
                  {approveOrderError ? (
                    <Alert variant="error">
                      <AlertTitle>No se pudo aprobar la orden</AlertTitle>
                      <AlertDescription>{approveOrderError}</AlertDescription>
                    </Alert>
                  ) : null}
                  {closeOrderError ? (
                    <Alert variant="error">
                      <AlertTitle>No se pudo cerrar la orden</AlertTitle>
                      <AlertDescription>{closeOrderError}</AlertDescription>
                    </Alert>
                  ) : null}
                  {orderPdfError ? (
                    <Alert variant="error">
                      <AlertTitle>No se pudo descargar el PDF</AlertTitle>
                      <AlertDescription>{orderPdfError}</AlertDescription>
                    </Alert>
                  ) : null}
                  {detail?.orders.length ? (
                    <div className="space-y-2">
                      {detail.orders.map((order) => (
                        <Card key={order.id} density="compact">
                          <CardContent>
                            <div className="text-sm">
                              <p className="font-medium text-iwana-primary dark:text-white/90">
                                {order.orderNumber}
                              </p>
                              <p className="mt-1 text-iwana-neutral-800 dark:text-iwana-neutral-300">
                                {getSupplierDisplayLabel(order.partyRefId, supplierLabels)}
                              </p>
                              <p className="mt-1 text-iwana-neutral-800 dark:text-iwana-neutral-300">
                                {getPurchaseOrderStatusLabel(order.status)}
                              </p>
                              {order.closeReason ? (
                                <p className="mt-1 text-iwana-neutral-800 dark:text-iwana-neutral-300">
                                  Motivo del cierre: {order.closeReason}
                                </p>
                              ) : null}
                              <div className="mt-2 flex flex-wrap gap-2">
                                {onDownloadOrderPdf ? (
                                  <Button
                                    type="button"
                                    size="sm"
                                    variant="ghost"
                                    loading={downloadingOrderPdfId === order.id}
                                    onClick={() => void handleDownloadOrderPdf(order.id)}
                                  >
                                    Descargar PDF
                                  </Button>
                                ) : null}
                                {canManage && isOrderReceivable(order.status) ? (
                                  <Button
                                    type="button"
                                    size="sm"
                                    onClick={() => {
                                      void onSelectOrder(order.id).then(() =>
                                        onActiveTabChange('receipts'),
                                      );
                                    }}
                                  >
                                    Recibir
                                  </Button>
                                ) : null}
                                {canManage &&
                                order.status === PurchaseOrderStatus.PENDING_APPROVAL ? (
                                  currentUserId && order.createdByUserId === currentUserId ? (
                                    <p className="text-sm text-iwana-neutral-800 dark:text-iwana-neutral-300">
                                      No puedes aprobar una orden que creaste tú mismo.
                                    </p>
                                  ) : (
                                    <Button
                                      type="button"
                                      size="sm"
                                      disabled={isSubmittingApproveOrder}
                                      onClick={() => void onApproveOrder(order.id)}
                                    >
                                      Aprobar orden
                                    </Button>
                                  )
                                ) : null}
                                {canManage &&
                                [
                                  PurchaseOrderStatus.DRAFT,
                                  PurchaseOrderStatus.PENDING_APPROVAL,
                                  PurchaseOrderStatus.APPROVED,
                                ].includes(order.status) ? (
                                  <Button
                                    type="button"
                                    size="sm"
                                    variant="secondary"
                                    disabled={isSubmittingCancelOrder}
                                    onClick={() => {
                                      setOrderReason('');
                                      setOrderReasonForm({ orderId: order.id, action: 'cancel' });
                                    }}
                                  >
                                    Cancelar orden
                                  </Button>
                                ) : null}
                                {canManage &&
                                order.status === PurchaseOrderStatus.FULLY_RECEIVED ? (
                                  <Button
                                    type="button"
                                    size="sm"
                                    disabled={isSubmittingCloseOrder}
                                    onClick={() => void onCloseOrder(order.id)}
                                  >
                                    Cerrar orden
                                  </Button>
                                ) : null}
                                {canManage &&
                                order.status === PurchaseOrderStatus.PARTIALLY_RECEIVED ? (
                                  <Button
                                    type="button"
                                    size="sm"
                                    variant="secondary"
                                    disabled={isSubmittingCloseOrder}
                                    onClick={() => {
                                      setOrderReason('');
                                      setOrderReasonForm({ orderId: order.id, action: 'close' });
                                    }}
                                  >
                                    Cerrar orden
                                  </Button>
                                ) : null}
                              </div>
                            </div>
                          </CardContent>
                        </Card>
                      ))}
                    </div>
                  ) : (
                    <EmptyState
                      variant="block"
                      title="Sin órdenes de compra"
                      message={
                        request?.status === PurchaseRequestStatus.APPROVED &&
                        (detail?.awards.length ?? 0) === 0
                          ? 'Adjudica las líneas en la pestaña Adjudicación antes de generar órdenes.'
                          : (detail?.awards.length ?? 0) > 0
                            ? 'Usa Generar órdenes desde adjudicación para crear una orden por proveedor.'
                            : 'Genera una orden de compra cuando la solicitud esté aprobada.'
                      }
                    />
                  )}
                </TabsContent>

                <TabsContent value="receipts" className="mt-4 space-y-4">
                  <PurchaseSectionHeader
                    eyebrow="Recepciones"
                    title="Mercancía recibida"
                    description="Registra cantidades recibidas contra cada orden de compra."
                  />
                  {canManage ? (
                    <GoodsReceiptPanel
                      variant="embedded"
                      order={orderForReceipt}
                      orders={detail?.orders ?? []}
                      orderLines={latestOrderLines}
                      loadError={orderLoadError}
                      items={items}
                      locations={locations}
                      supplierLabels={supplierLabels}
                      fallbackExpectedDeliveryDate={request?.neededByDate ?? null}
                      isSubmitting={isSubmittingReceipt}
                      error={receiptError}
                      lastReceipt={latestReceipt}
                      onSelectOrder={(orderId) => void onSelectOrder(orderId)}
                      onSubmit={(payload) =>
                        orderForReceipt
                          ? handleReceiveOrder(orderForReceipt.id, payload)
                          : Promise.resolve(false)
                      }
                    />
                  ) : (
                    <EmptyState
                      variant="block"
                      title="Recepción no disponible"
                      message="No tienes permisos para registrar recepciones."
                    />
                  )}
                </TabsContent>
              </Tabs>
            </div>
          ) : null}
        </div>
      </OperationalSidePeek>

      <ConfirmDialog
        open={discardLinesConfirmOpen}
        onOpenChange={setDiscardLinesConfirmOpen}
        title="Descartar cambios"
        description="Hay cambios sin guardar en las líneas. ¿Quieres descartarlos?"
        confirmLabel="Descartar cambios"
        cancelLabel="Seguir editando"
        tone="softDestructive"
        onConfirm={confirmDiscardLines}
      />
    </>
  );
}
