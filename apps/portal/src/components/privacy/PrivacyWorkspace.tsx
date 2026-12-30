'use client';

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { AccessPermissionKey, LEGAL_APPROVAL_DECLARATION } from '@iwana/shared';
import {
  Alert,
  AlertDescription,
  AlertTitle,
  Badge,
  Button,
  Card,
  CardContent,
  Checkbox,
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  EmptyState,
  Input,
  ListRow,
  OperationalSidePeek,
  Panel,
  SectionAccordion,
  Select,
  SkeletonBlock,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  Textarea,
  PageHeader,
} from '@iwana/ui';
import { CheckCircle2, CircleAlert, Info, TriangleAlert } from 'lucide-react';
import { usePortalConfirmation } from '@/components/shared/use-portal-confirmation';
import { usePermissions } from '@/components/access-control/permissions-context';
import { ApiError, privacyApi } from '@/lib/api-client';
import type {
  LegalText,
  LegalTextType,
  LegalTextFormat,
  PurposeSetting,
  PrivacyIncident,
  PrivacyInventory,
  RequestKind,
  RequestStatus,
  RequestSummary,
} from '@iwana/shared';
import { FreshOnNavigation } from '@/components/shared/FreshOnNavigation';
import { ExpiredDataSurface } from './ExpiredDataSurface';
import { PrivacyRequestDetail } from './PrivacyRequestDetail';
import { RequestForm } from './RequestForm';
import { LegalTextContent } from './LegalTextContent';
import {
  formatCivilDate,
  formatLocalDateTime,
  getPurposeLabel,
  getDueLabel,
  getLabel,
  LEGAL_TEXT_TYPE_LABELS,
  PRIVACY_REQUEST_KINDS,
  PRIVACY_REQUEST_RIGHTS,
  PRIVACY_REQUEST_STATUSES,
} from './privacy-labels';

/** Supresiones negadas por un contrato que ya terminó: las decide una persona. */
const REVIEW_TASK = 'REVISAR_SUPRESION_NEGADA';

type Surface = 'requests' | 'expired' | 'legal' | 'incidents' | 'inventory';

const LEGAL_TEXT_TYPE_ORDER: LegalTextType[] = [
  'POLITICA_TRATAMIENTO',
  'AVISO_PRIVACIDAD',
  'AUTORIZACION',
  'CONTRATO_SERVICIO',
];

export interface LegalTextHistoryEntry {
  text: LegalText;
  replacedAt: string | null;
}

export interface LegalTextHistoryGroup {
  type: LegalTextType;
  entries: LegalTextHistoryEntry[];
}

export interface LegalTextVersionSections {
  current: LegalText[];
  history: LegalTextHistoryGroup[];
  historyCount: number;
}

export function buildLegalTextVersionSections(
  texts: readonly LegalText[],
): LegalTextVersionSections {
  const current: LegalText[] = [];
  const history: LegalTextHistoryGroup[] = [];

  for (const type of LEGAL_TEXT_TYPE_ORDER) {
    const versions = texts
      .filter((text) => text.type === type)
      .slice()
      .sort((left, right) => Date.parse(right.publishedAt) - Date.parse(left.publishedAt));
    const replaced = versions.flatMap((text, index) => {
      if (text.isCurrent) return [];
      return [{ text, replacedAt: versions[index - 1]?.publishedAt ?? null }];
    });

    current.push(...versions.filter((text) => text.isCurrent));
    if (replaced.length > 0) history.push({ type, entries: replaced });
  }

  return {
    current,
    history,
    historyCount: history.reduce((count, group) => count + group.entries.length, 0),
  };
}

const secondaryTextClass = 'text-iwana-neutral-800 dark:text-iwana-neutral-300';
const strongTextClass = 'text-iwana-primary dark:text-white/90';
const noticeIcons = {
  success: CheckCircle2,
  error: CircleAlert,
  warning: TriangleAlert,
  primary: Info,
} as const;

function Notice({
  variant,
  title,
  description,
  action,
}: {
  variant: keyof typeof noticeIcons;
  title: string;
  description?: ReactNode;
  action?: ReactNode;
}) {
  const Icon = noticeIcons[variant];
  return (
    <Alert variant={variant} icon={<Icon />} action={action}>
      <AlertTitle>{title}</AlertTitle>
      {description ? <AlertDescription>{description}</AlertDescription> : null}
    </Alert>
  );
}

function LegalTextRow({
  onOpen,
  ariaLabel,
  trailing,
  children,
}: {
  onOpen: () => void;
  ariaLabel?: string;
  trailing: ReactNode;
  children: ReactNode;
}) {
  return (
    <Card variant="soft">
      <ListRow size="lg" onClick={onOpen} {...(ariaLabel ? { 'aria-label': ariaLabel } : {})}>
        <span className="flex flex-wrap items-center justify-between gap-3">
          <span className="min-w-0 break-words">{children}</span>
          {trailing}
        </span>
      </ListRow>
    </Card>
  );
}
const surfaceLabels: Record<Surface, string> = {
  requests: 'Solicitudes',
  expired: 'Datos vencidos',
  legal: 'Textos legales',
  incidents: 'Incidentes',
  inventory: 'Inventario de bases',
};

