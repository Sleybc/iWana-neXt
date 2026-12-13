'use client';

import { useState } from 'react';
import { Button, Popover, PopoverContent, PopoverTrigger, Textarea } from '@iwana/ui';
import { AssigneeMark } from './AssigneeMark';
import { ASSURANCE_UNASSIGNED_LABEL } from './assurance-labels';

/** Tope de la nota de asignación: el mismo que valida la API (`ASSIGNMENT_NOTE_MAX_LENGTH`). */
export const ASSIGNMENT_NOTE_MAX_LENGTH = 2000;

export interface ReassignPayload {
  /** `null` quita el responsable («Sin asignar»). */
  assignedUserId: string | null;
  note?: string;
}

/** Nota sin espacios sobrantes; vacía no viaja (asignar sin nota es un solo paso, CA-6). */
export function withAssignmentNote<T extends object>(
  payload: T,
  note: string,
): T & { note?: string } {
  const trimmed = note.trim();
  return trimmed ? { ...payload, note: trimmed } : payload;
}

export interface AssigneeReassignControlProps {
  ticketNumber: string;
  assigneeLabel: string;
  currentAssigneeId: string | null;
  options: ReadonlyArray<{ value: string; label: string }>;
  disabled?: boolean | undefined;
  onReassign: (payload: ReassignPayload) => void;
  /** Muestra el nombre junto a las iniciales (bandeja de Mesa de ayuda). */
  showName?: boolean | undefined;
}

/**
 * Reasignar desde la fila de la bandeja (spec 2026-11-20 asignación visible, bloque C): el
 * responsable es un botón que abre la lista de usuarios del detalle; elegir uno guarda (dos
 * clics). La nota es opcional y va antes de elegir. Los clics no llegan a la fila (que abre el
 * ticket): React propaga los eventos del portal por el árbol de componentes.
 */
export function AssigneeReassignControl({
  ticketNumber,
  assigneeLabel,
  currentAssigneeId,
  options,
  disabled = false,
  onReassign,
  showName = false,
}: AssigneeReassignControlProps) {
  const [open, setOpen] = useState(false);
  const [note, setNote] = useState('');
  const choices = options.filter((option) => option.value !== currentAssigneeId);

  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) setNote('');
      }}
    >
      <PopoverTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size={showName ? 'sm' : 'icon-sm'}
          aria-label={`Cambiar responsable de ${ticketNumber}: ${assigneeLabel}`}
          disabled={disabled}
          onClick={(event) => event.stopPropagation()}
        >
          <AssigneeMark label={assigneeLabel} showName={showName} />
        </Button>
      </PopoverTrigger>
      <PopoverContent
        align="start"
        aria-label={`Cambiar responsable de ${ticketNumber}`}
        className="w-72 max-w-[calc(100vw-2rem)] space-y-2"
        onClick={(event) => event.stopPropagation()}
        onKeyDown={(event) => event.stopPropagation()}
      >
        <Textarea
          label="Nota para el nuevo responsable (opcional)"
          rows={2}
          maxLength={ASSIGNMENT_NOTE_MAX_LENGTH}
          value={note}
          onChange={(event) => setNote(event.target.value)}
        />
        <ul aria-label="Asignar a" className="max-h-64 space-y-0.5 overflow-y-auto">
          {currentAssigneeId ? (
            <li>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                aria-label="Dejar sin asignar"
                onClick={() => {
                  onReassign(withAssignmentNote({ assignedUserId: null }, note));
                  setOpen(false);
                  setNote('');
                }}
                className="w-full justify-start"
              >
                <AssigneeMark label={ASSURANCE_UNASSIGNED_LABEL} />
                <span aria-hidden="true" className="min-w-0 truncate">
                  {ASSURANCE_UNASSIGNED_LABEL}
                </span>
              </Button>
            </li>
          ) : null}
          {choices.map((option) => (
            <li key={option.value}>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                aria-label={`Asignar a ${option.label}`}
                onClick={() => {
                  onReassign(withAssignmentNote({ assignedUserId: option.value }, note));
                  setOpen(false);
                  setNote('');
                }}
                className="w-full justify-start"
              >
                <AssigneeMark label={option.label} />
                <span aria-hidden="true" className="min-w-0 truncate">
                  {option.label}
                </span>
              </Button>
            </li>
          ))}
        </ul>
      </PopoverContent>
    </Popover>
  );
}
