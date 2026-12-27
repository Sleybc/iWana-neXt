'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import {
  AccessPermissionKey,
  type ExecutionOrderTemplateInUse,
  type PublishExecutionOrderTemplateResult,
  type WfmWorkType,
} from '@iwana/shared';
import {
  Alert,
  AlertDescription,
  AlertTitle,
  Button,
  Card,
  PageHeader,
  SkeletonBlock,
  StatusPage,
} from '@iwana/ui';
import { CircleAlert, CircleCheck } from 'lucide-react';
import { usePermissions } from '@/components/access-control/permissions-context';
import { tasksApi } from '@/lib/api-client';
import { invalidateSettingsSource } from './settings-cache';
import { SettingsReadOnlyNotice } from './SettingsReadOnlyNotice';
import { WorkTemplateEditor } from './WorkTemplateEditor';
import {
  WORK_TEMPLATES_COPY as COPY,
  madeOptionalMessage,
  requiredCountText,
  versionSummary,
  workTypeLabel,
} from './work-templates-model';

type LoadState =
  | { status: 'loading' }
  | { status: 'error' }
  | { status: 'ready'; data: ExecutionOrderTemplateInUse[] };

export function WorkTemplatesSettingsClient() {
  const { hasPermission, status: permissionsStatus } = usePermissions();
  const canRead = hasPermission(AccessPermissionKey.OPERATIONS_EXECUTION_ORDER_TEMPLATES_READ);
  const canManage = hasPermission(AccessPermissionKey.OPERATIONS_EXECUTION_ORDER_TEMPLATES_MANAGE);
  const [state, setState] = useState<LoadState>({ status: 'loading' });
  const [editing, setEditing] = useState<WfmWorkType | null>(null);
  const [published, setPublished] = useState<{ madeOptional: string[] } | null>(null);
  const [returnTo, setReturnTo] = useState<WfmWorkType | null>(null);
  const rowButtons = useRef(new Map<WfmWorkType, HTMLButtonElement>());

  const load = useCallback(async () => {
    setState({ status: 'loading' });
    try {
      const { data } = await tasksApi.executionOrderTemplates.inUse();
      setState({ status: 'ready', data });
    } catch {
      setState({ status: 'error' });
    }
  }, []);

  useEffect(() => {
    if (canRead) void load();
  }, [canRead, load]);

  useEffect(() => {
    if (returnTo === null || editing !== null) return;
    rowButtons.current.get(returnTo)?.focus();
    setReturnTo(null);
  }, [returnTo, editing]);

  function close(workType: WfmWorkType) {
    setEditing(null);
    setReturnTo(workType);
  }

  function done(result: PublishExecutionOrderTemplateResult) {
    invalidateSettingsSource('workTemplates');
    setState((value) =>
      value.status === 'ready'
        ? {
            status: 'ready',
            data: value.data.map((item) =>
              item.workType === result.workType
                ? { workType: result.workType, current: result.current }
                : item,
            ),
          }
        : value,
    );
    const names = new Map(
      result.current?.requirements.map((item) => [item.key, item.label] as const),
    );
    setPublished({ madeOptional: result.madeOptionalKeys.map((key) => names.get(key) ?? key) });
    close(result.workType);
  }

  if (!canRead && permissionsStatus !== 'loading') {
    return <StatusPage kind="forbidden" homeHref="/dashboard" linkComponent={Link} />;
  }

  const entry =
    state.status === 'ready' ? state.data.find((item) => item.workType === editing) : undefined;
  if (entry) {
    return (
      <WorkTemplateEditor
        entry={entry}
        canManage={canManage}
        onBack={() => close(entry.workType)}
        onPublished={done}
      />
    );
  }

  return (
    <div className="space-y-6">
      <PageHeader title={COPY.title} description={COPY.description} />

      <div role="status" className="space-y-3 empty:hidden">
        {published ? (
          <Alert variant="success" density="compact" live="off" icon={<CircleCheck />}>
            <AlertTitle>{COPY.published}</AlertTitle>
          </Alert>
        ) : null}
        {published && published.madeOptional.length > 0 ? (
          <Alert variant="warning" live="off" icon={<CircleAlert />}>
            <AlertDescription>{madeOptionalMessage(published.madeOptional)}</AlertDescription>
          </Alert>
        ) : null}
      </div>

      {!canRead || state.status === 'loading' ? (
        <div className="space-y-3" aria-busy="true">
          <span role="status" className="sr-only">
            Cargando
          </span>
          <SkeletonBlock className="h-64" />
        </div>
      ) : state.status === 'error' ? (
        <Alert
          variant="error"
          icon={<CircleAlert />}
          action={
            <Button type="button" variant="secondary" size="lg" onClick={() => void load()}>
              {COPY.retry}
            </Button>
          }
        >
          <AlertTitle>{COPY.loadError}</AlertTitle>
          <AlertDescription>{COPY.loadErrorHint}</AlertDescription>
        </Alert>
      ) : (
        <>
          {!canManage ? <SettingsReadOnlyNotice /> : null}
          <Card className="p-4 md:p-5">
            <ul
              aria-label={COPY.listLabel}
              className="divide-y divide-iwana-neutral-200 dark:divide-dark-border"
            >
              {state.data.map(({ workType, current }) => {
                const action = canManage ? (current ? COPY.change : COPY.create) : COPY.view;
                return (
                  <li
                    key={workType}
                    className="flex flex-wrap items-center justify-between gap-3 py-4 first:pt-0 last:pb-0"
                  >
                    <div className="min-w-0 flex-1 basis-60">
                      <h2 className="text-sm font-semibold text-iwana-primary dark:text-white/90">
                        {workTypeLabel(workType)}
                      </h2>
                      <div className="break-words text-sm text-iwana-neutral-800 dark:text-iwana-neutral-300">
                        {current ? (
                          <>
                            <p>{versionSummary(current)}</p>
                            <p>{requiredCountText(current.requirements)}</p>
                          </>
                        ) : (
                          <p className="flex gap-1">
                            <CircleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
                            {COPY.none}
                          </p>
                        )}
                      </div>
                    </div>
                    {canManage || current ? (
                      <Button
                        ref={(node) => {
                          if (node) rowButtons.current.set(workType, node);
                          else rowButtons.current.delete(workType);
                        }}
                        type="button"
                        variant="secondary"
                        size="lg"
                        aria-label={`${action} la plantilla de ${workTypeLabel(workType).toLocaleLowerCase('es-CO')}`}
                        onClick={() => {
                          setPublished(null);
                          setEditing(workType);
                        }}
                      >
                        {action}
                      </Button>
                    ) : null}
                  </li>
                );
              })}
            </ul>
          </Card>
        </>
      )}
    </div>
  );
}
