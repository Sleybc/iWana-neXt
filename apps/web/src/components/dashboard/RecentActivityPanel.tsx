import Link from 'next/link';
import { Button, cn, EmptyState, ErrorState, Panel, SkeletonBlock } from '@iwana/ui';
import { auditHistoryHref } from '@/lib/audit-date';
import { PLATFORM_UI_COPY } from '@/lib/platform-ui-copy';

export interface RecentActivityItem {
  id: string;
  label: string;
  dateTime: string;
  relative: string;
}

interface RecentActivityPanelProps {
  items: RecentActivityItem[];
  isLoading: boolean;
  error?: string | null;
  onRetry?: () => void;
}

export function RecentActivityPanel({
  items,
  isLoading,
  error,
  onRetry,
}: RecentActivityPanelProps) {
  return (
    <Panel
      title={PLATFORM_UI_COPY.dashboard.activityTitle}
      className="w-full"
      footer={
        !isLoading && !error ? (
          <Button size="lg" asChild variant="link">
            <Link href={auditHistoryHref(items.map((item) => item.dateTime))}>
              {PLATFORM_UI_COPY.dashboard.activityFooter}
            </Link>
          </Button>
        ) : null
      }
    >
      {isLoading ? (
        <div className="space-y-3" aria-hidden="true">
          {Array.from({ length: 5 }).map((_, index) => (
            <SkeletonBlock key={`activity-skeleton-${index}`} className="h-4 w-full rounded" />
          ))}
        </div>
      ) : error ? (
        <ErrorState
          message={error}
          onRetry={onRetry}
          retryLabel={PLATFORM_UI_COPY.dashboard.retry}
        />
      ) : items.length === 0 ? (
        <EmptyState
          variant="block"
          size="compact"
          title={PLATFORM_UI_COPY.dashboard.activityEmptyTitle}
          message={PLATFORM_UI_COPY.dashboard.activityEmpty}
        />
      ) : (
        <ol className="relative border-l border-line">
          {items.map((item, index) => (
            <li key={item.id} className="relative ml-4 pb-4 last:pb-0">
              <span
                className={cn(
                  'absolute -left-5.25 top-1.5 h-2 w-2 rounded-full',
                  index === 0 ? 'bg-iwana-primary' : 'bg-iwana-primary/20',
                )}
                aria-hidden="true"
              />
              <p className="text-sm text-iwana-neutral-800 dark:text-iwana-neutral-300">
                {item.label}
              </p>
              <time
                dateTime={item.dateTime}
                className="mt-1 block font-mono text-xs tabular-nums text-iwana-neutral-700 dark:text-iwana-neutral-400"
              >
                {item.relative}
              </time>
            </li>
          ))}
        </ol>
      )}
    </Panel>
  );
}
