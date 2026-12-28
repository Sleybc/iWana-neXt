'use client';

import {
  Alert,
  AlertDescription,
  AlertTitle,
  Badge,
  Button,
  DataList,
  DataListItem,
  EmptyState,
  SkeletonBlock,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@iwana/ui';
import { PurchaseRequestPriority } from '@iwana/shared';
import type { PurchaseRequestRecord } from '@/lib/api-client';
import {
  formatInventoryDateOnly,
  getPurchaseRequestDisplayStatus,
  getPurchaseRequestPriorityBadgeVariant,
  getPurchaseRequestPriorityLabel,
  getPurchaseRequestTypeLabel,
} from './inventory-labels';
import { isPurchaseRequestOverdue } from './purchase-filters';

interface PurchaseRequestsTableProps {
  /** Nombre de la lista: el recurso y, si filtra una tarjeta o un aviso, su grupo. */
  caption?: string;
  /** La lista vacía es la de una tarjeta o un aviso, sin otros filtros. */
  emptyGroup?: boolean;
  requests: PurchaseRequestRecord[];
  /** true cuando hay filtros servidor activos (empty copy distinto). */
  hasActiveFilters?: boolean;
  selectedRequestId?: string | null;
  isLoading?: boolean;
  error?: string | null;
  onSelectRequest: (requestId: string) => void;
  onCreateRequest?: () => void;
}

/** Fecha requerida: una solicitud vencida se marca por token de error y con su insignia «Vencida». */
function NeededByDate({ request }: { request: PurchaseRequestRecord }) {
  const text = formatInventoryDateOnly(request.neededByDate);
  return isPurchaseRequestOverdue(request) ? (
    <span className="font-medium text-error-700 dark:text-error-400">{text}</span>
  ) : (
    <>{text}</>
  );
}

function RequestAlerts({ request }: { request: PurchaseRequestRecord }) {
  const isUrgent = request.priority === PurchaseRequestPriority.URGENT;
  const isOverdue = isPurchaseRequestOverdue(request);
  const hasException = Boolean(request.exceptionReason?.trim());
  return (
    <div className="flex flex-wrap gap-1">
      {isUrgent ? <Badge variant="error">Urgente</Badge> : null}
      {isOverdue ? <Badge variant="warning">Vencida</Badge> : null}
      {hasException ? <Badge variant="info">Excepción</Badge> : null}
    </div>
  );
}

export function PurchaseRequestsTable({
  caption = 'Solicitudes',
  emptyGroup = false,
  requests,
  hasActiveFilters = false,
  selectedRequestId = null,
  isLoading = false,
  error = null,
  onSelectRequest,
  onCreateRequest,
}: PurchaseRequestsTableProps) {
  if (isLoading) {
    return (
      <div className="space-y-2" aria-busy="true">
        {Array.from({ length: 5 }).map((_, index) => (
          <SkeletonBlock key={index} className="h-12 rounded-xl" />
        ))}
      </div>
    );
  }

  if (error) {
    return (
      <Alert variant="error">
        <AlertTitle>No fue posible cargar solicitudes</AlertTitle>
        <AlertDescription>{error}</AlertDescription>
      </Alert>
    );
  }

  if (requests.length === 0) {
    return (
      <EmptyState
        variant="block"
        title={
          emptyGroup
            ? 'No hay solicitudes en este grupo'
            : hasActiveFilters
              ? 'No hay solicitudes con estos filtros'
              : 'No hay solicitudes de compra'
        }
        message={
          hasActiveFilters
            ? 'Ajusta los filtros o crea una nueva solicitud de compra para iniciar el flujo.'
            : 'Crea una nueva solicitud de compra para iniciar el flujo.'
        }
        action={
          onCreateRequest ? (
            <Button type="button" onClick={onCreateRequest}>
              Nueva solicitud
            </Button>
          ) : undefined
        }
      />
    );
  }

  return (
    <>
      <Table caption={caption} className="max-md:hidden" wide>
        <TableHeader>
          <TableRow>
            <TableHead>Solicitud</TableHead>
            <TableHead>Tipo de compra</TableHead>
            <TableHead>Prioridad</TableHead>
            <TableHead>Área</TableHead>
            <TableHead>Estado</TableHead>
            <TableHead>Requerida</TableHead>
            <TableHead>Alertas</TableHead>
            <TableHead>Acción</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {requests.map((request) => {
            const displayStatus = getPurchaseRequestDisplayStatus(request);
            return (
              <TableRow
                key={request.id}
                selected={selectedRequestId === request.id}
                onActivate={() => onSelectRequest(request.id)}
              >
                <TableCell>
                  <Button type="button" variant="link" onClick={() => onSelectRequest(request.id)}>
                    {request.requestNumber}
                  </Button>
                  <span className="block text-xs text-iwana-neutral-800 dark:text-iwana-neutral-300">
                    {request.title}
                  </span>
                </TableCell>
                <TableCell>{getPurchaseRequestTypeLabel(request.requestType)}</TableCell>
                <TableCell>
                  <Badge variant={getPurchaseRequestPriorityBadgeVariant(request.priority)}>
                    {getPurchaseRequestPriorityLabel(request.priority)}
                  </Badge>
                </TableCell>
                <TableCell className="min-w-32 max-w-64 whitespace-normal [overflow-wrap:anywhere]">
                  {request.requestingArea ?? 'Sin área'}
                </TableCell>
                <TableCell>
                  <Badge variant={displayStatus.variant}>{displayStatus.label}</Badge>
                </TableCell>
                <TableCell>
                  <NeededByDate request={request} />
                </TableCell>
                <TableCell>
                  <RequestAlerts request={request} />
                </TableCell>
                <TableCell>
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    onClick={() => onSelectRequest(request.id)}
                  >
                    Abrir
                  </Button>
                </TableCell>
              </TableRow>
            );
          })}
        </TableBody>
      </Table>

      <DataList label={caption}>
        {requests.map((request) => {
          const displayStatus = getPurchaseRequestDisplayStatus(request);
          return (
            <DataListItem
              key={request.id}
              selected={selectedRequestId === request.id}
              onActivate={() => onSelectRequest(request.id)}
              title={
                <Button type="button" variant="link" onClick={() => onSelectRequest(request.id)}>
                  {request.requestNumber}
                </Button>
              }
              subtitle={request.title}
              meta={
                <>
                  <Badge variant={displayStatus.variant}>{displayStatus.label}</Badge>
                  <Badge variant={getPurchaseRequestPriorityBadgeVariant(request.priority)}>
                    {getPurchaseRequestPriorityLabel(request.priority)}
                  </Badge>
                  <RequestAlerts request={request} />
                </>
              }
              fields={[
                {
                  label: 'Tipo de compra',
                  value: getPurchaseRequestTypeLabel(request.requestType),
                },
                { label: 'Área', value: request.requestingArea ?? 'Sin área' },
                { label: 'Requerida', value: <NeededByDate request={request} /> },
              ]}
            />
          );
        })}
      </DataList>
    </>
  );
}
