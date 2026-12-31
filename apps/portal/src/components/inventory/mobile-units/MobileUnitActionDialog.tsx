'use client';

import { useState } from 'react';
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
  Input,
  Radio,
  RadioGroup,
  Select,
  Textarea,
} from '@iwana/ui';
import {
  bogotaCivilDate,
  MOBILE_UNIT_NOTE_NOTICE,
  type MobileUnitAbsenceRecord,
  type MobileUnitDetail,
} from '@iwana/shared';
import { inventoryApi } from '@/lib/api-client';
import { joinNames, mobileUnitErrorMessage } from './mobile-unit-utils';

export type UnitAction =
  | { type: 'close-without'; confirmationId: string; name: string; entering?: boolean }
  | { type: 'cancel-handover'; handoverId: string }
  | { type: 'resolve'; confirmationId: string; name: string }
  | { type: 'return-date'; absence: MobileUnitAbsenceRecord }
  | { type: 'close-support'; absence: MobileUnitAbsenceRecord; names: string[] }
  | { type: 'void'; absence: MobileUnitAbsenceRecord }
  | { type: 'away' };

const RESOLUTIONS = ['Se entregó lo que faltaba', 'Se devolvió a bodega', 'Se solicitó la baja'];
/** Deja sitio a la opción elegida dentro de los 500 de la nota. */
const DETAIL_MAX_LENGTH = 460;

interface Props {
  unit: MobileUnitDetail;
  action: UnitAction;
  onClose: () => void;
  onDone: (notice: string) => void;
}

