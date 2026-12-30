'use client';

import { useCallback, useEffect, useId, useRef, useState } from 'react';
import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import {
  Alert,
  AlertDescription,
  Badge,
  Button,
  Card,
  EmptyState,
  Panel,
  SegmentedControl,
  Select,
  SkeletonBlock,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TablePager,
  TableRow,
  useToast,
} from '@iwana/ui';
import {
  AccessPermissionKey,
  RETENTION_CASE_TYPES,
  type RetentionCase,
  type RetentionCaseList,
  type RetentionCaseResult,
  type RetentionCaseSection,
  type RetentionCaseType,
} from '@iwana/shared';
import { usePermissions } from '@/components/access-control/permissions-context';
import { useAuth } from '@/components/auth/AuthProvider';
import { useSessionUser } from '@/components/auth/use-session-user';
import { privacyApi } from '@/lib/api-client';
import { ExpiredDataDialog } from './ExpiredDataDialog';
import {
  formatCivilDate,
  formatLocalDateTime,
  getRetentionReviewReasonLabel,
  RETENTION_CASE_TYPE_LABELS,
} from './privacy-labels';

const PAGE_SIZE = 20;
const RESOURCE = { singular: 'caso', plural: 'casos' };

const TYPE_FILTER_LABELS: Record<RetentionCaseType, string> = {
  TITULAR: 'Titulares',
  PROSPECT: 'Oportunidades',
  REQUEST: 'Solicitudes',
};

/** Tipo y referencia en el nombre accesible de cada acción de fila. */
const ROW_NOUNS: Record<RetentionCaseType, string> = {
  TITULAR: 'titular',
  PROSPECT: 'oportunidad',
  REQUEST: 'solicitud',
};

const secondaryClass = 'text-iwana-neutral-800 dark:text-iwana-neutral-300';
const cellClass = 'max-md:block max-md:border-b-0 max-md:py-1';

const reference = (item: RetentionCase) => item.targetId.slice(0, 8);

function readType(value: string | null): RetentionCaseType | '' {
  return RETENTION_CASE_TYPES.find((type) => type === value) ?? '';
}

function destination(
  item: RetentionCase,
  access: { subscribers: boolean; expedientes: boolean },
): { href: string; label: string; name: string } | null {
  const ref = reference(item);
  const request = item.requestId
    ? {
        href: `/dashboard/privacy?requestId=${encodeURIComponent(item.requestId)}`,
        label: 'Abrir solicitud',
        name:
          item.type === 'REQUEST'
            ? `Abrir solicitud ${ref}`
            : `Abrir solicitud del ${ROW_NOUNS[item.type]} ${ref}`,
      }
    : null;
  if (item.type === 'PROSPECT') {
    return access.expedientes
      ? {
          href: `/dashboard/crm/expedientes/${encodeURIComponent(item.targetId)}`,
          label: 'Abrir oportunidad',
          name: `Abrir oportunidad ${ref}`,
        }
      : request;
  }
  if (item.type === 'TITULAR' && item.subscriberId && access.subscribers) {
    return {
      href: `/dashboard/crm/subscribers/${encodeURIComponent(item.subscriberId)}`,
      label: 'Abrir ficha',
      name: `Abrir ficha del titular ${ref}`,
    };
  }
  return request;
}

