import Link from 'next/link';
import {
  PLATFORM_USERS_SEARCH_SECTION,
  PlatformRole,
  type PlatformUsersSummary,
} from '@iwana/shared';
import {
  Badge,
  Button,
  EmptyState,
  ErrorState,
  Panel,
  SkeletonBlock,
  StackedBar,
  type Tone,
} from '@iwana/ui';
import { getWebUserRoleLabel } from '@/lib/user-labels';
import { PLATFORM_UI_COPY } from '@/lib/platform-ui-copy';

const COPY = PLATFORM_UI_COPY.dashboard;

const ROLE_TONE: Record<PlatformRole, Extract<Tone, 'primary' | 'neutral'>> = {
  [PlatformRole.SYSTEM_ADMIN]: 'primary',
  [PlatformRole.IWANA_SUPPORT]: 'neutral',
};

interface PlatformUsersAreaProps {
  summary: PlatformUsersSummary | null;
  isLoading: boolean;
  error: boolean;
  onRetry: () => void;
}

/** B3 · Usuarios internos (P3): por rol, sin verificación en dos pasos y sin acceso en 30 días. */
export function PlatformUsersArea({ summary, isLoading, error, onRetry }: PlatformUsersAreaProps) {
  const needsAttention =
    summary !== null && (summary.withoutMfa > 0 || summary.withoutAccess30d > 0);
  const roles = Object.values(PlatformRole).map((role) => ({
    key: role,
    label: getWebUserRoleLabel(role),
    value: summary?.byRole[role] ?? 0,
    tone: ROLE_TONE[role],
  }));

  return (
    <Panel
      title={COPY.usersTitle}
      density="compact"
      actions={needsAttention ? <Badge variant="warning">{COPY.queueAttention}</Badge> : null}
    >
      {isLoading ? (
        <div className="space-y-2" aria-hidden="true">
          <SkeletonBlock className="h-2 w-full rounded-full" />
          {Array.from({ length: 4 }).map((_, index) => (
            <SkeletonBlock key={`users-skeleton-${index}`} className="h-4 w-full rounded" />
          ))}
        </div>
      ) : error || !summary ? (
        <ErrorState message={COPY.usersError} onRetry={onRetry} retryLabel={COPY.retry} />
      ) : summary.total === 0 ? (
        <EmptyState
          variant="block"
          size="compact"
          title={COPY.usersEmptyTitle}
          message={COPY.usersEmpty}
        />
      ) : (
        <>
          <StackedBar
            size="sm"
            ariaLabel={roles.map((role) => `${role.label}: ${role.value}`).join(', ')}
            segments={roles}
          />
          <dl className="mt-3 space-y-1.5 text-sm">
            {roles.map((role) => (
              <Row key={role.key} label={role.label} value={role.value} />
            ))}
            <Row label={COPY.usersWithoutMfa} value={summary.withoutMfa} />
            <Row label={COPY.usersWithoutAccess} value={summary.withoutAccess30d} />
          </dl>
          <div className="mt-3 flex items-center justify-between gap-3 text-xs text-iwana-neutral-700 dark:text-iwana-neutral-400">
            <span>{COPY.usersTotal(summary.total)}</span>
            <Button size="lg" asChild variant="link">
              <Link href={PLATFORM_USERS_SEARCH_SECTION.route}>{COPY.usersFooter}</Link>
            </Button>
          </div>
        </>
      )}
    </Panel>
  );
}

function Row({ label, value }: { label: string; value: number }) {
  return (
    <div className="flex items-center gap-2">
      <dt className="min-w-0 flex-1 text-iwana-neutral-800 dark:text-iwana-neutral-300">{label}</dt>
      <dd className="font-mono font-semibold tabular-nums text-iwana-primary dark:text-white">
        {value}
      </dd>
    </div>
  );
}
