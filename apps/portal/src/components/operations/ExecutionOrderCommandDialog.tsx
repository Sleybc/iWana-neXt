'use client';

import { useCallback, useEffect, useRef, useState, type ReactNode, type RefObject } from 'react';
import {
  EXECUTION_ORDER_ASSIGN_REASON_MAX_LENGTH,
  EXECUTION_ORDER_BLOCK_NOTE_MAX_LENGTH,
  ExecutionOrderStatus,
} from '@iwana/shared';
import {
  Alert,
  AlertDescription,
  Button,
  ConfirmDialog,
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Select,
  Textarea,
} from '@iwana/ui';
import { AlertCircle, AlertTriangle } from 'lucide-react';

import { useOptionalCompanyTimeZone } from '@/components/shared/company-zone';
import type { ExecutionOrderDetailResponse } from '@/lib/api-client';
import {
  loadExecutionOrderAssignees,
  type ExecutionOrderAssignee,
} from './execution-order-assignees';
import {
  EXECUTION_ORDER_ACTION_GONE,
  EXECUTION_ORDER_BLOCK_REASONS,
  EXECUTION_ORDER_BLOCK_RESOLUTIONS,
  EXECUTION_ORDER_COMMAND_COPY,
  EXECUTION_ORDER_PRIVACY_HELP,
  EXECUTION_ORDER_RETENTION_REASONS,
  describeExecutionOrderCommandError,
  executionOrderHistoryLine,
  executionOrderRetentionOptionLabel,
  type ExecutionOrderCommand,
  type ExecutionOrderCommandFailure,
  type ExecutionOrderCommandKind,
} from './execution-order-command-copy';
import { syncCopy, toSummarySyncState } from './execution-order-sync-copy';

export interface ExecutionOrderCommandDialogProps {
  kind: ExecutionOrderCommandKind;
  order: ExecutionOrderDetailResponse;
  offline: boolean;
  /** Resuelve al guardar y releer; rechaza con el error de la API. */
  onSubmit: (command: ExecutionOrderCommand, idempotencyKey: string) => Promise<void>;
  onClose: () => void;
  /** Destino del foco si el botón que abrió el diálogo ya no existe. */
  returnFocusFallbackRef: RefObject<HTMLElement | null>;
}

/** Comandos que se confirman en un `ConfirmDialog`; el resto pide datos en un formulario. */
type ConfirmKind = 'annul' | 'followUp';
type FormKind = Exclude<ExecutionOrderCommandKind, ConfirmKind | 'extendRetention'>;

/** Envío común: una sola petición en vuelo, su clave, el rechazo y qué deja hacer la orden. */
function useExecutionOrderCommandSubmit({
  kind,
  order,
  offline,
  onSubmit,
  onClose,
}: ExecutionOrderCommandDialogProps) {
  const [submitting, setSubmitting] = useState(false);
  const [failure, setFailure] = useState<ExecutionOrderCommandFailure | null>(null);
  const inFlightRef = useRef(false);
  // La clave se conserva al reintentar y cambia con los datos o la versión.
  const attemptRef = useRef<{ fingerprint: string; key: string } | null>(null);

  const gone =
    !submitting &&
    order.allowedActions?.includes(EXECUTION_ORDER_COMMAND_COPY[kind].action) !== true;
  // Un rechazo definitivo explica más que «ya no disponible».
  const closeOnly = gone || failure?.closeOnly === true;
  const message = failure?.closeOnly
    ? failure.message
    : gone
      ? EXECUTION_ORDER_ACTION_GONE
      : failure?.message;
  const blocked = offline
    ? 'Sin conexión; vuelve a intentar cuando recuperes la red.'
    : order.syncState !== 'IN_SYNC'
      ? `${syncCopy(toSummarySyncState(order.syncState))}. Solo puedes consultar o actualizar el detalle.`
      : null;

  /** `true` si el servidor rechazó y la persona elegida dejó de ser elegible. */
  const submit = async (command: ExecutionOrderCommand, personName = 'Esa persona') => {
    if (inFlightRef.current || blocked || closeOnly) return false;
    inFlightRef.current = true;
    const fingerprint = JSON.stringify([order.id, order.version, command]);
    if (attemptRef.current?.fingerprint !== fingerprint) {
      attemptRef.current = { fingerprint, key: crypto.randomUUID() };
    }
    setSubmitting(true);
    setFailure(null);
    try {
      await onSubmit(command, attemptRef.current.key);
      onClose();
    } catch (error) {
      const next = describeExecutionOrderCommandError(error, personName);
      setFailure(next);
      setSubmitting(false);
      return next.reloadPeople === true;
    } finally {
      inFlightRef.current = false;
    }
    return false;
  };

  return { submitting, failure, setFailure, closeOnly, message, blocked, submit };
}

