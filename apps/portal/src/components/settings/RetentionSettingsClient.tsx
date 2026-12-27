'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { AccessPermissionKey } from '@iwana/shared';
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
import { CircleAlert, FolderArchive } from 'lucide-react';
import { usePermissions } from '@/components/access-control/permissions-context';
import { privacyApi } from '@/lib/api-client';
import { RETENTION_COPY as COPY, toRetentionRows, type RetentionRow } from './retention-catalog';

type LoadState =
  | { status: 'loading' }
  | { status: 'error' }
  | { status: 'ready'; rows: RetentionRow[] };

const term = (row: RetentionRow) =>
  row.term ?? <Badge variant="neutral">{COPY.undefinedTerm}</Badge>;

const detail = (row: RetentionRow) => (
  <>
    <span className="block">{row.startsAt}</span>
    {row.unused ? <span className="block">{COPY.unused}</span> : null}
  </>
);

/** Solo consulta (spec MOD00 §14.4): sin aviso de solo lectura, porque nadie cambia nada aquí. */
export function RetentionSettingsClient() {
  const { hasPermission, status: permissionsStatus } = usePermissions();
  const canRead = hasPermission(AccessPermissionKey.PRIVACY_READ);
  const [state, setState] = useState<LoadState>({ status: 'loading' });

  const load = useCallback(async () => {
    setState({ status: 'loading' });
    try {
      setState({
        status: 'ready',
        rows: toRetentionRows(await privacyApi.listRetentionPolicies()),
      });
    } catch {
      setState({ status: 'error' });
    }
  }, []);

  useEffect(() => {
    if (canRead) void load();
  }, [canRead, load]);

  if (!canRead && permissionsStatus !== 'loading') {
    return <StatusPage kind="forbidden" homeHref="/dashboard" linkComponent={Link} />;
  }

  const rows = state.status === 'ready' ? state.rows : [];

  return (
    <div className="space-y-6">
      <div className="space-y-2">
        <PageHeader title={COPY.title} description={COPY.description} />
        <p className="text-sm text-iwana-neutral-800 dark:text-iwana-neutral-300">{COPY.scope}</p>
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
      ) : rows.length === 0 ? (
        <Panel title={COPY.listTitle}>
          <EmptyState
            variant="block"
            icon={<FolderArchive />}
            title={COPY.emptyTitle}
            message={COPY.emptyMessage}
          />
        </Panel>
      ) : (
        <Panel title={COPY.listTitle}>
          <Table caption={COPY.listTitle} className="max-md:hidden">
            <TableHeader>
              <TableRow>
                <TableHead>{COPY.nameColumn}</TableHead>
                <TableHead>{COPY.termColumn}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((row) => (
                <TableRow key={row.id}>
                  <TableCell rowHeader>
                    <span className="block font-semibold">{row.name}</span>
                    <span className="block text-iwana-neutral-700 dark:text-iwana-neutral-400">
                      {detail(row)}
                    </span>
                  </TableCell>
                  <TableCell className="whitespace-nowrap font-semibold">{term(row)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
          <DataList label={COPY.listTitle} className="-mx-4 -mb-4">
            {rows.map((row) => (
              <DataListItem
                key={row.id}
                title={row.name}
                subtitle={detail(row)}
                fields={[{ label: COPY.termColumn, value: term(row) }]}
              />
            ))}
          </DataList>
        </Panel>
      )}
    </div>
  );
}
