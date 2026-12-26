'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Alert,
  AlertDescription,
  AlertTitle,
  Badge,
  Button,
  Card,
  CardContent,
  DescriptionItem,
  DescriptionList,
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  EmptyState,
  InfoHint,
  Input,
  Select,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@iwana/ui';
import { StockIssueStatus } from '@iwana/shared';
import type {
  DispatchStockIssueDto,
  InventoryItemRecord,
  SerializedAssetRecord,
  StockIssueDetailRecord,
  StockLocationRecord,
} from '@/lib/api-client';
import {
  formatInventoryDateTime,
  formatInventoryQuantity,
  getStockBalanceConditionLabel,
  getStockIssueHandoffMethodLabel,
  getStockIssueStatusBadgeVariant,
  getStockIssueStatusLabel,
  getStockIssueTypeBadgeVariant,
  getStockIssueTypeLabel,
  STOCK_ISSUE_HANDOFF_METHOD_OPTIONS,
} from './inventory-labels';
import { usePortalConfirmation } from '@/components/shared/use-portal-confirmation';
import { formatSerializedAssetLabel } from './stock-issue-line-utils';

const CANCELLABLE_STATUSES = new Set<StockIssueStatus>([
  StockIssueStatus.REQUESTED,
  StockIssueStatus.APPROVED,
  StockIssueStatus.PICKING,
  StockIssueStatus.READY_TO_DISPATCH,
]);

const DISPATCHABLE_STATUSES = CANCELLABLE_STATUSES;

const HANDOFF_METHOD_SELECT_OPTIONS = STOCK_ISSUE_HANDOFF_METHOD_OPTIONS.map((option) => ({
  value: option.value,
  label: option.label,
}));

export interface StockIssueDetailDrawerProps {
  open: boolean;
  issue: StockIssueDetailRecord | null;
  itemsById: Map<string, InventoryItemRecord>;
  assetsById?: Map<string, SerializedAssetRecord>;
  locationsById: Map<string, StockLocationRecord>;
  onClose: () => void;
  onEdit?: (issue: StockIssueDetailRecord) => void;
  onCancel?: (issueId: string) => Promise<void>;
  /** Sin él no se ofrece despachar. */
  onDispatch?: (id: string, dto: DispatchStockIssueDto) => Promise<void>;
}