export function ExecutionOrderCommandDialog(props: ExecutionOrderCommandDialogProps) {
  const { kind } = props;
  if (kind === 'extendRetention') return <RetentionCommandDialog {...props} />;
  return kind === 'annul' || kind === 'followUp' ? (
    <ConfirmCommandDialog {...props} kind={kind} />
  ) : (
    <FormCommandDialog {...props} kind={kind} />
  );
}

function CommandBlockedAlert({ message }: { message: string }) {
  return (
    <Alert variant="warning" icon={<AlertTriangle />} live="polite">
      <AlertDescription>{message}</AlertDescription>
    </Alert>
  );
}

function ConfirmCommandDialog(props: ExecutionOrderCommandDialogProps & { kind: ConfirmKind }) {
  const { kind, order, onClose, returnFocusFallbackRef } = props;
  const copy = EXECUTION_ORDER_COMMAND_COPY[kind];
  const { submitting, closeOnly, message, blocked, submit } = useExecutionOrderCommandSubmit(props);
  // Lo último enviado: el motivo sigue a la vista, para copiarlo, si ya no se puede confirmar.
  const [sentReason, setSentReason] = useState('');
  const annul = kind === 'annul';
  const title = annul ? `¿Anular la orden ${order.number}?` : '¿Devolver la visita a programación?';
  const errorAlert = message ? (
    <Alert variant="error" icon={<AlertCircle />}>
      <AlertDescription>{message}</AlertDescription>
    </Alert>
  ) : null;

  // `ConfirmDialog` siempre ofrece confirmar: sin acción posible queda solo «Cerrar».
  if (closeOnly) {
    return (
      <Dialog open onOpenChange={(open) => !open && onClose()}>
        <DialogContent returnFocusFallbackRef={returnFocusFallbackRef}>
          <DialogHeader>
            <DialogTitle>{title}</DialogTitle>
          </DialogHeader>
          <DialogBody className="space-y-3">
            {errorAlert}
            {sentReason ? <Textarea label="Motivo" value={sentReason} readOnly /> : null}
          </DialogBody>
          <DialogFooter>
            <Button type="button" variant="secondary" onClick={onClose}>
              Cerrar
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    );
  }

  return (
    <ConfirmDialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={title}
      description={
        annul
          ? 'Úsalo solo si esta orden no debió existir. No es cancelar la visita: una cancelación cuenta como trabajo que no se hará. No se puede deshacer.'
          : 'La orden sigue cerrada como está. La solicitud de visita vuelve a la lista por reprogramar y, al agendarla, se crea una orden nueva.'
      }
      {...(annul
        ? {
            tone: 'destructive' as const,
            reason: { helperText: EXECUTION_ORDER_PRIVACY_HELP },
            note: (
              <>
                {order.schedule.eventId ? (
                  <span className="block">
                    Si la visita sigue abierta, se cancela y su solicitud vuelve a quedar por
                    programar.
                  </span>
                ) : null}
                <span className="block">
                  El material ya registrado no vuelve solo al inventario.
                </span>
              </>
            ),
          }
        : {})}
      confirmLabel={copy.confirm}
      loading={submitting}
      returnFocusFallbackRef={returnFocusFallbackRef}
      onConfirm={(reason) => {
        setSentReason(reason);
        void submit(annul ? { kind: 'annul', reason } : { kind: 'followUp' });
      }}
    >
      {errorAlert || blocked ? (
        <div className="space-y-3">
          {errorAlert}
          {/* `ConfirmDialog` no apaga «confirmar»: el envío se ignora y aquí se dice por qué. */}
          {blocked ? <CommandBlockedAlert message={blocked} /> : null}
        </div>
      ) : null}
    </ConfirmDialog>
  );
}

