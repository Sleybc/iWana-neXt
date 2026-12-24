'use client';

import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { Button, InlineEditForm, Input, Select } from '@iwana/ui';
import { SearchablePicker, type SearchablePickerItem } from '@/components/shared/SearchablePicker';
import {
  crmApi,
  mapPickerSearchResponse,
  usersApi,
  type CreateAttributionDto,
} from '@/lib/api-client';
import { getSafeCrmErrorMessage } from './crm-error-message';
import { ACQUISITION_CHANNEL_OPTIONS } from './expediente-ui';

export type CaseAssignment = 'responsible' | 'origin';

interface CaseAssignmentEditorProps {
  kind: CaseAssignment;
  expedienteId: string;
  /** Ya hay atribución activa: cambiarla exige motivo y se puede quitar. */
  hasAttribution: boolean;
  acquisitionChannel: string;
  onClose: () => void;
  onDirtyChange: (dirty: boolean) => void;
  onSaved: (message: string) => void;
}

type Errors = { person?: string | undefined; reason?: string | undefined };

/** Edición en el sitio de «Responsable» y «Origen» dentro de «Datos del caso» (spec §4). */
export function CaseAssignmentEditor({
  kind,
  expedienteId,
  hasAttribution,
  acquisitionChannel,
  onClose,
  onDirtyChange,
  onSaved,
}: CaseAssignmentEditorProps) {
  const origin = kind === 'origin';
  const id = `case-${kind}`;
  const initialChannel = acquisitionChannel as CreateAttributionDto['acquisitionChannel'];
  const [person, setPerson] = useState<SearchablePickerItem | null>(null);
  const [channel, setChannel] = useState(initialChannel);
  const [reason, setReason] = useState('');
  const [removing, setRemoving] = useState(false);
  const [errors, setErrors] = useState<Errors>({});
  const [serverError, setServerError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const formRef = useRef<HTMLFormElement>(null);

  const dirty = Boolean(person || reason || channel !== initialChannel);
  useEffect(() => {
    onDirtyChange(dirty);
  }, [dirty, onDirtyChange]);
  useEffect(() => () => onDirtyChange(false), [onDirtyChange]);

  useEffect(() => {
    document.getElementById(removing ? `${id}-reason` : `${id}-person`)?.focus();
  }, [id, removing]);

  const search = useCallback(async (query: string, signal: AbortSignal) => {
    const response = await usersApi.searchForPicker({ q: query, status: 'ACTIVE' }, { signal });
    return mapPickerSearchResponse(response);
  }, []);

  const save = async (event: FormEvent) => {
    event.preventDefault();
    const found: Errors = {};
    if (!removing && !person) found.person = 'Elige una persona.';
    if (origin && (removing || hasAttribution) && !reason.trim()) {
      found.reason = removing ? 'Escribe por qué se quita.' : 'Escribe el motivo del cambio.';
    }
    setErrors(found);
    if (found.person || found.reason) {
      document.getElementById(`${id}-${found.person ? 'person' : 'reason'}`)?.focus();
      return;
    }

    setSaving(true);
    setServerError(null);
    const text = reason.trim();
    try {
      if (removing) {
        await crmApi.revokeAttribution(expedienteId, text);
      } else if (origin) {
        await crmApi.createAttribution(expedienteId, {
          actorId: person!.id,
          acquisitionChannel: channel,
          ...(text ? (hasAttribution ? { reattributionReason: text } : { notes: text }) : {}),
        });
      } else {
        await crmApi.updateResponsibility(expedienteId, {
          responsibleUserId: person!.id,
          ...(text ? { notes: text } : {}),
        });
      }
      onSaved(
        removing
          ? 'Se quitó el origen.'
          : origin
            ? 'Origen actualizado.'
            : 'Responsable actualizado.',
      );
      onClose();
    } catch (error) {
      setServerError(
        getSafeCrmErrorMessage(
          error,
          origin ? 'No fue posible guardar el origen.' : 'No fue posible guardar el responsable.',
        ),
      );
    } finally {
      setSaving(false);
    }
  };

  return (
    <InlineEditForm
      ref={formRef}
      aria-label={origin ? 'Cambiar origen' : 'Cambiar responsable'}
      className="mt-2 rounded-2xl border border-line-subtle font-normal"
      bodyClassName="space-y-3 p-3"
      footerClassName="p-3"
      buttonSize="sm"
      dirty={dirty}
      saving={saving}
      error={serverError ? { title: serverError } : undefined}
      saveLabel={removing ? 'Quitar origen' : 'Guardar'}
      statusMessage={errors.person || errors.reason ? 'Revisa lo marcado' : undefined}
      onCancel={onClose}
      onSave={(event) => void save(event)}
    >
      {removing ? null : (
        <>
          <div>
            <SearchablePicker
              id={`${id}-person`}
              label="Buscar persona"
              resource={{ singular: 'usuario', plural: 'usuarios' }}
              value={person?.id ?? null}
              selectedItem={person}
              onChange={(item) => {
                setPerson(item);
                setErrors((current) => ({ ...current, person: undefined }));
              }}
              onSearch={search}
              {...(errors.person
                ? { 'aria-invalid': true, 'aria-describedby': `${id}-person-error` }
                : {})}
            />
            {errors.person ? (
              <p
                id={`${id}-person-error`}
                className="mt-1 text-xs text-error-700 dark:text-error-400"
              >
                {errors.person}
              </p>
            ) : null}
          </div>
          {origin ? (
            <Select
              id={`${id}-channel`}
              label="Canal de captación"
              value={channel}
              options={ACQUISITION_CHANNEL_OPTIONS.map(({ value, label }) => ({ value, label }))}
              onChange={(event) =>
                setChannel(event.target.value as CreateAttributionDto['acquisitionChannel'])
              }
            />
          ) : null}
        </>
      )}
      <Input
        id={`${id}-reason`}
        label={origin && (removing || hasAttribution) ? 'Motivo' : 'Motivo (opcional)'}
        value={reason}
        error={errors.reason}
        onChange={(event) => {
          setReason(event.target.value);
          setErrors((current) => ({ ...current, reason: undefined }));
        }}
      />
      {origin && hasAttribution ? (
        <Button
          type="button"
          variant="link"
          size="sm"
          onClick={() => {
            setRemoving((current) => !current);
            setErrors({});
          }}
        >
          {removing ? 'Cambiar por otra persona' : 'Quitar origen'}
        </Button>
      ) : null}
    </InlineEditForm>
  );
}
