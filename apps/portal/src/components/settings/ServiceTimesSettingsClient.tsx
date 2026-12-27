'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { AccessPermissionKey, type SlaPolicy } from '@iwana/shared';
import {
  Alert,
  AlertDescription,
  AlertTitle,
  Badge,
  Button,
  DataList,
  DataListItem,
  EmptyState,
  PageHeader,
  Panel,
  SkeletonBlock,
  StatusPage,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@iwana/ui';
import { CircleAlert, CircleCheck, Lock, Timer } from 'lucide-react';
import { usePermissions } from '@/components/access-control/permissions-context';
import { assuranceApi } from '@/lib/api-client';
import { ServiceRuleDialog, type RuleChange } from './ServiceRuleDialog';
import { invalidateSettingsSource } from './settings-cache';
import { SettingsReadOnlyNotice } from './SettingsReadOnlyNotice';
import {
  SERVICE_TIMES_COPY as COPY,
  formatDuration,
  formatGapMessage,
  formatScope,
  uncoveredPriorities,
} from './service-times-model';

type LoadState =
  | { status: 'loading' }
  | { status: 'error' }
  | { status: 'ready'; data: SlaPolicy[] };

export function ServiceTimesSettingsClient() {
  const { hasPermission, status: permissionsStatus } = usePermissions();
  const canRead = hasPermission(AccessPermissionKey.ASSURANCE_SLA_POLICIES_READ);
  const canManage = hasPermission(AccessPermissionKey.ASSURANCE_SLA_POLICIES_MANAGE);
  const [state, setState] = useState<LoadState>({ status: 'loading' });
  const [dialog, setDialog] = useState<{ policy: SlaPolicy | null; key: number } | null>(null);
  const [open, setOpen] = useState(false);
  const [notice, setNotice] = useState('');
  const listTitleRef = useRef<HTMLHeadingElement>(null);

  const load = useCallback(async () => {
    setState({ status: 'loading' });
    try {
      setState({ status: 'ready', data: await assuranceApi.slaPolicies.list() });
    } catch {
      setState({ status: 'error' });
    }
  }, []);

  useEffect(() => {
    if (canRead) void load();
  }, [canRead, load]);

  /** Relectura sin esqueleto: el diálogo sigue abierto encima. */
  const reload = useCallback(async () => {
    try {
      const data = await assuranceApi.slaPolicies.list();
      setState({ status: 'ready', data });
      return data;
    } catch {
      return null;
    }
  }, []);

  function openDialog(policy: SlaPolicy | null) {
    setNotice('');
    setDialog((current) => ({ policy, key: (current?.key ?? 0) + 1 }));
    setOpen(true);
  }

  async function done(change: RuleChange, saved: SlaPolicy) {
    invalidateSettingsSource('slaPolicies');
    // La lista se actualiza antes de cerrar: el foco solo vuelve a un control que sigue ahí.
    if (!(await reload())) {
      setState((current) => {
        if (current.status !== 'ready') return current;
        const others = current.data.filter((item) => item.id !== saved.id);
        return {
          status: 'ready',
          data:
            change === 'deactivated'
              ? others
              : change === 'created'
                ? [...others, saved]
                : current.data.map((item) => (item.id === saved.id ? saved : item)),
        };
      });
    }
    setOpen(false);
    setNotice(COPY[change]);
  }

  if (!canRead) {
    if (permissionsStatus !== 'loading') {
      return <StatusPage kind="forbidden" homeHref="/dashboard" linkComponent={Link} />;
    }
  }

  const loading = !canRead || state.status === 'loading';
  const policies = state.status === 'ready' ? state.data : [];
  const empty = state.status === 'ready' && policies.length === 0;
  const gaps = policies.length > 0 ? uncoveredPriorities(policies) : [];

  const changeButton = (policy: SlaPolicy) => (
    <Button
      type="button"
      variant="secondary"
      size="lg"
      aria-label={`${COPY.change} la regla: ${formatScope(policy)}`}
      onClick={() => openDialog(policy)}
    >
      {COPY.change}
    </Button>
  );

  return (
    <div className="space-y-6">
      <PageHeader
        title={COPY.title}
        description={COPY.description}
        actions={
          canManage && state.status === 'ready' && !empty ? (
            <Button type="button" size="lg" onClick={() => openDialog(null)}>
              {COPY.add}
            </Button>
          ) : undefined
        }
      />

      <div role="status">
        {notice ? (
          <Alert variant="success" density="compact" live="off" icon={<CircleCheck />}>
            <AlertTitle>{notice}</AlertTitle>
          </Alert>
        ) : null}
      </div>

      {loading ? (
        <div className="space-y-3" aria-busy="true">
          <span role="status" className="sr-only">
            Cargando
          </span>
          <SkeletonBlock className="h-16" />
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

          <Panel
            title={COPY.listTitle}
            titleRef={listTitleRef}
            description={empty ? undefined : COPY.precedence}
          >
            {empty ? (
              <EmptyState
                variant="block"
                icon={<Timer />}
                title={COPY.emptyTitle}
                message={COPY.emptyMessage}
                action={
                  canManage ? (
                    <Button type="button" size="lg" onClick={() => openDialog(null)}>
                      {COPY.emptyAction}
                    </Button>
                  ) : undefined
                }
              />
            ) : (
              <>
                <Table caption={COPY.listTitle} className="max-md:hidden">
                  <TableHeader>
                    <TableRow>
                      <TableHead>{COPY.scopeColumn}</TableHead>
                      <TableHead>{COPY.firstResponse}</TableHead>
                      <TableHead>{COPY.resolution}</TableHead>
                      {canManage ? (
                        <TableHead align="right">
                          <span className="sr-only">Acciones</span>
                        </TableHead>
                      ) : null}
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {policies.map((policy) => (
                      <TableRow key={policy.id}>
                        <TableCell rowHeader className="font-semibold">
                          {formatScope(policy)}
                        </TableCell>
                        <TableCell>{formatDuration(policy.firstResponseMinutes)}</TableCell>
                        <TableCell>{formatDuration(policy.resolutionMinutes)}</TableCell>
                        {canManage ? (
                          <TableCell className="text-right">{changeButton(policy)}</TableCell>
                        ) : null}
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
                <DataList label={COPY.listTitle} className="-mx-4 -mb-4">
                  {policies.map((policy) => (
                    <DataListItem
                      key={policy.id}
                      title={formatScope(policy)}
                      fields={[
                        {
                          label: COPY.firstResponse,
                          value: formatDuration(policy.firstResponseMinutes),
                        },
                        {
                          label: COPY.resolution,
                          value: formatDuration(policy.resolutionMinutes),
                        },
                      ]}
                      {...(canManage ? { meta: changeButton(policy) } : {})}
                    />
                  ))}
                </DataList>
              </>
            )}
          </Panel>

          {gaps.length > 0 ? (
            <Alert variant="warning" live="off" icon={<CircleAlert />}>
              <AlertTitle>{COPY.gapTitle}</AlertTitle>
              <AlertDescription>{formatGapMessage(gaps)}</AlertDescription>
            </Alert>
          ) : null}

          <Panel
            title={COPY.pqrTitle}
            actions={
              <Badge variant="neutral">
                <Lock aria-hidden="true" className="mr-1 size-3" />
                {COPY.pqrBadge}
              </Badge>
            }
          >
            <p className="text-sm text-iwana-primary dark:text-white/90">
              <strong className="font-semibold">{COPY.pqrTerm}</strong> para responder.
            </p>
            <p className="text-sm text-iwana-neutral-800 dark:text-iwana-neutral-300">
              {COPY.pqrDetail}
            </p>
          </Panel>
        </>
      )}

      {dialog && canManage ? (
        <ServiceRuleDialog
          key={dialog.key}
          open={open}
          policy={dialog.policy}
          policies={policies}
          onReload={reload}
          onClose={() => setOpen(false)}
          onDone={done}
          returnFocusFallbackRef={listTitleRef}
        />
      ) : null}
    </div>
  );
}
