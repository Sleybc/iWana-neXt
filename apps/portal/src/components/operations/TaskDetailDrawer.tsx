// Detalle de la tarea (spec 2027-01-01 §6). Se monta por tarea (`key`), así que los estados
// y las respuestas en vuelo de una no pasan a otra.
'use client';

import Link from 'next/link';
import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { AlarmClock } from 'lucide-react';
import {
  Alert,
  AlertDescription,
  AlertTitle,
  Badge,
  Button,
  Card,
  CardContent,
  ConfirmDialog,
  DescriptionItem,
  DescriptionList,
  DropdownMenu,
  OperationalSidePeek,
  SkeletonBlock,
  useLeaveGuard,
} from '@iwana/ui';
import {
  AccessPermissionKey,
  TASK_BLOCK_REASON_MAX_LENGTH,
  TaskResponsibleType,
  TaskStatus,
} from '@iwana/shared';
import { usePermissions } from '@/components/access-control/permissions-context';
import { getTicketExecutionOrderHref } from '@/components/assurance/assurance-ticket-links';
import { useOptionalCompanyTimeZone } from '@/components/shared/company-zone';
import { ApiError, tasksApi, type OperationalTaskRecord } from '@/lib/api-client';
import {
  formatTaskDateTime,
  getTaskPriorityLabel,
  getTaskStatusLabel,
  getTaskTypeLabel,
  TASK_EXECUTION_MODE_LABELS,
  TASK_RECIPIENT_TYPE_LABELS,
} from './operations-labels';
import { TaskActionMenuContent, TaskActionMenuTrigger } from './TaskActionMenu';
import { TaskPriorityText, TaskStatusBadge } from './TaskBadges';
import {
  getOpenWorkWarning,
  getTaskActions,
  isTerminalTaskStatus,
  TASK_TRANSITION_LABELS,
  type OpenWorkWarning,
  type TaskAction,
} from './task-detail-actions';
import { buildTaskDue } from './task-due';
import { mapTaskCodeError } from './task-errors';
import { TaskEditForm } from './TaskEditForm';
import { TaskHistory } from './TaskHistory';
import { getTaskVisitHref, TaskLink, TaskLinks } from './TaskLinks';
import { TaskReassignDialog } from './TaskReassignDialog';
import { getTaskRecipientLabel } from './task-recipient-label';
import { TaskVisitRequestDialog } from './TaskVisitRequestDialog';
import { useTaskDetailData } from './use-task-detail-data';

export interface TaskDetailDrawerProps {
  open: boolean;
  task: OperationalTaskRecord | null;
  /** Nombre visible del responsable; nunca un identificador. */
  responsibleName: string;
  userId: string | null;
  onClose: () => void;
  /** La tarea cambió en el servidor (estado, datos o responsable). */
  onTaskChange: (task: OperationalTaskRecord) => void;
}

type Notice =
  | { kind: 'success'; title?: string; text: string }
  | { kind: 'statusError'; to: TaskStatus; text: string | null };

type Confirmation = { to: TaskStatus; warning: OpenWorkWarning | null };

function openWorkText(warning: OpenWorkWarning, verb: 'Resolver' | 'Cancelar'): string {
  if (warning === 'visit') {
    return `La visita de esta tarea sigue abierta. ${verb} la tarea no la cierra.`;
  }
  if (warning === 'order') {
    return `La orden de trabajo de esta tarea sigue abierta. ${verb} la tarea no la cierra; si se cierra después, actualizará el estado de la tarea.`;
  }
  if (warning === 'both') {
    return `La visita y la orden de esta tarea siguen abiertas. ${verb} la tarea no las cierra; si la orden se cierra después, actualizará el estado de la tarea.`;
  }
  return 'Si tiene una visita o una orden abierta, seguirán abiertas.';
}

export function TaskDetailDrawer({ open, task, ...props }: TaskDetailDrawerProps) {
  if (!open || !task) return null;
  return <TaskDetail key={task.id} task={task} {...props} />;
}

