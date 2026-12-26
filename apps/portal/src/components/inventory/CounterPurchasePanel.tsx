'use client';

import { useEffect, useId, useMemo, useRef, useState } from 'react';
import {
  Alert,
  AlertDescription,
  AlertTitle,
  Button,
  Card,
  CardContent,
  DatePicker,
  EmptyState,
  Input,
  Textarea,
} from '@iwana/ui';
import { InventoryItemKind, InventoryTrackingMode } from '@iwana/shared';
import type {
  CreateCounterPurchaseDto,
  InventoryCatalogOptionRecord,
  InventoryItemRecord,
  PurchaseTaxPresetRecord,
  StockMovementResultRecord,
} from '@/lib/api-client';
import { usePortalConfirmation } from '@/components/shared/use-portal-confirmation';
import { focusElementById, focusFirstVisibleTaxRateInput } from './line-focus';
import { formatInventoryMoney } from './inventory-labels';
import { useCanReadInventoryCosts } from './inventory-cost-access';
import { QuoteTaxFields } from './QuoteTaxFields';
import {
  QUOTE_TAX_CODES,
  QUOTE_TAX_RATE_ERROR,
  buildQuoteTaxesPayload,
  computeQuoteTaxPreview,
  createInitialQuoteTaxState,
  formatQuoteTaxRate,
  getQuoteTaxVisibleLabel,
  resolveQuoteTaxDefaultRate,
  roundHalfUpToCents,
  type QuoteTaxCode,
  type QuoteTaxState,
} from './quote-tax-calc';
import { toDateFromLocalDateValue, toLocalDateValue } from './inventory-date';
import { PurchaseCreateModeHeader } from './PurchaseCreateModeHeader';
import { PurchaseCreateModeShell } from './PurchaseCreateModeShell';
import { PurchaseSectionHeader, PurchaseSummaryFooter } from './PurchaseCreateParts';
import { PurchaseProductSearch } from './PurchaseProductSearch';
import {
  CounterPurchaseLinesTable,
  type CounterPurchaseLineDraft,
} from './CounterPurchaseLinesTable';
import {
  countSerials,
  estimateLineSubtotal,
  isSerialTrackedItem,
  resolveExpectedSerialCount,
  resolveLineEquivalence,
} from './receipt-uom';
import {
  decimalStringToCents,
  parseTypedNumber,
  typedNumberError,
  UNREADABLE_NUMBER_MESSAGE,
} from './decimal-cents';
import { useItemsById } from './use-missing-names';
import { SupplierPicker } from './SupplierPicker';
import { InventoryLocationPicker } from './InventoryLocationPicker';

interface CounterPurchasePanelProps {
  items: InventoryItemRecord[];
  catalogOptions: InventoryCatalogOptionRecord[];
  /** @deprecated E-4: la bodega destino usa InventoryLocationPicker; prop opcional por compat. */
  isSubmitting: boolean;
  error: string | null;
  lastResult: StockMovementResultRecord | null;
  isCatalogSearching?: boolean;
  supplierLabels?: Record<string, string>;
  onCatalogSearch?: (search: string) => Promise<InventoryCatalogOptionRecord[]>;
  onSubmit: (payload: CreateCounterPurchaseDto) => Promise<void>;
  onBack?: () => void;
  onDismissSuccess?: () => void;
  /**
   * Presets PURCHASE del catálogo (Fase 26). 100% props-driven: el panel NO
   * fetchea; `PurchaseWorkspace` los carga al abrir el modo counter-purchase.
   * `undefined` (carga pendiente o GET fallido) degrada a defaults locales.
   */
  taxPresets?: PurchaseTaxPresetRecord[] | undefined;
}

/** Copy informativo congelado (SPEC Fase 26 §7). */
export const COUNTER_PURCHASE_TAX_TITLE = 'Tributos de esta compra (según factura)';
export const COUNTER_PURCHASE_TAX_HINT =
  'Informativo: sirve para estimar el pago según la factura. No es un cálculo tributario ni un documento DIAN.';

