'use client';

import Link from 'next/link';
import {
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type ComponentProps,
  type FocusEvent,
  type HTMLAttributes,
  type ReactNode,
} from 'react';
import type { ButtonProps } from '@iwana/ui';
import {
  Alert,
  AlertDescription,
  AlertTitle,
  Badge,
  Button,
  Card,
  CardContent,
  Checkbox,
  EmptyState,
  FieldList,
  FieldRow,
  Input,
  Select,
  SkeletonBlock,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  Textarea,
  Timeline,
  cn,
  toneTextVariants,
  type TimelineItem,
} from '@iwana/ui';
import {
  AccessPermissionKey,
  EXECUTION_ORDER_NUMBER_PATTERN,
  SlaBreachStatus,
  TicketFieldDecision,
  TicketStatus,
  TicketSubjectType,
  TicketTimelineEventType,
  TicketType,
  type ExecutionOrderLookupResponse,
  type LinkExecutionOrderBody,
  type TicketPartyRef,
  getInitials,
} from '@iwana/shared';
import {
  COMMENT_AUTHOR_TONES,
  buildCommentAuthorTones,
  commentAuthorToneKey,
} from './comment-author-tone';
import type {
  AssuranceCommentSubmission,
  AssuranceTicket,
  AssuranceTicketComment,
  AssuranceTimelineEvent,
  AssignAssuranceTicketDto,
  CorrectPqrReceivedAtDto,
  InternalUser,
  RequestAssuranceFieldServiceDto,
  TransitionAssuranceTicketDto,
} from '@/lib/api-client';
import { ApiError, assuranceApi } from '@/lib/api-client';
import {
  EXECUTION_ORDERS_READ_PERMISSIONS,
  hasAnyOf,
} from '@/components/access-control/permission-groups';
import { usePermissions } from '@/components/access-control/permissions-context';
import { ORGANIZATION_SETTINGS_COPY } from '@/components/settings/mod00-settings-labels';
import {
  EXECUTION_ORDER_RESULT_LABELS,
  EXECUTION_ORDER_STATUS_LABELS,
} from '@/components/operations/operations-labels';
import {
  getScheduledEventId,
  getVisitRequestStatusLabel,
} from '@/components/scheduling/pending-visits-ui';
import {
  ASSURANCE_EMPTY_QUEUE_LABEL,
  ASSURANCE_QUEUE_OPTIONS,
  ASSURANCE_TICKET_STATUS_OPTIONS,
  ASSURANCE_UNASSIGNED_LABEL,
  ASSURANCE_UNAVAILABLE_ASSIGNEE_LABEL,
  ASSURANCE_UNLINKED_WORK_ORDER_LABEL,
  formatAssuranceDateTime,
  formatAssuranceReference,
  getAssuranceAssigneeLabel,
  getAssuranceCommentAuthorName,
  getAssuranceFieldDecisionLabel,
  getAssuranceQueueLabel,
  getAssuranceRequesterTypeLabel,
  getAssuranceSlaStatusLabel,
  getAssuranceSlaStatusVariant,
  getAssuranceSourceLabel,
  getAssuranceSubjectTypeLabel,
  getAssuranceTicketPriorityLabel,
  getAssuranceTicketPriorityVariant,
  getAssuranceTicketStatusLabel,
  getAssuranceTicketStatusVariant,
  getAssuranceTicketTypeLabel,
  getAssuranceThreadLine,
  getAssuranceTimelineDescription,
  getAssuranceTimelineEventLabel,
  getAssuranceUserDisplayName,
} from './assurance-labels';
import {
  PQR_RECEIVED_AT_REASON_MIN_LENGTH,
  bogotaDateTimeInputToIso,
  formatPqrDateTime,
  formatTicketVisitWindow,
  isTerminalTicket,
  toBogotaDateTimeInputValue,
} from './assurance-ticket-model';
import {
  getTicketExecutionOrderHref,
  getTicketPartyProfileHref,
  getTicketVisitHref,
} from './assurance-ticket-links';
import { ASSIGNMENT_NOTE_MAX_LENGTH, withAssignmentNote } from './AssigneeReassignControl';
import { TicketAttachmentList } from './TicketAttachmentList';
import { TicketAttachmentPicker } from './TicketAttachmentPicker';
import { formatTicketAttachmentCount } from './ticket-attachments';

/** Valor del selector para «Sin asignar» (el componente Select no admite valor vacío). */
const UNASSIGNED_OPTION_VALUE = '__unassigned__';

/** Partes del detalle: el contenedor (panel o página) decide dónde va cada una. */
export interface AssuranceTicketDetailParts {
  content: ReactNode;
  /** Redactor; `undefined` sin `canOperate` o mientras no hay ticket cargado. */
  composer: ReactNode | undefined;
}

export interface AssuranceTicketDetailProps {
  ticket: AssuranceTicket | null;
  comments: AssuranceTicketComment[];
  timeline: AssuranceTimelineEvent[];
  assignees: InternalUser[];
  isLoading: boolean;
  error: string | null;
  actionFeedback: string | null;
  actionError: string | null;
  isCommentSubmitting: boolean;
  isTransitionSubmitting: boolean;
  isAssignmentSubmitting: boolean;
  isFieldServiceSubmitting: boolean;
  isLinkingWorkOrder: boolean;
  canManage: boolean;
  canOperate: boolean;
  onCreateLinkedTask?: () => void;
  /**
   * Crear un ticket nuevo del mismo cliente desde un ticket cerrado o cancelado (spec 2026-11-20
   * ticket cerrado §2). Solo lo pasa el contenedor cuando quien lo ve puede crear tickets.
   */
  onCreateFollowUpTicket?: ((ticket: AssuranceTicket) => void) | undefined;
  /** Enlace «Abrir en página» en la cabecera de acciones (solo en el panel, spec §3 K). */
  openInPageHref?: string | undefined;
  /** Texto del estado «Ticket no disponible»; cambia según el contenedor. */
  emptyDescription?: string | undefined;
  children: (parts: AssuranceTicketDetailParts) => ReactNode;
  /** Devuelve `false` si no se guardó: el formulario conserva el texto y los archivos. */
  onAddComment: (payload: AssuranceCommentSubmission) => Promise<boolean | void>;
  onTransitionStatus: (payload: TransitionAssuranceTicketDto) => Promise<unknown>;
  onAssign: (payload: AssignAssuranceTicketDto) => Promise<unknown>;
  onRequestFieldService: (payload: RequestAssuranceFieldServiceDto) => Promise<unknown>;
  /** Vínculo de la orden de trabajo (de ejecución) encontrada por número (spec §3 L, D4). */
  onLinkWorkOrder: (payload: LinkExecutionOrderBody) => Promise<unknown>;
  /**
   * Titular de la ficha desde la que se abre el ticket (solo la ficha del suscriptor). Si el caso
   * está relacionado con ese mismo titular, «Relacionado con» no se repite (spec 2026-11-20 CA-5).
   */
  contextSubscriberId?: string | undefined;
  /**
   * Quien consulta puede fijar el código de operador del CUN (administrador): con el CUN
   * pendiente ve el aviso con el enlace a Configuración (spec MOD10 2026-11-29 §3.1.5).
   */
  canConfigurePqrOperatorCode?: boolean | undefined;
  /**
   * Quien consulta corrige la fecha de presentación de una PQR abierta (clave
   * `assurance.tickets.pqr_received_at.correct`, por defecto solo administrador; spec MOD10
   * 2026-11-29 §3.2.2). El botón aparece solo si además llega `onCorrectPqrReceivedAt`.
   */
  canCorrectPqrReceivedAt?: boolean | undefined;
  onCorrectPqrReceivedAt?: ((payload: CorrectPqrReceivedAtDto) => Promise<unknown>) | undefined;
  isPqrReceivedAtSubmitting?: boolean | undefined;
}

/** Motivo para no guardar la corrección: fecha vacía, futura o igual a la vigente. */
function getPqrReceivedAtInputError(
  value: string,
  ticket: Pick<AssuranceTicket, 'pqrReceivedAt' | 'createdAt'>,
): string | null {
  if (!value) return 'Indica la fecha de presentación.';
  if (value > toBogotaDateTimeInputValue(new Date())) {
    return 'La fecha de presentación no puede ser futura.';
  }
  if (value === toBogotaDateTimeInputValue(new Date(ticket.pqrReceivedAt ?? ticket.createdAt))) {
    return 'Es la fecha que ya tiene la PQR; cámbiala para corregirla.';
  }
  return null;
}

