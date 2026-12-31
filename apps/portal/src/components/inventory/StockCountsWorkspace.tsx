'use client';

import { Suspense, useCallback, useEffect, useRef, useState } from 'react';
import {
  Alert,
  AlertDescription,
  AlertTitle,
  Badge,
  Button,
  Card,
  CardContent,
  DataList,
  DataListItem,
  EmptyState,
  Input,
  Panel,
  Select,
  SkeletonBlock,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TablePager,
  TablePageSizeSelect,
  TableRow,
} from '@iwana/ui';
import { StockCountStatus, StockLocationType, type ListMeta } from '@iwana/shared';
import {
  ApiError,
  inventoryApi,
  type CreateStockCountDto,
  type InventoryCategoryRecord,
  type StockCountDetailRecord,
  type StockCountLineRecord,
  type StockCountRecord,
  type StockLocationRecord,
  type UpdateStockCountDto,
} from '@/lib/api-client';
import { usePortalConfirmation } from '@/components/shared/use-portal-confirmation';
import { EMPTY_LIST_META, listPageWindow, normalizeListMeta } from '@/lib/list-meta';
import { PORTAL_DEFAULT_PAGE_SIZE } from '@/lib/portal-page-size';
import { useTableQueryState } from '@/lib/use-table-query-state';
import { OperationsLoadMore } from '@/components/operations/OperationsLoadMore';
import {
  formatInventoryQuantity,
  getStockBalanceConditionLabel,
  getStockCountStatusBadgeVariant,
  getStockCountStatusLabel,
} from './inventory-labels';
import { drainInventoryBalances, loadListView } from './inventory-list-pagination';
import { useLocationNames } from './use-missing-names';
import { InventoryLocationPicker } from './InventoryLocationPicker';
import { resolveBarcodeToCatalogItem } from './inventory-barcode-capture';
import { StockErrorMessage } from './StockErrorMessage';
import { useLatestRequest } from './use-latest-request';
import { useServerSummary } from './use-server-summary';
import { InventoryKpiFilters, InventoryListAnnouncement } from './InventoryKpiFilters';
import { useStockQuery } from './use-stock-query';
import { parseTypedNumber } from './decimal-cents';

function StockCountErrorAlert({ message }: { message: string }) {
  return (
    <Alert variant="error">
      <AlertTitle>Error</AlertTitle>
      <AlertDescription>
        <StockErrorMessage message={message} />
      </AlertDescription>
    </Alert>
  );
}

export interface StockCountsWorkspaceProps {
  locations: StockLocationRecord[];
  categories: InventoryCategoryRecord[];
  canClose: boolean;
  /** Sin `inventory.stock.manage` no se crea, edita ni cancela. */
  canManage?: boolean;
  /** Incrementar tras mutaciones del padre. */
  listRevision?: number;
  error?: string | null;
  onCreate: (dto: CreateStockCountDto) => Promise<StockCountDetailRecord>;
  onUpdate: (id: string, dto: UpdateStockCountDto) => Promise<StockCountDetailRecord>;
  onClose: (id: string) => Promise<void>;
  onCancel: (id: string) => Promise<void>;
  onOpenDetail: (id: string) => Promise<StockCountDetailRecord>;
  onRefresh: () => void | Promise<void>;
  /** Solo si quien cierra puede solicitar bajas. */
  onOpenWriteOffs?: (() => void) | undefined;
}

type WorkspaceMode = 'inbox' | 'create' | 'detail';

const COUNTS_RESOURCE = { singular: 'conteo', plural: 'conteos' } as const;
const COUNTS_NAMESPACE = 'counts';
const COUNTS_FILTER_KEYS = ['status'] as const;
const PAGE_OUT_OF_RANGE_NOTICE = 'Esa página ya no existe. Mostrando la última página disponible.';
// `status` en `null` es «Total»: todos los conteos.
const COUNT_CARDS = [
  { status: StockCountStatus.COUNTING, label: 'En conteo', line: 'Falta cerrarlos' },
  { status: StockCountStatus.CLOSED, label: 'Cerrados', line: 'Ajuste aplicado' },
  { status: StockCountStatus.CANCELLED, label: 'Cancelados', line: 'Sin ajuste' },
  { status: null, label: 'Total', line: 'Todos los conteos' },
] as const;
const INVALID_QUANTITY_MESSAGE = 'Escribe un número igual o mayor que cero.';

