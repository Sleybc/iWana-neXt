// apps/portal/src/components/operations/ExecutionOrdersTable.tsx
// Tabla operativa de la bandeja de OT — contrato de componente
// docs/specs/2026-09-13-mod11-operaciones-tablas-operativas-contrato-componente.md
// v1.3 (enmienda 2026-11-19, decisión del usuario): 6 columnas — Orden
// (número + tipo de trabajo) y Estado (+ resultado); Cliente intacta (CA-8).
// v1.0 (AI-DS-OWNER, congelado): 8 columnas de la proyección
// `ExecutionOrderListItem` (§7.2), un solo pie elegido por el discriminador
// `pagination.randomAccess` (§5, `OperationsTableFooter`), skeleton con forma
// en carga inicial (§6.5), `aria-busy` en refresco, sin strip de conteo (§3.2),
// sin panel ni toolbar propios (§3.1), encabezados no ordenables mientras
// `meta.capabilities.sortableFields` esté vacío (§8.1 — prohibido
// `TableSortableHead`).
// Ola 4 (lenguaje visual único, §3.12/§3.15/§3.28): sobre los primitives
// `Table*` del DS desde `md` y `DataList` (tarjetas) por debajo.
// v1.2 (E4-portal, CA-12): con `schedule.window` nulo la columna 5 pinta
// «Por programar» (estado abierto) o «Sin ventana planificada» (terminal), vía
// `execution-order-window-copy.ts`; el orden lo publica el servidor, la tabla
// no ordena (ni siquiera localmente).
//
// Nota de anclaje: el contrato §7.2 nombra la columna 1 «executionOrderNumber»,
// pero el campo del contrato de API congelado `ExecutionOrderListItem` es
// `number` (execution-orders-list.ts v1); el contrato §2 se ancla a sí mismo
// en ese tipo, así que la tabla consume `order.number`.
'use client';

import {
  Badge,
  Button,
  DataList,
  DataListItem,
  InfoHint,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  TableSkeletonRows,
} from '@iwana/ui';
import type { ExecutionOrderListItem } from '@/lib/api-client';
import { OperationsTableFooter } from './OperationsTableFooter';
import type { OperationsTablePagination } from './operations-table-pagination';
import {
  EXECUTION_ORDER_RESULT_LABELS,
  EXECUTION_ORDER_RESULT_VARIANTS,
  EXECUTION_ORDER_STATUS_LABELS,
  EXECUTION_ORDER_STATUS_VARIANTS,
  EXECUTION_ORDER_WORK_TYPE_LABELS,
} from './operations-labels';
import { getExecutionOrderWindowAbsence } from './execution-order-window-copy';
import { useOptionalCompanyTimeZone } from '@/components/shared/company-zone';
import { formatExecutionOrderWindow } from './execution-order-window-relative';

const ORDERS_RESOURCE = { singular: 'orden de ejecución', plural: 'órdenes de ejecución' } as const;
const ORDERS_COLUMN_COUNT = 6;
/** Tope de filas skeleton de la carga inicial (contrato §6.5). */
const SKELETON_ROW_LIMIT = 8;

export interface ExecutionOrdersTableProps {
  orders: ExecutionOrderListItem[];
  total: number;
  isLoading: boolean;
  /** Refresco con datos ya pintados: aria-busy + pie disabled, sin opacity. */
  refreshing?: boolean;
  /** Posición 1-based de las filas visibles (ambos pies la consumen). */
  from: number;
  to: number;
  /** Apertura del detalle (drawer por URL, spec de diseño §4.6). */
  onOpenRow: (order: ExecutionOrderListItem) => void;
  /** Fila con el detalle abierto (deep link ?executionOrderId=). */
  activeRowId?: string | null;
  /** Grupo exclusivo: exactamente una variante (contrato §4.1). */
  pagination: OperationsTablePagination;
}