/** Configuración de la empresa, donde vive el código de operador del CUN. */
const PQR_OPERATOR_CODE_SETTINGS_HREF = '/dashboard/settings/organization';

/** Control que disparó la última acción: su mensaje se pinta a su lado (spec MOD10 §3 H). */
type ActionSource =
  | 'status'
  | 'assignment'
  | 'fieldService'
  | 'workOrder'
  | 'comment'
  | 'pqrReceivedAt';

/** Búsqueda de la orden por número (spec §3 L). */
type OrderLookup =
  | { kind: 'idle' }
  | { kind: 'searching' }
  | { kind: 'invalid' }
  | { kind: 'error'; message: string }
  | { kind: 'found'; order: ExecutionOrderLookupResponse };

/** Texto de apoyo del riel; con `id` describe su control. */
function SupportText({
  as: Tag = 'p',
  className,
  ...props
}: { as?: 'p' | 'span' } & HTMLAttributes<HTMLElement>) {
  return (
    <Tag
      className={cn('text-xs text-iwana-neutral-700 dark:text-iwana-neutral-400', className)}
      {...props}
    />
  );
}

/** Sección del riel en un panel: el separador es el `divide-y` del cuerpo (dictamen D3 §2). */
function RailSection({
  as: Tag = 'section',
  ...props
}: { as?: 'section' | 'div' } & HTMLAttributes<HTMLElement>) {
  return (
    <Tag
      className="space-y-1.5 border-t border-line-subtle px-4 py-2 first:border-t-0"
      {...props}
    />
  );
}

function RailTitle({ className, ...props }: HTMLAttributes<HTMLHeadingElement>) {
  return (
    <h3
      className={cn(
        'text-xs font-semibold uppercase tracking-wider text-iwana-neutral-700 dark:text-iwana-neutral-400',
        className,
      )}
      {...props}
    />
  );
}

/** Formulario en línea de una acción del riel. */
function InlineForm(props: HTMLAttributes<HTMLDivElement>) {
  const { children, ...rest } = props;
  return (
    <Card variant="soft" density="compact" {...rest}>
      <CardContent className="space-y-3">{children}</CardContent>
    </Card>
  );
}

/** Cuerpo con riel (spec MOD05 §8.6, D5): con contenedor < 48rem el riel se apila antes del hilo. */
function DetailBody(props: HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      className="flex flex-col gap-4 @3xl:grid @3xl:grid-cols-[minmax(0,1fr)_20rem] @3xl:gap-6"
      {...props}
    />
  );
}

/** Enlace de acción del riel (cabecera densa). */
function RailLink({ className, ...props }: ComponentProps<typeof Link>) {
  return (
    <Button asChild variant="link" className={className}>
      <Link {...props} />
    </Button>
  );
}

const ORDER_NUMBER_EXAMPLE = 'OTE-20261116-001';

/** Motivo de un destino bloqueado, en lenguaje de usuario (contrato `blockedReason`). */
const TRANSITION_BLOCKED_REASON_TEXT = {
  PQR_RECORD_INCOMPLETE: 'primero completa el registro de la PQR',
} as const;

function canRequestFieldService(status: string | null | undefined): boolean {
  return status === TicketStatus.IN_PROGRESS || status === TicketStatus.PENDING_INTERNAL;
}

function joinLabels(labels: string[]): string {
  if (labels.length <= 1) return labels.join('');
  return `${labels.slice(0, -1).join(', ')} y ${labels[labels.length - 1]}`;
}

function ActionMessages({
  feedback,
  error,
}: {
  feedback: string | null;
  error: string | null;
}): ReactNode {
  if (!feedback && !error) {
    return null;
  }
  return (
    <div className="space-y-2">
      {feedback ? (
        <Alert variant="success" density="compact" live="polite">
          <AlertTitle>Operación completada</AlertTitle>
          <AlertDescription>{feedback}</AlertDescription>
        </Alert>
      ) : null}
      {error ? (
        <Alert variant="error" density="compact" live="polite">
          <AlertTitle>No fue posible aplicar la acción</AlertTitle>
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      ) : null}
    </div>
  );
}

function TicketPanelSkeleton() {
  return (
    <div aria-busy="true" className="@container space-y-4">
      <span className="sr-only">Cargando el ticket…</span>
      <div aria-hidden="true" className="flex flex-wrap items-center gap-2">
        <SkeletonBlock className="h-6 w-32 rounded-full" />
        <SkeletonBlock className="h-6 w-24 rounded-full" />
        <SkeletonBlock className="h-6 w-20 rounded-full" />
        <SkeletonBlock className="h-8 w-56 rounded-xl sm:ml-auto" />
      </div>
      <DetailBody aria-hidden="true">
        <Card density="compact" padding="none" className="@3xl:col-start-2 @3xl:row-start-1">
          {Array.from({ length: 4 }, (_, index) => (
            <RailSection key={index} as="div">
              <SkeletonBlock className="h-16 rounded-lg" />
            </RailSection>
          ))}
        </Card>
        <div className="space-y-3 @3xl:col-start-1 @3xl:row-start-1">
          <SkeletonBlock className="h-9 w-64 rounded-xl" />
          <SkeletonBlock className="h-20 rounded-xl" />
        </div>
      </DetailBody>
    </div>
  );
}

/**
 * Nombre de una parte del ticket (spec §3 L). Con nombre: el nombre (enlazado a su ficha si hay
 * permiso) y el tipo como texto de apoyo. Sin nombre (protegido, sin permiso o sin dato): el tipo,
 * como antes. El nombre es texto: React lo escapa.
 */
function TicketPartyValue({
  party,
  typeLabel,
  hasPermission,
}: {
  party: TicketPartyRef | null | undefined;
  typeLabel: string;
  hasPermission: (permission: AccessPermissionKey) => boolean;
}) {
  const name = party?.nameState === 'AVAILABLE' ? party.displayName?.trim() : null;
  if (!name) return <>{typeLabel}</>;
  const href = getTicketPartyProfileHref(party?.profile, hasPermission);
  return (
    <span className="flex min-w-0 flex-wrap items-baseline gap-x-1.5">
      {href ? (
        <RailLink href={href} className="self-start">
          {name}
        </RailLink>
      ) : (
        <span>{name}</span>
      )}
      <SupportText as="span">{typeLabel}</SupportText>
    </span>
  );
}

/** Fecha de la línea compacta (dictamen D3 §5); sin valor muestra su texto de vacío. */
function TicketDate({
  label,
  emptyLabel,
  children,
}: {
  label: string;
  emptyLabel?: string;
  children: ReactNode;
}) {
  return (
    <div className="mr-3 inline-block whitespace-nowrap">
      <dt className="mr-1 inline text-iwana-neutral-700 dark:text-iwana-neutral-400">{label}</dt>
      <dd
        className={cn(
          'inline tabular-nums',
          children
            ? 'text-iwana-primary dark:text-white/90'
            : 'text-iwana-neutral-700 dark:text-iwana-neutral-400',
        )}
      >
        {children ?? emptyLabel}
      </dd>
    </div>
  );
}

/** Enlace «Ver» al final de una fila; su nombre accesible nombra el dato (§8.2). */
function RowLink({ href, label }: { href: string | null; label: string }) {
  if (!href) return null;
  return (
    <RailLink href={href} aria-label={label}>
      Ver
    </RailLink>
  );
}

/**
 * Contenido del detalle del ticket (spec MOD10 §3 A–L): cabecera con estado, cuerpo a dos columnas
 * (descripción e hilo a la izquierda; riel Personas, Atención, Visita y orden de trabajo, Adjuntos
 * y Registro a la derecha), redactor y mensajes. Lo usan el panel (`AssuranceTicketDrawer`) y la
 * página propia (`/dashboard/assurance/tickets/[id]`).
 */