export function MobileUnitActionDialog({ unit, action, onClose, onDone }: Props) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [date, setDate] = useState(
    action.type === 'return-date' ? action.absence.expectedReturnOn : '',
  );
  const [userId, setUserId] = useState('');
  const [resolution, setResolution] = useState('');
  const [detail, setDetail] = useState('');
  const today = bogotaCivilDate();

  async function run(change: () => Promise<unknown>, notice: string) {
    setBusy(true);
    setError(null);
    try {
      await change();
      onDone(notice);
    } catch (changeError) {
      setError(mobileUnitErrorMessage(changeError, 'No fue posible guardar el cambio.'));
    } finally {
      setBusy(false);
    }
  }

  const errorAlert = error ? (
    <Alert variant="error">
      <AlertDescription>{error}</AlertDescription>
    </Alert>
  ) : null;
  const api = inventoryApi.mobileUnits;

  if (
    action.type === 'close-without' ||
    action.type === 'cancel-handover' ||
    action.type === 'close-support' ||
    action.type === 'void'
  ) {
    const copy = {
      'close-without': () => {
        const { name, entering, confirmationId } = action as Extract<
          UnitAction,
          { type: 'close-without' }
        >;
        return {
          title: `¿Cerrar sin la confirmación de ${name}?`,
          description: entering
            ? `No quedará como integrante de la unidad. Queda escrito que el relevo se cerró sin su confirmación.`
            : `No se confirma por ${name}. Queda escrito que el relevo se cerró sin su confirmación.`,
          confirmLabel: 'Cerrar sin su confirmación',
          notice: `Quedó cerrado sin la confirmación de ${name}.`,
          send: (reason: string) => api.closeWithout(confirmationId, { reason }),
        };
      },
      'cancel-handover': () => {
        const { handoverId } = action as Extract<UnitAction, { type: 'cancel-handover' }>;
        return {
          title: '¿Descartar el relevo?',
          description:
            'El equipo queda como estaba y se anulan las confirmaciones pedidas. Podrás contar de nuevo.',
          confirmLabel: 'Descartar relevo',
          notice: 'Relevo descartado.',
          send: (reason: string) => api.cancelHandover(unit.id, handoverId, { reason }),
        };
      },
      'close-support': () => {
        const { absence, names } = action as Extract<UnitAction, { type: 'close-support' }>;
        return {
          title: `¿Cerrar el apoyo de ${absence.person.displayName}?`,
          description: `Falta la confirmación de ${joinNames(names)}. No se confirma por nadie: queda escrito que el apoyo se cerró sin esa confirmación.`,
          confirmLabel: 'Cerrar apoyo',
          notice: 'Apoyo cerrado.',
          send: (reason: string) => api.endAbsence(absence.id, { reason }),
        };
      },
      void: () => {
        const { absence } = action as Extract<UnitAction, { type: 'void' }>;
        return {
          title: `¿Anular el apoyo de ${absence.person.displayName}?`,
          description: `Úsalo si se registró por error. No se le pedirá confirmar lo de ${absence.host?.name} y queda en el historial como anulado.`,
          confirmLabel: 'Anular apoyo',
          notice: 'Apoyo anulado.',
          send: (reason: string) => api.voidSupport(absence.id, { reason }),
        };
      },
    }[action.type]();
    return (
      <ConfirmDialog
        open
        tone="destructive"
        title={copy.title}
        description={copy.description}
        confirmLabel={copy.confirmLabel}
        loading={busy}
        reason={{ helperText: MOBILE_UNIT_NOTE_NOTICE }}
        onOpenChange={(next) => !next && onClose()}
        onConfirm={(reason) => void run(() => copy.send(reason), copy.notice)}
      >
        {errorAlert}
      </ConfirmDialog>
    );
  }

  const assistants =
    unit.team?.members.filter((member) => member.role === 'ASSISTANT' && !member.away) ?? [];
  const form =
    action.type === 'resolve'
      ? {
          title: 'Resolver diferencia',
          description: `${action.name} deberá confirmar de nuevo.`,
          submitLabel: 'Marcar como resuelta',
          ready: Boolean(resolution),
          send: () =>
            api.resolveDifference(action.confirmationId, {
              note: detail.trim() ? `${resolution}: ${detail.trim()}` : resolution,
            }),
          notice: `Diferencia resuelta. ${action.name} debe confirmar de nuevo.`,
        }
      : action.type === 'return-date'
        ? {
            title: `Cambiar el regreso de ${action.absence.person.displayName}`,
            description: 'El registro sigue abierto hasta que lo cierres.',
            submitLabel: 'Guardar fecha',
            ready: date >= today,
            send: () => api.changeReturn(action.absence.id, { expectedReturnOn: date }),
            notice: 'Fecha de regreso guardada.',
          }
        : {
            title: 'Marcar a un auxiliar fuera',
            description:
              'No hace falta el motivo. Lo que llegue a la unidad lo confirma al volver. Si quien falta es el responsable, nombra otro con un relevo.',
            submitLabel: 'Marcar fuera',
            ready: Boolean(userId) && date >= today,
            send: () => api.openAway(unit.id, { userId, expectedReturnOn: date }),
            notice: 'Quedó fuera temporalmente.',
          };

  return (
    <Dialog open onOpenChange={(next) => !next && onClose()}>
      <DialogContent size="md" busy={busy}>
        <DialogHeader>
          <p className="portal-eyebrow">{unit.name}</p>
          <DialogTitle className="mt-1">{form.title}</DialogTitle>
          <DialogDescription>{form.description}</DialogDescription>
        </DialogHeader>
        <DialogBody className="space-y-4">
          {action.type === 'resolve' ? (
            <>
              <RadioGroup
                legend="¿Cómo se resolvió?"
                value={resolution}
                onValueChange={setResolution}
              >
                {RESOLUTIONS.map((option) => (
                  <Radio key={option} value={option} label={option} />
                ))}
              </RadioGroup>
              <Textarea
                label="Detalle (opcional)"
                rows={3}
                maxLength={DETAIL_MAX_LENGTH}
                helperText={MOBILE_UNIT_NOTE_NOTICE}
                value={detail}
                onChange={(event) => setDetail(event.target.value)}
              />
            </>
          ) : null}
          {action.type === 'away' ? (
            <Select
              label="Auxiliar"
              requiredIndicator
              placeholder="Elige una persona"
              value={userId}
              options={assistants.map((member) => ({
                value: member.userId,
                label: member.displayName,
              }))}
              onChange={(event) => setUserId(event.target.value)}
            />
          ) : null}
          {action.type !== 'resolve' ? (
            <Input
              type="date"
              label="Regreso previsto"
              requiredIndicator
              min={today}
              value={date}
              error={date && date < today ? 'Elige una fecha de hoy en adelante.' : undefined}
              onChange={(event) => setDate(event.target.value)}
            />
          ) : null}
          {errorAlert}
        </DialogBody>
        <DialogFooter>
          <Button type="button" variant="secondary" onClick={onClose} disabled={busy}>
            Cancelar
          </Button>
          <Button
            type="button"
            loading={busy}
            disabled={!form.ready}
            onClick={() => void run(form.send, form.notice)}
          >
            {form.submitLabel}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