function readSurface(value: string | null): Surface {
  return value === 'expired' || value === 'legal' || value === 'incidents' || value === 'inventory'
    ? value
    : 'requests';
}

function readRequestKind(value: string | null): RequestKind | '' {
  return PRIVACY_REQUEST_KINDS.find((item) => item.value === value)?.value ?? '';
}

function readRequestStatus(value: string | null): RequestStatus | '' {
  return PRIVACY_REQUEST_STATUSES.find((item) => item.value === value)?.value ?? '';
}

function RequestSummaryCard({ item, onOpen }: { item: RequestSummary; onOpen: () => void }) {
  const due = getDueLabel(item);
  const dueIcon = due.tone === 'error' ? '⚠' : due.tone === 'warning' ? '◷' : '✓';
  return (
    <Card>
      <ListRow size="lg" onClick={onOpen}>
        <span className="flex flex-wrap items-start justify-between gap-3">
          <span>
            <span className={`block font-semibold ${strongTextClass}`}>
              {getLabel(PRIVACY_REQUEST_KINDS, item.kind)} ·{' '}
              {getLabel(PRIVACY_REQUEST_RIGHTS, item.right)}
            </span>
            <span className={`mt-1 block text-sm ${secondaryTextClass}`}>
              Recibida {formatLocalDateTime(item.receivedAt)}
            </span>
          </span>
          <Badge size="md">{getLabel(PRIVACY_REQUEST_STATUSES, item.status)}</Badge>
        </span>
        {item.purpose ? (
          <span className={`mt-2 block text-sm ${secondaryTextClass}`}>
            Finalidad: {getPurposeLabel(item.purpose)}
          </span>
        ) : null}
        <span className="mt-2 flex flex-wrap items-center justify-between gap-2 text-sm">
          <Badge size="md" variant={due.tone} aria-label={`Vencimiento: ${due.label}`}>
            <span aria-hidden="true">{dueIcon} </span>
            {due.label}
          </Badge>
          <span className={secondaryTextClass}>
            Fecha límite: {formatCivilDate(item.extendedUntil ?? item.dueAt)}
          </span>
        </span>
      </ListRow>
    </Card>
  );
}

