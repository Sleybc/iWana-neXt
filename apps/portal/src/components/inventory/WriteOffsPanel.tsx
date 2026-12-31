'use client';

import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  SerializedAssetStatus,
  WriteOffReason,
  WriteOffStatus,
  type ListMeta,
  type WriteOffSide,
} from '@iwana/shared';
import { TriangleAlert } from 'lucide-react';
import {
  Alert,
  AlertDescription,
  AlertTitle,
  Button,
  Card,
  cn,
  ConfirmDialog,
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
  TableRow,
  Textarea,
} from '@iwana/ui';
import { ApiError, inventoryApi, type InventoryWriteOffRecord } from '@/lib/api-client';
import { EMPTY_LIST_META } from '@/lib/list-meta';
import { PORTAL_DEFAULT_PAGE_SIZE } from '@/lib/portal-page-size';
import { useTableQueryState } from '@/lib/use-table-query-state';
import { OperationsLoadMore } from '@/components/operations/OperationsLoadMore';
import {
  formatInventoryDateTime,
  formatInventoryQuantity,
  getWriteOffReasonLabel,
  getWriteOffStatusLabel,
  WRITE_OFF_REASON_LABELS,
  WRITE_OFF_STATUS_LABELS,
} from './inventory-labels';
import { loadListView } from './inventory-list-pagination';
import { PortalBlockedActionHint } from '@/components/shared/PortalBlockedActionHint';

import { InventoryAssetPicker } from './InventoryAssetPicker';
import { InventoryItemPicker } from './InventoryItemPicker';
import { InventoryLocationPicker } from './InventoryLocationPicker';
import { keepUnlessReplaced, type SerialControl } from './use-serial-control';
import { useLatestRequest } from './use-latest-request';
import { typedNumberError } from './decimal-cents';
import { useStockQuery } from './use-stock-query';
import {
  useMobileUnitLocation,
  WriteOffTransitFields,
  WriteOffUnitFields,
} from './WriteOffUnitFields';
import { WriteOffIncidentLine, WriteOffRespondersLine } from './write-off-responders';

export type WriteOffHistoryStatusFilter = WriteOffStatus | 'all';

/** Las etiquetas viajan con el formulario: la sección se desmonta al cambiar a otra. */
export interface WriteOffRequestFormState {
  itemId: string;
  itemLabel?: string | null;
  serializedAssetId: string;
  assetLabel?: string | null;
  locationId: string;
  locationLabel?: string | null;
  quantity: string;
  reason: WriteOffReason;
  notes: string;
  /** Solo cuando la ubicación es una unidad móvil. */
  occurredOn?: string;
  occurredTime?: string;
  side?: WriteOffSide | '';
}

interface WriteOffsPanelProps {
  pending: InventoryWriteOffRecord[];
  pendingTotal?: number;
  pendingHasMore?: boolean;
  onLoadMorePending?: () => void;
  requestForm: WriteOffRequestFormState;
  /** Control del producto elegido en la solicitud. */
  serialControl: SerialControl;
  onRequestFormChange: (next: WriteOffRequestFormState) => void;
  isSubmittingRequest: boolean;
  requestError: string | null;
  requestSuccess: string | null;
  onSubmitRequest: () => void;
  userLabelById: Map<string, string>;
  currentUserId?: string;
  isLoadingPending: boolean;
  pendingError: string | null;
  actionError: string | null;
  processingWriteOffId: string | null;
  /** Aprobación de bajas (flag independiente de canAdjustStock). El API sigue siendo autoridad. */
  /** Sin `inventory.stock.manage` no se solicitan bajas. */
  canRequest?: boolean;
  canApprove?: boolean;
  onRefreshPending: () => void;
  /** Incrementar tras mutaciones para recargar historial. */
  historyRevision?: number;
  onApprove: (writeOffId: string) => void;
  onReject: (writeOffId: string, rejectionNotes?: string | null) => void;
  onOpenMovement: (stockMovementId: string) => void;
}