function buildInitialCounterPurchaseTaxes(
  presets: PurchaseTaxPresetRecord[] | undefined,
): QuoteTaxState {
  return {
    ...createInitialQuoteTaxState(presets),
    IVA_19: {
      applies: true,
      rate: formatQuoteTaxRate(resolveQuoteTaxDefaultRate('IVA_19', presets)),
    },
  };
}

function createLineId(): string {
  return `cpl-${Math.random().toString(36).slice(2, 10)}`;
}

function requiresSerialsForItem(
  items: InventoryItemRecord[],
  catalogOptions: InventoryCatalogOptionRecord[],
  itemId: string,
): boolean {
  const item = items.find((entry) => entry.id === itemId);
  if (item) {
    return [InventoryTrackingMode.SERIALIZED, InventoryTrackingMode.FIXED_ASSET].includes(
      item.trackingMode,
    );
  }

  const option = catalogOptions.find((entry) => entry.id === itemId);
  return option?.itemKind === InventoryItemKind.SERIALIZED;
}

function buildLineFromCatalog(
  option: InventoryCatalogOptionRecord,
  items: InventoryItemRecord[],
  catalogOptions: InventoryCatalogOptionRecord[],
  canReadCosts: boolean,
): CounterPurchaseLineDraft {
  return {
    id: createLineId(),
    itemId: option.id,
    sku: option.sku,
    name: option.name,
    quantityReceived: '1',
    // El catálogo guarda cinco decimales; el campo se lee con dos. Sin costo que mostrar, lo escribe la persona.
    unitCost:
      canReadCosts && option.standardCost
        ? String(decimalStringToCents(option.standardCost) / 100)
        : '',
    serialNumbers: '',
    requiresSerials: requiresSerialsForItem(items, catalogOptions, option.id),
  };
}