function RequestsSurface({
  canManage,
  canViewSensitive,
}: {
  canManage: boolean;
  canViewSensitive: boolean;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const search = useSearchParams();
  const kind = readRequestKind(search.get('kind'));
  const status = readRequestStatus(search.get('status'));
  const dueWithinDays = search.get('dueWithinDays') ?? '';
  const pendingTask = search.get('pendingTask') === REVIEW_TASK ? REVIEW_TASK : '';
  const cursor = search.get('cursor') ?? '';
  const page = Math.max(1, Number(search.get('page') ?? '1'));
  const [items, setItems] = useState<RequestSummary[]>([]);
  const [total, setTotal] = useState(0);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [createOpen, setCreateOpen] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(search.get('requestId'));
  const [creationNotice, setCreationNotice] = useState<string | null>(null);
  const previousCursors = useRef<string[]>([]);
  const [filters, setFilters] = useState({ kind, status, dueWithinDays, pendingTask });

  useEffect(
    () => setFilters({ kind, status, dueWithinDays, pendingTask }),
    [kind, status, dueWithinDays, pendingTask],
  );

  const replaceQuery = useCallback(
    (updates: Record<string, string | null>) => {
      const params = new URLSearchParams(search.toString());
      for (const [key, value] of Object.entries(updates)) {
        if (value) params.set(key, value);
        else params.delete(key);
      }
      router.replace(`${pathname}${params.size ? `?${params}` : ''}`, { scroll: false });
    },
    [pathname, router, search],
  );

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const result = await privacyApi.listRequests({
        ...(kind ? { kind } : {}),
        ...(status ? { status } : {}),
        ...(dueWithinDays ? { dueWithinDays: Number(dueWithinDays) } : {}),
        ...(pendingTask ? { pendingTask } : {}),
        ...(cursor ? { cursor } : {}),
        limit: 20,
      });
      setItems(result.data);
      setTotal(result.meta.total);
      setNextCursor(result.meta.nextCursor);
    } catch (loadError) {
      setError(
        loadError instanceof ApiError
          ? loadError.message
          : 'No fue posible cargar las solicitudes.',
      );
    } finally {
      setLoading(false);
    }
  }, [cursor, dueWithinDays, kind, pendingTask, status]);

  useEffect(() => {
    void load();
  }, [load]);

  const changeFilter = (
    name: 'kind' | 'status' | 'dueWithinDays' | 'pendingTask',
    value: string,
  ) => {
    if (name === 'kind') {
      const selected = readRequestKind(value);
      setFilters((current) => ({ ...current, kind: selected }));
    } else if (name === 'status') {
      const selected = readRequestStatus(value);
      setFilters((current) => ({ ...current, status: selected }));
    } else if (name === 'pendingTask') {
      setFilters((current) => ({ ...current, pendingTask: value === REVIEW_TASK ? value : '' }));
    } else {
      setFilters((current) => ({ ...current, dueWithinDays: value }));
    }
    previousCursors.current = [];
    replaceQuery({ [name]: value || null, cursor: null, page: null });
  };
  const openRequest = (id: string) => {
    setSelectedId(id);
    replaceQuery({ requestId: id });
  };

  return (
    <div className="space-y-4">
      <Panel
        title="Solicitudes de datos personales"
        description="Revisa plazos, actuaciones y tareas pendientes."
        actions={
          canManage ? (
            <Button onClick={() => setCreateOpen(true)}>Radicar solicitud</Button>
          ) : undefined
        }
      >
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <Select
            size="lg"
            label="Tipo"
            value={filters.kind}
            onChange={(event) => changeFilter('kind', event.target.value)}
            options={[
              { value: '', label: 'Todos los tipos' },
              ...PRIVACY_REQUEST_KINDS.map((item) => ({ value: item.value, label: item.label })),
            ]}
          />
          <Select
            size="lg"
            label="Estado"
            value={filters.status}
            onChange={(event) => changeFilter('status', event.target.value)}
            options={[
              { value: '', label: 'Todos los estados' },
              ...PRIVACY_REQUEST_STATUSES.map((item) => ({
                value: item.value,
                label: item.label,
              })),
            ]}
          />
          <Select
            size="lg"
            label="Vencimiento"
            value={filters.dueWithinDays}
            onChange={(event) => changeFilter('dueWithinDays', event.target.value)}
            options={[
              { value: '', label: 'Cualquier fecha' },
              { value: '2', label: 'En los próximos 2 días hábiles' },
            ]}
          />
          <Select
            size="lg"
            label="Tarea pendiente"
            value={filters.pendingTask}
            onChange={(event) => changeFilter('pendingTask', event.target.value)}
            options={[
              { value: '', label: 'Con o sin tareas' },
              { value: REVIEW_TASK, label: 'Supresiones por revisar' },
            ]}
          />
        </div>
      </Panel>

      {creationNotice ? (
        <Notice variant="success" title="Solicitud registrada" description={creationNotice} />
      ) : null}

      <div className="space-y-3" aria-busy={loading}>
        {loading && items.length === 0 ? (
          <div className="space-y-3" role="status">
            <span className="sr-only">Cargando solicitudes</span>
            <SkeletonBlock className="h-32" />
            <SkeletonBlock className="h-32" />
            <SkeletonBlock className="h-32" />
          </div>
        ) : null}
        {error ? (
          <Notice
            variant="error"
            title="No fue posible cargar las solicitudes"
            description={error}
            action={
              <Button variant="secondary" onClick={() => void load()}>
                Reintentar
              </Button>
            }
          />
        ) : null}
        {!loading && !error && items.length === 0 ? (
          <EmptyState
            variant="block"
            title={
              kind || status || dueWithinDays || pendingTask
                ? 'No hay solicitudes con estos filtros'
                : 'Aún no hay solicitudes'
            }
            message={
              kind || status || dueWithinDays || pendingTask
                ? 'Limpia los filtros para revisar todas las solicitudes.'
                : 'Las solicitudes radicadas aparecerán aquí con su fecha límite.'
            }
            action={
              kind || status || dueWithinDays || pendingTask ? (
                <Button
                  variant="secondary"
                  onClick={() => {
                    previousCursors.current = [];
                    replaceQuery({
                      kind: null,
                      status: null,
                      dueWithinDays: null,
                      pendingTask: null,
                      cursor: null,
                      page: null,
                    });
                  }}
                >
                  Limpiar filtros
                </Button>
              ) : null
            }
          />
        ) : null}
        {items.map((item) => (
          <RequestSummaryCard key={item.id} item={item} onOpen={() => openRequest(item.id)} />
        ))}
        {items.length ? (
          <Card variant="soft">
            <CardContent className="flex flex-wrap items-center justify-between gap-3">
              <p role="status" className={`text-sm ${secondaryTextClass}`}>
                Página {page} · {total} solicitudes en total
              </p>
              <div className="flex gap-2">
                <Button
                  variant="secondary"
                  disabled={page <= 1 || loading}
                  onClick={() => {
                    const previous = previousCursors.current.pop() ?? null;
                    replaceQuery({ cursor: previous, page: page > 2 ? String(page - 1) : null });
                  }}
                >
                  Anterior
                </Button>
                <Button
                  variant="secondary"
                  disabled={!nextCursor || loading}
                  onClick={() => {
                    if (!nextCursor) return;
                    previousCursors.current.push(cursor || '');
                    replaceQuery({ cursor: nextCursor, page: String(page + 1) });
                  }}
                >
                  Siguiente
                </Button>
              </div>
            </CardContent>
          </Card>
        ) : null}
      </div>

      <RequestForm
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        onCreated={(id, outcome) => {
          setCreateOpen(false);
          void load();
          setSelectedId(id);
          setCreationNotice(
            outcome.submittedKind === 'SUPLANTACION' && outcome.registeredKind === 'SUPLANTACION'
              ? `El reporte quedó registrado. ${outcome.suspendedContractCount} contratos impugnados fueron confirmados como suspendidos.`
              : outcome.submittedKind === 'SUPLANTACION'
                ? 'Sin contratos impugnados, el caso quedó registrado como reclamo.'
                : 'La solicitud quedó en la bandeja con su fecha límite.',
          );
        }}
        allowImpersonation={false}
      />
      <PrivacyRequestDetail
        requestId={selectedId}
        open={Boolean(selectedId)}
        onClose={() => {
          setSelectedId(null);
          replaceQuery({ requestId: null });
        }}
        canManage={canManage}
        canViewSensitive={canViewSensitive}
        onChanged={() => void load()}
      />
    </div>
  );
}