export function StockIssueDetailDrawer({
  open,
  issue,
  itemsById,
  assetsById = new Map(),
  locationsById,
  onClose,
  onEdit,
  onCancel,
  onDispatch,
}: StockIssueDetailDrawerProps) {
  const { confirm, confirmation } = usePortalConfirmation();
  const detailTitleRef = useRef<HTMLHeadingElement>(null);
  const errorRef = useRef<HTMLDivElement>(null);
  const [handoffMethod, setHandoffMethod] = useState('ACTA');
  const [handoffNotes, setHandoffNotes] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [dispatchSuccess, setDispatchSuccess] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isCancelling, setIsCancelling] = useState(false);

  const canDispatch = Boolean(issue && DISPATCHABLE_STATUSES.has(issue.status) && onDispatch);
  const canEdit = Boolean(issue && issue.status === StockIssueStatus.REQUESTED && onEdit);
  const canCancel = Boolean(issue && CANCELLABLE_STATUSES.has(issue.status) && onCancel);
  const isBusy = isSubmitting || isCancelling;

  useEffect(() => {
    setHandoffMethod('ACTA');
    setHandoffNotes('');
    setError(null);
    setDispatchSuccess(false);
    setIsSubmitting(false);
    setIsCancelling(false);
  }, [issue?.id]);

  // El aviso está arriba y los botones abajo: sin traerlo, un rechazo pasa inadvertido.
  useEffect(() => {
    if (error) errorRef.current?.focus();
  }, [error]);

  const header = useMemo(() => {
    if (!issue) return null;
    const source = locationsById.get(issue.sourceLocationId);
    const dest = issue.destinationLocationId
      ? locationsById.get(issue.destinationLocationId)
      : null;
    const sourceCode = issue.sourceLocationCode?.trim() || source?.code?.trim() || '';
    const sourceName = issue.sourceLocationName?.trim() || source?.name?.trim() || '';
    const sourceLabel =
      sourceCode && sourceName
        ? `${sourceCode} · ${sourceName}`
        : sourceCode || sourceName || 'Ubicación no disponible';
    const destCode = issue.destinationLocationCode?.trim() || dest?.code?.trim() || '';
    const destName = issue.destinationLocationName?.trim() || dest?.name?.trim() || '';
    const destinationLabel =
      destCode && destName
        ? `${destCode} · ${destName}`
        : destCode || destName || (issue.destinationRefId ?? 'Sin destino');
    return {
      sourceLabel,
      sourceReference: !sourceCode && !sourceName ? issue.sourceLocationId : undefined,
      destinationLabel,
      movementLabel: issue.stockMovementId ? 'Registrado' : 'Pendiente de despacho',
      handoffLabel: issue.handoffMethod
        ? getStockIssueHandoffMethodLabel(issue.handoffMethod)
        : null,
    };
  }, [issue, locationsById]);

  async function cancelIssue() {
    if (!issue || !onCancel) return;
    const confirmed = await confirm({
      title: 'Cancelar salida',
      description: 'La salida de inventario quedará cancelada.',
      confirmLabel: 'Cancelar salida',
      cancelLabel: 'Volver',
    });
    if (!confirmed) {
      return;
    }

    setError(null);
    setDispatchSuccess(false);
    setIsCancelling(true);
    try {
      await onCancel(issue.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No fue posible cancelar la salida.');
    } finally {
      setIsCancelling(false);
    }
  }

  async function dispatch() {
    if (!issue) return;
    setError(null);
    setDispatchSuccess(false);
    setIsSubmitting(true);
    try {
      await onDispatch?.(issue.id, {
        handoffMethod: handoffMethod.trim(),
        handoffNotes: handoffNotes.trim() || null,
        handoffAttachments: [],
      });
      setDispatchSuccess(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No fue posible despachar la salida.');
    } finally {
      setIsSubmitting(false);
    }
  }

  function formatLineTrackingLabel(line: StockIssueDetailRecord['lines'][number]): string {
    const group = Array.isArray(line.serializedAssets) ? line.serializedAssets : [];
    if (group.length > 0) {
      const labels = group.map((entry) => {
        const serial = entry.serialNumber?.trim();
        if (serial) {
          return serial;
        }
        const asset = assetsById.get(entry.id);
        if (asset) {
          return formatSerializedAssetLabel(asset);
        }
        return entry.id.slice(0, 8).toUpperCase();
      });
      const unique = [...new Set(labels.filter((label) => label.length > 0))];
      if (unique.length > 0) {
        return unique.join(', ');
      }
    }
    if (line.serializedAssetId) {
      const asset = assetsById.get(line.serializedAssetId);
      return asset
        ? formatSerializedAssetLabel(asset)
        : line.serializedAssetId.slice(0, 8).toUpperCase();
    }
    if (line.lotId) {
      return line.lotNumber?.trim()
        ? `Lote ${line.lotNumber.trim()}`
        : `Lote ${line.lotId.slice(0, 8).toUpperCase()}`;
    }
    return '—';
  }

  function renderActions(showDispatchPrimary: boolean) {
    return (
      <>
        {canCancel ? (
          <Button
            type="button"
            variant="ghost"
            loading={isCancelling}
            disabled={isBusy}
            onClick={() => void cancelIssue()}
          >
            Cancelar salida
          </Button>
        ) : null}
        {canEdit ? (
          <Button
            type="button"
            variant="secondary"
            disabled={isBusy}
            onClick={() => onEdit?.(issue!)}
          >
            Editar
          </Button>
        ) : null}
        <Button type="button" variant="secondary" onClick={onClose} disabled={isBusy}>
          Cerrar
        </Button>
        {showDispatchPrimary ? (
          <Button
            type="button"
            loading={isSubmitting}
            disabled={!handoffMethod.trim() || isBusy}
            onClick={() => void dispatch()}
          >
            Confirmar despacho
          </Button>
        ) : null}
      </>
    );
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(nextOpen) => {
        if (!nextOpen) {
          setError(null);
          setDispatchSuccess(false);
          onClose();
        }
      }}
    >
      <DialogContent initialFocusRef={detailTitleRef} size="lg" busy={isBusy}>
        <DialogHeader>
          <p className="portal-eyebrow">Salidas</p>
          <DialogTitle ref={detailTitleRef} tabIndex={-1} className="mt-1">
            Detalle de salida
          </DialogTitle>
          <DialogDescription>
            {issue
              ? 'Consulta el estado, las líneas y confirma el despacho cuando corresponda.'
              : 'Selecciona una salida para ver el detalle.'}
          </DialogDescription>
        </DialogHeader>

        <DialogBody className="space-y-5">
          {error ? (
            <div ref={errorRef} tabIndex={-1} className="focus:outline-none">
              <Alert variant="error">
                <AlertTitle>No fue posible completar la acción</AlertTitle>
                <AlertDescription>{error}</AlertDescription>
              </Alert>
            </div>
          ) : null}

          {dispatchSuccess ? (
            <Alert variant="success">
              <AlertTitle>Despacho confirmado</AlertTitle>
              <AlertDescription>
                El movimiento quedó registrado. Puedes cerrar este panel o revisar el historial.
              </AlertDescription>
            </Alert>
          ) : null}

          {issue && header ? (
            <>
              <div className="flex flex-wrap items-center gap-2">
                <Badge variant={getStockIssueTypeBadgeVariant(issue.type)}>
                  {getStockIssueTypeLabel(issue.type)}
                </Badge>
                <Badge variant={getStockIssueStatusBadgeVariant(issue.status)}>
                  {getStockIssueStatusLabel(issue.status)}
                </Badge>
                <span className="font-mono text-xs text-iwana-neutral-700 dark:text-iwana-neutral-400">
                  {issue.id.slice(0, 8).toUpperCase()}
                </span>
              </div>

              <Card variant="soft" density="compact" className="@container">
                <CardContent>
                  <DescriptionList>
                    <DescriptionItem label="Origen">
                      <span className="inline-flex min-w-0 items-center gap-1">
                        <span className="min-w-0 [overflow-wrap:anywhere]">
                          {header.sourceLabel}
                        </span>
                        <InfoHint label="Consultar origen de la salida">
                          <p className="font-semibold">Origen</p>
                          <p>{header.sourceLabel}</p>
                          {header.sourceReference && <p>Código {header.sourceReference}</p>}
                        </InfoHint>
                      </span>
                    </DescriptionItem>
                    <DescriptionItem label="Destino">{header.destinationLabel}</DescriptionItem>
                    <DescriptionItem label="Creada">
                      {formatInventoryDateTime(issue.createdAt)}
                    </DescriptionItem>
                    <DescriptionItem label="Movimiento">{header.movementLabel}</DescriptionItem>
                    {issue.costCenter ? (
                      <DescriptionItem label="Centro de costo">{issue.costCenter}</DescriptionItem>
                    ) : null}
                    {issue.reason ? (
                      <DescriptionItem label="Motivo" wide>
                        {issue.reason}
                      </DescriptionItem>
                    ) : null}
                    {header.handoffLabel ? (
                      <DescriptionItem label="Método de entrega" wide>
                        {header.handoffLabel}
                      </DescriptionItem>
                    ) : null}
                  </DescriptionList>
                </CardContent>
              </Card>

              <section aria-labelledby="stock-issue-lines-heading" className="space-y-3">
                <div>
                  <h3
                    id="stock-issue-lines-heading"
                    className="text-base font-semibold text-iwana-primary dark:text-white/90"
                  >
                    Líneas de salida
                  </h3>
                  <p className="mt-1 text-sm text-iwana-neutral-700 dark:text-iwana-neutral-400">
                    Cantidades solicitadas y despachadas por producto.
                  </p>
                </div>
                {issue.lines.length === 0 ? (
                  <EmptyState
                    variant="block"
                    title="Sin líneas en esta salida"
                    message="Edita la salida para agregar productos antes de despachar."
                  />
                ) : (
                  <Table caption="Líneas de la salida" density="compact">
                    <TableHeader>
                      <TableRow>
                        <TableHead>Producto</TableHead>
                        <TableHead>Condición</TableHead>
                        <TableHead>Lote / serial</TableHead>
                        <TableHead align="right">Solicitado</TableHead>
                        <TableHead align="right">Despachado</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {issue.lines.map((line) => {
                        const item = itemsById.get(line.itemId);
                        const resolvedName = line.itemName?.trim() || item?.name?.trim() || '';
                        const resolvedSku = line.itemSku?.trim() || item?.sku?.trim() || '';
                        const resolvedBrandModel = [
                          line.itemBrand?.trim() || item?.brand?.trim() || '',
                          line.itemModel?.trim() || item?.model?.trim() || '',
                        ]
                          .filter((part) => part.length > 0)
                          .join(' · ');
                        return (
                          <TableRow key={line.id}>
                            <TableCell>
                              <div className="flex min-w-0 items-center gap-1">
                                <div className="min-w-0 max-w-48">
                                  <span className="block truncate font-medium">
                                    {resolvedName || 'Producto no disponible'}
                                  </span>
                                  {resolvedBrandModel && (
                                    <span className="block truncate text-xs text-iwana-neutral-700 dark:text-iwana-neutral-400">
                                      {resolvedBrandModel}
                                    </span>
                                  )}
                                  {resolvedSku && (
                                    <span className="sr-only">Código {resolvedSku}</span>
                                  )}
                                </div>
                                {(resolvedName || resolvedBrandModel || resolvedSku) && (
                                  <InfoHint
                                    label={`Consultar producto ${resolvedName || resolvedSku || resolvedBrandModel}`}
                                  >
                                    <p className="font-semibold">
                                      {resolvedName || 'Producto no disponible'}
                                    </p>
                                    {resolvedBrandModel && <p>{resolvedBrandModel}</p>}
                                    {resolvedSku && <p>Código {resolvedSku}</p>}
                                  </InfoHint>
                                )}
                              </div>
                            </TableCell>
                            <TableCell>{getStockBalanceConditionLabel(line.condition)}</TableCell>
                            <TableCell>{formatLineTrackingLabel(line)}</TableCell>
                            <TableCell numeric>
                              {formatInventoryQuantity(line.requestedQty)}
                            </TableCell>
                            <TableCell numeric>
                              {line.dispatchedQty
                                ? formatInventoryQuantity(line.dispatchedQty)
                                : '—'}
                            </TableCell>
                          </TableRow>
                        );
                      })}
                    </TableBody>
                  </Table>
                )}
              </section>

              {canDispatch && !dispatchSuccess ? (
                <Card
                  variant="soft"
                  density="compact"
                  role="group"
                  aria-labelledby="stock-issue-dispatch-heading"
                >
                  <CardContent className="space-y-4">
                    <div>
                      <h3
                        id="stock-issue-dispatch-heading"
                        className="text-base font-semibold text-iwana-primary dark:text-white/90"
                      >
                        Confirmar despacho
                      </h3>
                      <p className="mt-1 text-sm text-iwana-neutral-700 dark:text-iwana-neutral-400">
                        Indica cómo se entregó el material y registra la salida.
                      </p>
                    </div>
                    <div className="grid gap-4 md:grid-cols-2">
                      <Select
                        id="issue-handoff-method"
                        label="Método de entrega"
                        value={handoffMethod}
                        onChange={(event) => setHandoffMethod(event.target.value)}
                        options={HANDOFF_METHOD_SELECT_OPTIONS}
                      />
                      <Input
                        label="Notas (opcional)"
                        value={handoffNotes}
                        onChange={(event) => setHandoffNotes(event.target.value)}
                      />
                    </div>
                  </CardContent>
                </Card>
              ) : null}
            </>
          ) : (
            <EmptyState
              variant="block"
              title="No hay salida seleccionada"
              message="Abre una salida desde el listado para ver su detalle."
            />
          )}
        </DialogBody>

        {issue && header ? (
          <DialogFooter>{renderActions(Boolean(canDispatch && !dispatchSuccess))}</DialogFooter>
        ) : null}
      </DialogContent>
      {confirmation}
    </Dialog>
  );
}
