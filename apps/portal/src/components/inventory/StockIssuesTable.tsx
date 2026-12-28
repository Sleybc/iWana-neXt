'use client';

import type { ReactNode } from 'react';
import {
  Badge,
  Button,
  DataList,
  DataListItem,
  EmptyState,
  InfoHint,
  SkeletonBlock,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@iwana/ui';
import { StockIssueStatus } from '@iwana/shared';
import type { StockIssueRecord, StockLocationRecord } from '@/lib/api-client';
import {
  formatInventoryDateTime,
  getStockIssueStatusBadgeVariant,
  getStockIssueStatusLabel,
  getStockIssueTypeBadgeVariant,
  getStockIssueTypeLabel,
  getStockLocationTypeLabel,
} from './inventory-labels';

const DISPATCHABLE_STATUSES = new Set<StockIssueStatus>([
  StockIssueStatus.REQUESTED,
  StockIssueStatus.APPROVED,
  StockIssueStatus.PICKING,
  StockIssueStatus.READY_TO_DISPATCH,
]);

interface StockIssuesTableProps {
  /** Nombre de la lista: el recurso y, si filtra una tarjeta, su grupo. */
  caption?: string;
  /** La lista vacía es la de una tarjeta, sin otros filtros. */
  emptyGroup?: boolean;
  issues: StockIssueRecord[];
  locationMap: Map<string, StockLocationRecord>;
  isLoading?: boolean;
  isRefreshing?: boolean;
  hasActiveFilters?: boolean;
  issuesIsEmpty?: boolean;
  onOpenDetail: (issueId: string) => void;
  emptyAction?: ReactNode;
  onClearFilters?: () => void;
}

export function StockIssuesTable({
  caption = 'Salidas',
  emptyGroup = false,
  issues,
  locationMap,
  isLoading = false,
  isRefreshing = false,
  hasActiveFilters = false,
  issuesIsEmpty = false,
  onOpenDetail,
  emptyAction,
  onClearFilters,
}: StockIssuesTableProps) {
  if (isLoading) {
    return (
      <div className="space-y-2" aria-busy="true">
        {Array.from({ length: 5 }).map((_, index) => (
          <SkeletonBlock key={index} className="h-12 rounded-xl" />
        ))}
      </div>
    );
  }

  if (issues.length === 0) {
    const emptyTitle = issuesIsEmpty
      ? 'Sin salidas registradas'
      : emptyGroup
        ? 'No hay salidas en este grupo'
        : hasActiveFilters
          ? 'Sin resultados'
          : 'Sin salidas registradas';

    const emptyDescription = issuesIsEmpty
      ? 'Crea una salida para empezar a despachar material desde bodega principal.'
      : hasActiveFilters
        ? 'Ajusta los filtros para encontrar otra salida.'
        : 'Crea una salida para empezar a despachar material desde bodega principal.';

    const filteredEmptyAction =
      hasActiveFilters && onClearFilters ? (
        <Button type="button" variant="secondary" onClick={onClearFilters}>
          Limpiar filtros
        </Button>
      ) : (
        emptyAction
      );

    return (
      <EmptyState
        variant="block"
        title={emptyTitle}
        message={emptyDescription}
        action={filteredEmptyAction}
      />
    );
  }

  function deriveIssue(issue: StockIssueRecord) {
    const source = locationMap.get(issue.sourceLocationId);
    const destination = issue.destinationLocationId
      ? locationMap.get(issue.destinationLocationId)
      : null;
    const sourceCode = issue.sourceLocationCode?.trim() || source?.code?.trim() || '';
    const sourceName = issue.sourceLocationName?.trim() || source?.name?.trim() || '';
    const sourceLabel =
      sourceCode && sourceName
        ? `${sourceCode} · ${sourceName}`
        : sourceCode || sourceName || 'Ubicación no disponible';
    const sourceHint = (
      <div className="flex min-w-0 items-center gap-1">
        <span className="max-w-40 truncate">{sourceLabel}</span>
        <InfoHint label={`Consultar origen de salida ${issue.id.slice(0, 8).toUpperCase()}`}>
          <p className="font-semibold">Origen</p>
          <p>
            {sourceCode || sourceName
              ? sourceLabel
              : `Ubicación no disponible · Código ${issue.sourceLocationId}`}
          </p>
        </InfoHint>
      </div>
    );
    const destCode = issue.destinationLocationCode?.trim() || destination?.code?.trim() || '';
    const destName = issue.destinationLocationName?.trim() || destination?.name?.trim() || '';
    const destinationLabel =
      destCode && destName
        ? `${destCode} · ${destName}`
        : destCode || destName || (issue.destinationRefId ?? '—');
    const ref = issue.commercialRefId ?? issue.originRefId ?? issue.costCenter ?? '—';
    const canDispatch = DISPATCHABLE_STATUSES.has(issue.status);
    const linesCount = (issue as StockIssueRecord & { linesCount?: number }).linesCount;
    return {
      destination,
      sourceHint,
      destinationLabel,
      ref,
      canDispatch,
      linesCount,
    };
  }

  return (
    <>
      <Table caption={caption} className="max-md:hidden" busy={isRefreshing} wide>
        <TableHeader>
          <TableRow>
            <TableHead>Número</TableHead>
            <TableHead>Tipo</TableHead>
            <TableHead>Estado</TableHead>
            <TableHead className="hidden lg:table-cell">Origen</TableHead>
            <TableHead>Destino</TableHead>
            <TableHead className="hidden md:table-cell">Líneas</TableHead>
            <TableHead className="hidden xl:table-cell">Referencia</TableHead>
            <TableHead className="hidden md:table-cell">Fecha</TableHead>
            <TableHead align="right">Acción</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {issues.map((issue) => {
            const { destination, sourceHint, destinationLabel, ref, canDispatch, linesCount } =
              deriveIssue(issue);

            return (
              <TableRow key={issue.id} onActivate={() => onOpenDetail(issue.id)}>
                <TableCell>
                  <Button type="button" variant="link" onClick={() => onOpenDetail(issue.id)}>
                    <span className="font-mono text-xs font-semibold">
                      {issue.id.slice(0, 8).toUpperCase()}
                    </span>
                  </Button>
                  <div className="text-xs lg:hidden">{sourceHint}</div>
                </TableCell>
                <TableCell>
                  <Badge variant={getStockIssueTypeBadgeVariant(issue.type)}>
                    {getStockIssueTypeLabel(issue.type)}
                  </Badge>
                </TableCell>
                <TableCell>
                  <Badge variant={getStockIssueStatusBadgeVariant(issue.status)}>
                    {getStockIssueStatusLabel(issue.status)}
                  </Badge>
                </TableCell>
                <TableCell className="hidden lg:table-cell">{sourceHint}</TableCell>
                <TableCell>
                  <span className="block">{destinationLabel}</span>
                  {destination ? (
                    <span className="mt-1 block text-xs text-iwana-neutral-700 dark:text-iwana-neutral-400">
                      {getStockLocationTypeLabel(destination.type)}
                    </span>
                  ) : null}
                </TableCell>
                <TableCell className="hidden md:table-cell">
                  {typeof linesCount === 'number' ? linesCount : '—'}
                </TableCell>
                <TableCell className="hidden xl:table-cell">{ref}</TableCell>
                <TableCell className="hidden md:table-cell">
                  {formatInventoryDateTime(issue.createdAt)}
                </TableCell>
                <TableCell>
                  <div className="flex justify-end">
                    <Button
                      type="button"
                      size="sm"
                      variant={canDispatch ? 'primary' : 'secondary'}
                      onClick={() => onOpenDetail(issue.id)}
                    >
                      {canDispatch ? 'Despachar' : 'Ver detalle'}
                    </Button>
                  </div>
                </TableCell>
              </TableRow>
            );
          })}
        </TableBody>
      </Table>

      <DataList label={caption}>
        {issues.map((issue) => {
          const { destination, sourceHint, destinationLabel, ref, canDispatch, linesCount } =
            deriveIssue(issue);
          return (
            <DataListItem
              key={issue.id}
              onActivate={() => onOpenDetail(issue.id)}
              title={
                <Button type="button" variant="link" onClick={() => onOpenDetail(issue.id)}>
                  <span className="font-mono text-xs font-semibold">
                    {issue.id.slice(0, 8).toUpperCase()}
                  </span>
                </Button>
              }
              subtitle={destinationLabel}
              actions={
                <Button
                  type="button"
                  size="sm"
                  variant={canDispatch ? 'primary' : 'secondary'}
                  onClick={() => onOpenDetail(issue.id)}
                >
                  {canDispatch ? 'Despachar' : 'Ver detalle'}
                </Button>
              }
              meta={
                <>
                  <Badge variant={getStockIssueStatusBadgeVariant(issue.status)}>
                    {getStockIssueStatusLabel(issue.status)}
                  </Badge>
                  <Badge variant={getStockIssueTypeBadgeVariant(issue.type)}>
                    {getStockIssueTypeLabel(issue.type)}
                  </Badge>
                </>
              }
              fields={[
                {
                  label: 'Líneas',
                  value: typeof linesCount === 'number' ? linesCount : '—',
                  numeric: true,
                },
                { label: 'Origen', value: sourceHint },
                { label: 'Fecha', value: formatInventoryDateTime(issue.createdAt) },
                { label: 'Referencia', value: ref },
                ...(destination
                  ? [
                      {
                        label: 'Tipo de destino',
                        value: getStockLocationTypeLabel(destination.type),
                      },
                    ]
                  : []),
              ]}
            />
          );
        })}
      </DataList>
    </>
  );
}