interface CommandFormShellProps {
  title: string;
  descriptions: readonly string[];
  /** Rechazo que no pertenece a un campo. */
  message: string | undefined;
  blocked: string | null;
  submitting: boolean;
  closeOnly: boolean;
  ready: boolean;
  confirmLabel: string;
  onConfirm: () => void;
  onClose: () => void;
  returnFocusFallbackRef: RefObject<HTMLElement | null>;
  children: ReactNode;
}

/** Armazón de los comandos que piden datos: avisos, campos y pie. */
function CommandFormShell({
  title,
  descriptions,
  message,
  blocked,
  submitting,
  closeOnly,
  ready,
  confirmLabel,
  onConfirm,
  onClose,
  returnFocusFallbackRef,
  children,
}: CommandFormShellProps) {
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent busy={submitting} returnFocusFallbackRef={returnFocusFallbackRef}>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          {descriptions.length > 0 ? (
            <DialogDescription>
              {descriptions.map((line) => (
                <span key={line} className="block">
                  {line}
                </span>
              ))}
            </DialogDescription>
          ) : null}
        </DialogHeader>
        <DialogBody className="space-y-3">
          {message ? (
            <Alert variant="error" icon={<AlertCircle />}>
              <AlertDescription>{message}</AlertDescription>
            </Alert>
          ) : null}
          {blocked && !closeOnly ? <CommandBlockedAlert message={blocked} /> : null}
          {children}
        </DialogBody>
        <DialogFooter>
          {closeOnly ? (
            <Button type="button" variant="secondary" onClick={onClose}>
              Cerrar
            </Button>
          ) : (
            <>
              <Button type="button" variant="secondary" disabled={submitting} onClick={onClose}>
                Cancelar
              </Button>
              <Button
                type="button"
                loading={submitting}
                disabled={submitting || !ready || blocked !== null}
                onClick={onConfirm}
              >
                {confirmLabel}
              </Button>
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** «Ampliar plazo» (spec 2027-01-01 ampliar plazo §2): tiempo y motivo, ambos de lista cerrada. */
function RetentionCommandDialog(props: ExecutionOrderCommandDialogProps) {
  const { order, onClose, returnFocusFallbackRef } = props;
  const copy = EXECUTION_ORDER_COMMAND_COPY.extendRetention;
  const timeZone = useOptionalCompanyTimeZone();
  const [months, setMonths] = useState('');
  const [reason, setReason] = useState('');
  const { submitting, closeOnly, message, blocked, submit } = useExecutionOrderCommandSubmit(props);

  const retention = order.historyRetention;
  // Las fechas son del servidor; si al releer lo elegido ya no cabe, hay que volver a elegir.
  const options = retention?.options ?? [];
  const chosen = options.find((option) => String(option.months) === months);
  const chosenReason = EXECUTION_ORDER_RETENTION_REASONS.find(({ value }) => value === reason);
  const fieldsLocked = submitting || closeOnly;

  const send = () => {
    if (!chosen || !chosenReason) return;
    void submit({ kind: 'extendRetention', months: chosen.months, reason: chosenReason.value });
  };

  return (
    <CommandFormShell
      title={copy.title}
      descriptions={
        retention && !closeOnly
          ? [
              executionOrderHistoryLine(retention, timeZone),
              'El tiempo que elijas se suma a ese plazo. No se puede deshacer.',
            ]
          : []
      }
      message={message}
      blocked={blocked}
      submitting={submitting}
      closeOnly={closeOnly}
      ready={chosen !== undefined && chosenReason !== undefined}
      confirmLabel={copy.confirm}
      onConfirm={send}
      onClose={onClose}
      returnFocusFallbackRef={returnFocusFallbackRef}
    >
      <Select
        id="eo-retention-months"
        label="Tiempo que se amplía"
        placeholder="Selecciona el tiempo"
        required
        requiredIndicator
        options={options.map((option) => ({
          value: String(option.months),
          label: executionOrderRetentionOptionLabel(option, timeZone),
        }))}
        value={chosen ? months : ''}
        disabled={fieldsLocked}
        onChange={(event) => setMonths(event.target.value)}
      />
      <Select
        id="eo-retention-reason"
        label="Motivo"
        placeholder="Selecciona el motivo"
        required
        requiredIndicator
        options={EXECUTION_ORDER_RETENTION_REASONS}
        value={reason}
        disabled={fieldsLocked}
        onChange={(event) => setReason(event.target.value)}
      />
    </CommandFormShell>
  );
}

type PeopleState =
  | { status: 'loading' | 'error'; items: ExecutionOrderAssignee[] }
  | { status: 'ready'; items: ExecutionOrderAssignee[] };

function FormCommandDialog(props: ExecutionOrderCommandDialogProps & { kind: FormKind }) {
  const { kind, order, onClose, returnFocusFallbackRef } = props;
  const copy = EXECUTION_ORDER_COMMAND_COPY[kind];
  const needsPerson = kind === 'assign' || kind === 'reassign';
  const [choice, setChoice] = useState('');
  /** Motivo al reasignar; nota al bloquear y desbloquear. */
  const [text, setText] = useState('');
  const textRef = useRef<HTMLTextAreaElement>(null);
  const [people, setPeople] = useState<PeopleState>({ status: 'loading', items: [] });
  const { submitting, failure, setFailure, closeOnly, message, blocked, submit } =
    useExecutionOrderCommandSubmit(props);

  const loadPeople = useCallback(() => {
    setPeople({ status: 'loading', items: [] });
    loadExecutionOrderAssignees()
      .then((items) => setPeople({ status: 'ready', items }))
      .catch(() => setPeople({ status: 'error', items: [] }));
  }, []);
  useEffect(() => {
    if (needsPerson) loadPeople();
  }, [needsPerson, loadPeople]);

  const currentId = order.assignee?.id;
  const selectable = people.items.filter((person) => closeOnly || person.id !== currentId);
  const person = selectable.find((entry) => entry.id === choice);
  const options =
    kind === 'block' ? EXECUTION_ORDER_BLOCK_REASONS : EXECUTION_ORDER_BLOCK_RESOLUTIONS;
  const textField = kind === 'reassign' ? 'reason' : kind === 'assign' ? null : 'note';
  const keepsBlocked = kind === 'reassign' && order.status === ExecutionOrderStatus.BLOCKED;
  const textRequired =
    keepsBlocked || kind === 'unblockSupervised' || (textField === 'note' && choice === 'OTHER');
  const trimmed = text.trim();
  const ready =
    (needsPerson ? person !== undefined : choice !== '') && (!textRequired || trimmed !== '');
  const fieldsLocked = submitting || closeOnly;
  // Un rechazo del texto se dice en su campo y no se repite arriba.
  const fieldError =
    !closeOnly && textField !== null && failure?.field === textField ? failure.message : undefined;

  useEffect(() => {
    if (fieldError && !submitting) textRef.current?.focus();
  }, [fieldError, submitting]);

  /** `undefined` si lo elegido no está en la lista cerrada. */
  const buildCommand = (): ExecutionOrderCommand | undefined => {
    const note = trimmed ? { note: trimmed } : {};
    if (kind === 'block') {
      const reasonCode = EXECUTION_ORDER_BLOCK_REASONS.find(({ value }) => value === choice)?.value;
      return reasonCode && { kind, reasonCode, ...note };
    }
    if (kind === 'unblock' || kind === 'unblockSupervised') {
      const resolutionCode = EXECUTION_ORDER_BLOCK_RESOLUTIONS.find(
        ({ value }) => value === choice,
      )?.value;
      if (!resolutionCode) return undefined;
      return kind === 'unblock'
        ? { kind, resolutionCode, ...note }
        : { kind, resolutionCode, note: trimmed };
    }
    const reason = kind === 'reassign' && trimmed ? { reason: trimmed } : {};
    return { kind, assigneeId: choice, ...reason };
  };

  const send = async () => {
    const command = ready ? buildCommand() : undefined;
    if (!command) return;
    if (await submit(command, person?.name)) {
      setChoice('');
      loadPeople();
    }
  };

  const descriptions = [
    keepsBlocked ? 'La orden sigue bloqueada hasta que alguien la desbloquee.' : null,
    needsPerson && order.schedule.eventId
      ? 'Si la visita sigue abierta, también pasa a la agenda de la nueva persona.'
      : null,
  ].filter((line): line is string => line !== null);

  return (
    <CommandFormShell
      title={copy.title}
      descriptions={descriptions}
      message={fieldError ? undefined : message}
      blocked={blocked}
      submitting={submitting}
      closeOnly={closeOnly}
      ready={ready}
      confirmLabel={copy.confirm}
      onConfirm={() => void send()}
      onClose={onClose}
      returnFocusFallbackRef={returnFocusFallbackRef}
    >
      {!needsPerson ? (
        <Select
          id="eo-command-choice"
          label={kind === 'block' ? 'Motivo' : 'Solución'}
          placeholder="Selecciona una opción"
          options={options}
          value={choice}
          disabled={fieldsLocked}
          onChange={(event) => setChoice(event.target.value)}
        />
      ) : people.status === 'error' ? (
        <Alert
          variant="error"
          icon={<AlertCircle />}
          action={
            <Button type="button" variant="secondary" size="sm" onClick={loadPeople}>
              Reintentar
            </Button>
          }
        >
          <AlertDescription>No pudimos cargar las personas.</AlertDescription>
        </Alert>
      ) : people.status === 'ready' && selectable.length === 0 ? (
        <p className="text-sm text-iwana-neutral-800 dark:text-iwana-neutral-300">
          No hay otras personas que puedan recibir visitas.
        </p>
      ) : (
        <Select
          id="eo-command-person"
          label="Persona"
          placeholder={
            people.status === 'loading' ? 'Cargando personas…' : 'Selecciona una persona'
          }
          options={selectable.map((entry) => ({ value: entry.id, label: entry.label }))}
          value={person ? choice : ''}
          disabled={fieldsLocked}
          onChange={(event) => setChoice(event.target.value)}
        />
      )}

      {textField ? (
        <Textarea
          ref={textRef}
          label={
            textRequired
              ? textField === 'reason'
                ? 'Motivo'
                : 'Nota'
              : textField === 'reason'
                ? 'Motivo (opcional)'
                : 'Nota (opcional)'
          }
          requiredIndicator={textRequired}
          required={textRequired}
          helperText={
            textField === 'reason'
              ? `El motivo todavía no se muestra en la orden. ${EXECUTION_ORDER_PRIVACY_HELP}`
              : EXECUTION_ORDER_PRIVACY_HELP
          }
          // El servidor corta o rechaza lo que pase de estos topes.
          maxLength={
            textField === 'reason'
              ? EXECUTION_ORDER_ASSIGN_REASON_MAX_LENGTH
              : EXECUTION_ORDER_BLOCK_NOTE_MAX_LENGTH
          }
          showCount
          value={text}
          readOnly={fieldsLocked}
          error={fieldError}
          errorOrigin="submit"
          onChange={(event) => {
            setText(event.target.value);
            if (fieldError) setFailure(null);
          }}
        />
      ) : null}
    </CommandFormShell>
  );
}
