import { StockBalanceCondition } from '@iwana/shared';
import { Badge } from '@iwana/ui';
import { getStockBalanceConditionLabel } from './inventory-labels';

/**
 * El estado no dice en qué condición está un equipo: un «Disponible» dañado no se entrega y uno
 * reacondicionado no es nuevo. Lo nuevo no se marca.
 */
export function ConditionBadge({ condition }: { condition: StockBalanceCondition | null }) {
  if (!condition || condition === StockBalanceCondition.NEW) return null;
  return (
    <Badge variant={condition === StockBalanceCondition.DAMAGED ? 'warning' : 'neutral'}>
      {getStockBalanceConditionLabel(condition)}
    </Badge>
  );
}