function LegalTextsSurface({ canManage }: { canManage: boolean }) {
  const { confirm, confirmation } = usePortalConfirmation();
  const [texts, setTexts] = useState<LegalText[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [type, setType] = useState<LegalTextType>('AUTORIZACION');
  const [version, setVersion] = useState('');
  const [content, setContent] = useState('');
  const [format, setFormat] = useState<LegalTextFormat>('MARKDOWN');
  const [legalApproved, setLegalApproved] = useState(false);
  const isContractTemplate = type === 'CONTRATO_SERVICIO';
  const [purposes, setPurposes] = useState<PurposeSetting[]>([]);
  const [savingPurposes, setSavingPurposes] = useState(false);
  const [url, setUrl] = useState('');
  const [saving, setSaving] = useState(false);
  const [selected, setSelected] = useState<LegalText | null>(null);
  const versionSections = useMemo(() => buildLegalTextVersionSections(texts), [texts]);
  const selectedHistory = selected
    ? versionSections.history
        .flatMap((group) => group.entries)
        .find((entry) => entry.text.id === selected.id)
    : undefined;

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setTexts(await privacyApi.listLegalTexts());
      if (canManage) setPurposes(await privacyApi.listPurposes());
    } catch {
      setError('No fue posible cargar los textos legales.');
    } finally {
      setLoading(false);
    }
  }, [canManage]);
  useEffect(() => {
    void load();
  }, [load]);

  const selectType = (next: LegalTextType) => {
    setType(next);
    setLegalApproved(false);
    setFormat(next === 'CONTRATO_SERVICIO' ? 'HTML' : 'MARKDOWN');
  };

  const save = async () => {
    if (
      !(await confirm({
        title: 'Publicar versión',
        description: `Vas a publicar la versión ${version.trim()} de ${LEGAL_TEXT_TYPE_LABELS[type]}. No se puede editar ni eliminar después. ${
          isContractTemplate
            ? 'Los nuevos contratos usarán esta plantilla.'
            : 'Las nuevas autorizaciones usarán este texto.'
        }`,
        confirmLabel: 'Publicar versión',
        cancelLabel: 'Volver',
        confirmVariant: 'primary',
      }))
    )
      return;
    setSaving(true);
    setError(null);
    try {
      await privacyApi.createLegalText({
        type,
        version: version.trim(),
        content,
        format,
        url: url.trim() || null,
        ...(isContractTemplate ? { legalApprovalDeclaration: LEGAL_APPROVAL_DECLARATION } : {}),
      });
      setCreating(false);
      setVersion('');
      setContent('');
      setUrl('');
      setLegalApproved(false);
      await load();
    } catch (saveError) {
      setError(
        saveError instanceof ApiError ? saveError.message : 'No fue posible publicar el texto.',
      );
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-4">
      {confirmation}
      <Panel
        title="Textos legales"
        description="Las versiones publicadas son inmutables. Para corregir una, publica otra versión."
        actions={
          canManage ? (
            <Button onClick={() => setCreating((open) => !open)}>
              {creating ? 'Cancelar' : 'Crear nueva versión'}
            </Button>
          ) : undefined
        }
      >
        <div className="space-y-4">
          {error ? (
            <Notice variant="error" title="No se completó la operación" description={error} />
          ) : null}
          {creating ? (
            <Card variant="soft">
              <CardContent className="space-y-3">
                <Select
                  size="lg"
                  label="Tipo"
                  value={type}
                  onChange={(event) => selectType(event.target.value as LegalTextType)}
                  options={Object.entries(LEGAL_TEXT_TYPE_LABELS).map(([value, label]) => ({
                    value,
                    label,
                  }))}
                />
                <Input
                  size="lg"
                  label="Versión"
                  maxLength={32}
                  value={version}
                  onChange={(event) => setVersion(event.target.value)}
                />
                <Textarea
                  label="Contenido"
                  rows={5}
                  maxLength={200000}
                  value={content}
                  onChange={(event) => setContent(event.target.value)}
                />
                <Select
                  size="lg"
                  label="Formato"
                  value={format}
                  onChange={(event) => setFormat(event.target.value as LegalTextFormat)}
                  options={
                    isContractTemplate
                      ? [{ value: 'HTML', label: 'HTML' }]
                      : [
                          { value: 'MARKDOWN', label: 'Texto con formato' },
                          { value: 'PLAIN', label: 'Texto simple' },
                        ]
                  }
                />
                <div>
                  <h3 className={`font-semibold ${strongTextClass}`}>Vista previa</h3>
                  <LegalTextContent content={content} format={format} />
                </div>
                <Input
                  size="lg"
                  label="Enlace opcional"
                  type="url"
                  value={url}
                  onChange={(event) => setUrl(event.target.value)}
                />
                {isContractTemplate ? (
                  <Checkbox
                    size="lg"
                    checked={legalApproved}
                    onChange={(event) => setLegalApproved(event.target.checked)}
                    label={
                      <span className="text-sm font-medium">
                        Aprobado por asesoría jurídica
                        <span className={`block font-normal ${secondaryTextClass}`}>
                          Declaro que esta plantilla de contrato fue revisada y aprobada por
                          asesoría jurídica. Sin esta declaración no se puede publicar.
                        </span>
                      </span>
                    }
                  />
                ) : null}
                <p className={`text-sm ${secondaryTextClass}`}>
                  Al publicar, el tipo, la versión y el contenido quedan inmutables.
                </p>
                <Button
                  disabled={
                    saving ||
                    !version.trim() ||
                    !content.trim() ||
                    (isContractTemplate && !legalApproved)
                  }
                  onClick={() => void save()}
                >
                  {saving ? 'Publicando…' : 'Publicar versión'}
                </Button>
              </CardContent>
            </Card>
          ) : null}
          {loading ? (
            <SkeletonBlock className="h-40" />
          ) : (
            <div className="space-y-4">
              <section aria-labelledby="current-legal-texts-heading" className="space-y-2">
                <h3
                  id="current-legal-texts-heading"
                  className={`text-sm font-semibold ${strongTextClass}`}
                >
                  Versiones vigentes
                </h3>
                {versionSections.current.length ? (
                  <div className="space-y-2">
                    {versionSections.current.map((text) => (
                      <LegalTextRow
                        key={text.id}
                        onOpen={() => setSelected(text)}
                        trailing={
                          <span className="flex items-center justify-end gap-2 whitespace-nowrap">
                            <Badge variant="lime" size="md">
                              Vigente
                            </Badge>
                            <Badge mono>{text.sha256.slice(0, 12)}…</Badge>
                          </span>
                        }
                      >
                        <strong>{LEGAL_TEXT_TYPE_LABELS[text.type]}</strong> · versión{' '}
                        {text.version}
                        <span className={`mt-1 block text-sm tabular-nums ${secondaryTextClass}`}>
                          {formatLocalDateTime(text.publishedAt)}
                        </span>
                      </LegalTextRow>
                    ))}
                  </div>
                ) : (
                  <EmptyState
                    variant="block"
                    title="No hay textos publicados"
                    message="Publica una versión para habilitar la captura de autorizaciones."
                  />
                )}
              </section>
              {versionSections.historyCount > 0 ? (
                <SectionAccordion
                  items={[
                    {
                      id: 'legal-text-history',
                      label: `Historial de versiones (${versionSections.historyCount})`,
                      children: (
                        <div className="space-y-5">
                          {versionSections.history.map((group) => (
                            <section
                              key={group.type}
                              aria-labelledby={`legal-text-history-${group.type}`}
                              className="space-y-2"
                            >
                              <h4
                                id={`legal-text-history-${group.type}`}
                                className={`text-sm font-semibold ${strongTextClass}`}
                              >
                                {LEGAL_TEXT_TYPE_LABELS[group.type]}
                              </h4>
                              <ul className="space-y-2">
                                {group.entries.map(({ text, replacedAt }) => (
                                  <li key={text.id}>
                                    <LegalTextRow
                                      ariaLabel={`${LEGAL_TEXT_TYPE_LABELS[text.type]} · versión ${text.version} · reemplazada`}
                                      onOpen={() => setSelected(text)}
                                      trailing={<Badge mono>{text.sha256.slice(0, 12)}…</Badge>}
                                    >
                                      <strong>{LEGAL_TEXT_TYPE_LABELS[text.type]}</strong> · versión{' '}
                                      {text.version}
                                      <span
                                        className={`mt-1 flex flex-wrap gap-x-3 text-sm ${secondaryTextClass}`}
                                      >
                                        <span>
                                          Publicada el {formatLocalDateTime(text.publishedAt)}
                                        </span>
                                        <span>
                                          Reemplazada el {formatLocalDateTime(replacedAt)}
                                        </span>
                                      </span>
                                    </LegalTextRow>
                                  </li>
                                ))}
                              </ul>
                            </section>
                          ))}
                        </div>
                      ),
                    },
                  ]}
                />
              ) : null}
            </div>
          )}
        </div>
      </Panel>
      {canManage ? (
        <Panel title="Finalidades que declara tu política">
          <div className="space-y-1">
            {purposes.map((item) => (
              <Checkbox
                size="lg"
                key={item.purpose}
                checked={item.enabled}
                disabled={savingPurposes || item.purpose === 'TRATAMIENTO_CONTRACTUAL'}
                onChange={(event) => {
                  setSavingPurposes(true);
                  void privacyApi
                    .updatePurposes({ items: [{ ...item, enabled: event.target.checked }] })
                    .then(setPurposes)
                    .catch(() => setError('No fue posible guardar las finalidades.'))
                    .finally(() => setSavingPurposes(false));
                }}
                label={`${getPurposeLabel(item.purpose)}${
                  item.purpose === 'TRATAMIENTO_CONTRACTUAL' ? ' · Siempre requerida' : ''
                }`}
              />
            ))}
          </div>
        </Panel>
      ) : null}
      <OperationalSidePeek
        open={selected !== null}
        onOpenChange={(open) => {
          if (!open) setSelected(null);
        }}
        title={
          selected ? `${LEGAL_TEXT_TYPE_LABELS[selected.type]} · versión ${selected.version}` : ''
        }
      >
        {selected ? (
          <div className="space-y-4">
            {selectedHistory ? (
              <Notice
                variant="primary"
                title="Versión reemplazada"
                description={`Esta versión fue reemplazada el ${formatLocalDateTime(selectedHistory.replacedAt)}. Ya no se usa para nuevas autorizaciones; se conserva como evidencia de lo que aceptaron los titulares`}
              />
            ) : null}
            <p>{formatLocalDateTime(selected.publishedAt)}</p>
            <p className="text-sm">
              Huella: <code className="break-all">{selected.sha256}</code>
            </p>
            <Button
              variant="secondary"
              onClick={() => void navigator.clipboard.writeText(selected.sha256)}
            >
              Copiar huella
            </Button>
            <LegalTextContent content={selected.content} format={selected.format} />
            {selected.url ? (
              <Button size="lg" asChild variant="link">
                <a href={selected.url} target="_blank" rel="noreferrer">
                  Abrir enlace del texto
                </a>
              </Button>
            ) : null}
          </div>
        ) : null}
      </OperationalSidePeek>
    </div>
  );
}