export function CounterPurchasePanel({
  items,
  catalogOptions,
  isSubmitting,
  error,
  lastResult,
  isCatalogSearching = false,
  supplierLabels = {},
  onCatalogSearch,
  onSubmit,
  onBack,
  onDismissSuccess,
  taxPresets,
}: CounterPurchasePanelProps) {
  const { confirm, confirmation } = usePortalConfirmation();
  const notesId = useId();
  const canReadCosts = useCanReadInventoryCosts();
  const [partyRefId, setPartyRefId] = useState<string | null>(null);
  const [supplierLabel, setSupplierLabel] = useState<string | null>(null);
  const [invoiceNumber, setInvoiceNumber] = useState('');
  const [purchaseDate, setPurchaseDate] = useState(toLocalDateValue(new Date()));
  const [destinationLocationId, setDestinationLocationId] = useState('');
  const [destinationLocationLabel, setDestinationLocationLabel] = useState<string | null>(null);
  const [notes, setNotes] = useState('');
  /**
   * Preferencia explícita del disclosure de notas (Fase 27). `null` = auto:
   * colapsado si está vacío, expandido si tiene contenido. El toggle del
   * usuario siempre gana sobre el auto.
   */
  const [notesPreference, setNotesPreference] = useState<boolean | null>(null);
  const [lines, setLines] = useState<CounterPurchaseLineDraft[]>([]);
  const [validationError, setValidationError] = useState<string | null>(null);
  const [taxes, setTaxes] = useState<QuoteTaxState>(() =>
    buildInitialCounterPurchaseTaxes(taxPresets),
  );
  /**
   * Filas editadas por el operador. Los presets llegan async: al cambiar
   * `taxPresets` solo se re-hidrata la tasa de filas no tocadas, sin pisar
   * ediciones del usuario.
   */
  const touchedTaxRowsRef = useRef<Set<QuoteTaxCode>>(new Set());
  /**
   * Baseline de tributos para el dirty-check: el estado inicial ya trae IVA
   * aplicado, así que "alguna fila aplica" no es señal de edición del usuario.
   */
  const initialTaxesRef = useRef<QuoteTaxState>(buildInitialCounterPurchaseTaxes(taxPresets));

  function handleTaxesChange(next: QuoteTaxState) {
    setTaxes((previous) => {
      for (const code of QUOTE_TAX_CODES) {
        if (
          previous[code].applies !== next[code].applies ||
          previous[code].rate !== next[code].rate
        ) {
          touchedTaxRowsRef.current.add(code);
        }
      }
      return next;
    });
  }

  useEffect(() => {
    // La rehidratación por presets async no cuenta como edición del usuario:
    // refrescar también el baseline del dirty antes de actualizar las tasas.
    initialTaxesRef.current = buildInitialCounterPurchaseTaxes(taxPresets);
    setTaxes((previous) => {
      let changed = false;
      const next: QuoteTaxState = { ...previous };
      for (const code of QUOTE_TAX_CODES) {
        if (touchedTaxRowsRef.current.has(code)) {
          continue;
        }
        const rehydrated = formatQuoteTaxRate(resolveQuoteTaxDefaultRate(code, taxPresets));
        if (previous[code].rate !== rehydrated) {
          next[code] = { ...previous[code], rate: rehydrated };
          changed = true;
        }
      }
      return changed ? next : previous;
    });
  }, [taxPresets]);

  const activeLines = useMemo(
    () => lines.filter((line) => line.itemId && parseTypedNumber(line.quantityReceived) > 0),
    [lines],
  );

  // El listado llega paginado: sin el maestro no hay factor de compra a unidad base.
  const { records: lineItems } = useItemsById(
    lines.map((line) => line.itemId),
    items,
  );
  const lineViews = lines.map((line) => {
    const quantity = parseTypedNumber(line.quantityReceived) || 0;
    return {
      ...line,
      requiresSerials:
        line.requiresSerials ||
        isSerialTrackedItem(lineItems.find((item) => item.id === line.itemId)),
      expectedSerials: resolveExpectedSerialCount(lineItems, line.itemId, quantity),
      equivalence: resolveLineEquivalence(lineItems, line.itemId, quantity),
    };
  });

  const isDirty = useMemo(() => {
    const taxesDirty = QUOTE_TAX_CODES.some(
      (code) =>
        taxes[code].applies !== initialTaxesRef.current[code].applies ||
        taxes[code].rate !== initialTaxesRef.current[code].rate,
    );
    return (
      Boolean(partyRefId) ||
      invoiceNumber.trim().length > 0 ||
      notes.trim().length > 0 ||
      lines.length > 0 ||
      Boolean(destinationLocationId) ||
      taxesDirty
    );
  }, [destinationLocationId, invoiceNumber, lines.length, notes, partyRefId, taxes]);

  const summaryLabel = useMemo(() => {
    const destinationLabel = destinationLocationLabel?.trim() || 'sin bodega destino';
    const supplier = supplierLabel?.trim() || 'sin proveedor';
    return `${supplier} · ${invoiceNumber.trim() || 'sin factura'} · ${destinationLabel} · ${activeLines.length} línea${activeLines.length === 1 ? '' : 's'}`;
  }, [activeLines.length, destinationLocationLabel, invoiceNumber, supplierLabel]);

  const estimatedTotal = roundHalfUpToCents(
    activeLines.reduce(
      (total, line) =>
        total +
        estimateLineSubtotal(
          lineItems.find((item) => item.id === line.itemId),
          parseTypedNumber(line.quantityReceived),
          parseTypedNumber(line.unitCost) || 0,
        ),
      0,
    ),
  );

  const taxPreview = useMemo(
    () => computeQuoteTaxPreview({ amount: estimatedTotal, shippingCost: 0, taxes }),
    [estimatedTotal, taxes],
  );
  const taxesPayload = useMemo(() => buildQuoteTaxesPayload(taxes), [taxes]);

  /** Notas colapsables (Fase 27): cerradas por defecto si están vacías. */
  const notesExpanded = notesPreference ?? notes.trim().length > 0;

  function resetForm() {
    setPartyRefId(null);
    setSupplierLabel(null);
    setInvoiceNumber('');
    setPurchaseDate(toLocalDateValue(new Date()));
    setDestinationLocationId('');
    setDestinationLocationLabel(null);
    setNotes('');
    setNotesPreference(null);
    setLines([]);
    setValidationError(null);
    touchedTaxRowsRef.current.clear();
    const nextTaxes = buildInitialCounterPurchaseTaxes(taxPresets);
    setTaxes(nextTaxes);
    initialTaxesRef.current = nextTaxes;
  }

  function handleRegisterAnother() {
    resetForm();
    onDismissSuccess?.();
  }

  async function handleBack() {
    if (!onBack) {
      return;
    }

    if (
      isDirty &&
      !(await confirm({
        title: 'Descartar cambios',
        description:
          'Volverás al listado y se perderán los cambios sin registrar en la compra de mostrador.',
        confirmLabel: 'Descartar cambios',
        cancelLabel: 'Seguir editando',
      }))
    ) {
      return;
    }

    onBack();
  }

  function handleAddProduct(option: InventoryCatalogOptionRecord) {
    const existing = lines.find((line) => line.itemId === option.id);
    if (existing) {
      const quantity = parseTypedNumber(existing.quantityReceived);
      // Lo ilegible se deja como está: el campo ya lo señala.
      if (!Number.isNaN(quantity)) {
        updateLine(existing.id, {
          quantityReceived: String(Math.round(quantity * 100 + 100) / 100),
        });
      }
      // Fase 27: el foco sigue al producto agregado (cantidad de la línea).
      focusElementById(`counter-line-qty-${existing.id}`);
    } else {
      const draft = buildLineFromCatalog(option, items, catalogOptions, canReadCosts);
      setLines((current) => [...current, draft]);
      focusElementById(`counter-line-qty-${draft.id}`);
    }
    setValidationError(null);
  }

  function updateLine(
    lineId: string,
    patch: Partial<
      Pick<CounterPurchaseLineDraft, 'quantityReceived' | 'unitCost' | 'serialNumbers'>
    >,
  ) {
    setLines((current) =>
      current.map((line) => (line.id === lineId ? { ...line, ...patch } : line)),
    );
  }

  async function handleSubmit() {
    if (!partyRefId) {
      setValidationError('Selecciona un proveedor.');
      focusElementById('counter-purchase-supplier');
      return;
    }

    if (!invoiceNumber.trim()) {
      setValidationError('Indica la factura o soporte.');
      focusElementById('counter-purchase-invoice');
      return;
    }

    if (!destinationLocationId) {
      setValidationError('Selecciona una bodega destino.');
      focusElementById('counter-purchase-destination');
      return;
    }

    const unreadable = lines.find(
      (line) => typedNumberError(line.quantityReceived) || typedNumberError(line.unitCost),
    );
    if (unreadable) {
      setValidationError(UNREADABLE_NUMBER_MESSAGE);
      focusElementById(`counter-line-qty-${unreadable.id}`);
      return;
    }

    if (activeLines.length === 0) {
      setValidationError('Agrega al menos un producto con cantidad mayor a cero.');
      focusElementById('counter-purchase-product-search');
      return;
    }

    // Un campo vacío se enviaría como 0 sin que nadie lo escribiera.
    const withoutCost = activeLines.find((line) => !line.unitCost.trim());
    if (withoutCost) {
      setValidationError(`Indica el costo unitario de «${withoutCost.name}».`);
      focusElementById(`counter-line-cost-${withoutCost.id}`);
      return;
    }

    const mismatch = lineViews.find(
      (line) =>
        line.requiresSerials &&
        line.expectedSerials !== null &&
        countSerials(line.serialNumbers) !== line.expectedSerials,
    );

    if (mismatch) {
      setValidationError(
        `En «${mismatch.name}» se esperaban ${mismatch.expectedSerials} seriales; hay ${countSerials(mismatch.serialNumbers)}.`,
      );
      focusElementById(`counter-line-serials-${mismatch.id}`);
      return;
    }

    if (!taxPreview.valid) {
      setValidationError(QUOTE_TAX_RATE_ERROR);
      focusFirstVisibleTaxRateInput();
      return;
    }

    setValidationError(null);

    await onSubmit({
      partyRefId,
      invoiceNumber: invoiceNumber.trim(),
      purchaseDate: purchaseDate || null,
      destinationLocationId,
      notes: notes.trim() || null,
      ...(taxesPayload.length > 0 ? { taxes: taxesPayload } : {}),
      lines: activeLines.map((line) => ({
        itemId: line.itemId,
        quantityReceived: parseTypedNumber(line.quantityReceived),
        unitCost: parseTypedNumber(line.unitCost),
        serialNumbers: line.serialNumbers
          .split(',')
          .map((value) => value.trim())
          .filter(Boolean),
      })),
    });
  }

  return (
    <PurchaseCreateModeShell
      header={
        <PurchaseCreateModeHeader
          draftLineCount={activeLines.length}
          onBack={() => void handleBack()}
          eyebrow="Ingreso directo"
          title="Compra de mostrador"
          description="Registra mercancía ya adquirida con factura en mano, sin solicitud ni orden de compra."
        />
      }
    >
      <div className="space-y-6">
        {confirmation}
        {lastResult ? (
          <Alert
            variant="success"
            action={
              <Button type="button" variant="secondary" onClick={handleRegisterAnother}>
                Registrar otro ingreso
              </Button>
            }
          >
            <AlertTitle>Ingreso registrado</AlertTitle>
            <AlertDescription>{`Se creó el movimiento ${lastResult.movement.movementNumber} con ${lastResult.lines.length} línea${lastResult.lines.length === 1 ? '' : 's'}.`}</AlertDescription>
          </Alert>
        ) : null}

        {error ? (
          <Alert variant="error">
            <AlertTitle>No fue posible registrar el ingreso</AlertTitle>
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        ) : null}

        {validationError ? (
          <Alert variant="warning">
            <AlertTitle>Completa los datos requeridos</AlertTitle>
            <AlertDescription>{validationError}</AlertDescription>
          </Alert>
        ) : null}

        <div className="grid gap-6 lg:grid-cols-[minmax(0,1.2fr)_minmax(16rem,0.8fr)] lg:items-start">
          <div className="min-w-0 space-y-6">
            <section className="space-y-4">
              <PurchaseSectionHeader
                title="Datos del ingreso"
                description="Proveedor, soporte documental y bodega de destino."
              />
              <div className="grid gap-4 md:grid-cols-2">
                <SupplierPicker
                  id="counter-purchase-supplier"
                  value={partyRefId}
                  selectedLabel={supplierLabel}
                  onChange={(nextPartyRefId, displayName) => {
                    setPartyRefId(nextPartyRefId);
                    setSupplierLabel(displayName);
                    setValidationError(null);
                  }}
                />
                <Input
                  id="counter-purchase-invoice"
                  label="Factura o soporte"
                  value={invoiceNumber}
                  onChange={(event) => {
                    setInvoiceNumber(event.target.value);
                    setValidationError(null);
                  }}
                  placeholder="Número de factura"
                />
                <DatePicker
                  id="counter-purchase-date"
                  label="Fecha de compra"
                  value={toDateFromLocalDateValue(purchaseDate)}
                  onChange={(date) => setPurchaseDate(toLocalDateValue(date))}
                />
                <InventoryLocationPicker
                  id="counter-purchase-destination"
                  label="Bodega destino"
                  value={destinationLocationId || null}
                  selectedLabel={destinationLocationLabel}
                  onChange={(nextId, item) => {
                    setDestinationLocationId(nextId ?? '');
                    setDestinationLocationLabel(item ? item.label : null);
                    setValidationError(null);
                  }}
                />
              </div>
            </section>

            <section className="space-y-4">
              <PurchaseSectionHeader
                title="Líneas de ingreso"
                description="Busca productos del catálogo y ajusta cantidades, costos y seriales. El lote se genera solo desde la factura."
              />
              <PurchaseProductSearch
                id="counter-purchase-product-search"
                catalogOptions={catalogOptions}
                supplierLabels={supplierLabels}
                isSearching={isCatalogSearching}
                {...(onCatalogSearch ? { onSearch: onCatalogSearch } : {})}
                onSelect={handleAddProduct}
              />

              {lines.length === 0 ? (
                <EmptyState
                  variant="block"
                  title="Sin líneas"
                  message="Busca un producto del catálogo para comenzar el ingreso."
                />
              ) : (
                <CounterPurchaseLinesTable
                  lines={lineViews}
                  onQuantityChange={(lineId, value) =>
                    updateLine(lineId, { quantityReceived: value })
                  }
                  onUnitCostChange={(lineId, value) => updateLine(lineId, { unitCost: value })}
                  onSerialNumbersChange={(lineId, value) =>
                    updateLine(lineId, { serialNumbers: value })
                  }
                  onRemove={(lineId) =>
                    setLines((current) => current.filter((line) => line.id !== lineId))
                  }
                />
              )}
            </section>

            <section className="space-y-4">
              <PurchaseSectionHeader
                title="Notas"
                description="Observaciones opcionales del ingreso."
                actions={
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    aria-expanded={notesExpanded}
                    aria-controls={notesId}
                    onClick={() => setNotesPreference(!notesExpanded)}
                  >
                    {notesExpanded ? 'Ocultar notas' : 'Agregar notas (opcional)'}
                  </Button>
                }
              />
              {notesExpanded ? (
                <Textarea
                  id={notesId}
                  label="Notas"
                  rows={3}
                  value={notes}
                  onChange={(event) => setNotes(event.target.value)}
                />
              ) : null}
            </section>
          </div>
          <aside aria-label="Resumen del ingreso" className="space-y-4 lg:sticky lg:top-2">
            <QuoteTaxFields
              value={taxes}
              onChange={handleTaxesChange}
              presets={taxPresets}
              title={COUNTER_PURCHASE_TAX_TITLE}
              hint={COUNTER_PURCHASE_TAX_HINT}
              collapsible
              defaultExpanded={false}
            />

            <div className="space-y-2">
              <p className="text-sm font-medium text-iwana-primary dark:text-white/90">
                Resumen del ingreso
              </p>
              <Card variant="soft" density="compact">
                <CardContent>
                  <dl className="space-y-1 text-sm">
                    <div className="flex justify-between gap-2">
                      <dt className="text-iwana-secondary-700 dark:text-iwana-secondary-400">
                        Subtotal (neto)
                      </dt>
                      <dd className="font-medium tabular-nums text-iwana-primary dark:text-white/90">
                        {formatInventoryMoney(estimatedTotal)}
                      </dd>
                    </div>
                    {taxPreview.lines.map((line) => (
                      <div key={line.code} className="flex justify-between gap-2">
                        <dt className="text-iwana-secondary-700 dark:text-iwana-secondary-400">
                          {getQuoteTaxVisibleLabel({ code: line.code, name: line.label })}
                        </dt>
                        <dd className="font-medium tabular-nums text-iwana-primary dark:text-white/90">
                          {line.effect === 'ADD'
                            ? formatInventoryMoney(line.taxAmount)
                            : `− ${formatInventoryMoney(line.taxAmount)}`}
                        </dd>
                      </div>
                    ))}
                    <div className="flex items-baseline justify-between gap-2 border-t border-line-subtle pt-2">
                      <dt className="font-medium text-iwana-primary dark:text-white/90">
                        Total estimado con tributos
                      </dt>
                      <dd className="text-lg font-semibold tabular-nums text-iwana-primary dark:text-white/90">
                        {taxPreview.valid && taxPreview.payable !== null
                          ? formatInventoryMoney(taxPreview.payable)
                          : '—'}
                      </dd>
                    </div>
                  </dl>
                </CardContent>
              </Card>
            </div>

            <PurchaseSummaryFooter
              title="Resumen previo al registro"
              summary={`${summaryLabel} · Subtotal (neto): ${formatInventoryMoney(estimatedTotal)} · Total estimado con tributos: ${taxPreview.valid && taxPreview.payable !== null ? formatInventoryMoney(taxPreview.payable) : '—'}`}
              primaryLabel="Registrar ingreso directo"
              primaryLoadingLabel="Registrando ingreso…"
              loading={isSubmitting}
              disabled={isSubmitting}
              onPrimaryClick={() => void handleSubmit()}
            />
          </aside>
        </div>
      </div>
    </PurchaseCreateModeShell>
  );
}