function TaskDetail({
  task,
  responsibleName,
  userId,
  onClose,
  onTaskChange,
}: Omit<TaskDetailDrawerProps, 'open' | 'task'> & { task: OperationalTaskRecord }) {
  const { status: permissionsStatus, hasPermission } = usePermissions();
  const can = (permission: AccessPermissionKey) =>
    permissionsStatus === 'ready' && hasPermission(permission);
  const timeZone = useOptionalCompanyTimeZone();
  const data = useTaskDetailData(task);
  const editFormId = `task-edit-${useId()}`;
  const titleRef = useRef<HTMLHeadingElement>(null);
  const focusTitle = useCallback(() => titleRef.current?.focus(), []);
  const menuTriggerRef = useRef<HTMLButtonElement>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const [confirmation, setConfirmation] = useState<Confirmation | null>(null);
  const [visitDialogOpen, setVisitDialogOpen] = useState(false);
  const [reassignOpen, setReassignOpen] = useState(false);
  const [editing, setEditing] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<Notice | null>(null);
  // El rechazo del bloqueo se explica en su diálogo, que conserva el motivo escrito.
  const [blockError, setBlockError] = useState<string | null>(null);
  const [focusRequest, setFocusRequest] = useState(0);
  // El pie del panel es un nodo vacío y se pinta desde el cuerpo: así «Más acciones» va antes que su
  // menú en el árbol (el menú lo necesita para medirse) y el menú sigue dentro del diálogo.
  const [footerNode, setFooterNode] = useState<HTMLDivElement | null>(null);
  const leaveGuard = useLeaveGuard(editing && dirty);

  // El foco que se perdió (el botón usado ya no está) vuelve a «Más acciones» o al título.
  useEffect(() => {
    if (focusRequest === 0) return;
    const active = document.activeElement;
    if (!active || active === document.body || !active.isConnected) {
      (menuTriggerRef.current ?? titleRef.current)?.focus();
    }
  }, [focusRequest]);
  const restoreFocus = () => setFocusRequest((request) => request + 1);

  const terminal = isTerminalTaskStatus(task.status);
  const manage = can(AccessPermissionKey.OPERATIONS_TASKS_MANAGE);
  const order = data.links.executionOrder;
  const orderHref =
    order.state === 'FOUND' ? getTicketExecutionOrderHref(order.id, hasPermission) : null;
  const visitHref = getTaskVisitHref(data.links.visit, hasPermission);
  const actions = getTaskActions({
    status: task.status,
    type: task.type,
    executionMode: task.executionMode,
    isOwn: task.responsibleType === TaskResponsibleType.USER && task.responsibleRefId === userId,
    can: {
      transition: can(AccessPermissionKey.OPERATIONS_TASKS_TRANSITION),
      transitionAssigned: can(AccessPermissionKey.OPERATIONS_TASKS_TRANSITION_ASSIGNED),
      manage,
      readUsers: can(AccessPermissionKey.USERS_READ),
      requestVisit:
        can(AccessPermissionKey.WFM_SCHEDULE_MANAGE) && can(AccessPermissionKey.WFM_DISPATCH_READ),
    },
    visit: data.visitState,
    order: data.orderState,
    canOpenOrder: Boolean(orderHref),
  });
  const canRequestVisit =
    actions.primary?.kind === 'requestVisit' ||
    actions.menu.some((action) => action.kind === 'requestVisit');
  const hasMenu = actions.menu.length > 0 || actions.canCancel;

  async function changeStatus(to: TaskStatus, reason?: string) {
    const from = task.status;
    const blocking = to === TaskStatus.BLOCKED;
    setBusy(true);
    setNotice(null);
    setBlockError(null);
    try {
      const updated = await tasksApi.transition(task.id, {
        status: to,
        ...(reason ? { notes: reason } : {}),
      });
      onTaskChange(updated);
      setNotice({
        kind: 'success',
        title: 'Estado cambiado',
        text: `La tarea pasó de «${getTaskStatusLabel(from)}» a «${getTaskStatusLabel(updated.status)}».`,
      });
      data.history.reload();
      if (blocking) setConfirmation(null);
      restoreFocus();
    } catch (transitionError) {
      const text = mapTaskCodeError(transitionError);
      if (blocking) {
        setBlockError(
          transitionError instanceof ApiError && transitionError.status === 400
            ? `No se cambió nada. Revisa que el motivo no tenga datos personales, como identificación o teléfono, y que no pase de ${TASK_BLOCK_REASON_MAX_LENGTH} caracteres.`
            : (text ??
                `No se cambió nada: la tarea sigue en «${getTaskStatusLabel(from)}». Inténtalo de nuevo.`),
        );
      } else {
        setNotice({ kind: 'statusError', to, text });
        restoreFocus();
      }
    } finally {
      setBusy(false);
    }
  }

  function requestStatus(to: TaskStatus) {
    if (busy) return;
    const warning = getOpenWorkWarning(task.type, data.visitState, data.orderState);
    const confirms =
      to === TaskStatus.CANCELLED ||
      to === TaskStatus.BLOCKED ||
      (to === TaskStatus.RESOLVED && warning !== null);
    if (confirms) setConfirmation({ to, warning });
    else void changeStatus(to);
  }

  function selectAction(action: TaskAction) {
    menuTriggerRef.current?.focus();
    setNotice(null);
    if (action.kind === 'transition') requestStatus(action.to);
    else if (action.kind === 'requestVisit') setVisitDialogOpen(true);
    else if (action.kind === 'edit') setEditing(true);
    else if (action.kind === 'reassign') setReassignOpen(true);
  }

  function leaveEdit() {
    setEditing(false);
    setDirty(false);
    setSaving(false);
    restoreFocus();
  }

  const due = buildTaskDue(task, new Date(), timeZone);
  const warningText = confirmation?.warning
    ? openWorkText(
        confirmation.warning,
        confirmation.to === TaskStatus.CANCELLED ? 'Cancelar' : 'Resolver',
      )
    : null;

  function renderPrimary() {
    if (actions.pending) {
      return <SkeletonBlock aria-hidden="true" className="h-10 w-full rounded-full" />;
    }
    const { primary } = actions;
    if (primary?.kind === 'openOrder') {
      return orderHref ? (
        <Button asChild variant="primary">
          <Link href={orderHref}>Abrir orden</Link>
        </Button>
      ) : null;
    }
    if (primary?.kind === 'requestVisit') {
      return (
        <Button type="button" variant="primary" onClick={() => setVisitDialogOpen(true)}>
          Pedir visita
        </Button>
      );
    }
    if (primary?.kind === 'transition') {
      return (
        <Button
          type="button"
          variant="primary"
          loading={busy}
          onClick={() => requestStatus(primary.to)}
        >
          {TASK_TRANSITION_LABELS[primary.to]}
        </Button>
      );
    }
    return null;
  }

  const hasPrimary = actions.pending || actions.primary !== null;
  const threeButtons = hasMenu && hasPrimary;

  const footer = editing ? (
    <div key="edit" className="flex flex-wrap justify-end gap-2">
      <Button
        type="button"
        variant="secondary"
        disabled={saving}
        onClick={() => leaveGuard.guarded(leaveEdit)}
      >
        Descartar
      </Button>
      <Button type="submit" form={editFormId} variant="primary" loading={saving}>
        Guardar cambios
      </Button>
    </div>
  ) : (
    <div key="view" className="flex flex-wrap items-center justify-between gap-2">
      {/* En móvil, con tres botones no hay sitio: el × ya cierra. */}
      <Button
        type="button"
        variant="secondary"
        className={threeButtons && !terminal ? 'max-sm:hidden' : undefined}
        onClick={onClose}
      >
        Cerrar
      </Button>
      {terminal ? (
        <p className="text-sm text-iwana-neutral-800 dark:text-iwana-neutral-300">
          Esta tarea está cerrada: ya no cambia de estado.
        </p>
      ) : (
        <div
          className={`ml-auto flex flex-wrap items-center gap-2 ${hasPrimary ? 'max-sm:flex-1' : ''}`}
        >
          {hasMenu ? (
            <TaskActionMenuTrigger
              open={menuOpen}
              onClose={() => setMenuOpen(false)}
              triggerRef={menuTriggerRef}
              busy={busy}
            />
          ) : null}
          {/* Mismo ancho mientras carga y ya cargado: «Más acciones» no se mueve. En celular ocupa
              el resto de la fila, y el rótulo parte en dos líneas si no cabe. */}
          {hasPrimary ? (
            <div className="grid min-w-0 flex-1 sm:min-w-44 sm:flex-none max-sm:*:min-w-0 max-sm:*:px-2 max-sm:*:text-center max-sm:*:whitespace-normal">
              {renderPrimary()}
            </div>
          ) : null}
        </div>
      )}
    </div>
  );

  return (
    <DropdownMenu open={menuOpen} onOpenChange={setMenuOpen}>
      {/* El título es texto libre y suele empezar con un verbo («Resolver…», «Cancelar…»): el × lleva
          un nombre fijo que dice que cierra el detalle y no ejecuta nada. */}
      <OperationalSidePeek
        open
        onOpenChange={(next) => !next && onClose()}
        onBeforeClose={() => {
          if (!editing || !dirty) return true;
          leaveGuard.guarded(onClose);
          return false;
        }}
        busy={saving}
        title={task.title}
        titleRef={titleRef}
        description={
          <>
            <span className="font-mono">{task.taskNumber}</span> · {getTaskTypeLabel(task.type)}
          </>
        }
        size="lg"
        closeLabel="Cerrar detalle de la tarea"
        footer={<div ref={setFooterNode} />}
      >
        {editing ? (
          <TaskEditForm
            id={editFormId}
            task={task}
            onDirtyChange={setDirty}
            onSavingChange={setSaving}
            onSaved={(updated) => {
              leaveEdit();
              if (!updated) return;
              onTaskChange(updated);
              setNotice({ kind: 'success', text: 'Cambios guardados.' });
            }}
          />
        ) : (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center gap-2">
              <TaskStatusBadge status={task.status} size="md" />
              <Badge
                size="md"
                variant={
                  due.tone === 'overdue'
                    ? 'error'
                    : due.tone === 'attention'
                      ? 'warning'
                      : 'neutral'
                }
              >
                {due.withIcon ? <AlarmClock aria-hidden="true" /> : null}
                <span className="sr-only">Vence: </span>
                {due.text}
              </Badge>
              <Badge size="md" variant="neutral">
                Prioridad: {getTaskPriorityLabel(task.priority)}
              </Badge>
            </div>

            <div role="status">
              {notice?.kind === 'success' ? (
                <Alert variant="success" live="off" onClose={() => setNotice(null)}>
                  {notice.title ? <AlertTitle as="p">{notice.title}</AlertTitle> : null}
                  <AlertDescription>{notice.text}</AlertDescription>
                </Alert>
              ) : null}
            </div>
            <div role="alert">
              {notice?.kind === 'statusError' ? (
                <Alert
                  variant="error"
                  live="off"
                  action={
                    <Button
                      type="button"
                      variant="secondary"
                      size="sm"
                      loading={busy}
                      onClick={() => void changeStatus(notice.to)}
                    >
                      Reintentar
                    </Button>
                  }
                >
                  <AlertTitle as="p">No pudimos cambiar el estado</AlertTitle>
                  <AlertDescription>
                    No se cambió nada: la tarea sigue en «{getTaskStatusLabel(task.status)}».{' '}
                    {notice.text ?? 'Inténtalo de nuevo.'}
                  </AlertDescription>
                </Alert>
              ) : null}
            </div>

            <Card className="@container">
              <CardContent>
                <h3 className="mb-3 text-sm font-semibold text-iwana-primary dark:text-white/90">
                  Datos clave
                </h3>
                <DescriptionList>
                  <DescriptionItem label="Responsable">{responsibleName}</DescriptionItem>
                  <DescriptionItem
                    label="Destinatario"
                    secondary={TASK_RECIPIENT_TYPE_LABELS[task.recipientType]}
                  >
                    {getTaskRecipientLabel(task)}
                  </DescriptionItem>
                  <DescriptionItem label="Vence">
                    {task.dueAt ? formatTaskDateTime(task.dueAt, timeZone) : 'Sin fecha'}
                  </DescriptionItem>
                  <DescriptionItem label="Modo de ejecución">
                    {TASK_EXECUTION_MODE_LABELS[task.executionMode]}
                  </DescriptionItem>
                  <DescriptionItem label="Prioridad">
                    <TaskPriorityText priority={task.priority} />
                  </DescriptionItem>
                  <DescriptionItem label="Creada">
                    {formatTaskDateTime(task.createdAt, timeZone)}
                  </DescriptionItem>
                </DescriptionList>
              </CardContent>
            </Card>

            <Card>
              <CardContent>
                <h3 className="mb-2 text-sm font-semibold text-iwana-primary dark:text-white/90">
                  Descripción
                </h3>
                <p className="whitespace-pre-wrap break-words text-sm text-iwana-neutral-800 dark:text-iwana-neutral-300">
                  {task.description?.trim() || 'Sin descripción'}
                </p>
              </CardContent>
            </Card>

            <TaskLinks
              task={task}
              data={data}
              canRequestVisit={canRequestVisit}
              onRowGone={focusTitle}
            />
            <TaskHistory query={data.history} />
          </div>
        )}
        {footerNode ? createPortal(footer, footerNode) : null}
        <TaskActionMenuContent
          open={menuOpen}
          onClose={() => setMenuOpen(false)}
          triggerRef={menuTriggerRef}
          actions={actions.menu}
          canCancel={actions.canCancel}
          onSelect={selectAction}
        />
      </OperationalSidePeek>

      <ConfirmDialog
        open={confirmation !== null}
        onOpenChange={(next) => {
          if (next) return;
          setConfirmation(null);
          setBlockError(null);
        }}
        {...(confirmation?.to === TaskStatus.BLOCKED
          ? {
              loading: busy,
              reason: {
                label: 'Motivo del bloqueo',
                helperText:
                  'Cuenta qué impide avanzar. No escribas datos del cliente. Queda en el historial de la tarea.',
              },
            }
          : {})}
        title={
          confirmation?.to === TaskStatus.BLOCKED
            ? '¿Bloquear esta tarea?'
            : confirmation?.to === TaskStatus.CANCELLED
              ? `¿Cancelar «${task.taskNumber}»?`
              : `¿Resolver «${task.taskNumber}»?`
        }
        description={
          confirmation?.to === TaskStatus.BLOCKED
            ? 'La tarea pasará a «Bloqueada» y quedará detenida hasta que se reanude.'
            : confirmation?.to === TaskStatus.CANCELLED
              ? 'La tarea pasará a «Cancelada» y ya no podrá cambiar de estado.'
              : warningText
        }
        note={confirmation?.to === TaskStatus.CANCELLED ? warningText : null}
        confirmLabel={confirmation ? TASK_TRANSITION_LABELS[confirmation.to] : ''}
        {...(confirmation?.to === TaskStatus.CANCELLED
          ? { cancelLabel: 'Mantener la tarea', tone: 'destructive' as const }
          : {})}
        onConfirm={(reason) => {
          const target = confirmation?.to;
          if (target !== TaskStatus.BLOCKED) setConfirmation(null);
          if (target) void changeStatus(target, reason);
        }}
      >
        {confirmation?.to === TaskStatus.BLOCKED ? (
          <div role="alert">
            {blockError ? (
              <Alert variant="error" live="off">
                <AlertTitle as="p">No pudimos bloquear la tarea</AlertTitle>
                <AlertDescription>{blockError}</AlertDescription>
              </Alert>
            ) : null}
          </div>
        ) : confirmation && confirmation.warning !== 'unknown' && (orderHref || visitHref) ? (
          <div className="flex flex-wrap gap-x-4 gap-y-2">
            {data.orderState === 'open' && orderHref ? (
              <TaskLink href={orderHref}>Abrir orden</TaskLink>
            ) : null}
            {data.visitState === 'open' && visitHref ? (
              <TaskLink href={visitHref}>Ver visita</TaskLink>
            ) : null}
          </div>
        ) : null}
      </ConfirmDialog>

      {visitDialogOpen ? (
        <TaskVisitRequestDialog task={task} onClose={() => setVisitDialogOpen(false)} />
      ) : null}
      {reassignOpen ? (
        <TaskReassignDialog
          task={task}
          onClose={() => setReassignOpen(false)}
          onReassigned={(updated) => {
            setReassignOpen(false);
            onTaskChange(updated);
            setNotice({ kind: 'success', text: 'Tarea reasignada.' });
            data.history.reload();
            // Lo que cada quien puede ver depende de quién es el responsable.
            data.reloadLinks();
            restoreFocus();
          }}
        />
      ) : null}
      {leaveGuard.dialog}
    </DropdownMenu>
  );
}
