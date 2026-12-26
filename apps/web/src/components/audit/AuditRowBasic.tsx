'use client';

// Fila de historial en modo Lectura — frase con verbo; un control de expansión (CA-AUD-07).
import React from 'react';
import { ChevronDown, ChevronUp } from 'lucide-react';
import {
  Badge,
  Button,
  Card,
  TableCell,
  TableRow,
  cn,
  toneFillVariants,
  toneTextVariants,
} from '@iwana/ui';
import { actionBadgeVariant, actionLabel } from './helpers/actionLabel';
import { entityLabel } from './helpers/entityLabel';
import { describePlatformActivityLine } from '@/lib/platform-audit-vocabulary';
import { PLATFORM_UI_COPY } from '@/lib/platform-ui-copy';
import { pickKeyChange } from './helpers/pickKeyChange';
import { deriveSeverity, severityLabel, severityTone } from './helpers/deriveSeverity';
import { auditChanges, renderValue, formatFieldName } from './helpers/computeDiff';
import { formatRelativeTime } from '@iwana/shared';
import { AuditExpandedDetails } from './AuditExpandedDetails';

export interface AuditBasicEntry {
  id: string;
  action: string;
  entityType: string;
  entityId: string | null;
  userId: string | null;
  actor?: {
    id: string | null;
    type: 'tenant' | 'platform' | 'system' | 'unknown';
    displayName: string;
    role?: string;
    status?: string;
    isDeleted?: boolean;
  } | null;
  ipAddress: string | null;
  userAgent: string | null;
  requestId: string | null;
  oldValue: Record<string, unknown> | null;
  newValue: Record<string, unknown> | null;
  changedFields?: string[] | null | undefined;
  createdAt: string;
}

interface AuditRowBasicProps {
  entry: AuditBasicEntry;
  expanded: boolean;
  onToggle: () => void;
  companyName?: string | undefined;
  showTechnicalMeta?: boolean;
}

const AUDIT_RELATIVE_LIMIT_MS = 30 * 24 * 60 * 60 * 1000;

/** Tope del log de auditoría: más de 30 días muestra la fecha corta (`d MMM`, es-CO). */
function formatAuditTime(createdAt: string, now: number = Date.now()): string {
  const time = new Date(createdAt).getTime();
  if (!Number.isNaN(time) && now - time > AUDIT_RELATIVE_LIMIT_MS) {
    return new Date(createdAt).toLocaleDateString('es-CO', { day: 'numeric', month: 'short' });
  }
  return formatRelativeTime(createdAt);
}

