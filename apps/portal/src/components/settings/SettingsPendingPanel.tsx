import Link from 'next/link';
import { AlertCircle, ChevronRight } from 'lucide-react';
import { Badge, Button, Panel } from '@iwana/ui';
import { pendingNoun, SETTINGS_HOME_COPY } from './settings-home-copy';
import type { PendingSetting } from './settings-priority';

/** «Por resolver» (spec §3): todos los motivos activos, sin cantidades por motivo. */
export function SettingsPendingPanel({ pending }: { pending: readonly PendingSetting[] }) {
  if (pending.length === 0) return null;

  return (
    <Panel
      title={SETTINGS_HOME_COPY.pendingTitle}
      padding="none"
      actions={
        <Badge variant="warning" size="md">
          {pending.length}
          <span className="sr-only"> {pendingNoun(pending.length)}</span>
        </Badge>
      }
    >
      <ul className="divide-y divide-line-subtle">
        {pending.map(({ item, copy }) => (
          <li key={item.key} className="relative flex min-h-11 items-center gap-3 px-5 py-3">
            <AlertCircle
              aria-hidden={true}
              className="size-4 shrink-0 text-warning-700 dark:text-warning-400"
            />
            <div className="min-w-0 flex-1">
              <p className="text-sm font-semibold text-iwana-primary dark:text-white/90">
                {copy.title}
              </p>
              <p className="text-sm text-iwana-neutral-700 max-sm:hidden dark:text-iwana-neutral-400">
                {copy.description}
              </p>
            </div>
            {/* Bajo 640 px queda la flecha y el enlace cubre la fila entera. */}
            <Button
              asChild={true}
              variant="secondary"
              size="lg"
              className="shrink-0 max-sm:size-11 max-sm:border-0 max-sm:bg-transparent max-sm:p-0 max-sm:after:absolute max-sm:after:inset-0 max-sm:dark:bg-transparent"
            >
              <Link href={item.targetPath}>
                <span className="max-sm:sr-only">{copy.actionLabel}</span>
                <ChevronRight aria-hidden={true} className="sm:hidden" />
              </Link>
            </Button>
          </li>
        ))}
      </ul>
    </Panel>
  );
}