/** «SKU · nombre», con el serial si la baja es de un equipo. Sale de la propia solicitud. */
function resolveSubjectLabel({ item, serializedAsset, itemId }: InventoryWriteOffRecord): string {
  const parts = [
    item ? `${item.sku} · ${item.name}` : itemId ? 'Producto sin identificar' : null,
    serializedAsset?.serialNumber,
  ].filter(Boolean);
  return parts.length > 0 ? parts.join(' · ') : 'Sin referencia';
}

function resolveLocationLabel({ location, locationId }: InventoryWriteOffRecord): string {
  if (location) return `${location.code} · ${location.name}`;
  return locationId === null ? 'En tránsito' : 'Bodega sin identificar';
}

const DUPLICATE_WARNING = 'Hay otra baja pendiente igual. Revisa que no sea la misma.';

/** Lo único que la API admite para un equipo que se quedó en tránsito. */
const IN_TRANSIT_REASONS: readonly WriteOffReason[] = [WriteOffReason.LOST, WriteOffReason.STOLEN];

function DuplicateWarning({ writeOff }: { writeOff: InventoryWriteOffRecord }) {
  return writeOff.possibleDuplicate ? (
    <Alert variant="warning" density="compact" live="off" icon={<TriangleAlert />} className="mt-2">
      <AlertDescription>{DUPLICATE_WARNING}</AlertDescription>
    </Alert>
  ) : null;
}

/** El título de la tarjeta recorta: aquí se parte en líneas para no ocultar el serial. */
function wrapped(text: string) {
  return <span className="whitespace-normal break-words">{text}</span>;
}

function resolveUserLabel(userLabelById: Map<string, string>, userId: string): string {
  return userLabelById.get(userId) ?? `Usuario ${userId.slice(0, 8)}`;
}

const HISTORY_STATUS_OPTIONS: Array<{ value: WriteOffHistoryStatusFilter; label: string }> = [
  { value: 'all', label: 'Todos' },
  { value: WriteOffStatus.COMPLETED, label: WRITE_OFF_STATUS_LABELS[WriteOffStatus.COMPLETED] },
  { value: WriteOffStatus.REJECTED, label: WRITE_OFF_STATUS_LABELS[WriteOffStatus.REJECTED] },
  {
    value: WriteOffStatus.PENDING_APPROVAL,
    label: WRITE_OFF_STATUS_LABELS[WriteOffStatus.PENDING_APPROVAL],
  },
];

const HISTORY_RESOURCE = { singular: 'baja', plural: 'bajas' } as const;
const HISTORY_FILTER_KEYS = ['status'] as const;
const PAGE_OUT_OF_RANGE_NOTICE = 'Esa página ya no existe. Mostrando la última página disponible.';

/** Pérdida o hurto de una unidad móvil: solo esas bajas traen relevo o fecha del hecho. */
function isUnitShortage({ reason, handoverId, occurredOn }: InventoryWriteOffRecord): boolean {
  return (
    (reason === WriteOffReason.LOST || reason === WriteOffReason.STOLEN) &&
    Boolean(handoverId || occurredOn)
  );
}

function mapHistoryError(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.status === 401) return 'Tu sesión expiró. Inicia sesión de nuevo para continuar.';
    if (error.status === 403) return 'No tienes permisos para consultar bajas.';
    if (error.status === 404) return 'El recurso solicitado ya no está disponible.';
    return error.message;
  }

  return 'No fue posible cargar el historial de bajas.';
}

interface WriteOffHistorySectionProps {
  userLabelById: Map<string, string>;
  historyRevision: number;
  onOpenMovement: (stockMovementId: string) => void;
}