const fetchCountSummary = () => inventoryApi.getCountSummary();

/** Un campo vacío es «sin contar»: ni se precarga con lo esperado ni se envía como cero. */
function countedDraft(lines: StockCountLineRecord[]): Record<string, string> {
  return Object.fromEntries(lines.map((line) => [line.id, line.countedQty ?? '']));
}

function closeDescription(missing: number, total: number): string {
  if (missing === 0) return 'Al cerrar el conteo se aplicará el ajuste de inventario.';
  const pending =
    missing === 1
      ? 'Falta 1 línea por contar y conservará su existencia actual.'
      : `Faltan ${missing} líneas por contar y conservarán su existencia actual.`;
  return missing === total
    ? `${pending} No se ajustará ninguna existencia.`
    : `${pending} Al cerrar el conteo se ajustarán solo las líneas contadas.`;
}

function mapCountsListError(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.status === 401) return 'Tu sesión expiró. Inicia sesión de nuevo para continuar.';
    if (error.status === 403) return 'No tienes permisos para consultar conteos.';
    if (error.status === 404) return 'El recurso solicitado ya no está disponible.';
    return error.message;
  }
  return 'No fue posible cargar los conteos.';
}

function StockCountsWorkspaceInner({
  locations,
  categories,
  canClose,
  canManage = true,
  listRevision = 0,
  error,
  onCreate,
  onUpdate,
  onClose,
  onCancel,
  onOpenDetail,
  onRefresh,
  onOpenWriteOffs,
}: StockCountsWorkspaceProps) {
  const { confirm, confirmation } = usePortalConfirmation();
  const outOfRangeShownRef = useRef(false);
  const hasLoadedOnceRef = useRef(false);
  const tableShellRef = useRef<HTMLDivElement | null>(null);

  const { page, pageSize, filters, setPage, setPageSize, setFilters, setQuery } =
    useTableQueryState({
      namespace: COUNTS_NAMESPACE,
      filterKeys: COUNTS_FILTER_KEYS,
      defaultPageSize: PORTAL_DEFAULT_PAGE_SIZE,
    });

  // Los abiertos van en «En conteo»; lo que no tiene tarjeta se ve en «Total».
  const requested =
    filters.status === StockCountStatus.OPEN ? StockCountStatus.COUNTING : filters.status;
  const activeCard = COUNT_CARDS.find((card) => card.status === requested) ?? COUNT_CARDS[3];
  const statusFilter = activeCard.status;

  const [counts, setCounts] = useState<StockCountRecord[]>([]);
  const [meta, setMeta] = useState<ListMeta>(EMPTY_LIST_META);
  const [isLoading, setIsLoading] = useState(true);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [listError, setListError] = useState<string | null>(null);
  const [outOfRangeNotice, setOutOfRangeNotice] = useState<string | null>(null);

  const [mode, setMode] = useState<WorkspaceMode>('inbox');
  const [locationId, setLocationId] = useState('');
  const [locationSelectedLabel, setLocationSelectedLabel] = useState<string | null>(null);
  const [categoryId, setCategoryId] = useState('');
  const [notes, setNotes] = useState('');
  const [detail, setDetail] = useState<StockCountDetailRecord | null>(null);
  const [quantities, setQuantities] = useState<Record<string, string>>({});
  const [invalidLineIds, setInvalidLineIds] = useState<ReadonlySet<string>>(() => new Set());
  const [actionError, setActionError] = useState<string | null>(null);
  // La API no cierra el conteo de una unidad si falta material: eso se tramita como baja.
  const [shortage, setShortage] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  // F4 (RF-CAT-16): captura por código — ubica la línea del conteo sin búsqueda manual.
  const [barcodeQuery, setBarcodeQuery] = useState('');
  const [isLocatingBarcode, setIsLocatingBarcode] = useState(false);
  const [barcodeNotice, setBarcodeNotice] = useState<string | null>(null);
  const [locatedLineId, setLocatedLineId] = useState<string | null>(null);

  useEffect(() => {
    setBarcodeQuery('');
    setBarcodeNotice(null);
    setLocatedLineId(null);
  }, [detail?.id]);

  const locationName = useLocationNames(
    [...counts.map((row) => row.locationId), detail?.locationId],
    locations,
  );

  // La línea solo trae el id del lote: el número sale de los saldos de la bodega contada.
  const lotLocationId = detail?.lines.some((line) => line.lotId) ? detail.locationId : '';
  const lotNumbers = useStockQuery(async () => {
    if (!lotLocationId) return null;
    const { data } = await drainInventoryBalances((params) =>
      inventoryApi.listBalances({ ...params, locationId: lotLocationId }),
    );
    return new Map(data.map((balance) => [balance.lotId, balance.lotNumber]));
  }, lotLocationId);

  /** Lo que distingue dos líneas del mismo producto. */
  const lineVariant = ({ lotId, condition }: StockCountLineRecord) => {
    const conditionLabel = getStockBalanceConditionLabel(condition);
    if (!lotId) return conditionLabel;
    const lotNumber = lotNumbers.data?.get(lotId);
    const fallback = lotNumbers.data?.has(lotId)
      ? 'Lote sin número'
      : lotNumbers.loading
        ? 'Cargando lote…'
        : 'Lote no disponible';
    return `${lotNumber ? `Lote ${lotNumber}` : fallback} · ${conditionLabel}`;
  };

  const listRequest = useLatestRequest();
  const {
    data: summary,
    failed: summaryFailed,
    reload: reloadSummary,
  } = useServerSummary(fetchCountSummary);

  const loadPage = useCallback(
    async (opts?: { soft?: boolean }) => {
      const soft = opts?.soft === true && hasLoadedOnceRef.current;
      if (soft) {
        setIsRefreshing(true);
      } else {
        setIsLoading(true);
      }
      setListError(null);
      void reloadSummary();
      const load = listRequest.begin();

      try {
        const response = await loadListView(
          (next) =>
            inventoryApi.listCounts({
              page: next,
              limit: pageSize,
              ...(statusFilter ? { status: statusFilter } : {}),
            }),
          page,
          pageSize,
        );
        if (!load.isCurrent()) return;
        const nextMeta = normalizeListMeta(response.meta, {
          dataLength: response.data.length,
          limit: pageSize,
        });
        const requestedPage = page;
        const totalPages = nextMeta.totalPages ?? 0;

        if (totalPages > 0 && requestedPage > totalPages) {
          if (!outOfRangeShownRef.current) {
            outOfRangeShownRef.current = true;
            setOutOfRangeNotice(PAGE_OUT_OF_RANGE_NOTICE);
          }
          setQuery({ page: totalPages }, { history: 'replace' });
          return;
        }

        if (response.data.length === 0 && requestedPage > 1 && nextMeta.total > 0) {
          setQuery({ page: Math.max(1, totalPages || requestedPage - 1) }, { history: 'replace' });
          return;
        }

        setCounts(response.data);
        setMeta(nextMeta);
        hasLoadedOnceRef.current = true;
      } catch (loadError: unknown) {
        if (!load.isCurrent()) return;
        setListError(mapCountsListError(loadError));
        if (!soft) {
          setCounts([]);
          setMeta(EMPTY_LIST_META);
        }
      } finally {
        if (load.end()) {
          setIsLoading(false);
          setIsRefreshing(false);
        }
      }
    },
    [listRequest, page, pageSize, reloadSummary, setQuery, statusFilter],
  );

  useEffect(() => {
    void loadPage({ soft: true });
  }, [loadPage, listRevision]);

  const prevPageRef = useRef(page);
  useEffect(() => {
    if (prevPageRef.current === page) return;
    prevPageRef.current = page;
    // Con «Cargar más» las filas se suman: volver arriba haría perder el sitio.
    if (!meta.capabilities.randomAccess) return;
    const el = tableShellRef.current;
    if (el && typeof el.scrollIntoView === 'function') {
      try {
        el.scrollIntoView({ block: 'start', behavior: 'smooth' });
      } catch {
        // jsdom
      }
    }
  }, [page, meta.capabilities.randomAccess]);

  const pageCount = meta.totalPages ?? (meta.total > 0 ? 1 : 0);
  const effectivePage = meta.page ?? page;
  const { from, to } = listPageWindow({
    page: effectivePage,
    limit: meta.limit || pageSize,
    total: meta.total,
  });
  const randomAccess = meta.capabilities.randomAccess;
  const showPager = !isLoading && meta.total > 0;
  const showPageSize = showPager && randomAccess && meta.total > Math.min(10, 20, 50);
  const group = statusFilter ? activeCard.label : null;
  const listName = group ? `Conteos: ${group}` : 'Conteos';
  // Sin ningún conteo en la empresa, el grupo vacío no es la explicación.
  const emptyGroup = group !== null && summary?.total !== 0;

  function showDetail(next: StockCountDetailRecord) {
    setDetail(next);
    setQuantities(countedDraft(next.lines));
    setInvalidLineIds(new Set());
    setMode('detail');
  }

  /** El error de una vista no se arrastra a la otra. */
  function switchMode(next: WorkspaceMode) {
    setActionError(null);
    setMode(next);
  }

  /**
   * Las líneas que hay que enviar: las contadas y las que se vaciaron (vuelven a «sin contar»).
   * `null` si algún campo tiene un valor que no es una cantidad.
   */
  function readCountedLines(lines: StockCountLineRecord[]) {
    const changes: Array<{ id: string; countedQty: number | null }> = [];
    const invalid: string[] = [];
    for (const line of lines) {
      const input = document.getElementById(`count-qty-${line.id}`) as HTMLInputElement | null;
      const raw = (quantities[line.id] ?? '').trim();
      const value = parseTypedNumber(raw);
      // Con texto ilegible el navegador entrega vacío: sin `badInput` pasaría por «sin contar».
      if (input?.validity.badInput || (raw !== '' && !(Number.isFinite(value) && value >= 0))) {
        invalid.push(line.id);
      } else if (raw !== '') {
        changes.push({ id: line.id, countedQty: value });
      } else if (line.countedQty != null) {
        changes.push({ id: line.id, countedQty: null });
      }
    }
    setInvalidLineIds(new Set(invalid));
    if (invalid.length === 0) return changes;
    document.getElementById(`count-qty-${invalid[0]}`)?.focus();
    return null;
  }

  function saveLines(id: string, lines: Array<{ id: string; countedQty: number | null }>) {
    return onUpdate(id, { lines });
  }

  async function handleCreate() {
    if (!locationId) {
      setActionError('Selecciona una bodega para iniciar el conteo.');
      return;
    }

    setIsSubmitting(true);
    setActionError(null);
    try {
      const created = await onCreate({
        locationId,
        categoryId: categoryId || null,
        notes: notes.trim() || null,
      });
      showDetail(created);
      await onRefresh();
    } catch (createError) {
      setActionError(
        createError instanceof Error ? createError.message : 'No fue posible crear el conteo.',
      );
    } finally {
      setIsSubmitting(false);
    }
  }

  async function handleOpen(id: string) {
    setIsSubmitting(true);
    setActionError(null);
    try {
      showDetail(await onOpenDetail(id));
    } catch (openError) {
      setActionError(
        openError instanceof Error ? openError.message : 'No fue posible abrir el conteo.',
      );
    } finally {
      setIsSubmitting(false);
    }
  }

  /**
   * F4 (RF-CAT-16, CA-F4-05): el código entra como `q` al lookup E-4 existente
   * (el backend ya resuelve `barcode`) y la línea queda ubicada y enfocada sin
   * búsqueda manual. La etiqueta del hallazgo se muestra para verificación.
   */
  async function handleBarcodeLocate() {
    if (!detail) {
      return;
    }

    setIsLocatingBarcode(true);
    try {
      const result = await resolveBarcodeToCatalogItem(barcodeQuery);
      if (result.status === 'empty') {
        setLocatedLineId(null);
        setBarcodeNotice('Escribe o escanea un código para ubicar su línea.');
        return;
      }
      if (result.status === 'not-found') {
        setLocatedLineId(null);
        setBarcodeNotice('Ningún producto del catálogo usa ese código.');
        return;
      }
      const hitLabel = result.hit.sublabel
        ? `${result.hit.sublabel} · ${result.hit.label}`
        : result.hit.label;
      const matches = detail.lines.filter((entry) => entry.itemId === result.hit.itemId);
      // Volver a leer el mismo código pasa a la línea siguiente del producto.
      const position =
        (matches.findIndex((entry) => entry.id === locatedLineId) + 1) % (matches.length || 1);
      const line = matches[position];
      if (!line) {
        setLocatedLineId(null);
        setBarcodeNotice(`Ese código es de ${hitLabel}, que no está en este conteo.`);
        return;
      }
      setLocatedLineId(line.id);
      setBarcodeNotice(
        matches.length > 1
          ? `Ubicado: ${hitLabel}. Línea ${position + 1} de ${matches.length}; ubica de nuevo para pasar a la siguiente.`
          : `Ubicado: ${hitLabel}.`,
      );
      const countedInput = document.getElementById(`count-qty-${line.id}`);
      countedInput?.focus();
      try {
        countedInput?.scrollIntoView({ block: 'center' });
      } catch {
        // jsdom
      }
    } catch (locateError) {
      setLocatedLineId(null);
      setBarcodeNotice(
        locateError instanceof Error ? locateError.message : 'No fue posible ubicar el código.',
      );
    } finally {
      setIsLocatingBarcode(false);
    }
  }

  async function handleSaveQuantities() {
    if (!detail) {
      return;
    }

    const lines = readCountedLines(detail.lines);
    if (!lines) return;
    if (lines.length === 0) {
      setActionError('Escribe al menos una cantidad contada antes de guardar.');
      return;
    }

    setIsSubmitting(true);
    setActionError(null);
    try {
      setDetail(await saveLines(detail.id, lines));
      await onRefresh();
    } catch (updateError) {
      setActionError(
        updateError instanceof Error
          ? updateError.message
          : 'No fue posible guardar las cantidades.',
      );
    } finally {
      setIsSubmitting(false);
    }
  }

  async function handleClose() {
    if (!detail) {
      return;
    }

    const lines = readCountedLines(detail.lines);
    if (!lines) return;
    const missing = detail.lines.filter((line) => !(quantities[line.id] ?? '').trim()).length;

    if (
      !(await confirm({
        title: 'Cerrar conteo',
        description: closeDescription(missing, detail.lines.length),
        confirmLabel: 'Cerrar conteo',
        cancelLabel: 'Volver',
        confirmVariant: 'primary',
      }))
    ) {
      return;
    }

    setIsSubmitting(true);
    setActionError(null);
    setShortage(false);
    try {
      // La API exige al menos una línea: sin cambios no hay nada que guardar.
      if (canManage && lines.length > 0) setDetail(await saveLines(detail.id, lines));
      await onClose(detail.id);
      setMode('inbox');
      setDetail(null);
      await onRefresh();
    } catch (closeError) {
      setShortage(
        closeError instanceof ApiError &&
          closeError.status === 409 &&
          locations.some(
            ({ id, type }) =>
              id === detail.locationId && type === StockLocationType.MOBILE_TECHNICIAN,
          ),
      );
      setActionError(
        closeError instanceof Error ? closeError.message : 'No fue posible cerrar el conteo.',
      );
    } finally {
      setIsSubmitting(false);
    }
  }

  async function handleCancel() {
    if (!detail) {
      return;
    }

    if (
      !(await confirm({
        title: 'Cancelar conteo',
        description: 'El conteo quedará cancelado sin afectar el stock.',
        confirmLabel: 'Cancelar conteo',
        cancelLabel: 'Volver',
      }))
    ) {
      return;
    }

    setIsSubmitting(true);
    setActionError(null);
    try {
      await onCancel(detail.id);
      setMode('inbox');
      setDetail(null);
      await onRefresh();
    } catch (cancelError) {
      setActionError(
        cancelError instanceof Error ? cancelError.message : 'No fue posible cancelar el conteo.',
      );
    } finally {
      setIsSubmitting(false);
    }
  }

  const inProgress =
    detail?.status === StockCountStatus.COUNTING || detail?.status === StockCountStatus.OPEN;
  const editable = inProgress && canManage;

  if (mode === 'create') {
    return (
      <Panel
        title="Nuevo conteo físico"
        description="Elige bodega y, si aplica, una categoría para congelar lo esperado."
        actions={
          <Button type="button" variant="secondary" onClick={() => switchMode('inbox')}>
            Volver
          </Button>
        }
      >
        <div className="space-y-4">
          {actionError ? <StockCountErrorAlert message={actionError} /> : null}
          <InventoryLocationPicker
            id="count-location"
            label="Bodega"
            value={locationId || null}
            selectedLabel={locationSelectedLabel}
            onChange={(nextId, item) => {
              setLocationId(nextId ?? '');
              setLocationSelectedLabel(item ? item.label : null);
            }}
          />
          <Select
            label="Categoría (opcional)"
            value={categoryId}
            onChange={(event) => setCategoryId(event.target.value)}
            options={[
              { value: '', label: 'Todas' },
              ...categories.map((category) => ({ value: category.id, label: category.name })),
            ]}
          />
          <Input
            label="Notas"
            aria-label="Notas del conteo"
            value={notes}
            onChange={(event) => setNotes(event.target.value)}
          />
          <Button type="button" onClick={() => void handleCreate()} disabled={isSubmitting}>
            Iniciar conteo
          </Button>
        </div>
      </Panel>
    );
  }

  if (mode === 'detail' && detail) {
    return (
      <Panel
        title={detail.countNumber}
        description={`${locationName(detail.locationId)} · ${getStockCountStatusLabel(detail.status)}`}
        actions={
          <Button type="button" variant="secondary" onClick={() => switchMode('inbox')}>
            Volver
          </Button>
        }
      >
        <div className="space-y-4">
          {confirmation}
          {actionError ? <StockCountErrorAlert message={actionError} /> : null}
          {actionError && shortage && onOpenWriteOffs ? (
            <Button type="button" variant="secondary" onClick={onOpenWriteOffs}>
              Ir a Bajas
            </Button>
          ) : null}
          <Card variant="soft" density="compact">
            <CardContent>
              <div className="grid gap-3 md:grid-cols-[minmax(0,1fr)_auto] md:items-end">
                <Input
                  label="Código de barras"
                  value={barcodeQuery}
                  onChange={(event) => setBarcodeQuery(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter') {
                      event.preventDefault();
                      void handleBarcodeLocate();
                    }
                  }}
                  helperText="Escanea o escribe el código para ubicar su línea sin buscar a mano."
                />
                <Button
                  type="button"
                  variant="secondary"
                  loading={isLocatingBarcode}
                  onClick={() => void handleBarcodeLocate()}
                >
                  Ubicar línea
                </Button>
              </div>
              {barcodeNotice ? (
                <p
                  role="status"
                  className="mt-2 text-sm text-iwana-neutral-800 dark:text-iwana-neutral-300"
                >
                  {barcodeNotice}
                </p>
              ) : null}
            </CardContent>
          </Card>
          <Card padding="none" className="overflow-hidden">
            <Table caption="Líneas del conteo físico">
              <TableHeader>
                <TableRow>
                  <TableHead>SKU</TableHead>
                  <TableHead>Producto</TableHead>
                  <TableHead>Esperado</TableHead>
                  <TableHead>Contado</TableHead>
                  <TableHead>Diferencia</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {detail.lines.map((line) => {
                  const variant = lineVariant(line);
                  const reference = line.itemSku ?? line.itemName ?? 'del producto';
                  // Solo si el producto se repite hace falta nombrar lote y condición en el campo.
                  const repeated = detail.lines.some(
                    (other) => other.id !== line.id && other.itemId === line.itemId,
                  );
                  return (
                    <TableRow key={line.id}>
                      <TableCell>{line.itemSku ?? '—'}</TableCell>
                      <TableCell>
                        {line.itemName ?? 'Producto no disponible'}
                        <span className="block text-xs text-iwana-neutral-700 dark:text-iwana-neutral-400">
                          {variant}
                        </span>
                      </TableCell>
                      <TableCell className="tabular-nums">
                        {formatInventoryQuantity(line.expectedQty)}
                      </TableCell>
                      <TableCell>
                        {editable ? (
                          <Input
                            id={`count-qty-${line.id}`}
                            type="number"
                            min="0"
                            step="any"
                            aria-label={`Cantidad contada ${reference}${repeated ? ` · ${variant}` : ''}`}
                            containerClassName="w-32"
                            value={quantities[line.id] ?? ''}
                            error={
                              invalidLineIds.has(line.id) ? INVALID_QUANTITY_MESSAGE : undefined
                            }
                            onChange={(event) => {
                              const { value } = event.target;
                              setQuantities((current) => ({ ...current, [line.id]: value }));
                              setInvalidLineIds(
                                (current) => new Set([...current].filter((id) => id !== line.id)),
                              );
                            }}
                          />
                        ) : (
                          <span className="tabular-nums">
                            {line.countedQty == null
                              ? '—'
                              : formatInventoryQuantity(line.countedQty)}
                          </span>
                        )}
                      </TableCell>
                      <TableCell className="tabular-nums">
                        {line.variance == null ? '—' : formatInventoryQuantity(line.variance)}
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </Card>
          <div className="flex flex-wrap gap-2">
            {editable ? (
              <Button
                type="button"
                variant="secondary"
                onClick={() => void handleSaveQuantities()}
                disabled={isSubmitting}
              >
                Guardar cantidades
              </Button>
            ) : null}
            {inProgress && canClose ? (
              <Button type="button" onClick={() => void handleClose()} disabled={isSubmitting}>
                Cerrar conteo
              </Button>
            ) : null}
            {editable ? (
              <Button
                type="button"
                variant="secondary"
                onClick={() => void handleCancel()}
                disabled={isSubmitting}
              >
                Cancelar conteo
              </Button>
            ) : null}
          </div>
        </div>
      </Panel>
    );
  }

  return (
    <div className="space-y-6">
      <InventoryKpiFilters
        label="Indicadores de conteos"
        hasData={summary !== null}
        failed={summaryFailed}
        onRetry={() => void reloadSummary()}
        cards={COUNT_CARDS.map(({ status, label, line }) => ({
          key: status ?? 'total',
          label,
          line,
          value: summary ? (status ? summary[status] : summary.total) : null,
          active: statusFilter === status,
          onSelect: () => setFilters({ status }),
        }))}
      />
      <InventoryListAnnouncement
        resource={COUNTS_RESOURCE}
        group={group}
        total={meta.total}
        isLoading={isLoading}
        isRefreshing={isRefreshing}
        listFailed={listError !== null}
        summary={{ data: summary, failed: summaryFailed }}
      />
      <Panel
        title="Conteos físicos"
        description="Reconcilia el saldo del sistema contra lo contado en bodega."
        {...(canManage
          ? {
              actions: (
                <Button type="button" variant="primary" onClick={() => switchMode('create')}>
                  Nuevo conteo
                </Button>
              ),
            }
          : {})}
      >
        <div className="space-y-4">
          {error ? <StockCountErrorAlert message={error} /> : null}
          {listError ? <StockCountErrorAlert message={listError} /> : null}
          {actionError ? <StockCountErrorAlert message={actionError} /> : null}

          {outOfRangeNotice ? (
            <Alert variant="warning" live="polite">
              <AlertTitle>Página fuera de rango</AlertTitle>
              <AlertDescription>{outOfRangeNotice}</AlertDescription>
            </Alert>
          ) : null}

          <div role="region" aria-label={listName}>
            {isLoading ? (
              <SkeletonBlock className="h-48 rounded-xl" />
            ) : counts.length === 0 ? (
              <EmptyState
                variant="block"
                title={emptyGroup ? 'No hay conteos en este grupo' : 'Sin conteos'}
                message={
                  emptyGroup
                    ? 'Elige otra tarjeta para ver los demás conteos.'
                    : 'Crea un conteo por bodega para capturar diferencias y cerrar el ajuste.'
                }
                action={
                  !emptyGroup && canManage ? (
                    <Button type="button" variant="primary" onClick={() => switchMode('create')}>
                      Nuevo conteo
                    </Button>
                  ) : undefined
                }
              />
            ) : (
              <Card ref={tableShellRef} padding="none" className="overflow-hidden">
                <Table caption={listName} className="max-md:hidden" busy={isRefreshing}>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Número</TableHead>
                      <TableHead>Bodega</TableHead>
                      <TableHead>Estado</TableHead>
                      <TableHead>Acciones</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {counts.map((row) => (
                      <TableRow key={row.id} data-testid={`count-row-${row.id}`}>
                        <TableCell>{row.countNumber}</TableCell>
                        <TableCell>{locationName(row.locationId)}</TableCell>
                        <TableCell>
                          <Badge variant={getStockCountStatusBadgeVariant(row.status)}>
                            {getStockCountStatusLabel(row.status)}
                          </Badge>
                        </TableCell>
                        <TableCell>
                          <Button
                            type="button"
                            size="sm"
                            variant="secondary"
                            onClick={() => void handleOpen(row.id)}
                          >
                            Abrir
                          </Button>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
                <DataList label={listName}>
                  {counts.map((row) => (
                    <DataListItem
                      key={row.id}
                      title={row.countNumber}
                      subtitle={locationName(row.locationId)}
                      meta={
                        <Badge variant={getStockCountStatusBadgeVariant(row.status)}>
                          {getStockCountStatusLabel(row.status)}
                        </Badge>
                      }
                      actions={
                        <Button
                          type="button"
                          size="sm"
                          variant="secondary"
                          onClick={() => void handleOpen(row.id)}
                        >
                          Abrir
                        </Button>
                      }
                    />
                  ))}
                </DataList>
                {showPager && randomAccess ? (
                  <TablePager
                    page={effectivePage}
                    pageCount={Math.max(1, pageCount)}
                    onPageChange={setPage}
                    from={from}
                    to={to}
                    total={meta.total}
                    resource={COUNTS_RESOURCE}
                    loading={isRefreshing}
                    pageSizeControl={
                      showPageSize ? (
                        <TablePageSizeSelect
                          value={pageSize}
                          onChange={setPageSize}
                          disabled={isRefreshing}
                        />
                      ) : undefined
                    }
                  />
                ) : null}
                {showPager && !randomAccess ? (
                  <OperationsLoadMore
                    hasMore={meta.hasMore}
                    onLoadMore={() => setPage(page + 1)}
                    loading={isRefreshing}
                    resourceLabel="conteos"
                    shown={counts.length}
                    total={meta.total}
                  />
                ) : null}
              </Card>
            )}
          </div>
        </div>
      </Panel>
    </div>
  );
}

export function StockCountsWorkspace(props: StockCountsWorkspaceProps) {
  return (
    <Suspense fallback={<SkeletonBlock className="h-72" />}>
      <StockCountsWorkspaceInner {...props} />
    </Suspense>
  );
}
