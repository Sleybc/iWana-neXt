import { Alert, AlertDescription, AlertTitle, Badge, Button, ProgressMeter } from '@iwana/ui';
import type { MobileUnitDelivery } from '@iwana/shared';
import type { UnitAction } from './MobileUnitActionDialog';
import {
  CONFIRMATION_TEXT,
  deliveryBadge,
  entryText,
  formatUnitDay,
  MUTED,
} from './mobile-unit-utils';

export function MobileUnitDeliveryRow({
  delivery,
  onAction,
}: {
  delivery: MobileUnitDelivery;
  onAction?: ((action: UnitAction) => void) | undefined;
}) {
  const badge = deliveryBadge(delivery);
  const asked = delivery.confirmations.filter(
    ({ status }) => status !== 'VOIDED' && status !== 'ON_RETURN',
  );
  const confirmed = asked.filter(({ status }) => status === 'CONFIRMED').length;
  const progress = `${confirmed} de ${asked.length} ${asked.length === 1 ? 'confirmó' : 'confirmaron'}`;

  return (
    <li className="space-y-2 py-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h4 className="text-sm font-semibold">
          <span className="font-mono">{delivery.movementNumber}</span> ·{' '}
          {formatUnitDay(delivery.deliveredAt)}
        </h4>
        <Badge variant={badge.tone}>{badge.label}</Badge>
      </div>
      <p className={`text-sm ${MUTED}`}>{delivery.lines.map(entryText).join(' · ')}</p>
      {asked.length > 0 ? (
        <ProgressMeter
          compact
          value={Math.round((confirmed / asked.length) * 100)}
          ariaLabel={`Confirmaciones de la entrega ${delivery.movementNumber}: ${progress}`}
        />
      ) : null}
      <p className={`text-xs ${MUTED}`}>
        {progress}.{' '}
        {delivery.confirmations
          .map(({ displayName, status }) => `${displayName}: ${CONFIRMATION_TEXT[status]}`)
          .join(' · ')}
      </p>
      {delivery.confirmations.map((confirmation) =>
        confirmation.status === 'DIFFERENCE' ? (
          <Alert
            key={confirmation.confirmationId}
            variant="error"
            {...(onAction
              ? {
                  action: (
                    <Button
                      type="button"
                      variant="secondary"
                      size="sm"
                      onClick={() =>
                        onAction({
                          type: 'resolve',
                          confirmationId: confirmation.confirmationId,
                          name: confirmation.displayName,
                        })
                      }
                    >
                      Resolver diferencia
                    </Button>
                  ),
                }
              : {})}
          >
            <AlertTitle>{confirmation.displayName} reportó</AlertTitle>
            <AlertDescription>{confirmation.differenceNote}</AlertDescription>
          </Alert>
        ) : confirmation.resolutionNote ? (
          <p key={confirmation.confirmationId} className={`text-xs ${MUTED}`}>
            Diferencia resuelta: {confirmation.resolutionNote}
          </p>
        ) : null,
      )}
    </li>
  );
}