export function ExecutionOrdersTable({
  orders,
  total,
  isLoading,
  refreshing = false,
  from,
  to,
  onOpenRow,
  activeRowId,
  pagination,
}: ExecutionOrdersTableProps) {
  const showPager = !isLoading && total > 0;
  const showRows = !isLoading && orders.length > 0;

  return (
    <div>
      {/* F · Móvil (spec 2026-11-19 §3 F): desde `md` la tabla; por debajo, la
          misma lista como tarjetas (`DataList`), sin desplazamiento lateral. */}
      <Table
        caption="Bandeja de órdenes de ejecución"
        className="max-md:hidden"
        busy={refreshing}
        busyLabel="Actualizando órdenes de ejecución…"
      >
        <TableHeader>
          <TableRow>
            <TableHead>Orden</TableHead>
            <TableHead>Estado</TableHead>
            <TableHead>Ventana planificada</TableHead>
            <TableHead>Asignado a</TableHead>
            <TableHead>Cliente</TableHead>
            <TableHead>Municipio</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {isLoading && orders.length === 0 ? (
            <TableSkeletonRows columns={ORDERS_COLUMN_COUNT} rows={SKELETON_ROW_LIMIT} />
          ) : null}

          {showRows
            ? orders.map((order) => (
                // D · La fila entera abre la consola; el número sigue siendo el
                // control de teclado (un solo destino, sin doble apertura).
                <TableRow
                  key={order.id}
                  selected={activeRowId === order.id}
                  onActivate={() => onOpenRow(order)}
                >
                  {/* Orden (enmienda 6 columnas): número y, debajo, tipo de trabajo. */}
                  <TableCell className="whitespace-nowrap">
                    <OrderNumberLink order={order} onOpenRow={onOpenRow} />
                    <span className="block text-xs text-iwana-neutral-700 dark:text-iwana-neutral-400">
                      {EXECUTION_ORDER_WORK_TYPE_LABELS[order.workType]}
                    </span>
                  </TableCell>
                  {/* Estado con su resultado al lado cuando existe. */}
                  <TableCell className="whitespace-nowrap">
                    <OrderStatus order={order} />
                  </TableCell>
                  <TableCell className="whitespace-nowrap">
                    <WindowValue order={order} />
                  </TableCell>
                  <TableCell>{order.assignee?.displayLabel ?? 'Sin asignar'}</TableCell>
                  <TableCell>{order.customerDisplayLabel}</TableCell>
                  <TableCell>{order.municipality ?? '—'}</TableCell>
                </TableRow>
              ))
            : null}
        </TableBody>
      </Table>

      <DataList
        label="Órdenes de ejecución"
        loading={isLoading && orders.length === 0}
        loadingLabel="Cargando órdenes de ejecución…"
      >
        {showRows
          ? orders.map((order) => (
              <DataListItem
                key={order.id}
                selected={activeRowId === order.id}
                onActivate={() => onOpenRow(order)}
                title={<OrderNumberLink order={order} onOpenRow={onOpenRow} />}
                subtitle={`Tipo de trabajo: ${EXECUTION_ORDER_WORK_TYPE_LABELS[order.workType]}`}
                meta={<OrderStatus order={order} captioned />}
                fields={[
                  { label: 'Ventana', value: <WindowValue order={order} /> },
                  { label: 'Asignado a', value: order.assignee?.displayLabel ?? 'Sin asignar' },
                  { label: 'Cliente', value: order.customerDisplayLabel },
                  { label: 'Municipio', value: order.municipality ?? '—' },
                ]}
              />
            ))
          : null}
      </DataList>

      {/* Un solo pie: el discriminador `pagination.randomAccess` (contrato §5.2). */}
      {showPager ? (
        <OperationsTableFooter
          pagination={pagination}
          resource={ORDERS_RESOURCE}
          from={from}
          to={to}
          total={total}
          refreshing={refreshing}
        />
      ) : null}
    </div>
  );
}

function OrderNumberLink({
  order,
  onOpenRow,
}: {
  order: ExecutionOrderListItem;
  onOpenRow: (order: ExecutionOrderListItem) => void;
}) {
  return (
    <Button type="button" variant="link" onClick={() => onOpenRow(order)}>
      <span className="font-mono text-xs">{order.number}</span>
    </Button>
  );
}

/** `captioned`: en la tarjeta el rótulo «Resultado:» se ve; en la tabla lo da el encabezado. */
function OrderStatus({
  order,
  captioned = false,
}: {
  order: ExecutionOrderListItem;
  captioned?: boolean;
}) {
  return (
    <span className="inline-flex flex-wrap items-center gap-1">
      <Badge variant={EXECUTION_ORDER_STATUS_VARIANTS[order.status]}>
        {EXECUTION_ORDER_STATUS_LABELS[order.status]}
      </Badge>
      {order.result ? (
        <>
          <span className={captioned ? 'text-xs' : 'sr-only'}>Resultado:</span>
          <Badge variant={EXECUTION_ORDER_RESULT_VARIANTS[order.result]}>
            {EXECUTION_ORDER_RESULT_LABELS[order.result]}
          </Badge>
        </>
      ) : null}
    </span>
  );
}

/**
 * Ventana planificada (contrato v1.2 §7.2 col. 5; spec 2026-11-19 §3 E). Con
 * ventana: día y hora relativos («Hoy 14:00», «Mañana 9:00», fecha si está más
 * lejos), en mono técnico, con el intervalo exacto en `title`. Sin ventana:
 * texto del estado publicado (fuente única `execution-order-window-copy.ts`),
 * sin mono: no es una fecha. En la tarjeta el fin de la ventana queda visible.
 */
function WindowValue({ order }: { order: ExecutionOrderListItem }) {
  const timeZone = useOptionalCompanyTimeZone();
  const window = order.schedule.window;

  if (!window) return <>{getExecutionOrderWindowAbsence(order.status).label}</>;

  const { label, title, endLabel } = formatExecutionOrderWindow(window, timeZone);

  return (
    <span className="inline-flex max-w-full flex-wrap items-center gap-x-1 whitespace-normal font-mono text-xs text-iwana-neutral-700 dark:text-iwana-neutral-400">
      <span>{label}</span>
      {endLabel ? <span className="md:hidden">{endLabel}</span> : null}
      <InfoHint label={`Consultar ventana de trabajo de ${order.number}`}>{title}</InfoHint>
    </span>
  );
}
