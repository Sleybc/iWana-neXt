'use client';

import { useState } from 'react';
import {
  Alert,
  AlertDescription,
  AlertTitle,
  Button,
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogTitle,
  FormField,
  Textarea,
} from '@iwana/ui';
import { TaskResponsibleType } from '@iwana/shared';
import { tasksApi, type OperationalTaskRecord } from '@/lib/api-client';
import { OperationsUserPicker } from './OperationsUserPicker';
import { mapTaskActionError } from './task-errors';

const REASON_MAX_LENGTH = 500;

export interface TaskReassignDialogProps {
  task: OperationalTaskRecord;
  onClose: () => void;
  onReassigned: (task: OperationalTaskRecord) => void;
}

/** Se monta al abrirlo: cada apertura empieza en blanco. */
export function TaskReassignDialog({ task, onClose, onReassigned }: TaskReassignDialogProps) {
  const [person, setPerson] = useState<{ id: string; label: string } | null>(null);
  const [reason, setReason] = useState('');
  const [fieldError, setFieldError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  async function submit() {
    if (!person) {
      setFieldError('Elige el nuevo responsable.');
      return;
    }
    if (person.id === task.responsibleRefId) {
      setFieldError('Esa persona ya es la responsable.');
      return;
    }
    setFieldError(null);
    setError(null);
    setSaving(true);
    try {
      const updated = await tasksApi.assign(task.id, {
        responsibleType: TaskResponsibleType.USER,
        responsibleRefId: person.id,
        reason: reason.trim() || null,
      });
      onReassigned(updated);
    } catch (assignError) {
      setError(
        mapTaskActionError(
          assignError,
          'No se cambió nada. Elige a otra persona y revisa que el motivo no tenga datos personales, como identificación o teléfono. También puede que la tarea ya esté cerrada.',
        ),
      );
      setSaving(false);
    }
  }

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent size="sm" busy={saving}>
        <DialogBody>
          <DialogTitle>Reasignar tarea</DialogTitle>
          <DialogDescription className="mt-1">
            La tarea {task.taskNumber} pasará a otra persona.
          </DialogDescription>
          <div className="mt-4 space-y-4">
            <FormField
              label="Nuevo responsable"
              required
              {...(fieldError ? { error: fieldError } : {})}
            >
              <OperationsUserPicker
                id="task-reassign-responsible"
                value={person?.id ?? null}
                selectedItem={person}
                onChange={(item) => {
                  setPerson(item ? { id: item.id, label: item.label } : null);
                  setFieldError(null);
                }}
                placeholder="Busca por nombre o correo"
                unavailableTitle="No puedes buscar personas"
                unavailableDescription="Tu perfil no tiene acceso al buscador de personas. Pide a un administrador de tu empresa que reasigne la tarea."
              />
            </FormField>
            <Textarea
              id="task-reassign-reason"
              label="Motivo (opcional)"
              helperText="No escribas datos del cliente. Queda en el historial de la tarea."
              rows={3}
              maxLength={REASON_MAX_LENGTH}
              value={reason}
              onChange={(event) => setReason(event.target.value)}
            />
            <div role="alert">
              {error ? (
                <Alert variant="error" live="off">
                  <AlertTitle as="p">No pudimos reasignar la tarea</AlertTitle>
                  <AlertDescription>{error}</AlertDescription>
                </Alert>
              ) : null}
            </div>
          </div>
        </DialogBody>
        <DialogFooter>
          <Button type="button" variant="secondary" size="lg" disabled={saving} onClick={onClose}>
            Cancelar
          </Button>
          <Button
            type="button"
            variant="primary"
            size="lg"
            loading={saving}
            onClick={() => void submit()}
          >
            Reasignar
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