export function AuditRowBasic({
  entry,
  expanded,
  onToggle,
  companyName,
  showTechnicalMeta = false,
}: AuditRowBasicProps) {
  const diff = auditChanges(entry.oldValue, entry.newValue, entry.changedFields);
  const severity = deriveSeverity(entry.action, entry.entityType, diff);
  const tone = severityTone(severity);
  const keyChange = pickKeyChange(
    entry.oldValue,
    entry.newValue,
    entry.action,
    entry.changedFields,
  );
  const keyValue = (value: unknown) =>
    renderValue(value, {
      field: keyChange?.field ?? '',
      entityType: entry.entityType,
      mode: 'reading',
    });
  const unchanged = entry.action === 'UPDATE' && entry.changedFields?.length === 0;
  const moreChanges =
    keyChange && keyChange.extraCount > 0 ? (
      <span className="ml-1 text-iwana-neutral-700 dark:text-iwana-neutral-400">
        +{keyChange.extraCount} más
      </span>
    ) : null;
  const narrative = describePlatformActivityLine(entry);
  const actorDisplayName =
    entry.actor?.displayName?.trim() ||
    (entry.userId ? PLATFORM_UI_COPY.audit.actorFallback : 'Sistema');
  const fieldLabel = keyChange ? formatFieldName(keyChange.field, { mode: 'reading' }) : '';

  return (
    <>
      <TableRow>
        <TableCell>
          <div className="flex items-start gap-3">
            <span
              className={cn(
                'mt-1 size-2 shrink-0 rounded-full',
                toneFillVariants({ tone, emphasis: 'graphic' }),
              )}
              title={severityLabel(severity)}
              aria-hidden="true"
            />

            <div className="min-w-0 flex-1 space-y-1">
              <p className="text-sm leading-snug font-semibold text-iwana-primary dark:text-white/90">
                {narrative}
              </p>

              <div className="flex flex-wrap items-center gap-1.5 text-xs">
                <Badge variant={actionBadgeVariant(entry.action)}>
                  {actionLabel(entry.action)}
                </Badge>
                <Badge variant="neutral">{entityLabel(entry.entityType)}</Badge>

                <span className="text-iwana-neutral-700 dark:text-iwana-neutral-400">·</span>
                <span className="text-iwana-neutral-700 dark:text-iwana-neutral-400">
                  {actorDisplayName}
                </span>

                <span className="text-iwana-neutral-700 dark:text-iwana-neutral-400">·</span>
                <time
                  dateTime={entry.createdAt}
                  title={new Date(entry.createdAt).toLocaleString('es-CO')}
                  className="font-mono tabular-nums text-iwana-neutral-700 dark:text-iwana-neutral-400"
                >
                  {formatAuditTime(entry.createdAt)}
                </time>

                {companyName ? (
                  <>
                    <span className="text-iwana-neutral-700 dark:text-iwana-neutral-400">·</span>
                    <span className="text-iwana-neutral-700 dark:text-iwana-neutral-400">
                      {companyName}
                    </span>
                  </>
                ) : null}

                {severity !== 'info' ? (
                  <Badge variant={tone}>{severityLabel(severity)}</Badge>
                ) : null}

                <Button
                  type="button"
                  variant="ghost"
                  size="lg"
                  className="ml-auto"
                  onClick={onToggle}
                  aria-expanded={expanded}
                >
                  <span className="text-xs">
                    {expanded
                      ? PLATFORM_UI_COPY.audit.collapseDetail
                      : PLATFORM_UI_COPY.audit.expandDetail}
                  </span>
                  {expanded ? <ChevronUp aria-hidden="true" /> : <ChevronDown aria-hidden="true" />}
                </Button>
              </div>

              {keyChange && fieldLabel ? (
                <p className="text-xs text-iwana-neutral-800 dark:text-iwana-neutral-300">
                  {keyChange.listed && keyChange.newVal === undefined ? (
                    <>
                      <span className="font-medium">{fieldLabel}:</span>{' '}
                      {PLATFORM_UI_COPY.audit.valueNotRecorded}
                      {moreChanges}
                    </>
                  ) : keyChange.listed && keyChange.oldVal === undefined ? (
                    <>
                      <span className="font-medium">{fieldLabel}:</span>{' '}
                      <span className="text-iwana-primary dark:text-white/90">
                        {keyValue(keyChange.newVal)}
                      </span>
                      {moreChanges}
                    </>
                  ) : keyChange.newVal === null ? (
                    <>
                      <span className="font-medium">{fieldLabel}:</span>{' '}
                      <span className={toneTextVariants({ tone: 'error' })}>
                        {keyValue(keyChange.oldVal)}
                      </span>{' '}
                      eliminado
                    </>
                  ) : keyChange.oldVal === null ? (
                    <>
                      <span className="font-medium">{fieldLabel}:</span>{' '}
                      <span className={toneTextVariants({ tone: 'success' })}>
                        {keyValue(keyChange.newVal)}
                      </span>
                    </>
                  ) : (
                    <>
                      <span className="font-medium">{fieldLabel}:</span>{' '}
                      <span className="line-through text-iwana-neutral-700 dark:text-iwana-neutral-400">
                        {keyValue(keyChange.oldVal)}
                      </span>
                      {' → '}
                      <span className="text-iwana-primary dark:text-white/90">
                        {keyValue(keyChange.newVal)}
                      </span>
                      {moreChanges}
                    </>
                  )}
                </p>
              ) : null}
              {unchanged ? (
                <p className="text-xs text-iwana-neutral-800 dark:text-iwana-neutral-300">
                  {PLATFORM_UI_COPY.audit.noChanges}
                </p>
              ) : null}
            </div>
          </div>
        </TableCell>
      </TableRow>

      {expanded ? (
        <TableRow key={`${entry.id}-expanded`}>
          <TableCell>
            {/* Ocupa el ancho visible, no el desplazable: en un celular quedaba fuera de la vista. */}
            <div className="sticky left-3 w-[calc(100cqw-1.5rem)]">
              <Card variant="soft">
                <AuditExpandedDetails
                  id={entry.id}
                  action={entry.action}
                  entityType={entry.entityType}
                  entityId={entry.entityId}
                  userId={entry.userId}
                  ipAddress={entry.ipAddress}
                  userAgent={entry.userAgent}
                  requestId={entry.requestId}
                  createdAt={entry.createdAt}
                  oldValue={entry.oldValue}
                  newValue={entry.newValue}
                  changedFields={entry.changedFields}
                  showTechnicalMeta={showTechnicalMeta}
                  fieldMode="reading"
                />
              </Card>
            </div>
          </TableCell>
        </TableRow>
      ) : null}
    </>
  );
}
