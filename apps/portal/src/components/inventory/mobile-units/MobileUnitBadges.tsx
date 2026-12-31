import { Badge } from '@iwana/ui';
import type { UnitBadge } from './mobile-unit-utils';

export function MobileUnitBadges({ badges }: { badges: UnitBadge[] }) {
  return (
    <span className="flex flex-wrap items-center gap-2">
      {badges.map((badge) => (
        <Badge key={badge.label} variant={badge.tone}>
          {badge.label}
        </Badge>
      ))}
    </span>
  );
}
