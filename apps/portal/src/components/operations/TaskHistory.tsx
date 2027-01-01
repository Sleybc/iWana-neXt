'use client';

import { useEffect, useRef } from 'react';
import {
  AlertTriangle,
  ArrowRightLeft,
  Calendar,
  CheckCircle2,
  ClipboardList,
  Plus,
  RefreshCw,
  UserCheck,
  X,
  type LucideIcon,
} from 'lucide-react';
import {
  Alert,
  AlertDescription,
  AlertTitle,
  Button,
  Card,
  CardContent,
  LifecycleTimeline,
  LifecycleTimelineItem,
  SkeletonBlock,
} from '@iwana/ui';
import { TaskTimelineEventType } from '@iwana/shared';
import { useOptionalCompanyTimeZone } from '@/components/shared/company-zone';
import { formatTaskDateTime } from './operations-labels';
import type { TaskHistoryEntry } from './task-history';
import type { BlockQuery } from './use-task-detail-data';

const EVENT_ICONS: Record<TaskTimelineEventType, LucideIcon> = {
  [TaskTimelineEventType.CREATED]: Plus,
  [TaskTimelineEventType.TASK_CREATED_FROM_TICKET]: Plus,
  [TaskTimelineEventType.ASSIGNED]: UserCheck,
  [TaskTimelineEventType.REASSIGNED]: ArrowRightLeft,
  [TaskTimelineEventType.STATUS_CHANGED]: RefreshCw,
  [TaskTimelineEventType.SCHEDULE_LINKED]: Calendar,
  [TaskTimelineEventType.WORK_ORDER_LINKED]: ClipboardList,
  [TaskTimelineEventType.BLOCKED]: AlertTriangle,
  [TaskTimelineEventType.RESOLVED]: CheckCircle2,
  [TaskTimelineEventType.CANCELLED]: X,
};

const SECONDARY_TEXT = 'text-sm text-iwana-neutral-800 dark:text-iwana-neutral-300';

export function TaskHistory({ query }: { query: BlockQuery<TaskHistoryEntry[]> }) {
  const timeZone = useOptionalCompanyTimeZone();
  const retryRef = useRef<HTMLButtonElement>(null);
  const loading = query.status === 'loading';

  useEffect(() => {
    // Solo si el foco se perdió: no se roba de lo que la persona esté usando.
    if (query.status === 'error' && document.activeElement === document.body) {
      retryRef.current?.focus();
    }
  }, [query.status]);

  return (
    <Card>
      <CardContent>
        <h3 className="mb-2 text-sm font-semibold text-iwana-primary dark:text-white/90">
          Historial
        </h3>
        <div aria-busy={loading || undefined}>
          {loading && !query.data ? (
            <>
              <span role="status" className="sr-only">
                Cargando el historial…
              </span>
              <div aria-hidden="true" className="space-y-3">
                <SkeletonBlock className="h-10 w-full rounded-xl" />
                <SkeletonBlock className="h-10 w-full rounded-xl" />
              </div>
            </>
          ) : query.status === 'error' ? (
            <Alert
              variant="error"
              action={
                <Button
                  ref={retryRef}
                  type="button"
                  variant="secondary"
                  size="sm"
                  onClick={query.reload}
                >
                  Reintentar
                </Button>
              }
            >
              <AlertTitle as="p">No pudimos cargar el historial</AlertTitle>
              <AlertDescription>Revisa tu conexión e inténtalo de nuevo.</AlertDescription>
            </Alert>
          ) : !query.data?.length ? (
            <p className={SECONDARY_TEXT}>Sin eventos registrados.</p>
          ) : (
            <LifecycleTimeline aria-label="Historial de la tarea, del evento más reciente al más antiguo">
              {query.data.map((entry, index) => {
                const Icon = EVENT_ICONS[entry.type] ?? RefreshCw;
                return (
                  <LifecycleTimelineItem key={entry.id} icon={<Icon />} current={index === 0}>
                    <p className="text-sm font-medium text-iwana-primary dark:text-white/90">
                      {entry.title}
                      {index === 0 ? (
                        <span className="ml-2 text-xs font-normal text-iwana-neutral-700 dark:text-iwana-neutral-400">
                          Más reciente
                        </span>
                      ) : null}
                    </p>
                    {entry.reason ? <p className={SECONDARY_TEXT}>{entry.reason}</p> : null}
                    <p className="text-xs text-iwana-neutral-700 dark:text-iwana-neutral-400">
                      {formatTaskDateTime(entry.at, timeZone)}
                    </p>
                  </LifecycleTimelineItem>
                );
              })}
            </LifecycleTimeline>
          )}
        </div>
      </CardContent>
    </Card>
  );
}
