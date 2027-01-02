// Etiqueta de estado de una orden (spec 2027-01-01 §5.2 y §11 V3): texto y tono salen de
// `execution-order-state-label.ts`; el icono, de la paleta de §3.28. La misma en tabla, tarjeta,
// consola y vínculos de la tarea.
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Clock,
  Minus,
  Pencil,
  Play,
  UserX,
  X,
} from 'lucide-react';
import { ExecutionOrderStatus } from '@iwana/shared';
import { Badge, type BadgeProps } from '@iwana/ui';
import {
  getExecutionOrderStateLabel,
  type ExecutionOrderStateSource,
} from './execution-order-state-label';

const STATUS_ICONS: Record<ExecutionOrderStatus, typeof Clock> = {
  [ExecutionOrderStatus.CREATED]: Pencil,
  [ExecutionOrderStatus.ASSIGNED]: Clock,
  [ExecutionOrderStatus.EN_ROUTE]: ArrowRight,
  [ExecutionOrderStatus.IN_PROGRESS]: Play,
  [ExecutionOrderStatus.BLOCKED]: AlertTriangle,
  [ExecutionOrderStatus.COMPLETED]: CheckCircle2,
  [ExecutionOrderStatus.COMPLETED_WITH_OBSERVATIONS]: CheckCircle2,
  [ExecutionOrderStatus.NOT_EXECUTED]: UserX,
  [ExecutionOrderStatus.CANCELLED]: X,
};

export function ExecutionOrderStatusBadge({
  order,
  size,
}: {
  order: ExecutionOrderStateSource;
  size?: BadgeProps['size'];
}) {
  const { label, variant } = getExecutionOrderStateLabel(order);
  const Icon =
    order.status === ExecutionOrderStatus.CANCELLED && order.annulled
      ? Minus
      : STATUS_ICONS[order.status];
  return (
    <Badge variant={variant} size={size}>
      {Icon ? <Icon aria-hidden="true" /> : null}
      {label}
    </Badge>
  );
}