export function AssuranceTicketDetail({
  ticket,
  comments,
  timeline,
  assignees,
  isLoading,
  error,
  actionFeedback,
  actionError,
  isCommentSubmitting,
  isTransitionSubmitting,
  isAssignmentSubmitting,
  isFieldServiceSubmitting,
  isLinkingWorkOrder,
  canManage,
  canOperate,
  onCreateLinkedTask,
  onCreateFollowUpTicket,
  openInPageHref,
  emptyDescription = 'Selecciona otro caso desde la tabla para consultar su trazabilidad operativa.',
  children,
  onAddComment,
  onTransitionStatus,
  onAssign,
  onRequestFieldService,
  onLinkWorkOrder,
  contextSubscriberId,
  canConfigurePqrOperatorCode = false,
  canCorrectPqrReceivedAt = false,
  onCorrectPqrReceivedAt,
  isPqrReceivedAtSubmitting = false,
}: AssuranceTicketDetailProps) {
  const { hasPermission, status: permissionsStatus } = usePermissions();
  const [commentBody, setCommentBody] = useState('');
  const [commentIsInternal, setCommentIsInternal] = useState(true);
  // Sin permiso de leer internos no se ofrece la casilla: su nota saldría oculta para él mismo.
  // Falla cerrado: con permisos sin resolver se asume interno; si no lo tiene, el servidor responde 403.
  const canMarkInternal =
    permissionsStatus !== 'ready' ||
    hasPermission(AccessPermissionKey.ASSURANCE_TICKETS_INTERNAL_COMMENTS_READ);
  const audienceIsInternal = canMarkInternal && commentIsInternal;
  const [commentFiles, setCommentFiles] = useState<File[]>([]);
  const [composerFocused, setComposerFocused] = useState(false);
  const [nextStatus, setNextStatus] = useState('');
  const [statusNotes, setStatusNotes] = useState('');
  const [assignedUserId, setAssignedUserId] = useState('');
  const [queueName, setQueueName] = useState('');
  const [assignmentNote, setAssignmentNote] = useState('');
  const [fieldServiceNotes, setFieldServiceNotes] = useState('');
  const [orderNumber, setOrderNumber] = useState('');
  const [orderLookup, setOrderLookup] = useState<OrderLookup>({ kind: 'idle' });
  const [workOrderNotes, setWorkOrderNotes] = useState('');
  const [visitFormOpen, setVisitFormOpen] = useState(false);
  const [workOrderFormOpen, setWorkOrderFormOpen] = useState(false);
  const [pqrReceivedAtFormOpen, setPqrReceivedAtFormOpen] = useState(false);
  const [pqrReceivedAt, setPqrReceivedAt] = useState('');
  // El error de la fecha solo se marca después de que la persona la cambie.
  const [pqrReceivedAtTouched, setPqrReceivedAtTouched] = useState(false);
  const [pqrReceivedAtReason, setPqrReceivedAtReason] = useState('');
  const [actionSource, setActionSource] = useState<ActionSource | null>(null);
  const composerRef = useRef<HTMLDivElement>(null);
  const lookupRequestRef = useRef(0);

  const idPrefix = useId();
  const visitFormId = `${idPrefix}-visit-form`;
  const workOrderFormId = `${idPrefix}-work-order-form`;
  const pqrReceivedAtFormId = `${idPrefix}-pqr-received-at-form`;
  const linkedTaskHintId = `${idPrefix}-linked-task-hint`;
  const visitHintId = `${idPrefix}-visit-hint`;
  const workOrderHintId = `${idPrefix}-work-order-hint`;
  const commentBodyId = `${idPrefix}-comment-body`;
  const assignmentNoteId = `${idPrefix}-assignment-note`;
  const statusSectionTitleId = `${idPrefix}-rail-status`;
  const visitSectionTitleId = `${idPrefix}-rail-visit`;
  const caseSectionTitleId = `${idPrefix}-rail-case`;
  const datesSectionTitleId = `${idPrefix}-rail-dates`;

  const usersById = useMemo(() => new Map(assignees.map((user) => [user.id, user])), [assignees]);
  // Un tono por persona, en orden de aparición, para distinguir quién escribió cada comentario.
  const authorTones = useMemo(
    () =>
      buildCommentAuthorTones(
        [...comments]
          .sort((left, right) => left.createdAt.localeCompare(right.createdAt))
          .map(commentAuthorToneKey),
      ),
    [comments],
  );
  // «Adjuntos (N)»: los de los comentarios que esta persona puede ver (la API ya filtra los
  // internos), en orden de creación. Sale de la misma respuesta de comentarios: sin otra carga.
  const ticketAttachments = useMemo(
    () => comments.flatMap((comment) => comment.attachments ?? []),
    [comments],
  );

  useEffect(() => {
    if (!ticket) {
      return;
    }

    setAssignedUserId(ticket.assignedUserId ?? '');
    setQueueName(ticket.queueName ?? '');
    setAssignmentNote('');
    setNextStatus('');
    setStatusNotes('');
    setFieldServiceNotes('');
    setWorkOrderNotes('');
    setPqrReceivedAtFormOpen(false);
    setPqrReceivedAtReason('');
  }, [ticket]);

  // El consumidor recarga el ticket tras cada acción (objeto nuevo, mismo id): el origen del
  // mensaje, los formularios abiertos y la búsqueda de orden solo se reinician al cambiar de caso.
  const ticketId = ticket?.id ?? null;
  useEffect(() => {
    setActionSource(null);
    setCommentBody('');
    setCommentIsInternal(true);
    setCommentFiles([]);
    setVisitFormOpen(false);
    setWorkOrderFormOpen(false);
    setPqrReceivedAtFormOpen(false);
    setOrderNumber('');
    setOrderLookup({ kind: 'idle' });
    lookupRequestRef.current += 1;
  }, [ticketId]);

  const messagesFor = (source: ActionSource) =>
    actionSource === source ? (
      <ActionMessages feedback={actionFeedback} error={actionError} />
    ) : null;

  // Estado (spec §3 L): con `allowedTransitions` del servidor solo se ofrecen sus destinos; sin el
  // campo (respuesta sin los datos del paso 2) se ofrece lo de hoy y el servidor sigue validando.
  // «Visita técnica solicitada» nunca es destino directo: se llega con «Solicitar visita» (D4).
  const serverTransitions = ticket?.allowedTransitions?.filter(
    (transition) => transition.status !== TicketStatus.FIELD_SERVICE_REQUESTED,
  );
  const offeredTransitions = serverTransitions?.filter((transition) => !transition.blockedReason);
  const blockedTransitions =
    serverTransitions?.filter((transition) => transition.blockedReason) ?? [];
  const transitionOptions = offeredTransitions
    ? offeredTransitions.map((transition) => ({
        value: transition.status,
        label: getAssuranceTicketStatusLabel(transition.status),
      }))
    : ASSURANCE_TICKET_STATUS_OPTIONS.filter((option) => option.value !== ticket?.status);
  const selectedTransition = offeredTransitions?.find(
    (transition) => transition.status === nextStatus,
  );
  const noteRequired = selectedTransition
    ? selectedTransition.requiresNote
    : nextStatus === TicketStatus.RESOLVED;
  const noTransitions = offeredTransitions?.length === 0;
  const blockedTransitionHint = blockedTransitions.length
    ? `${joinLabels(
        blockedTransitions.map((transition) => getAssuranceTicketStatusLabel(transition.status)),
      )} ${blockedTransitions.length === 1 ? 'no está disponible' : 'no están disponibles'}: ${
        TRANSITION_BLOCKED_REASON_TEXT[blockedTransitions[0]!.blockedReason!]
      }.`
    : null;

  // Motivo visible bajo el control Estado del riel; lo describe (spec 2026-11-20 §3 B).
  const statusHint = !canOperate
    ? null
    : (blockedTransitionHint ??
      (noTransitions ? 'No tienes cambios de estado disponibles para este caso.' : null));
  const statusLabelId = `${idPrefix}-transition-status-label`;
  const statusHintId = statusHint ? `${idPrefix}-transition-status-hint` : undefined;
  const statusMessages =
    actionSource === 'status' && (actionFeedback || actionError) ? messagesFor('status') : null;

  // «Sin asignar» es una opción más: permite quitar el responsable (ajuste del usuario 2026-11-20).
  const assigneeOptions = [
    { value: UNASSIGNED_OPTION_VALUE, label: ASSURANCE_UNASSIGNED_LABEL },
    ...assignees.map((user) => ({
      value: user.id,
      label: getAssuranceUserDisplayName(user),
    })),
  ];
  const terminal = ticket ? isTerminalTicket(ticket) : false;
  const fieldServiceAllowed = canRequestFieldService(ticket?.status);
  // Cerrado o cancelado: sin redactor; la línea de cierre ocupa su lugar (spec ticket cerrado §2).
  const showComposer = canOperate && !isLoading && !error && Boolean(ticket) && !terminal;
  const showClosedNotice = !isLoading && !error && Boolean(ticket) && terminal;
  // Responsable y área quedan como dato en un ticket terminal (spec ticket cerrado §2).
  const assignmentEditable = !terminal;
  // «Guardar asignación» aparece una sola vez bajo la fila Responsable/Área (spec 2026-11-20 §3 B)
  // y guarda los dos juntos.
  const assigneeChanged = assignedUserId !== (ticket?.assignedUserId ?? '');
  const queueChanged = queueName !== (ticket?.queueName ?? '');
  // Formularios en línea: no se abren sin el permiso de su acción (spec §4 nota v1.1).
  // La fila usa la guarda completa de H5 de su acción (spec §4 nota v1.1): sin ella, el botón
  // queda deshabilitado y no abre. Es la misma expresión que deshabilita la confirmación.
  const fieldServiceBlocked = !canOperate || !fieldServiceAllowed || terminal;
  const visitFormVisible = visitFormOpen && !fieldServiceBlocked;
  // Buscar la orden por número exige ver órdenes de trabajo, además de gestionar el ticket.
  const canLookupOrders = hasAnyOf(hasPermission, EXECUTION_ORDERS_READ_PERMISSIONS);
  // Vincular orden también queda bloqueado en un ticket terminal (spec ticket cerrado §2; la API responde 409).
  const workOrderBlocked = !canManage || !canLookupOrders || terminal;
  const workOrderFormVisible = workOrderFormOpen && !workOrderBlocked;
  // Corrección de la fecha de presentación: solo PQR abierta y con la clave `pqr_received_at.correct` (spec §3.2.2).
  const canCorrectReceivedAt =
    canCorrectPqrReceivedAt &&
    Boolean(onCorrectPqrReceivedAt) &&
    ticket?.type === TicketType.PQR &&
    !terminal;
  const pqrReceivedAtFormVisible = pqrReceivedAtFormOpen && canCorrectReceivedAt;
  // Un mensaje se pinta junto a su control mientras ese control siga montado. Si la acción lo
  // retiró (p. ej. el estado pasó a terminal y ya no hay formulario de estado), cae al inicio del
  // panel para que nunca se pierda (spec §0 y §3 H).
  const isSourceMounted = (source: ActionSource): boolean => {
    switch (source) {
      case 'status':
        return !terminal;
      case 'pqrReceivedAt':
        return canCorrectReceivedAt;
      case 'comment':
        return showComposer;
      default:
        // Asignación y la fila de acciones (visita y orden) siempre están montadas.
        return true;
    }
  };
  const showTopMessages = actionSource === null || !isSourceMounted(actionSource);

  // Un formulario cuya acción se bloquea (p. ej. tras confirmar la visita el estado ya no la
  // admite) se cierra: no debe reaparecer solo si el estado vuelve a permitirla.
  useEffect(() => {
    if (fieldServiceBlocked) setVisitFormOpen(false);
  }, [fieldServiceBlocked]);
  useEffect(() => {
    if (workOrderBlocked) setWorkOrderFormOpen(false);
  }, [workOrderBlocked]);
  // Redactor contraído en reposo; se expande con foco, texto, archivos o envío en curso.
  const composerExpanded =
    composerFocused ||
    commentBody.length > 0 ||
    commentFiles.length > 0 ||
    isCommentSubmitting ||
    (actionSource === 'comment' && Boolean(actionError));

  const handleComposerBlur = (event: FocusEvent<HTMLDivElement>) => {
    const next = event.relatedTarget as Node | null;
    if (next && event.currentTarget.contains(next)) return;
    // Se decide cuando el foco ya se movió. Si el selector de archivos del sistema le quita el
    // foco a la ventana, el elemento activo sigue siendo el campo de archivo: no se contrae.
    window.setTimeout(() => {
      if (!composerRef.current?.contains(document.activeElement)) {
        setComposerFocused(false);
      }
    }, 0);
  };

  const searchOrder = async () => {
    const normalized = orderNumber.trim().toUpperCase();
    if (!EXECUTION_ORDER_NUMBER_PATTERN.test(normalized)) {
      setOrderLookup({ kind: 'invalid' });
      return;
    }
    lookupRequestRef.current += 1;
    const requestId = lookupRequestRef.current;
    setOrderLookup({ kind: 'searching' });
    try {
      const order = await assuranceApi.tickets.lookupExecutionOrder(
        normalized,
        ticketId ?? undefined,
      );
      if (requestId === lookupRequestRef.current) setOrderLookup({ kind: 'found', order });
    } catch (lookupError) {
      if (requestId !== lookupRequestRef.current) return;
      const status = lookupError instanceof ApiError ? lookupError.status : null;
      setOrderLookup({
        kind: 'error',
        message:
          status === 404
            ? 'No hay una orden de trabajo con ese número.'
            : status === 403
              ? 'No tienes acceso para buscar órdenes de trabajo.'
              : 'No fue posible buscar la orden. Intenta de nuevo.',
      });
    }
  };

  const historyItems: TimelineItem[] = timeline.map((event) => {
    const actor = event.actorUserId ? usersById.get(event.actorUserId) : null;
    return {
      id: event.id,
      title: getAssuranceTimelineEventLabel(event.eventType),
      at: event.occurredAt,
      detail: getAssuranceTimelineDescription(event, usersById),
      meta: `Actor: ${actor ? getAssuranceUserDisplayName(actor) : 'Sistema'}`,
    };
  });

  const renderCommentBody = (comment: AssuranceTicketComment) => (
    <>
      {/* Importados de UISP solo con adjuntos llegan sin texto (D4). */}
      {comment.body.trim() ? (
        <p className="mt-2 text-sm leading-6 text-iwana-neutral-800 dark:text-iwana-neutral-300">
          {comment.body}
        </p>
      ) : null}
      {ticket ? (
        <TicketAttachmentList
          ticketId={ticket.id}
          attachments={comment.attachments ?? []}
          variant="preview"
          label="Adjuntos del comentario"
        />
      ) : null}
    </>
  );

  const renderVisibilityBadge = (comment: AssuranceTicketComment) => (
    <Badge variant={comment.isInternal ? 'warning' : 'info'}>
      {comment.isInternal ? 'Interno' : 'Visible'}
    </Badge>
  );

  // «Comentarios» intercala por fecha las asignaciones y los cambios de estado como líneas de una
  // sola línea (spec 2026-11-20 asignación visible, bloque A). Solo lee el historial que la API
  // ya entrega a esta persona: no añade nada de los comentarios internos que no puede ver (CA-3).
  type ConversationEntry =
    | { kind: 'comment'; at: string; comment: AssuranceTicketComment }
    | { kind: 'line'; at: string; id: string; text: string; note: string | null };
  const conversation: ConversationEntry[] = [
    ...comments.map((comment) => ({ kind: 'comment' as const, at: comment.createdAt, comment })),
    ...timeline.flatMap((event) => {
      const line = getAssuranceThreadLine(event, usersById);
      return line ? [{ kind: 'line' as const, at: event.occurredAt, id: event.id, ...line }] : [];
    }),
  ].sort((a, b) => new Date(a.at).getTime() - new Date(b.at).getTime());

  // «Todo» intercala comentarios e historial por fecha y omite «Comentario agregado», que
  // repetiría el comentario que ya está en la lista (spec MOD10 §3 F, riesgo R6).
  const allItems: TimelineItem[] = [
    ...comments.map((comment) => ({
      id: `comment-${comment.id}`,
      title: `Comentario de ${getAssuranceCommentAuthorName(comment, usersById)}`,
      at: comment.createdAt,
      meta: renderVisibilityBadge(comment),
      detail: renderCommentBody(comment),
    })),
    ...historyItems.filter(
      (_, index) => timeline[index]?.eventType !== TicketTimelineEventType.COMMENT_ADDED,
    ),
  ].sort((a, b) => new Date(a.at).getTime() - new Date(b.at).getTime());

  const closedNotice =
    showClosedNotice && ticket ? (
      // Aviso en la cabecera, visible sin desplazar en los tres contenedores (ajuste del usuario
      // 2026-11-20); `role="status"` para que el lector de pantalla lo anuncie.
      <Alert
        variant="neutral"
        density="compact"
        live="polite"
        action={
          onCreateFollowUpTicket ? (
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={() => onCreateFollowUpTicket(ticket)}
            >
              Crear ticket
            </Button>
          ) : undefined
        }
      >
        <p>
          {ticket.status === TicketStatus.CANCELLED
            ? 'Este ticket está cancelado. Si el caso continúa, crea uno nuevo'
            : 'Este ticket está cerrado. Si el caso continúa, crea uno nuevo'}
        </p>
      </Alert>
    ) : undefined;

  const composer = showComposer ? (
    <div
      ref={composerRef}
      className="space-y-2"
      onFocus={() => setComposerFocused(true)}
      onBlur={handleComposerBlur}
    >
      {messagesFor('comment')}
      <div className="flex flex-wrap items-end gap-2">
        <Textarea
          id={commentBodyId}
          aria-label="Nuevo comentario"
          rows={composerExpanded ? 3 : 1}
          value={commentBody}
          onChange={(event) => setCommentBody(event.target.value)}
          aria-describedby={
            composerExpanded && !canMarkInternal ? `${idPrefix}-comment-audience` : undefined
          }
          placeholder="Escribe un comentario"
          // 12rem mínimos: el texto de ayuda se lee entero; si no, los botones bajan de línea.
          containerClassName={composerExpanded ? 'basis-full' : 'min-w-48 flex-1 basis-0'}
          className={composerExpanded ? undefined : 'min-h-11 resize-none py-2.5'}
        />
        {composerExpanded ? (
          <>
            <div className="basis-full">
              <TicketAttachmentPicker
                files={commentFiles}
                onChange={setCommentFiles}
                disabled={isCommentSubmitting}
              />
            </div>
            <div className="mr-auto flex flex-col">
              {canMarkInternal ? (
                <Checkbox
                  label="Interno"
                  checked={commentIsInternal}
                  onChange={(event) => setCommentIsInternal(event.target.checked)}
                  aria-describedby={`${idPrefix}-comment-audience`}
                />
              ) : null}
              <p
                id={`${idPrefix}-comment-audience`}
                className="text-sm text-iwana-neutral-700 dark:text-iwana-neutral-400"
              >
                {audienceIsInternal
                  ? 'Solo lo ve el equipo interno'
                  : 'También lo verán los técnicos y contratistas asignados'}
              </p>
            </div>
            {isCommentSubmitting && commentFiles.length > 0 ? (
              <p
                role="status"
                className="text-sm text-iwana-neutral-700 dark:text-iwana-neutral-400"
              >
                Subiendo {formatTicketAttachmentCount(commentFiles.length)}…
              </p>
            ) : null}
          </>
        ) : null}
        <Button
          type="button"
          loading={isCommentSubmitting}
          disabled={!commentBody.trim()}
          onClick={async () => {
            setActionSource('comment');
            const saved = await onAddComment({
              body: commentBody.trim(),
              isInternal: audienceIsInternal,
              files: commentFiles,
            });
            // Si no se guardó, el texto y los archivos quedan para reintentar.
            if (saved === false) return;
            setCommentBody('');
            setCommentIsInternal(true);
            setCommentFiles([]);
          }}
        >
          Agregar comentario
        </Button>
      </div>
    </div>
  ) : undefined;

  // CA-5: solo la ficha pasa su titular; Mesa de ayuda y la página propia lo muestran siempre.
  const relatedIsContext =
    Boolean(contextSubscriberId) &&
    ticket?.subjectType === TicketSubjectType.SUBSCRIBER &&
    ticket.subjectRefId === contextSubscriberId;

  const assignmentSave = (
    <Button
      type="button"
      variant="secondary"
      size="sm"
      loading={isAssignmentSubmitting}
      disabled={!canManage}
      onClick={async () => {
        setActionSource('assignment');
        // La nota solo acompaña un cambio de responsable y, vacía, no viaja (CA-6).
        await onAssign(
          withAssignmentNote(
            {
              // Vacío y cambiado = quitar el responsable (`null`); vacío sin cambio no viaja.
              assignedUserId: assignedUserId || (assigneeChanged ? null : undefined),
              queueName: (queueName || undefined) as AssignAssuranceTicketDto['queueName'],
            },
            assigneeChanged ? assignmentNote : '',
          ),
        );
      }}
    >
      Guardar asignación
    </Button>
  );

  const renderDetail = (current: AssuranceTicket) => {
    const visit = current.activeVisit ?? null;
    const visitWindow = visit ? formatTicketVisitWindow(visit) : null;
    const order = current.executionOrder ?? null;
    const orderCount = current.executionOrderCount ?? 0;
    const lookupOrder = orderLookup.kind === 'found' ? orderLookup.order : null;

    return (
      <div className="@container space-y-2">
        {showTopMessages ? <ActionMessages feedback={actionFeedback} error={actionError} /> : null}

        {/* B · Cabecera: insignias y control Estado en una fila (spec §3 J; ajuste CA-10). */}
        <div className="space-y-2">
          {closedNotice}
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant="primary">{getAssuranceTicketTypeLabel(current.type)}</Badge>
            {/* El estado actual se muestra en el riel, junto a su control (spec 2026-11-20 §3 B). */}
            <Badge variant={getAssuranceTicketPriorityVariant(current.priority)}>
              {getAssuranceTicketPriorityLabel(current.priority)}
            </Badge>
            {/* Sin política de plazos (p. ej. importados) «En tiempo» no significa nada. */}
            {current.slaPolicyId ? (
              <Badge variant={getAssuranceSlaStatusVariant(current.slaBreachStatus)}>
                {getAssuranceSlaStatusLabel(current.slaBreachStatus)}
              </Badge>
            ) : null}
            {openInPageHref ? (
              <RailLink href={openInPageHref} className="ml-auto">
                Abrir en página
              </RailLink>
            ) : null}
          </div>
        </div>

        {/* J · Dos columnas: el riel va antes del hilo en el DOM y desde `@3xl` pasa a la derecha.
            Riel en un solo panel con cuatro secciones (spec 2026-11-20 §3 A; dictamen D3). */}
        <DetailBody data-testid="ticket-detail-body">
          <section
            aria-label="Datos del caso"
            className="min-w-0 @3xl:col-start-2 @3xl:row-start-1"
          >
            <Card density="compact" padding="none">
              {/* 1 · Estado y asignación (§3 B). */}
              <RailSection aria-labelledby={statusSectionTitleId}>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <RailTitle id={statusSectionTitleId}>Estado y asignación</RailTitle>
                  <Badge variant={getAssuranceTicketStatusVariant(current.status)}>
                    {getAssuranceTicketStatusLabel(current.status)}
                  </Badge>
                </div>

                {/* En estado terminal el estado es solo su insignia: sin control (§3 B). */}
                {!terminal ? (
                  <div role="group" aria-label="Cambiar estado" className="space-y-1">
                    <span
                      id={statusLabelId}
                      className="block text-sm font-medium text-iwana-neutral-800 dark:text-iwana-neutral-300"
                    >
                      Nuevo estado
                    </span>
                    <Select
                      id={`${idPrefix}-transition-status`}
                      aria-labelledby={statusLabelId}
                      aria-describedby={statusHintId}
                      size="sm"
                      value={nextStatus}
                      placeholder="Selecciona un estado"
                      options={transitionOptions}
                      onChange={(event) => setNextStatus(event.target.value)}
                      disabled={!canOperate || terminal || noTransitions}
                    />
                    {statusHint ? <SupportText id={statusHintId}>{statusHint}</SupportText> : null}
                    {nextStatus ? (
                      <>
                        <Input
                          id={`${idPrefix}-transition-notes`}
                          label="Nota"
                          value={statusNotes}
                          onChange={(event) => setStatusNotes(event.target.value)}
                          placeholder="Opcional salvo al resolver"
                          helperText={
                            noteRequired
                              ? nextStatus === TicketStatus.RESOLVED
                                ? 'Para resolver el caso la nota es obligatoria.'
                                : 'Para este cambio la nota es obligatoria.'
                              : undefined
                          }
                        />
                        <Button
                          type="button"
                          className="w-full"
                          loading={isTransitionSubmitting}
                          disabled={
                            !canOperate ||
                            !nextStatus ||
                            terminal ||
                            Boolean(selectedTransition?.requiresNote && !statusNotes.trim())
                          }
                          onClick={async () => {
                            setActionSource('status');
                            await onTransitionStatus({
                              status: nextStatus as TransitionAssuranceTicketDto['status'],
                              notes: statusNotes.trim() || undefined,
                            });
                            setNextStatus('');
                            setStatusNotes('');
                          }}
                        >
                          Guardar estado
                        </Button>
                      </>
                    ) : null}
                    {statusMessages}
                  </div>
                ) : null}

                {/* Spec MOD10 2026-11-29 §3.1.5 y §3.1.7: sin CUN se impide entregar el CUN al radicar. */}
                {current.type === TicketType.PQR &&
                !current.pqrCun &&
                canConfigurePqrOperatorCode ? (
                  <Alert
                    variant="warning"
                    density="compact"
                    live="off"
                    action={
                      <RailLink href={PQR_OPERATOR_CODE_SETTINGS_HREF}>Ir a Configuración</RailLink>
                    }
                  >
                    <AlertTitle>
                      {ORGANIZATION_SETTINGS_COPY.operationalPqrCunPendingNotice}
                    </AlertTitle>
                  </Alert>
                ) : null}

                {current.slaBreachStatus !== SlaBreachStatus.OK ? (
                  <Alert variant="warning" density="compact" live="polite">
                    <AlertTitle>Plazo de atención en seguimiento</AlertTitle>
                    <AlertDescription>{`Estado actual: ${getAssuranceSlaStatusLabel(current.slaBreachStatus)}.`}</AlertDescription>
                  </Alert>
                ) : null}

                {!canOperate ? (
                  <Alert variant="warning" density="compact" live="polite">
                    <AlertTitle>Acciones restringidas</AlertTitle>
                    <AlertDescription>
                      Solo puedes consultar este caso. Para actuar sobre él, debe estar asignado a
                      ti o necesitas acceso para gestionar todos los tickets.
                    </AlertDescription>
                  </Alert>
                ) : null}

                {/* Responsable y Área en una fila con su guardado único. La fila se apila bajo
                    29rem: «Monitoreo operativo», la etiqueta más larga de Área, no cabe en 2/5 del
                    riel de 20rem ni a 375 px (dictamen D3 §3). */}
                {!assignmentEditable ? (
                  <FieldList>
                    <FieldRow label="Responsable">
                      {getAssuranceAssigneeLabel(
                        current.assignedUserId,
                        assignees.find((user) => user.id === current.assignedUserId),
                      )}
                    </FieldRow>
                    <FieldRow label="Área">{getAssuranceQueueLabel(current.queueName)}</FieldRow>
                  </FieldList>
                ) : (
                  <div className="@container">
                    <div className="grid grid-cols-1 gap-1.5 @[29rem]:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
                      <Select
                        id={`${idPrefix}-assign-user`}
                        label="Responsable"
                        size="sm"
                        value={assignedUserId || UNASSIGNED_OPTION_VALUE}
                        placeholder={ASSURANCE_UNAVAILABLE_ASSIGNEE_LABEL}
                        options={assigneeOptions}
                        onChange={(event) =>
                          setAssignedUserId(
                            event.target.value === UNASSIGNED_OPTION_VALUE
                              ? ''
                              : event.target.value,
                          )
                        }
                        disabled={!canManage}
                      />
                      <Select
                        id={`${idPrefix}-assign-queue`}
                        label="Área"
                        size="sm"
                        value={queueName}
                        placeholder={ASSURANCE_EMPTY_QUEUE_LABEL}
                        options={ASSURANCE_QUEUE_OPTIONS}
                        onChange={(event) => setQueueName(event.target.value)}
                        disabled={!canManage}
                      />
                    </div>
                  </div>
                )}
                {assignmentEditable && assigneeChanged && canManage ? (
                  <Textarea
                    id={assignmentNoteId}
                    label="Nota para el nuevo responsable (opcional)"
                    rows={2}
                    maxLength={ASSIGNMENT_NOTE_MAX_LENGTH}
                    value={assignmentNote}
                    onChange={(event) => setAssignmentNote(event.target.value)}
                  />
                ) : null}
                {assignmentEditable && (assigneeChanged || queueChanged) ? (
                  <div className="flex justify-end">{assignmentSave}</div>
                ) : null}
                {messagesFor('assignment')}
              </RailSection>

              {/* 2 · Visita y orden: datos, fila de acciones y formularios en línea (§3 C). */}
              <RailSection aria-labelledby={visitSectionTitleId}>
                <RailTitle id={visitSectionTitleId}>Visita y orden de trabajo</RailTitle>
                <div className="space-y-2">
                  <FieldList>
                    {visit ? (
                      <FieldRow
                        label="Visita técnica"
                        action={
                          <RowLink
                            href={getTicketVisitHref(
                              visit.id,
                              hasPermission,
                              getScheduledEventId(visit),
                            )}
                            label="Ver la visita técnica"
                          />
                        }
                      >
                        <span className="flex min-w-0 flex-wrap items-baseline gap-x-1.5">
                          <span>{getVisitRequestStatusLabel(visit.status)}</span>
                          {visitWindow ? <SupportText as="span">{visitWindow}</SupportText> : null}
                        </span>
                      </FieldRow>
                    ) : (
                      <FieldRow
                        label="Visita técnica"
                        empty={current.fieldDecision === TicketFieldDecision.NOT_REQUIRED}
                        emptyLabel={getAssuranceFieldDecisionLabel(
                          TicketFieldDecision.NOT_REQUIRED,
                        )}
                      >
                        {getAssuranceFieldDecisionLabel(current.fieldDecision)}
                      </FieldRow>
                    )}
                    {order ? (
                      <FieldRow
                        label="Orden de trabajo"
                        action={
                          <RowLink
                            href={getTicketExecutionOrderHref(order.id, hasPermission)}
                            label={`Ver la orden de trabajo ${order.number}`}
                          />
                        }
                      >
                        <span className="flex min-w-0 flex-col">
                          <span className="font-mono">{order.number}</span>
                          <SupportText as="span">
                            {EXECUTION_ORDER_STATUS_LABELS[order.status] ?? 'Estado no disponible'}
                            {order.result
                              ? ` · ${EXECUTION_ORDER_RESULT_LABELS[order.result] ?? 'Sin resultado'}`
                              : ''}
                          </SupportText>
                          {orderCount > 1 ? (
                            <SupportText as="span">
                              {`Hay ${orderCount} órdenes en este caso; se muestra la más reciente.`}
                            </SupportText>
                          ) : null}
                        </span>
                      </FieldRow>
                    ) : (
                      <FieldRow
                        label="Orden de trabajo"
                        mono
                        empty={!current.workOrderId}
                        emptyLabel={ASSURANCE_UNLINKED_WORK_ORDER_LABEL}
                      >
                        {formatAssuranceReference(current.workOrderId)}
                      </FieldRow>
                    )}
                  </FieldList>

                  <div className="flex flex-wrap items-center gap-1.5">
                    {/* Sin permiso de la acción el botón queda deshabilitado y no abre su formulario. */}
                    <Button
                      type="button"
                      variant="secondary"
                      size="sm"
                      aria-expanded={visitFormVisible}
                      aria-controls={visitFormId}
                      aria-describedby={
                        canOperate && !fieldServiceAllowed ? visitHintId : undefined
                      }
                      disabled={fieldServiceBlocked}
                      onClick={() => setVisitFormOpen((open) => !open)}
                    >
                      Solicitar visita
                    </Button>
                    <Button
                      type="button"
                      variant="secondary"
                      size="sm"
                      aria-expanded={workOrderFormVisible}
                      aria-controls={workOrderFormId}
                      aria-describedby={canManage && !canLookupOrders ? workOrderHintId : undefined}
                      disabled={workOrderBlocked}
                      onClick={() => setWorkOrderFormOpen((open) => !open)}
                    >
                      Vincular orden de trabajo
                    </Button>
                    {canOperate && !terminal && onCreateLinkedTask ? (
                      <>
                        <Button
                          type="button"
                          variant="secondary"
                          size="sm"
                          aria-describedby={linkedTaskHintId}
                          onClick={onCreateLinkedTask}
                        >
                          Crear tarea vinculada
                        </Button>
                      </>
                    ) : null}
                  </div>
                  {/* Ayudas bajo la fila, en un bloque compacto (CA-2): siguen visibles y describen
                      su botón. La de la visita explica por qué no abre en ese estado. */}
                  {(canOperate && !terminal && onCreateLinkedTask) ||
                  (canOperate && !fieldServiceAllowed) ||
                  (canManage && !canLookupOrders) ? (
                    <SupportText>
                      {canOperate && !terminal && onCreateLinkedTask ? (
                        <span id={linkedTaskHintId} className="mr-1">
                          No crea una visita automática.
                        </span>
                      ) : null}
                      {canOperate && !fieldServiceAllowed ? (
                        <span id={visitHintId} className="mr-1">
                          Disponible solo cuando el ticket está en progreso o en espera interna.
                        </span>
                      ) : null}
                      {canManage && !canLookupOrders ? (
                        <span id={workOrderHintId} className="mr-1">
                          Para vincular una orden necesitas acceso a las órdenes de trabajo.
                        </span>
                      ) : null}
                    </SupportText>
                  ) : null}

                  {visitFormVisible ? (
                    <InlineForm id={visitFormId}>
                      <Textarea
                        id={`${idPrefix}-field-service-notes`}
                        label="Nota para el equipo de campo"
                        value={fieldServiceNotes}
                        onChange={(event) => setFieldServiceNotes(event.target.value)}
                        placeholder="Describe qué debe validar el equipo de campo."
                      />
                      <Button
                        type="button"
                        loading={isFieldServiceSubmitting}
                        disabled={fieldServiceBlocked}
                        onClick={async () => {
                          setActionSource('fieldService');
                          await onRequestFieldService({
                            notes: fieldServiceNotes.trim() || undefined,
                          });
                          setFieldServiceNotes('');
                        }}
                      >
                        Confirmar solicitud
                      </Button>
                    </InlineForm>
                  ) : null}

                  {workOrderFormVisible ? (
                    <InlineForm id={workOrderFormId}>
                      <div className="flex flex-wrap items-end gap-2">
                        <Input
                          id={`${idPrefix}-work-order-number`}
                          label="Orden de trabajo"
                          value={orderNumber}
                          // El número completo siempre visible: si no cabe, «Buscar orden» baja de línea.
                          containerClassName="min-w-44 flex-1"
                          autoComplete="off"
                          spellCheck={false}
                          placeholder={ORDER_NUMBER_EXAMPLE}
                          onChange={(event) => {
                            setOrderNumber(event.target.value);
                            lookupRequestRef.current += 1;
                            setOrderLookup({ kind: 'idle' });
                          }}
                          onKeyDown={(event) => {
                            if (event.key === 'Enter') {
                              event.preventDefault();
                              void searchOrder();
                            }
                          }}
                        />
                        <Button
                          type="button"
                          variant="secondary"
                          loading={orderLookup.kind === 'searching'}
                          disabled={!orderNumber.trim()}
                          onClick={() => void searchOrder()}
                        >
                          Buscar orden
                        </Button>
                      </div>
                      {orderLookup.kind === 'invalid' ? (
                        <p
                          role="alert"
                          className={cn('text-sm', toneTextVariants({ tone: 'error' }))}
                        >
                          {`Escribe el número completo, por ejemplo ${ORDER_NUMBER_EXAMPLE}.`}
                        </p>
                      ) : null}
                      {orderLookup.kind === 'error' ? (
                        <p
                          role="alert"
                          className={cn('text-sm', toneTextVariants({ tone: 'error' }))}
                        >
                          {orderLookup.message}
                        </p>
                      ) : null}
                      {lookupOrder ? (
                        <div
                          role="status"
                          aria-label="Orden encontrada"
                          className="space-y-1 text-sm text-iwana-neutral-800 dark:text-iwana-neutral-300"
                        >
                          <p>
                            <span className="font-mono">{lookupOrder.number}</span>
                            {` · ${EXECUTION_ORDER_STATUS_LABELS[lookupOrder.status] ?? 'Estado no disponible'}`}
                            {lookupOrder.result
                              ? ` · ${EXECUTION_ORDER_RESULT_LABELS[lookupOrder.result] ?? 'Sin resultado'}`
                              : ''}
                          </p>
                          {lookupOrder.linkedTicket === 'THIS' ? (
                            <SupportText>Esta orden ya está vinculada a este caso.</SupportText>
                          ) : null}
                          {lookupOrder.linkedTicket === 'OTHER' ? (
                            <SupportText>Esta orden ya está vinculada a otro caso.</SupportText>
                          ) : null}
                        </div>
                      ) : null}
                      <Textarea
                        id={`${idPrefix}-link-wo-notes`}
                        label="Nota de vínculo"
                        value={workOrderNotes}
                        onChange={(event) => setWorkOrderNotes(event.target.value)}
                        placeholder="Opcional: agrega contexto del vínculo."
                      />
                      {/* Solo una orden encontrada y libre se puede vincular (spec §3 L). */}
                      {lookupOrder?.linkedTicket === 'NONE' ? (
                        <Button
                          type="button"
                          loading={isLinkingWorkOrder}
                          disabled={workOrderBlocked}
                          onClick={async () => {
                            setActionSource('workOrder');
                            await onLinkWorkOrder({
                              executionOrderId: lookupOrder.id,
                              notes: workOrderNotes.trim() || undefined,
                            });
                            setWorkOrderNotes('');
                          }}
                        >
                          Confirmar vínculo
                        </Button>
                      ) : null}
                    </InlineForm>
                  ) : null}
                  {/* Fuera de los formularios: tras confirmar, el estado puede cerrar el formulario y
                    el mensaje debe seguir a la vista junto a la fila de acciones. */}
                  {messagesFor('fieldService')}
                  {messagesFor('workOrder')}
                </div>
              </RailSection>

              {/* 3 · Datos del caso (§3 D). Grupo, no región: la región externa ya se llama así. */}
              <RailSection as="div" role="group" aria-labelledby={caseSectionTitleId}>
                <RailTitle id={caseSectionTitleId}>Datos del caso</RailTitle>
                <FieldList>
                  {current.type === TicketType.PQR ? (
                    <FieldRow label="CUN">
                      {current.pqrCun ? (
                        <span className="font-mono tabular-nums">{current.pqrCun}</span>
                      ) : (
                        <span className="text-iwana-neutral-700 dark:text-iwana-neutral-400">
                          Pendiente
                        </span>
                      )}
                    </FieldRow>
                  ) : null}
                  <FieldRow label="Solicitante">
                    <TicketPartyValue
                      party={current.requester}
                      typeLabel={getAssuranceRequesterTypeLabel(current.requesterType)}
                      hasPermission={hasPermission}
                    />
                  </FieldRow>
                  {/* CA-5: en la ficha no se repite el titular que ya está en pantalla. */}
                  {!relatedIsContext && current.subjectType ? (
                    <FieldRow
                      label="Relacionado con"
                      empty={!current.subjectType}
                      emptyLabel="No disponible"
                    >
                      {current.subjectType ? (
                        <TicketPartyValue
                          party={current.relatedTo}
                          typeLabel={getAssuranceSubjectTypeLabel(current.subjectType)}
                          hasPermission={hasPermission}
                        />
                      ) : null}
                    </FieldRow>
                  ) : null}
                  <FieldRow label="Origen">{getAssuranceSourceLabel(current.source)}</FieldRow>
                </FieldList>
              </RailSection>

              {/* 4 · Fechas en una línea compacta (§3 E). «Actualizado» se retira (D1). */}
              <RailSection aria-labelledby={datesSectionTitleId}>
                {/* Rótulo en línea con las fechas: una sola línea que se parte (CA-2). */}
                <div className="text-xs leading-5">
                  <RailTitle id={datesSectionTitleId} className="mr-3 inline">
                    Fechas
                  </RailTitle>
                  <dl className="inline">
                    <TicketDate label="Abierto">
                      {formatAssuranceDateTime(current.createdAt)}
                    </TicketDate>
                    <TicketDate label="Primera respuesta" emptyLabel="Sin respuesta">
                      {current.firstRespondedAt
                        ? formatAssuranceDateTime(current.firstRespondedAt)
                        : null}
                    </TicketDate>
                    <TicketDate label="Resuelto" emptyLabel="Sin resolver">
                      {current.resolvedAt ? formatAssuranceDateTime(current.resolvedAt) : null}
                    </TicketDate>
                    {/* Los importados de UISP no traen fecha real de cierre: coincide con la apertura. */}
                    {current.closedAt && current.closedAt !== current.createdAt ? (
                      <TicketDate label="Cerrado">
                        {formatAssuranceDateTime(current.closedAt)}
                      </TicketDate>
                    ) : null}
                    {/* PQR: el plazo legal corre desde la presentación, en hora de Bogotá (§3.2). */}
                    {current.type === TicketType.PQR ? (
                      <>
                        <TicketDate label="Presentada el">
                          {formatPqrDateTime(current.pqrReceivedAt ?? current.createdAt)}
                        </TicketDate>
                        <TicketDate label="Vence el" emptyLabel="Sin plazo">
                          {current.slaResolveByAt
                            ? formatPqrDateTime(current.slaResolveByAt)
                            : null}
                        </TicketDate>
                      </>
                    ) : null}
                    {current.slaPolicyId ? (
                      <>
                        <TicketDate label="Responder antes de">
                          {formatAssuranceDateTime(current.slaFirstResponseAt)}
                        </TicketDate>
                        <TicketDate label="Resolver antes de">
                          {formatAssuranceDateTime(current.slaResolveByAt)}
                        </TicketDate>
                      </>
                    ) : null}
                  </dl>
                </div>
                {canCorrectReceivedAt ? (
                  <div className="space-y-2">
                    <Button
                      type="button"
                      variant="secondary"
                      size="sm"
                      aria-expanded={pqrReceivedAtFormVisible}
                      aria-controls={pqrReceivedAtFormId}
                      onClick={() => {
                        // Al abrir, parte de la fecha vigente.
                        if (!pqrReceivedAtFormOpen) {
                          setPqrReceivedAtTouched(false);
                          setPqrReceivedAt(
                            toBogotaDateTimeInputValue(
                              new Date(current.pqrReceivedAt ?? current.createdAt),
                            ),
                          );
                        }
                        setPqrReceivedAtFormOpen((open) => !open);
                      }}
                    >
                      Corregir fecha de presentación
                    </Button>
                    {pqrReceivedAtFormVisible ? (
                      <InlineForm id={pqrReceivedAtFormId}>
                        <Input
                          id={`${idPrefix}-pqr-received-at`}
                          type="datetime-local"
                          label="Fecha de presentación"
                          helperText="Hora de Bogotá. El plazo de 15 días hábiles se recalcula desde aquí."
                          value={pqrReceivedAt}
                          max={toBogotaDateTimeInputValue(new Date())}
                          error={
                            pqrReceivedAtTouched
                              ? (getPqrReceivedAtInputError(pqrReceivedAt, current) ?? undefined)
                              : undefined
                          }
                          onChange={(event) => {
                            setPqrReceivedAtTouched(true);
                            setPqrReceivedAt(event.target.value);
                          }}
                        />
                        <Textarea
                          id={`${idPrefix}-pqr-received-at-reason`}
                          label="Justificación"
                          value={pqrReceivedAtReason}
                          maxLength={500}
                          onChange={(event) => setPqrReceivedAtReason(event.target.value)}
                          helperText={`Mínimo ${PQR_RECEIVED_AT_REASON_MIN_LENGTH} caracteres. Queda en el historial del caso. No escribas datos personales del titular.`}
                          placeholder="Ej. La fecha del radicado físico es anterior al registro."
                        />
                        <Button
                          type="button"
                          loading={isPqrReceivedAtSubmitting}
                          disabled={
                            getPqrReceivedAtInputError(pqrReceivedAt, current) !== null ||
                            pqrReceivedAtReason.trim().length < PQR_RECEIVED_AT_REASON_MIN_LENGTH
                          }
                          onClick={async () => {
                            setActionSource('pqrReceivedAt');
                            await onCorrectPqrReceivedAt?.({
                              receivedAt: bogotaDateTimeInputToIso(pqrReceivedAt),
                              reason: pqrReceivedAtReason.trim(),
                            });
                          }}
                        >
                          Guardar fecha
                        </Button>
                      </InlineForm>
                    ) : null}
                    {messagesFor('pqrReceivedAt')}
                  </div>
                ) : null}
              </RailSection>
            </Card>
          </section>

          {/* Izquierda: descripción e hilo (el redactor lo ubica el contenedor). */}
          <div className="min-w-0 space-y-3 @3xl:col-start-1 @3xl:row-start-1">
            {/* F0: sin descripción pero con comentarios, el relato está en el hilo; no se avisa. */}
            {current.description?.trim() || comments.length === 0 ? (
              <div className="min-w-0">
                <RailTitle>Descripción</RailTitle>
                {current.description?.trim() ? (
                  <p className="mt-1 whitespace-pre-line text-sm text-iwana-neutral-800 dark:text-iwana-neutral-300">
                    {current.description.trim()}
                  </p>
                ) : (
                  <p className="mt-1 text-sm text-iwana-neutral-700 dark:text-iwana-neutral-400">
                    Sin descripción adicional registrada para este caso.
                  </p>
                )}
              </div>
            ) : null}

            {/* Adjuntos del caso en el hilo, sobre los comentarios y solo si hay (§3 F, D2). */}
            {ticketAttachments.length > 0 ? (
              <div data-testid="ticket-attachments-section">
                <Card
                  density="compact"
                  role="region"
                  aria-labelledby={`${idPrefix}-attachments-title`}
                >
                  <div className="px-4 pt-3">
                    <RailTitle id={`${idPrefix}-attachments-title`}>
                      {`Adjuntos (${ticketAttachments.length})`}
                    </RailTitle>
                  </div>
                  <div className="px-4 py-3">
                    <TicketAttachmentList
                      ticketId={current.id}
                      attachments={ticketAttachments}
                      variant="compact"
                      label={`Adjuntos del caso: ${formatTicketAttachmentCount(ticketAttachments.length)}`}
                    />
                  </div>
                </Card>
              </div>
            ) : null}

            {/* F · Hilo: filtro Comentarios (por defecto), Historial, Todo. */}
            <Tabs defaultValue="comments">
              <TabsList aria-label="Filtrar el hilo del caso">
                <TabsTrigger value="comments">Comentarios</TabsTrigger>
                <TabsTrigger value="history">Historial</TabsTrigger>
                <TabsTrigger value="all">Todo</TabsTrigger>
              </TabsList>

              <TabsContent value="comments" className="mt-3 space-y-3">
                {conversation.length === 0 ? (
                  <EmptyState
                    variant="embedded"
                    title="Sin comentarios registrados"
                    message="Usa este espacio para dejar contexto operativo o trazabilidad de atención."
                  />
                ) : (
                  conversation.map((entry) => {
                    if (entry.kind === 'line') {
                      return (
                        <div
                          key={`line-${entry.id}`}
                          className="px-3 text-xs text-iwana-neutral-700 dark:text-iwana-neutral-400"
                        >
                          <p className="flex min-w-0 flex-wrap items-baseline gap-x-1.5">
                            <span>{entry.text}</span>
                            <span aria-hidden="true">·</span>
                            <time dateTime={entry.at}>{formatAssuranceDateTime(entry.at)}</time>
                          </p>
                          {entry.note ? (
                            <p className="mt-0.5 whitespace-pre-line break-words text-iwana-neutral-800 dark:text-iwana-neutral-300">
                              {entry.note}
                            </p>
                          ) : null}
                        </div>
                      );
                    }
                    const { comment } = entry;
                    const authorName = getAssuranceCommentAuthorName(comment, usersById);
                    const toneIndex = authorTones.get(commentAuthorToneKey(comment)) ?? 0;
                    const tone = COMMENT_AUTHOR_TONES[toneIndex] ?? COMMENT_AUTHOR_TONES[0]!;
                    return (
                      <article key={comment.id} data-author-tone={toneIndex}>
                        <div className={cn('border-l-4 pl-3', tone.border)}>
                          <Card density="compact">
                            <CardContent>
                              <div className="flex flex-wrap items-center gap-2">
                                <span
                                  aria-hidden="true"
                                  className={cn(
                                    'inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-xs font-semibold leading-none',
                                    tone.mark,
                                  )}
                                >
                                  {getInitials(authorName)}
                                </span>
                                <p className="text-sm font-medium text-iwana-primary dark:text-white/90">
                                  {authorName}
                                </p>
                                {renderVisibilityBadge(comment)}
                                <span className="text-xs text-iwana-neutral-700 dark:text-iwana-neutral-400">
                                  {formatAssuranceDateTime(comment.createdAt)}
                                </span>
                              </div>
                              {renderCommentBody(comment)}
                            </CardContent>
                          </Card>
                        </div>
                      </article>
                    );
                  })
                )}
              </TabsContent>

              <TabsContent value="history" className="mt-3">
                <Timeline
                  label="Historial del caso"
                  items={historyItems}
                  formatAt={formatAssuranceDateTime}
                  empty={
                    <EmptyState
                      variant="embedded"
                      title="Historial no disponible"
                      message="Este caso aún no registra hitos funcionales adicionales en la mesa de ayuda."
                    />
                  }
                />
              </TabsContent>

              <TabsContent value="all" className="mt-3">
                <Timeline
                  label="Comentarios e historial del caso"
                  items={allItems}
                  formatAt={formatAssuranceDateTime}
                  empty={
                    <EmptyState
                      variant="embedded"
                      title="Sin actividad registrada"
                      message="Este caso aún no tiene comentarios ni hitos en la mesa de ayuda."
                    />
                  }
                />
              </TabsContent>
            </Tabs>
          </div>
        </DetailBody>
      </div>
    );
  };

  const content = isLoading ? (
    <TicketPanelSkeleton />
  ) : error ? (
    <Alert variant="error" live="polite">
      <AlertTitle>No fue posible cargar el ticket</AlertTitle>
      <AlertDescription>{error}</AlertDescription>
    </Alert>
  ) : !ticket ? (
    <Card>
      <EmptyState variant="block" title="Ticket no disponible" message={emptyDescription} />
    </Card>
  ) : (
    renderDetail(ticket)
  );

  return children({ content, composer });
}