function IncidentsSurface() {
  const [items, setItems] = useState<PrivacyIncident[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [description, setDescription] = useState('');
  const [categories, setCategories] = useState('');
  const cancelReportRef = useRef<HTMLButtonElement>(null);
  const [reported, setReported] = useState<PrivacyIncident | null>(null);
  const [reportedAt, setReportedAt] = useState('');
  const [externalReference, setExternalReference] = useState('');
  const [saving, setSaving] = useState(false);

  const load = async () => {
    setLoading(true);
    setError(null);
    try {
      setItems(await privacyApi.listIncidents());
    } catch {
      setError('No fue posible cargar los incidentes.');
    } finally {
      setLoading(false);
    }
  };
  useEffect(() => {
    void load();
  }, []);
  const submitIncident = async () => {
    setSaving(true);
    setError(null);
    try {
      await privacyApi.createIncident({
        description: description.trim(),
        affectedCategories: categories
          .split(',')
          .map((v) => v.trim())
          .filter(Boolean),
      });
      setDescription('');
      setCategories('');
      await load();
    } catch (submitError) {
      setError(
        submitError instanceof ApiError
          ? submitError.message
          : 'No fue posible registrar el incidente.',
      );
    } finally {
      setSaving(false);
    }
  };
  const markReported = async () => {
    if (!reported) return;
    setSaving(true);
    setError(null);
    try {
      await privacyApi.reportIncident(reported.id, {
        reportedAt,
        externalReference: externalReference.trim(),
      });
      setReported(null);
      setExternalReference('');
      setReportedAt('');
      await load();
    } catch (submitError) {
      setError(
        submitError instanceof ApiError
          ? submitError.message
          : 'No fue posible marcar el incidente como reportado.',
      );
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-4">
      <Panel
        title="Incidentes de datos personales"
        description="Registra incidentes y controla el plazo para informar a la SIC."
      >
        <div className="grid gap-3">
          {error && !reported ? (
            <Notice variant="error" title="No se completó la operación" description={error} />
          ) : null}
          <Textarea
            label="Descripción"
            rows={5}
            maxLength={4000}
            value={description}
            onChange={(event) => setDescription(event.target.value)}
          />
          <Input
            size="lg"
            label="Categorías afectadas (separadas por coma)"
            value={categories}
            onChange={(event) => setCategories(event.target.value)}
          />
          <Button
            className="justify-self-start"
            disabled={saving || !description.trim() || !categories.trim()}
            onClick={() => void submitIncident()}
          >
            {saving ? 'Registrando…' : 'Registrar incidente'}
          </Button>
        </div>
      </Panel>
      <Panel title="Incidentes registrados">
        {loading ? (
          <SkeletonBlock className="h-40" />
        ) : items.length ? (
          <div className="space-y-3">
            {items.map((incident) => (
              <Card key={incident.id} variant="soft" role="article">
                <CardContent>
                  <div className="flex flex-wrap justify-between gap-3">
                    <div>
                      <h3 className={`font-semibold ${strongTextClass}`}>
                        Incidente detectado {formatLocalDateTime(incident.detectedAt)}
                      </h3>
                      <p className={`mt-1 text-sm ${secondaryTextClass}`}>
                        Vencimiento para informar a la SIC:{' '}
                        {formatCivilDate(incident.sicReportDueAt)}
                      </p>
                      <p className={`mt-1 text-sm ${secondaryTextClass}`}>
                        Categorías: {incident.affectedCategories.join(', ')}
                      </p>
                    </div>
                    <Badge size="md" variant={incident.reportedAt ? 'success' : 'warning'}>
                      {incident.reportedAt
                        ? `Reportado el ${formatCivilDate(incident.reportedAt)}`
                        : 'Pendiente de reporte'}
                    </Badge>
                  </div>
                  <p className={`mt-3 whitespace-pre-wrap text-sm ${secondaryTextClass}`}>
                    {incident.description}
                  </p>
                  {!incident.reportedAt ? (
                    <Button
                      className="mt-3"
                      variant="secondary"
                      onClick={() => {
                        setError(null);
                        setReported(incident);
                        setReportedAt(
                          new Date().toLocaleDateString('en-CA', { timeZone: 'America/Bogota' }),
                        );
                      }}
                    >
                      Marcar como reportado
                    </Button>
                  ) : null}
                </CardContent>
              </Card>
            ))}
          </div>
        ) : (
          <EmptyState
            variant="block"
            title="No hay incidentes registrados"
            message="Los incidentes aparecerán aquí para dar seguimiento a su reporte."
          />
        )}
      </Panel>
      <Dialog
        open={Boolean(reported)}
        onOpenChange={(nextOpen) => {
          if (!nextOpen && !saving) setReported(null);
        }}
      >
        <DialogContent size="md" busy={saving} initialFocusRef={cancelReportRef}>
          <DialogHeader>
            <DialogTitle>Marcar como reportado</DialogTitle>
            <DialogDescription>
              Esta acción registra el reporte realizado. No envía una notificación a la SIC desde
              iWana y no se puede repetir.
            </DialogDescription>
          </DialogHeader>
          <DialogBody>
            <div className="space-y-4">
              {error ? (
                <Notice variant="error" title="No se completó la operación" description={error} />
              ) : null}
              <Input
                size="lg"
                label="Fecha del reporte"
                type="date"
                value={reportedAt}
                onChange={(event) => setReportedAt(event.target.value)}
              />
              <Input
                size="lg"
                label="Referencia externa"
                maxLength={100}
                value={externalReference}
                onChange={(event) => setExternalReference(event.target.value)}
              />
            </div>
          </DialogBody>
          <DialogFooter>
            <Button
              ref={cancelReportRef}
              variant="secondary"
              disabled={saving}
              onClick={() => setReported(null)}
            >
              Cancelar
            </Button>
            <Button
              disabled={saving || !reportedAt || !externalReference.trim()}
              onClick={() => void markReported()}
            >
              {saving ? 'Guardando…' : 'Confirmar reporte'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

const INVENTORY_LABELS: Record<string, string> = {
  CLIENTES: 'Clientes',
  PROSPECTOS: 'Prospectos',
  PROVEEDORES: 'Proveedores',
  USUARIOS_SISTEMA: 'Usuarios del sistema',
};
function InventorySurface() {
  const [inventory, setInventory] = useState<PrivacyInventory | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const load = async () => {
    setLoading(true);
    setError(null);
    try {
      setInventory(await privacyApi.getInventory());
    } catch {
      setError('No fue posible cargar la declaración del inventario.');
    } finally {
      setLoading(false);
    }
  };
  useEffect(() => {
    void load();
  }, []);
  return (
    <Panel
      title="Inventario de bases de datos"
      description="Declaración de las bases, finalidades, retención y medidas de seguridad."
      actions={
        inventory ? (
          <p className={`text-sm ${secondaryTextClass}`}>
            Generado {formatLocalDateTime(inventory.generatedAt)}
          </p>
        ) : null
      }
    >
      {loading ? (
        <SkeletonBlock className="h-60" />
      ) : error ? (
        <Notice
          variant="error"
          title="No fue posible cargar el inventario"
          description={error}
          action={
            <Button variant="secondary" onClick={() => void load()}>
              Reintentar
            </Button>
          }
        />
      ) : inventory?.databases.length ? (
        <div className="grid gap-4 lg:grid-cols-2">
          {inventory.databases.map((database) => (
            <Card key={database.key} variant="soft" role="article">
              <CardContent className="space-y-3">
                <h3 className={`text-base font-semibold ${strongTextClass}`}>
                  {INVENTORY_LABELS[database.key]}
                </h3>
                <div>
                  <h4 className={`text-sm font-medium ${strongTextClass}`}>Categorías de datos</h4>
                  <p className={`text-sm ${secondaryTextClass}`}>
                    {database.categories.join(', ') || 'Sin categorías declaradas'}
                  </p>
                </div>
                <div>
                  <h4 className={`text-sm font-medium ${strongTextClass}`}>Finalidades</h4>
                  <p className={`text-sm ${secondaryTextClass}`}>
                    {database.purposes.map(getPurposeLabel).join(', ') ||
                      'Sin finalidades declaradas'}
                  </p>
                </div>
                <div>
                  <h4 className={`text-sm font-medium ${strongTextClass}`}>Retención</h4>
                  <ul className={`text-sm ${secondaryTextClass}`}>
                    {database.retention.map((retention) => (
                      <li key={retention.category}>
                        {retention.category}: {retention.years} años
                      </li>
                    ))}
                  </ul>
                </div>
                <p className={`text-sm ${secondaryTextClass}`}>
                  Datos sensibles: {database.hasSensitiveData ? 'Sí' : 'No declarados'}
                </p>
                <p className={`text-sm ${secondaryTextClass}`}>
                  Transferencias internacionales: Sin declaración registrada
                </p>
                <div>
                  <h4 className={`text-sm font-medium ${strongTextClass}`}>Medidas de seguridad</h4>
                  <ul className={`list-inside list-disc text-sm ${secondaryTextClass}`}>
                    {database.securityMeasures.map((measure) => (
                      <li key={measure}>{measure}</li>
                    ))}
                  </ul>
                </div>
              </CardContent>
            </Card>
          ))}
        </div>
      ) : (
        <EmptyState
          variant="block"
          title="No hay declaración disponible"
          message="El inventario aparecerá aquí cuando la API publique su declaración."
        />
      )}
    </Panel>
  );
}

export function PrivacyWorkspace() {
  const { status: permissionsStatus, hasPermission } = usePermissions();
  const canRead = hasPermission(AccessPermissionKey.PRIVACY_READ);
  const canManage = hasPermission(AccessPermissionKey.PRIVACY_MANAGE);
  const canViewSensitive = hasPermission(AccessPermissionKey.PRIVACY_REQUESTS_SENSITIVE_READ);
  const router = useRouter();
  const pathname = usePathname();
  const search = useSearchParams();
  const surface = readSurface(search.get('view'));
  const tabs = useMemo(
    () =>
      canManage
        ? (Object.entries(surfaceLabels) as Array<[Surface, string]>)
        : [
            ['requests', 'Solicitudes'] as [Surface, string],
            ['expired', 'Datos vencidos'] as [Surface, string],
            ['legal', 'Textos legales'] as [Surface, string],
          ],
    [canManage],
  );

  const setSurface = (next: Surface) => {
    const query = new URLSearchParams(search.toString());
    // «Datos vencidos» reutiliza `page`: al entrar o salir no se arrastra la posición de la otra lista.
    if (next === 'expired' || surface === 'expired')
      for (const key of ['section', 'type', 'page', 'cursor']) query.delete(key);
    if (next === 'requests') query.delete('view');
    else query.set('view', next);
    router.replace(`${pathname}${query.size ? `?${query}` : ''}`, { scroll: false });
  };

  if (permissionsStatus === 'loading')
    return (
      <div className="space-y-4" aria-busy="true">
        <SkeletonBlock className="h-20" />
        <SkeletonBlock className="h-72" />
      </div>
    );
  if (!canRead)
    return (
      <Notice
        variant="warning"
        title="No tienes acceso a privacidad"
        description="Solicita a una persona administradora el acceso a las solicitudes de datos personales."
      />
    );

  return (
    <div className="space-y-5 pb-6">
      <PageHeader
        title="Privacidad"
        description="Atiende solicitudes de datos personales y administra el cumplimiento."
      />
      <Tabs
        size="lg"
        variant="underline"
        value={surface}
        onValueChange={(next) => setSurface(readSurface(next))}
      >
        <TabsList aria-label="Secciones de privacidad">
          {tabs.map(([id, label]) => (
            <TabsTrigger key={id} value={id}>
              {label}
            </TabsTrigger>
          ))}
        </TabsList>
        <TabsContent value={surface}>
          {surface === 'requests' ? (
            <FreshOnNavigation>
              <RequestsSurface canManage={canManage} canViewSensitive={canViewSensitive} />
            </FreshOnNavigation>
          ) : null}
          {surface === 'expired' ? (
            <FreshOnNavigation>
              <ExpiredDataSurface canManage={canManage} />
            </FreshOnNavigation>
          ) : null}
          {surface === 'legal' ? <LegalTextsSurface canManage={canManage} /> : null}
          {surface === 'incidents' && canManage ? <IncidentsSurface /> : null}
          {surface === 'inventory' && canManage ? <InventorySurface /> : null}
        </TabsContent>
      </Tabs>
    </div>
  );
}
