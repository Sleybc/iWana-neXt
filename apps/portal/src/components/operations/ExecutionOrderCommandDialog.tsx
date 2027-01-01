'use client';

import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import {
  Alert,
  AlertDescription,
  Button,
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
  describeExecutionOrderCommandError,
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

type PeopleState =
  | { status: 'loading' | 'error'; items: ExecutionOrderAssignee[] }
  | { status: 'ready'; items: ExecutionOrderAssignee[] };

export function ExecutionOrderCommandDialog({
  kind,
  order,
  offline,
  onSubmit,
  onClose,
  returnFocusFallbackRef,
}: ExecutionOrderCommandDialogProps) {
  const copy = EXECUTION_ORDER_COMMAND_COPY[kind];
  const needsPerson = kind === 'assign' || kind === 'reassign';
  const [choice, setChoice] = useState('');
  const [reason, setReason] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [failure, setFailure] = useState<ExecutionOrderCommandFailure | null>(null);
  const [people, setPeople] = useState<PeopleState>({ status: 'loading', items: [] });
  const inFlightRef = useRef(false);
  // La clave se conserva al reintentar y cambia con los datos o la versión.
  const attemptRef = useRef<{ fingerprint: string; key: string } | null>(null);

  const loadPeople = useCallback(() => {
    setPeople({ status: 'loading', items: [] });
    loadExecutionOrderAssignees()
      .then((items) => setPeople({ status: 'ready', items }))
      .catch(() => setPeople({ status: 'error', items: [] }));
  }, []);
  useEffect(() => {
    if (needsPerson) loadPeople();
  }, [needsPerson, loadPeople]);

  const gone = !submitting && order.allowedActions?.includes(copy.action) !== true;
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

  const currentId = order.assignee?.id;
  const selectable = people.items.filter((person) => closeOnly || person.id !== currentId);
  const person = selectable.find((entry) => entry.id === choice);
  const ready = needsPerson ? person !== undefined : choice !== '';
  const fieldsLocked = submitting || closeOnly;

  const buildCommand = (): ExecutionOrderCommand => {
    if (kind === 'block') return { kind, reasonCode: choice };
    if (kind === 'unblock') return { kind, resolutionCode: choice };
    const note = kind === 'reassign' ? reason.trim() : '';
    return { kind, assigneeId: choice, ...(note ? { reason: note } : {}) };
  };

  const submit = async () => {
    if (inFlightRef.current || !ready || blocked || closeOnly) return;
    inFlightRef.current = true;
    const command = buildCommand();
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
      const next = describeExecutionOrderCommandError(error, person?.name ?? 'Esa persona');
      setFailure(next);
      if (next.reloadPeople) {
        setChoice('');
        loadPeople();
      }
      setSubmitting(false);
    } finally {
      inFlightRef.current = false;
    }
  };

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent busy={submitting} returnFocusFallbackRef={returnFocusFallbackRef}>
        <DialogHeader>
          <DialogTitle>{copy.title}</DialogTitle>
          {needsPerson && order.schedule.eventId ? (
            <DialogDescription>
              Si la visita sigue abierta, también pasa a la agenda de la nueva persona.
            </DialogDescription>
          ) : null}
        </DialogHeader>
        <DialogBody className="space-y-3">
          {message ? (
            <Alert variant="error" icon={<AlertCircle />}>
              <AlertDescription>{message}</AlertDescription>
            </Alert>
          ) : null}
          {blocked && !closeOnly ? (
            <Alert variant="warning" icon={<AlertTriangle />} live="polite">
              <AlertDescription>{blocked}</AlertDescription>
            </Alert>
          ) : null}

          {!needsPerson ? (
            <Select
              id="eo-command-choice"
              label={kind === 'block' ? 'Motivo' : 'Solución'}
              placeholder="Selecciona una opción"
              options={
                kind === 'block' ? EXECUTION_ORDER_BLOCK_REASONS : EXECUTION_ORDER_BLOCK_RESOLUTIONS
              }
              value={choice}
              disabled={fieldsLocked}
              {...(kind === 'block'
                ? {
                    helperText: 'El motivo todavía no se muestra en la orden. Avisa a supervisión.',
                  }
                : {})}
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

          {kind === 'reassign' ? (
            <Textarea
              label="Motivo (opcional)"
              helperText="El motivo todavía no se muestra en la orden. No escribas nombres, documentos, teléfonos ni direcciones de clientes."
              // El servidor guarda 255 y corta sin avisar.
              maxLength={255}
              showCount
              value={reason}
              readOnly={fieldsLocked}
              onChange={(event) => setReason(event.target.value)}
            />
          ) : null}
        </DialogBody>
        <DialogFooter>
          {closeOnly ? (
            <Button type="button" variant="secondary" onClick={onClose}>
              Cerrar
            </Button>
          ) : (
            <>
              <Button type="button" variant="ghost" disabled={submitting} onClick={onClose}>
                Cancelar
              </Button>
              <Button
                type="button"
                loading={submitting}
                disabled={submitting || !ready || blocked !== null}
                onClick={() => void submit()}
              >
                {copy.confirm}
              </Button>
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
