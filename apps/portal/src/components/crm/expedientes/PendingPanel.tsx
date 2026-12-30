'use client';

import Link from 'next/link';
import { useId, type ReactNode } from 'react';
import { Badge, Button, Disclosure, ListRow, Panel } from '@iwana/ui';
import {
  isSubscriberRow,
  PENDING_LEVEL_META,
  type ExpedienteSectionTarget,
  type PendingRow,
} from './expediente-overview';
import { REQUEST_COMPLETION_LINE } from './SubscriberPendingList';
import type { Authorizations } from './useExpedienteAuthorizations';

const VISIBLE_ROWS = 5;
const ROW_CLASS = 'gap-x-3 gap-y-1 py-1.5 sm:flex-row sm:items-center';

function RowBody({ row, action, textId }: { row: PendingRow; action?: string; textId: string }) {
  const level = PENDING_LEVEL_META[row.level];
  return (
    <>
      <span id={textId} className="flex min-w-0 flex-1 flex-wrap items-center gap-x-3 gap-y-1">
        <Badge variant={level.variant} className="shrink-0">
          {level.label}
        </Badge>
        <span className="min-w-0 flex-1 basis-56 text-left font-normal whitespace-normal">
          {row.text}
        </span>
      </span>
      {action ? (
        <span className="shrink-0 text-sm font-semibold text-iwana-secondary-700 underline-offset-4 group-hover:underline dark:text-iwana-secondary-400">
          {action}
        </span>
      ) : null}
    </>
  );
}

/** «Pendientes» (spec MOD05 ficha §5): una fila por sección o destino. */
export function PendingPanel({
  rows,
  authorizations,
  canManage,
  canOpenSubscriber,
  onOpenSection,
  onOpenAuthorizations,
}: {
  rows: PendingRow[];
  authorizations: Authorizations;
  canManage: boolean;
  canOpenSubscriber: boolean;
  onOpenSection: (section: ExpedienteSectionTarget) => void;
  onOpenAuthorizations: () => void;
}) {
  const idPrefix = useId();

  const renderRow = (row: PendingRow) => {
    const textId = `${idPrefix}-${row.key}`;
    const { target } = row;
    let content: ReactNode;
    if (target.kind === 'section' || target.kind === 'authorizations') {
      // «No viable» no se completa: se revisa la evaluación.
      const action =
        target.kind === 'authorizations'
          ? 'Revisar'
          : !canManage
            ? 'Ver'
            : row.review
              ? 'Revisar'
              : 'Completar';
      content = (
        <ListRow
          size="lg"
          className={`group ${ROW_CLASS}`}
          aria-label={`${action} ${target.name}`}
          aria-describedby={textId}
          onClick={() =>
            target.kind === 'section' ? onOpenSection(target.section) : onOpenAuthorizations()
          }
        >
          <RowBody row={row} action={action} textId={textId} />
        </ListRow>
      );
    } else if (target.kind === 'subscriber') {
      content = (
        <ListRow asChild size="lg" className={`group ${ROW_CLASS}`}>
          <Link href={target.href}>
            <RowBody row={row} action="Abrir ficha" textId={textId} />
          </Link>
        </ListRow>
      );
    } else {
      content = (
        <div className={`flex min-h-11 flex-col px-3 text-sm ${ROW_CLASS}`}>
          <RowBody row={row} textId={textId} />
        </div>
      );
    }
    return <li key={row.key}>{content}</li>;
  };

  const visible = rows.slice(0, VISIBLE_ROWS);
  const hidden = rows.slice(VISIBLE_ROWS);

  return (
    <Panel title="Pendientes" density="compact">
      {authorizations.state === 'loading' ? (
        <p role="status" className="text-sm text-iwana-neutral-700 dark:text-iwana-neutral-400">
          Consultando autorizaciones…
        </p>
      ) : null}
      {authorizations.state === 'error' ? (
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <p role="alert">No pudimos consultar las autorizaciones.</p>
          <Button type="button" variant="link" onClick={() => void authorizations.reload()}>
            Reintentar
          </Button>
        </div>
      ) : null}
      {rows.length === 0 ? (
        authorizations.state === 'ready' || authorizations.state === 'restricted' ? (
          <p className="text-sm text-iwana-neutral-700 dark:text-iwana-neutral-400">
            No hay datos pendientes.
          </p>
        ) : null
      ) : (
        <ul className="-my-2 divide-y divide-line-subtle">{visible.map(renderRow)}</ul>
      )}
      {hidden.length > 0 ? (
        <div className="mt-2">
          <Disclosure
            variant="plain"
            summary={`Ver ${hidden.length} ${hidden.length === 1 ? 'pendiente' : 'pendientes'} más`}
          >
            <ul className="divide-y divide-line-subtle">{hidden.map(renderRow)}</ul>
          </Disclosure>
        </div>
      ) : null}
      {!canOpenSubscriber && rows.some(isSubscriberRow) ? (
        <p className="mt-2 text-sm text-iwana-neutral-700 dark:text-iwana-neutral-400">
          {REQUEST_COMPLETION_LINE}
        </p>
      ) : null}
    </Panel>
  );
}