function WriteOffHistorySectionInner({
  userLabelById,
  historyRevision,
  onOpenMovement,
}: WriteOffHistorySectionProps) {
  const outOfRangeShownRef = useRef(false);
  const hasLoadedOnceRef = useRef(false);

  const { page, pageSize, filters, setPage, setFilters, setQuery } = useTableQueryState({
    namespace: 'writeOffHistory',
    filterKeys: HISTORY_FILTER_KEYS,
    defaultPageSize: PORTAL_DEFAULT_PAGE_SIZE,
  });

  const statusFilter = (filters.status as WriteOffHistoryStatusFilter | undefined) ?? 'all';
  const [history, setHistory] = useState<InventoryWriteOffRecord[]>([]);
  const [meta, setMeta] = useState<ListMeta>(EMPTY_LIST_META);
  const [isLoading, setIsLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [outOfRangeNotice, setOutOfRangeNotice] = useState<string | null>(null);

  const listRequest = useLatestRequest();

  const loadPage = useCallback(
    async (opts?: { soft?: boolean }) => {
      const soft = opts?.soft === true && hasLoadedOnceRef.current;
      if (soft) {
        setRefreshing(true);
      } else {
        setIsLoading(true);
      }
      setError(null);

      const load = listRequest.begin();

      try {
        const response = await loadListView(
          (next) =>
            inventoryApi.writeOffs.list({
              ...(statusFilter !== 'all' ? { status: statusFilter } : {}),
              page: next,
              limit: pageSize,
            }),
          page,
          pageSize,
        );
        if (!load.isCurrent()) return;
        const totalPages = response.meta.totalPages ?? 0;

        if (totalPages > 0 && page > totalPages) {
          if (!outOfRangeShownRef.current) {
            outOfRangeShownRef.current = true;
            setOutOfRangeNotice(PAGE_OUT_OF_RANGE_NOTICE);
          }
          setQuery({ page: totalPages }, { history: 'replace' });
          return;
        }

        setHistory(response.data);
        setMeta(response.meta);
        hasLoadedOnceRef.current = true;
      } catch (loadError: unknown) {
        if (!load.isCurrent()) return;
        setError(mapHistoryError(loadError));
        if (!soft) {
          setHistory([]);
          setMeta(EMPTY_LIST_META);
        }
      } finally {
        if (load.end()) {
          setIsLoading(false);
          setRefreshing(false);
        }
      }
    },
    [listRequest, page, pageSize, setQuery, statusFilter],
  );

  useEffect(() => {
    void loadPage({ soft: true });
  }, [loadPage, historyRevision]);

  return (
    <Panel
      title="Solicitudes de baja"
      description="Consulta el estado de las solicitudes y accede al movimiento cuando esté completada."
    >
      <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
        <div className="w-full max-w-xs">
          <Select
            label="Estado"
            value={statusFilter}
            onChange={(event) =>
              setFilters({
                status:
                  event.target.value === 'all'
                    ? null
                    : (event.target.value as WriteOffHistoryStatusFilter),
              })
            }
            options={HISTORY_STATUS_OPTIONS}
            data-testid="write-offs-history-status-filter"
          />
        </div>
        <Button type="button" size="sm" variant="secondary" onClick={() => void loadPage()}>
          Actualizar
        </Button>
      </div>

      {error ? (
        <Alert variant="error">
          <AlertTitle>No fue posible cargar el historial</AlertTitle>
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      ) : null}

      {outOfRangeNotice ? (
        <Alert variant="warning" live="polite">
          <AlertTitle>Página fuera de rango</AlertTitle>
          <AlertDescription>{outOfRangeNotice}</AlertDescription>
        </Alert>
      ) : null}

      {isLoading ? (
        <SkeletonBlock className="h-48" />
      ) : history.length === 0 ? (
        <EmptyState
          variant="block"
          title="Sin solicitudes registradas"
          message="Las bajas solicitadas aparecerán aquí con su estado y trazabilidad."
        />
      ) : (
        <Card padding="none" className="overflow-hidden">
          <Table
            caption="Historial de solicitudes de baja"
            className="max-md:hidden"
            busy={refreshing}
            busyLabel="Actualizando historial…"
          >
            <TableHeader>
              <TableRow>
                <TableHead>Referencia</TableHead>
                <TableHead>Bodega</TableHead>
                <TableHead>Motivo</TableHead>
                <TableHead>Estado</TableHead>
                <TableHead>Solicitante</TableHead>
                <TableHead>Solicitada el</TableHead>
                <TableHead>Movimiento</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {history.map((writeOff) => (
                <TableRow key={writeOff.id} data-testid={`write-off-history-row-${writeOff.id}`}>
                  <TableCell>
                    {resolveSubjectLabel(writeOff)}
                    <WriteOffIncidentLine writeOff={writeOff} />
                    <WriteOffRespondersLine responders={writeOff.responders} />
                  </TableCell>
                  <TableCell>{resolveLocationLabel(writeOff)}</TableCell>
                  <TableCell>{getWriteOffReasonLabel(writeOff.reason)}</TableCell>
                  <TableCell>{getWriteOffStatusLabel(writeOff.status)}</TableCell>
                  <TableCell>
                    {resolveUserLabel(userLabelById, writeOff.requestedByUserId)}
                  </TableCell>
                  <TableCell>{formatInventoryDateTime(writeOff.createdAt)}</TableCell>
                  <TableCell>
                    {writeOff.status === WriteOffStatus.COMPLETED && writeOff.stockMovementId ? (
                      <Button
                        type="button"
                        size="sm"
                        variant="secondary"
                        onClick={() => onOpenMovement(writeOff.stockMovementId!)}
                      >
                        {writeOff.movementNumber
                          ? `Ver ${writeOff.movementNumber}`
                          : 'Ver en kardex'}
                      </Button>
                    ) : writeOff.status === WriteOffStatus.REJECTED && writeOff.rejectionNotes ? (
                      <span className="text-iwana-neutral-800 dark:text-iwana-neutral-300">
                        {writeOff.rejectionNotes}
                      </span>
                    ) : (
                      '—'
                    )}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
          <DataList label="Historial de solicitudes de baja">
            {history.map((writeOff) => (
              <DataListItem
                key={writeOff.id}
                title={wrapped(resolveSubjectLabel(writeOff))}
                subtitle={wrapped(resolveLocationLabel(writeOff))}
                meta={
                  <div>
                    <span>{getWriteOffStatusLabel(writeOff.status)}</span>
                    <WriteOffIncidentLine writeOff={writeOff} />
                    <WriteOffRespondersLine responders={writeOff.responders} />
                  </div>
                }
                actions={
                  writeOff.status === WriteOffStatus.COMPLETED && writeOff.stockMovementId ? (
                    <Button
                      type="button"
                      size="sm"
                      variant="secondary"
                      onClick={() => onOpenMovement(writeOff.stockMovementId!)}
                    >
                      {writeOff.movementNumber ? `Ver ${writeOff.movementNumber}` : 'Ver en kardex'}
                    </Button>
                  ) : undefined
                }
                fields={[
                  { label: 'Motivo', value: getWriteOffReasonLabel(writeOff.reason) },
                  {
                    label: 'Solicitante',
                    value: resolveUserLabel(userLabelById, writeOff.requestedByUserId),
                  },
                  { label: 'Solicitada el', value: formatInventoryDateTime(writeOff.createdAt) },
                  ...(writeOff.status === WriteOffStatus.REJECTED && writeOff.rejectionNotes
                    ? [{ label: 'Motivo del rechazo', value: writeOff.rejectionNotes }]
                    : []),
                ]}
              />
            ))}
          </DataList>
          <OperationsLoadMore
            hasMore={meta.hasMore}
            onLoadMore={() => setPage(page + 1)}
            loading={refreshing}
            resourceLabel="bajas"
            shown={history.length}
            total={meta.total}
          />
        </Card>
      )}
    </Panel>
  );
}

function WriteOffHistorySection(props: WriteOffHistorySectionProps) {
  return (
    <Suspense fallback={<SkeletonBlock className="h-48" />}>
      <WriteOffHistorySectionInner {...props} />
    </Suspense>
  );
}

export function WriteOffsPanel({
  pending,
  pendingTotal = pending.length,
  pendingHasMore = false,
  onLoadMorePending,
  requestForm,
  serialControl,
  onRequestFormChange,
  isSubmittingRequest,
  requestError,
  requestSuccess,
  onSubmitRequest,
  userLabelById,
  currentUserId,
  isLoadingPending,
  pendingError,
  actionError,
  processingWriteOffId,
  canApprove = false,
  canRequest = true,
  onRefreshPending,
  historyRevision = 0,
  onApprove,
  onReject,
  onOpenMovement,
}: WriteOffsPanelProps) {
  const [rejectingId, setRejectingId] = useState<string | null>(null);
  const [rejectionNotes, setRejectionNotes] = useState('');
  const [duplicateToApprove, setDuplicateToApprove] = useState<string | null>(null);

  // Con bodega elegida el equipo está en ella: solo sin bodega hace falta mirar su estado.
  const transitCandidate = requestForm.locationId ? '' : requestForm.serializedAssetId;
  const candidate = useStockQuery(
    () =>
      transitCandidate
        ? inventoryApi.getAsset(transitCandidate, { lifecycleLimit: 1, movementsLimit: 1 })
        : Promise.resolve(null),
    transitCandidate,
  );
  const inTransit =
    serialControl !== 'none' &&
    Boolean(transitCandidate) &&
    candidate.data?.id === transitCandidate &&
    candidate.data.currentStatus === SerializedAssetStatus.IN_TRANSIT;

  useEffect(() => {
    if (inTransit && !IN_TRANSIT_REASONS.includes(requestForm.reason)) {
      onRequestFormChange({ ...requestForm, reason: WriteOffReason.LOST });
    }
  }, [inTransit, onRequestFormChange, requestForm]);

  const writeOffReasonOptions = useMemo(
    () =>
      (Object.keys(WRITE_OFF_REASON_LABELS) as WriteOffReason[]).map((reason) => ({
        value: reason,
        label: getWriteOffReasonLabel(reason),
      })),
    [],
  );

  const pendingCountLabel = useMemo(() => {
    if (pendingTotal === 0) {
      return 'Sin solicitudes en espera';
    }
    return `${pendingTotal} solicitud${pendingTotal === 1 ? '' : 'es'} en espera`;
  }, [pendingTotal]);

  const fixedToOne = serialControl !== 'none' && Boolean(requestForm.serializedAssetId);
  const unitLocation = useMobileUnitLocation(requestForm.locationId, currentUserId);
  const [incidentReady, setIncidentReady] = useState(false);

  function handleStartReject(writeOffId: string) {
    setRejectingId(writeOffId);
    setRejectionNotes('');
  }

  function handleCancelReject() {
    setRejectingId(null);
    setRejectionNotes('');
  }

  function handleConfirmReject(writeOffId: string) {
    onReject(writeOffId, rejectionNotes.trim() || null);
    setRejectingId(null);
    setRejectionNotes('');
  }

  function renderPendingActions(writeOff: InventoryWriteOffRecord) {
    const isSelfRequest = currentUserId === writeOff.requestedByUserId;
    const isProcessing = processingWriteOffId === writeOff.id;
    const isRejecting = rejectingId === writeOff.id;

    return !canApprove ? (
      <span className="text-iwana-neutral-700 dark:text-iwana-neutral-400">—</span>
    ) : isRejecting ? (
      <div className="space-y-2 min-w-[14rem]">
        <Textarea
          aria-label="Motivo del rechazo"
          rows={2}
          placeholder="Motivo del rechazo (opcional)"
          value={rejectionNotes}
          onChange={(event) => setRejectionNotes(event.target.value)}
        />
        {isUnitShortage(writeOff) ? (
          <Alert variant="warning">
            <AlertDescription>
              Si la rechazas, el faltante sigue en las existencias de la unidad. Alguien que no la
              integre ni la apoye debe corregirlo antes del próximo relevo.
            </AlertDescription>
          </Alert>
        ) : null}
        <div className="flex flex-wrap gap-2">
          <Button
            type="button"
            size="sm"
            variant="destructive"
            loading={isProcessing}
            onClick={() => handleConfirmReject(writeOff.id)}
          >
            Confirmar rechazo
          </Button>
          <Button
            type="button"
            size="sm"
            variant="secondary"
            disabled={isProcessing}
            onClick={handleCancelReject}
          >
            Cancelar
          </Button>
        </div>
      </div>
    ) : (
      <div className="flex flex-wrap gap-2">
        <Button
          type="button"
          size="sm"
          loading={isProcessing}
          disabled={isSelfRequest || isProcessing}
          onClick={() =>
            writeOff.possibleDuplicate ? setDuplicateToApprove(writeOff.id) : onApprove(writeOff.id)
          }
        >
          Aprobar
        </Button>
        <Button
          type="button"
          size="sm"
          variant="secondary"
          disabled={isSelfRequest || isProcessing}
          onClick={() => handleStartReject(writeOff.id)}
        >
          Rechazar
        </Button>
        {isSelfRequest && (
          <PortalBlockedActionHint
            label="Por qué no se puede resolver esta solicitud de baja"
            reason="No puedes aprobar ni rechazar una solicitud que creaste tú mismo."
          />
        )}
      </div>
    );
  }

  return (
    <div className="space-y-6" data-testid="write-offs-panel">
      {canRequest ? (
        <Panel
          title="Solicitar baja"
          description="Registra una solicitud de salida definitiva por daño, pérdida u obsolescencia. Un segundo usuario debe aprobarla antes de afectar el inventario."
        >
          <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
            <InventoryItemPicker
              id="write-off-item"
              label="Producto"
              value={requestForm.itemId || null}
              selectedLabel={requestForm.itemLabel ?? null}
              minChars={0}
              debounceMs={0}
              onChange={(itemId, item) => {
                const serializedAssetId = keepUnlessReplaced(
                  requestForm.itemId,
                  itemId,
                  requestForm.serializedAssetId,
                );
                onRequestFormChange({
                  ...requestForm,
                  itemId: itemId ?? '',
                  itemLabel: item?.label ?? null,
                  serializedAssetId,
                });
              }}
            />
            {inTransit ? (
              <p className="self-center text-sm text-iwana-neutral-800 dark:text-iwana-neutral-300">
                Está en tránsito: ya salió de su bodega.
              </p>
            ) : (
              <InventoryLocationPicker
                id="write-off-location"
                label="Ubicación"
                value={requestForm.locationId || null}
                selectedLabel={requestForm.locationLabel ?? null}
                minChars={0}
                debounceMs={0}
                onChange={(locationId, item) => {
                  const serializedAssetId = keepUnlessReplaced(
                    requestForm.locationId,
                    locationId,
                    requestForm.serializedAssetId,
                  );
                  const { occurredOn, occurredTime, side, ...rest } = requestForm;
                  onRequestFormChange({
                    ...rest,
                    locationId: locationId ?? '',
                    locationLabel: item?.label ?? null,
                    serializedAssetId,
                  });
                }}
              />
            )}
            {serialControl === 'none' ? null : (
              <div className="space-y-1">
                <InventoryAssetPicker
                  id="write-off-asset"
                  label={
                    serialControl === 'required'
                      ? 'Equipo con serial'
                      : 'Equipo con serial (opcional)'
                  }
                  value={requestForm.serializedAssetId || null}
                  selectedLabel={requestForm.assetLabel ?? null}
                  // Sin filtro de estado: la API decide cuáles admite cada motivo y lo explica al
                  // solicitar. Sí exige que figuren en la ubicación indicada.
                  statuses={null}
                  itemId={requestForm.itemId}
                  locationId={requestForm.locationId}
                  aria-describedby={
                    serialControl === 'required' ? 'write-off-asset-hint' : undefined
                  }
                  onChange={(assetId, item) => {
                    const { occurredOn, occurredTime, side, ...rest } = requestForm;
                    onRequestFormChange({
                      // Sin ubicación, la fecha era del equipo anterior.
                      ...(requestForm.locationId ? requestForm : rest),
                      serializedAssetId: assetId ?? '',
                      assetLabel: item?.label ?? null,
                    });
                  }}
                />
                {requestForm.locationId ? (
                  <p className="text-xs text-iwana-neutral-700 dark:text-iwana-neutral-400">
                    Para un equipo en tránsito, deja la ubicación vacía.
                  </p>
                ) : null}
                {serialControl === 'required' ? (
                  <p
                    id="write-off-asset-hint"
                    className="text-xs text-iwana-neutral-700 dark:text-iwana-neutral-400"
                  >
                    Elige el equipo. Sin equipo, solo puedes dar de baja unidades que no tienen uno
                    registrado.
                  </p>
                ) : null}
              </div>
            )}
            <Input
              label="Cantidad"
              type="number"
              min="0"
              step="0.01"
              value={fixedToOne ? '1' : requestForm.quantity}
              error={fixedToOne ? undefined : typedNumberError(requestForm.quantity)}
              readOnly={fixedToOne}
              helperText={fixedToOne ? 'Con un equipo elegido es una unidad.' : undefined}
              onChange={(event) =>
                onRequestFormChange({ ...requestForm, quantity: event.target.value })
              }
            />
            <Select
              label="Motivo"
              value={requestForm.reason}
              onChange={(event) =>
                onRequestFormChange({
                  ...requestForm,
                  reason: event.target.value as WriteOffReason,
                })
              }
              options={
                inTransit
                  ? writeOffReasonOptions.filter((option) =>
                      IN_TRANSIT_REASONS.includes(option.value),
                    )
                  : writeOffReasonOptions
              }
            />
            {unitLocation.isUnit ? (
              <WriteOffUnitFields
                key={requestForm.locationId}
                unitId={requestForm.locationId}
                userId={currentUserId}
                value={requestForm}
                onChange={(next) => onRequestFormChange({ ...requestForm, ...next })}
                onReady={setIncidentReady}
              />
            ) : null}
            {inTransit ? (
              <WriteOffTransitFields
                value={requestForm}
                onChange={(next) => onRequestFormChange({ ...requestForm, ...next })}
              />
            ) : null}
            {unitLocation.failed ? (
              <Alert variant="warning" className="md:col-span-2 xl:col-span-3">
                <AlertDescription>
                  No pudimos comprobar si la ubicación es una unidad móvil.
                </AlertDescription>
                <Button type="button" size="sm" variant="secondary" onClick={unitLocation.reload}>
                  Comprobar de nuevo
                </Button>
              </Alert>
            ) : null}
            <Textarea
              label="Notas"
              rows={3}
              helperText="No escribas datos de salud ni de clientes."
              value={requestForm.notes}
              onChange={(event) =>
                onRequestFormChange({ ...requestForm, notes: event.target.value })
              }
              containerClassName="xl:col-span-3"
            />
          </div>

          {requestSuccess ? (
            <Alert variant="success" className="mt-4">
              <AlertTitle>Solicitud enviada</AlertTitle>
              <AlertDescription>{requestSuccess}</AlertDescription>
            </Alert>
          ) : null}

          {requestError ? (
            <Alert variant="error" className="mt-4">
              <AlertTitle>No fue posible registrar la solicitud</AlertTitle>
              <AlertDescription>{requestError}</AlertDescription>
            </Alert>
          ) : null}

          <div className="mt-4 flex justify-end">
            <Button
              type="button"
              loading={isSubmittingRequest}
              disabled={
                (!requestForm.locationId && !inTransit) ||
                (!requestForm.itemId && !requestForm.serializedAssetId) ||
                unitLocation.loading ||
                (unitLocation.isUnit && !incidentReady) ||
                (!fixedToOne && Boolean(typedNumberError(requestForm.quantity)))
              }
              onClick={onSubmitRequest}
            >
              Solicitar baja
            </Button>
          </div>
        </Panel>
      ) : null}

      <Panel title="Pendientes de aprobación" description={pendingCountLabel}>
        <div className="mb-4 flex justify-end">
          <Button type="button" size="sm" variant="secondary" onClick={onRefreshPending}>
            Actualizar
          </Button>
        </div>

        {actionError ? (
          <Alert variant="error">
            <AlertTitle>No se pudo procesar la solicitud</AlertTitle>
            <AlertDescription>{actionError}</AlertDescription>
          </Alert>
        ) : null}

        {pendingError ? (
          <Alert variant="error">
            <AlertTitle>No fue posible cargar pendientes</AlertTitle>
            <AlertDescription>{pendingError}</AlertDescription>
          </Alert>
        ) : null}

        {isLoadingPending && pending.length === 0 ? (
          <SkeletonBlock className="h-48" />
        ) : pending.length === 0 ? (
          <EmptyState
            variant="block"
            title="Sin bajas pendientes"
            message="Las solicitudes en espera de un segundo usuario aparecerán aquí."
          />
        ) : (
          <Card padding="none" className="overflow-hidden">
            <Table caption="Solicitudes de baja pendientes de aprobación" className="max-md:hidden">
              <TableHeader>
                <TableRow>
                  <TableHead>Referencia</TableHead>
                  <TableHead>Bodega</TableHead>
                  <TableHead>Cantidad</TableHead>
                  <TableHead>Motivo</TableHead>
                  <TableHead>Solicitante</TableHead>
                  <TableHead>Solicitada el</TableHead>
                  <TableHead>Acciones</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {pending.map((writeOff) => {
                  return (
                    <TableRow
                      key={writeOff.id}
                      data-testid={`write-off-pending-row-${writeOff.id}`}
                    >
                      <TableCell>
                        {resolveSubjectLabel(writeOff)}
                        <WriteOffIncidentLine writeOff={writeOff} />
                        <WriteOffRespondersLine responders={writeOff.responders} />
                        <DuplicateWarning writeOff={writeOff} />
                      </TableCell>
                      <TableCell>{resolveLocationLabel(writeOff)}</TableCell>
                      <TableCell>{formatInventoryQuantity(writeOff.quantity)}</TableCell>
                      <TableCell>{getWriteOffReasonLabel(writeOff.reason)}</TableCell>
                      <TableCell>
                        {resolveUserLabel(userLabelById, writeOff.requestedByUserId)}
                      </TableCell>
                      <TableCell>{formatInventoryDateTime(writeOff.createdAt)}</TableCell>
                      <TableCell>{renderPendingActions(writeOff)}</TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
            <DataList label="Solicitudes de baja pendientes de aprobación">
              {pending.map((writeOff) => (
                <DataListItem
                  key={writeOff.id}
                  title={wrapped(resolveSubjectLabel(writeOff))}
                  subtitle={wrapped(resolveLocationLabel(writeOff))}
                  meta={
                    <div className="w-full space-y-2">
                      <WriteOffIncidentLine writeOff={writeOff} />
                      <WriteOffRespondersLine responders={writeOff.responders} />
                      <DuplicateWarning writeOff={writeOff} />
                      {renderPendingActions(writeOff)}
                    </div>
                  }
                  fields={[
                    {
                      label: 'Cantidad',
                      value: formatInventoryQuantity(writeOff.quantity),
                      numeric: true,
                    },
                    { label: 'Motivo', value: getWriteOffReasonLabel(writeOff.reason) },
                    {
                      label: 'Solicitante',
                      value: resolveUserLabel(userLabelById, writeOff.requestedByUserId),
                    },
                    { label: 'Solicitada el', value: formatInventoryDateTime(writeOff.createdAt) },
                  ]}
                />
              ))}
            </DataList>
            {onLoadMorePending ? (
              <OperationsLoadMore
                hasMore={pendingHasMore}
                onLoadMore={onLoadMorePending}
                loading={isLoadingPending}
                resourceLabel="bajas pendientes"
                shown={pending.length}
                total={pendingTotal}
              />
            ) : null}
          </Card>
        )}
      </Panel>

      <ConfirmDialog
        open={duplicateToApprove !== null}
        onOpenChange={(open) => {
          if (!open) setDuplicateToApprove(null);
        }}
        title="¿Aprobar esta baja?"
        description={DUPLICATE_WARNING}
        confirmLabel="Aprobar"
        onConfirm={() => {
          if (duplicateToApprove) onApprove(duplicateToApprove);
          setDuplicateToApprove(null);
        }}
      />

      <WriteOffHistorySection
        userLabelById={userLabelById}
        historyRevision={historyRevision}
        onOpenMovement={onOpenMovement}
      />
    </div>
  );
}
