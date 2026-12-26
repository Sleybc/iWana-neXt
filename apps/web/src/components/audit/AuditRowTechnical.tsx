'use client';

// Fila de historial en modo Detalle — tabla densa; un control de expansión (CA-AUD-07).
import React from 'react';
import { ChevronDown, ChevronUp } from 'lucide-react';
import { Badge, Button, Card, TableCell, TableRow } from '@iwana/ui';
import { actionBadgeVariant, actionLabel } from './helpers/actionLabel';
import { entityLabel } from './helpers/entityLabel';
import { abbreviateUserAgent } from './helpers/computeDiff';
import {
  describeAuditActor,
  describeAuditSubject,
  describeIp,
  describeTrace,
  shortId,
  type DisplayText,
} from './helpers/auditDisplay';
import { PLATFORM_UI_COPY } from '@/lib/platform-ui-copy';
import { AuditExpandedDetails } from './AuditExpandedDetails';
import { CopyValue } from './CopyValue';

export interface AuditTechnicalEntry {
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

interface AuditRowTechnicalProps {
  entry: AuditTechnicalEntry;
  expanded: boolean;
  onToggle: () => void;
  showTechnicalMeta?: boolean;
}

function CopyableMeta({ value, label = 'Copiar ID' }: { value: string | null; label?: string }) {
  if (!value) return null;
  return (
    <CopyValue value={value} label={label}>
      <span className="font-mono text-xs">{shortId(value, 10)}</span>
    </CopyValue>
  );
}

function PrimarySecondaryCell({ text }: { text: DisplayText }) {
  return (
    <div className="min-w-0">
      <p
        className="truncate text-sm font-medium text-iwana-primary dark:text-white/90"
        title={text.title}
      >
        {text.title}
      </p>
      {text.subtitle ? (
        <p
          className="truncate text-xs text-iwana-neutral-700 dark:text-iwana-neutral-400"
          title={text.subtitle}
        >
          {text.subtitle}
        </p>
      ) : null}
    </div>
  );
}

export function AuditRowTechnical({
  entry,
  expanded,
  onToggle,
  showTechnicalMeta = true,
}: AuditRowTechnicalProps) {
  const subject = describeAuditSubject(entry);
  const actor = describeAuditActor(entry);
  const origin = describeIp(entry.ipAddress);
  const trace = describeTrace(entry);

  return (
    <>
      <TableRow>
        <TableCell className="whitespace-nowrap">
          <time dateTime={entry.createdAt} className="font-mono text-xs tabular-nums">
            <span className="block font-medium">
              {new Date(entry.createdAt).toLocaleDateString('es-CO')}
            </span>
            <span className="block text-iwana-neutral-700 dark:text-iwana-neutral-400">
              {new Date(entry.createdAt).toLocaleTimeString('es-CO')}
            </span>
          </time>
        </TableCell>

        <TableCell className="min-w-[150px]">
          <Badge variant={actionBadgeVariant(entry.action)}>{actionLabel(entry.action)}</Badge>
          <p className="mt-1 text-xs text-iwana-neutral-700 dark:text-iwana-neutral-400">
            {entityLabel(entry.entityType)}
          </p>
        </TableCell>

        <TableCell className="max-w-[280px] min-w-[220px]">
          <PrimarySecondaryCell text={subject} />
          <CopyableMeta value={entry.entityId} label="Copiar ID del registro afectado" />
        </TableCell>

        <TableCell className="min-w-[150px]">
          <PrimarySecondaryCell text={actor} />
          <CopyableMeta value={entry.userId} label="Copiar ID de la persona" />
        </TableCell>

        <TableCell className="min-w-[120px]">
          <PrimarySecondaryCell text={origin} />
        </TableCell>

        <TableCell>
          <div
            className="max-w-[190px] min-w-[150px] truncate text-xs text-iwana-neutral-700 dark:text-iwana-neutral-400"
            title={entry.userAgent ?? undefined}
          >
            {abbreviateUserAgent(entry.userAgent)}
          </div>
        </TableCell>

        <TableCell className="min-w-[160px]">
          <PrimarySecondaryCell text={trace} />
          {entry.requestId ? (
            <CopyableMeta value={entry.requestId} label="Copiar ID de solicitud" />
          ) : (
            <CopyableMeta value={entry.id} label="Copiar ID del cambio" />
          )}
        </TableCell>

        <TableCell className="text-right">
          <Button
            type="button"
            variant="ghost"
            size="icon-lg"
            onClick={onToggle}
            aria-expanded={expanded}
            aria-label={
              expanded ? PLATFORM_UI_COPY.audit.collapseDetail : PLATFORM_UI_COPY.audit.expandDetail
            }
          >
            {expanded ? <ChevronUp aria-hidden="true" /> : <ChevronDown aria-hidden="true" />}
          </Button>
        </TableCell>
      </TableRow>

      {expanded ? (
        <TableRow key={`${entry.id}-expanded`}>
          <TableCell colSpan={8}>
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
                  fieldMode="detail"
                />
              </Card>
            </div>
          </TableCell>
        </TableRow>
      ) : null}
    </>
  );
}