export function ExpiredDataSurface({ canManage }: { canManage: boolean }) {
  const router = useRouter();
  const pathname = usePathname();
  const search = useSearchParams();
  const { hasPermission, hasAnyPermission } = usePermissions();
  const { user, isLoading: authLoading } = useAuth();
  const { toast } = useToast();
  const section: RetentionCaseSection = search.get('section') === 'review' ? 'review' : 'pending';
  const type = readType(search.get('type'));
  const page = Math.max(1, Number.parseInt(search.get('page') ?? '1', 10) || 1);
  const key = `${section}|${type}|${page}`;

  const [data, setData] = useState<{ key: string; list: RetentionCaseList } | null>(null);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [target, setTarget] = useState<RetentionCase | null>(null);
  const requestSequence = useRef(0);
  const pendingFocus = useRef<number | null>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const runningId = useId();

  const current = data?.key === key ? data.list : null;
  const summary = data?.list ?? null;
  const access = {
    subscribers: hasAnyPermission([
      AccessPermissionKey.CRM_SUBSCRIBERS_READ,
      AccessPermissionKey.CRM_SUBSCRIBERS_READ_ASSIGNED,
    ]),
    expedientes: hasPermission(AccessPermissionKey.CRM_EXPEDIENTES_READ),
  };

  const replaceQuery = useCallback(
    (updates: Record<string, string | null>) => {
      const params = new URLSearchParams(search.toString());
      for (const [name, value] of Object.entries(updates)) {
        if (value) params.set(name, value);
        else params.delete(name);
      }
      const query = params.toString();
      router.replace(`${pathname}${query ? `?${query}` : ''}`, { scroll: false });
    },
    [pathname, router, search],
  );

  const load = useCallback(async () => {
    const sequence = ++requestSequence.current;
    setLoading(true);
    setFailed(false);
    try {
      const list = await privacyApi.listRetentionCases({
        section,
        ...(type ? { type } : {}),
        page,
        limit: PAGE_SIZE,
      });
      if (sequence === requestSequence.current) setData({ key, list });
    } catch {
      if (sequence === requestSequence.current) setFailed(true);
    } finally {
      if (sequence === requestSequence.current) setLoading(false);
    }
  }, [key, page, section, type]);

  const sessionUser = useSessionUser(user, failed);
  useEffect(() => {
    if (authLoading || !sessionUser) return;
    void load();
  }, [authLoading, load, sessionUser]);

  // La página quedó vacía (se resolvió su último caso): se vuelve a la anterior.
  useEffect(() => {
    if (loading || !current || current.items.length || !current.total || page <= 1) return;
    const last = Math.max(1, Math.ceil(current.total / PAGE_SIZE));
    const previous = Math.min(page - 1, last);
    replaceQuery({ page: previous > 1 ? String(previous) : null });
  }, [current, loading, page, replaceQuery]);

  // Tras decidir, el foco pasa a la fila que ocupa el lugar de la resuelta o al título de la sección.
  useEffect(() => {
    const index = pendingFocus.current;
    if (index === null || loading || !current) return;
    if (!current.items.length && current.total > 0 && page > 1) return;
    pendingFocus.current = null;
    const rows = listRef.current?.querySelectorAll<HTMLElement>('[data-case-row]') ?? [];
    const row = rows[Math.min(index, rows.length - 1)];
    const control =
      row?.querySelector<HTMLElement>('button:not(:disabled)') ??
      row?.querySelector<HTMLElement>('a');
    (control ?? headingRef.current)?.focus();
  }, [current, loading, page]);

  const handleSuccess = (item: RetentionCase, result: RetentionCaseResult) => {
    pendingFocus.current = Math.max(0, current?.items.findIndex((row) => row.id === item.id) ?? 0);
    setTarget(null);
    toast({
      title: result.transferClassificationPending
        ? 'Datos eliminados. Falta clasificar el destino del traslado.'
        : item.type === 'TITULAR'
          ? 'Titular anonimizado'
          : item.type === 'PROSPECT'
            ? 'Oportunidad anonimizada'
            : 'Datos de la solicitud eliminados',
    });
    void load();
  };

  const running = summary?.dailyReview.state === 'RUNNING';
  const lastRunAt = summary?.dailyReview.lastRunAt ?? null;
  const transfers = summary?.counts.unclassifiedTransfers ?? 0;
  const sectionTitle = section === 'pending' ? 'Por decidir' : 'En revisión';
  const columns =
    section === 'pending'
      ? ['Tipo', 'Referencia', 'Plazo cumplido al', 'Acciones']
      : ['Tipo', 'Referencia', 'En la lista desde', 'Motivo de revisión', 'Acciones'];
  const pageCount = current ? Math.max(1, Math.ceil(current.total / PAGE_SIZE)) : 1;

  const cellLabel = (label: string) => <span className="md:sr-only">{label}: </span>;

  return (
    <div className="space-y-4">
      <Panel
        title="Datos vencidos"
        description={
          <>
            Estos datos cumplieron su plazo de conservación. Nada se borra hasta que una persona lo
            decida.
            {summary && (lastRunAt || summary.dailyReview.state === 'UNKNOWN') ? (
              <span className="mt-1 block">
                {lastRunAt
                  ? `Última revisión diaria: ${formatLocalDateTime(lastRunAt)}`
                  : 'No hay registro reciente de la revisión diaria'}
              </span>
            ) : null}
          </>
        }
      >
        <div className="space-y-3">
          {!canManage ? (
            <Alert variant="primary">
              <AlertDescription>
                Puedes consultar los casos. Para decidirlos se necesita el permiso de gestión de
                privacidad.
              </AlertDescription>
            </Alert>
          ) : null}
          {running ? (
            <Alert
              variant="primary"
              action={
                <Button size="lg" variant="secondary" onClick={() => void load()}>
                  Actualizar
                </Button>
              }
            >
              <AlertDescription id={runningId}>
                La revisión diaria está en ejecución. Podrás decidir cuando termine.
              </AlertDescription>
            </Alert>
          ) : null}
          {summary?.dailyReview.state === 'FAILED' ? (
            <Alert variant="warning">
              <AlertDescription>
                La última revisión diaria no terminó. La lista puede estar desactualizada.
              </AlertDescription>
            </Alert>
          ) : null}
          {transfers > 0 ? (
            <Alert
              variant="warning"
              action={
                <Button
                  size="lg"
                  variant="secondary"
                  onClick={() => replaceQuery({ type: 'REQUEST', page: null })}
                >
                  Ver solicitudes
                </Button>
              }
            >
              <AlertDescription>
                {transfers === 1
                  ? '1 solicitud tiene un traslado sin clasificar.'
                  : `${transfers} solicitudes tienen un traslado sin clasificar.`}{' '}
                Al eliminar sus datos, el destino se conserva y se crea una tarea para clasificarlo.
              </AlertDescription>
            </Alert>
          ) : null}
          <div className="flex flex-wrap items-end justify-between gap-3">
            <SegmentedControl
              aria-label="Secciones de datos vencidos"
              className="[&_[role=radio]]:h-11"
              wrap="scroll"
              value={section}
              onValueChange={(next) =>
                replaceQuery({ section: next === 'review' ? next : null, page: null })
              }
              options={[
                {
                  value: 'pending',
                  label: summary ? `Por decidir (${summary.counts.pending})` : 'Por decidir',
                },
                {
                  value: 'review',
                  label: summary ? `En revisión (${summary.counts.review})` : 'En revisión',
                },
              ]}
            />
            <div className="w-full sm:w-64">
              <Select
                size="lg"
                label="Tipo"
                value={type}
                onChange={(event) =>
                  replaceQuery({ type: readType(event.target.value) || null, page: null })
                }
                options={[
                  { value: '', label: 'Todos los tipos' },
                  ...RETENTION_CASE_TYPES.map((value) => ({
                    value,
                    label: TYPE_FILTER_LABELS[value],
                  })),
                ]}
              />
            </div>
          </div>
          <p role="status" className="sr-only">
            {summary
              ? `Por decidir: ${summary.counts.pending}. En revisión: ${summary.counts.review}.`
              : ''}
          </p>
        </div>
      </Panel>

      <div ref={listRef} className="space-y-3">
        <h3
          ref={headingRef}
          tabIndex={-1}
          className="rounded-sm text-sm font-semibold text-iwana-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus dark:text-white/90"
        >
          {sectionTitle}
        </h3>
        {failed ? (
          <Alert
            variant="error"
            action={
              <Button size="lg" variant="secondary" onClick={() => void load()}>
                Reintentar
              </Button>
            }
          >
            <AlertDescription>No fue posible cargar los datos vencidos</AlertDescription>
          </Alert>
        ) : null}
        {!current && !failed ? (
          <div className="space-y-2" role="status">
            <span className="sr-only">Cargando datos vencidos</span>
            {Array.from({ length: 5 }, (_, index) => (
              <SkeletonBlock key={index} className="h-14" />
            ))}
          </div>
        ) : null}
        {current && !current.items.length && !current.total ? (
          <EmptyState
            variant="block"
            message={
              type
                ? 'No hay casos de este tipo'
                : section === 'pending'
                  ? 'No hay datos por decidir. Cuando un plazo se cumpla, el caso aparecerá aquí después de la revisión diaria.'
                  : 'No hay casos en revisión.'
            }
            action={
              type ? (
                <Button
                  size="lg"
                  variant="secondary"
                  onClick={() => replaceQuery({ type: null, page: null })}
                >
                  Quitar filtro
                </Button>
              ) : null
            }
          />
        ) : null}
        {current?.items.length ? (
          <Card padding="none" className="overflow-hidden">
            <Table
              caption={`Datos vencidos: ${sectionTitle.toLowerCase()}`}
              className="max-md:[&>table]:block"
              busy={loading}
              busyLabel="Actualizando datos vencidos…"
            >
              <TableHeader className="max-md:sr-only">
                <tr>
                  {columns.map((label) => (
                    <TableHead key={label}>{label}</TableHead>
                  ))}
                </tr>
              </TableHeader>
              <TableBody className="max-md:block">
                {current.items.map((item) => {
                  const link = destination(item, access);
                  const actionable =
                    canManage && (item.status === 'PENDING' || item.status === 'FAILED');
                  const action =
                    item.status === 'FAILED'
                      ? 'Reintentar'
                      : item.type === 'REQUEST'
                        ? 'Eliminar datos'
                        : 'Anonimizar';
                  const actionName =
                    item.status !== 'FAILED' && item.type === 'REQUEST'
                      ? `Eliminar datos de la solicitud ${reference(item)}`
                      : `${action} ${ROW_NOUNS[item.type]} ${reference(item)}`;
                  return (
                    <TableRow
                      key={item.id}
                      data-case-row=""
                      className="max-md:block max-md:h-auto max-md:border-b max-md:border-line-subtle max-md:py-2"
                    >
                      <TableCell className={cellClass}>
                        <span className="flex flex-wrap items-center gap-2">
                          {cellLabel('Tipo')}
                          {RETENTION_CASE_TYPE_LABELS[item.type]}
                          {item.transferUnclassified ? (
                            <Badge variant="warning" size="md">
                              Traslado sin clasificar
                            </Badge>
                          ) : null}
                        </span>
                      </TableCell>
                      <TableCell className={cellClass}>
                        {cellLabel('Referencia')}
                        <span className="font-mono tabular-nums">{reference(item)}</span>
                      </TableCell>
                      {section === 'pending' ? (
                        <TableCell className={`${cellClass} ${secondaryClass}`}>
                          {cellLabel('Plazo cumplido al')}
                          {formatCivilDate(item.eligibleOn)}
                        </TableCell>
                      ) : (
                        <>
                          <TableCell className={`${cellClass} ${secondaryClass}`}>
                            {cellLabel('En la lista desde')}
                            {formatLocalDateTime(item.listedAt)}
                          </TableCell>
                          <TableCell className={`${cellClass} ${secondaryClass}`}>
                            {cellLabel('Motivo de revisión')}
                            {getRetentionReviewReasonLabel(item.reviewReason)}
                            {item.status === 'FAILED' ? (
                              <Badge variant="error" size="md" className="ml-2">
                                Intento fallido
                              </Badge>
                            ) : null}
                          </TableCell>
                        </>
                      )}
                      <TableCell className={cellClass}>
                        <span className="flex flex-wrap items-center gap-2">
                          {link ? (
                            <Button asChild variant="link" size="lg">
                              <Link href={link.href} aria-label={link.name}>
                                {link.label}
                              </Link>
                            </Button>
                          ) : null}
                          {actionable ? (
                            <Button
                              size="lg"
                              variant="secondary"
                              aria-label={actionName}
                              disabled={running}
                              {...(running ? { 'aria-describedby': runningId } : {})}
                              onClick={() => setTarget(item)}
                            >
                              {action}
                            </Button>
                          ) : null}
                        </span>
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
            <TablePager
              page={page}
              pageCount={pageCount}
              onPageChange={(next) => replaceQuery({ page: next > 1 ? String(next) : null })}
              from={(page - 1) * PAGE_SIZE + 1}
              to={(page - 1) * PAGE_SIZE + current.items.length}
              total={current.total}
              resource={RESOURCE}
              loading={loading}
            />
          </Card>
        ) : null}
      </div>

      {target ? (
        <ExpiredDataDialog
          item={target}
          onClose={() => setTarget(null)}
          onSuccess={handleSuccess}
          onStale={() => void load()}
          returnFocusFallbackRef={headingRef}
        />
      ) : null}
    </div>
  );
}
