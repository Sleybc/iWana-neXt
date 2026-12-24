'use client';

import { useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from 'react';
import {
  Badge,
  Button,
  DatePicker,
  EditableCard,
  FormField,
  Input,
  Radio,
  RadioGroup,
  Textarea,
  TimePicker,
} from '@iwana/ui';
import { Phone } from 'lucide-react';
import { RestrictedByRole } from '@/components/crm/subscribers/subscriber-field-access';
import type { CompanyZoneState } from '@/components/shared/company-zone';
import { TIME_UNAVAILABLE_LABEL, dayKeyOf } from '@/lib/agenda-time';
import { ApiError, crmApi, type ExpedienteContactSummary } from '@/lib/api-client';
import { getSafeCrmErrorMessage } from './crm-error-message';
import {
  CONTACT_CHANNELS,
  CONTACT_RESULTS,
  dateShortcuts,
  emptyNextContact,
  formatContactChannel,
  formatContactResult,
  formatWhen,
  needsDateAndTime,
  resolveNextContact,
  type NextContactChoice,
  type NextContactDraft,
} from './follow-up';
import type { PrimaryPhone } from './usePrimaryPhone';

export type ContactEditor = 'contact' | 'next';

export interface ContactCardSaved {
  message: string;
  /** Lo que se puede pintar ya, antes de releer la ficha. */
  summary: Partial<ExpedienteContactSummary>;
}

interface ContactCardProps {
  expedienteId: string;
  summary: ExpedienteContactSummary | null;
  phone: PrimaryPhone;
  zone: CompanyZoneState;
  /** «Descartado» y «Cliente activo»: no hay próximo contacto. */
  stageClosed: boolean;
  canManage: boolean;
  /** Sin Llamar ni WhatsApp: el dato se lee, no se usa. */
  readOnly: boolean;
  editing: ContactEditor | null;
  /** Otra edición abierta en la ficha. */
  editDisabled: boolean;
  onEdit: (editor: ContactEditor) => void;
  onClose: () => void;
  onDirtyChange: (dirty: boolean) => void;
  notice: string | null;
  onDismissNotice: () => void;
  onSaved: (saved: ContactCardSaved) => void;
}

interface Draft extends NextContactDraft {
  channel: string;
  result: string;
  notes: string;
  minutes: string;
}

type FieldKey = 'channel' | 'result' | 'minutes' | 'choice' | 'date' | 'time';
type Errors = Partial<Record<FieldKey, string>>;

const MUTED = 'text-sm font-normal text-iwana-neutral-700 dark:text-iwana-neutral-400';
const FACT_LABEL = 'text-xs font-medium text-iwana-neutral-700 dark:text-iwana-neutral-400';
const FACT_VALUE =
  'mt-0.5 text-base font-semibold break-words text-iwana-primary dark:text-white/90';
const NEXT_CONTACT_ERRORS: Record<string, string> = {
  NEXT_CONTACT_IN_PAST: 'Elige un momento futuro.',
  NEXT_CONTACT_REQUIRED: 'Elige la nueva fecha.',
};

const isFuture = (value: string | null | undefined) =>
  Boolean(value && new Date(value).getTime() > Date.now());

function ContactLink({
  href,
  disabled,
  onClick,
  external = false,
  children,
}: {
  href: string;
  disabled: boolean;
  onClick: () => void;
  external?: boolean;
  children: ReactNode;
}) {
  if (disabled) {
    return (
      <Button type="button" variant="link" size="sm" disabled>
        {children}
      </Button>
    );
  }
  return (
    <Button asChild variant="link" size="sm">
      <a
        href={href}
        onClick={onClick}
        {...(external ? { target: '_blank', rel: 'noopener noreferrer' } : {})}
      >
        {children}
      </a>
    </Button>
  );
}

export function ContactCard({
  expedienteId,
  summary,
  phone,
  zone,
  stageClosed,
  canManage,
  readOnly,
  editing,
  editDisabled,
  onEdit,
  onClose,
  onDirtyChange,
  notice,
  onDismissNotice,
  onSaved,
}: ContactCardProps) {
  const id = useId();
  const timeZone = zone.status === 'ready' ? zone.timeZone : null;
  const last = summary?.lastContact ?? null;
  const next = stageClosed ? null : (summary?.nextContactAt ?? null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const baseRef = useRef<Draft | null>(null);
  const [errors, setErrors] = useState<Errors>({});
  const [serverError, setServerError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [initialFocus, setInitialFocus] = useState<string | undefined>(undefined);
  const nextButtonRef = useRef<HTMLButtonElement>(null);
  const returnToNextRef = useRef(false);

  const dirty = Boolean(
    editing && draft && JSON.stringify(draft) !== JSON.stringify(baseRef.current),
  );
  useEffect(() => {
    onDirtyChange(dirty);
  }, [dirty, onDirtyChange]);
  useEffect(() => () => onDirtyChange(false), [onDirtyChange]);

  // El efecto de la tarjeta devuelve el foco a «Registrar contacto»; desde «Cambiar» vuelve allí.
  useEffect(() => {
    if (editing || !returnToNextRef.current) return;
    returnToNextRef.current = false;
    nextButtonRef.current?.focus();
  }, [editing]);

  const open = (editor: ContactEditor, channel = '') => {
    const choice: NextContactChoice =
      editor === 'next' ? '' : isFuture(next) ? 'keep' : ('none' as const);
    const base: Draft = {
      ...emptyNextContact(choice),
      channel: '',
      result: '',
      notes: '',
      minutes: '',
    };
    baseRef.current = base;
    setDraft({ ...base, channel });
    setErrors({});
    setServerError(null);
    setInitialFocus(channel ? `${id}-result-${CONTACT_RESULTS[0].value}` : undefined);
    returnToNextRef.current = editor === 'next';
    onDismissNotice();
    onEdit(editor);
  };

  const close = () => {
    setDraft(null);
    onClose();
  };

  const change = (patch: Partial<Draft>) => {
    setDraft((current) => (current ? { ...current, ...patch } : current));
    setErrors((current) => {
      const next = { ...current };
      for (const key of Object.keys(patch)) delete next[key as FieldKey];
      return next;
    });
  };

  // «Reprogramado» exige fecha nueva: «Mantener» y «Sin próximo contacto» no se ofrecen ni
  // cuentan. Lo elegido no se borra, así vuelve al cambiar de resultado.
  const rescheduled = !stageClosed && draft?.result === 'REPROGRAMADO';
  const choice: NextContactChoice =
    !draft || (rescheduled && (draft.choice === 'keep' || draft.choice === 'none'))
      ? ''
      : draft.choice;

  const registering = editing === 'contact';
  const showMinutes =
    draft?.result === 'EXITOSO' && ['TELEFONO', 'PRESENCIAL'].includes(draft.channel);
  const fieldId = (key: FieldKey) =>
    key === 'channel'
      ? `${id}-channel-${CONTACT_CHANNELS[0].value}`
      : key === 'result'
        ? `${id}-result-${CONTACT_RESULTS[0].value}`
        : key === 'choice'
          ? `${id}-choice`
          : `${id}-${key}`;

  const fail = (found: Errors) => {
    setErrors(found);
    const first = (['channel', 'result', 'minutes', 'choice', 'date', 'time'] as const).find(
      (key) => found[key],
    );
    if (!first) return;
    requestAnimationFrame(() => {
      const target = document.getElementById(fieldId(first));
      (first === 'choice' ? target?.querySelector('input') : target)?.focus();
    });
  };

  const save = async (event: FormEvent) => {
    event.preventDefault();
    if (!draft || saving) return;
    const found: Errors = {};
    if (registering && !draft.channel) found.channel = 'Elige por dónde contactaste.';
    if (registering && !draft.result) found.result = 'Elige qué pasó.';
    const minutes = registering && showMinutes && draft.minutes ? Number(draft.minutes) : undefined;
    if (minutes !== undefined && !(Number.isInteger(minutes) && minutes >= 1 && minutes <= 480)) {
      found.minutes = 'Escribe entre 1 y 480.';
    }
    let nextContactAt: string | null | undefined;
    if (!stageClosed && summary) {
      if (choice === 'keep' || choice === 'none') {
        // Sin nada guardado no hay qué quitar: el campo no viaja.
        nextContactAt = choice === 'none' && summary.nextContactAt ? null : undefined;
      } else if (!timeZone) {
        found.choice = TIME_UNAVAILABLE_LABEL;
      } else {
        const resolved = resolveNextContact({ ...draft, choice }, timeZone);
        if (resolved.ok) nextContactAt = resolved.value;
        else found[resolved.field] = resolved.message;
      }
    }
    if (Object.keys(found).length > 0) {
      fail(found);
      return;
    }

    setSaving(true);
    setServerError(null);
    const nextPatch = nextContactAt === undefined ? {} : { nextContactAt };
    const nextText =
      nextContactAt && timeZone
        ? `Próximo contacto: ${formatWhen(nextContactAt, timeZone).toLocaleLowerCase('es-CO')}.`
        : '';
    try {
      if (registering) {
        const notes = draft.notes.trim();
        await crmApi.createContactAttempt(expedienteId, {
          channel: draft.channel,
          result: draft.result,
          ...(minutes !== undefined ? { durationMinutes: minutes } : {}),
          ...(notes ? { notes } : {}),
          ...nextPatch,
        });
        close();
        onSaved({
          message: [
            'Contacto registrado.',
            draft.result === 'NUMERO_INVALIDO' ? 'Corrige el teléfono en Gestión.' : nextText,
          ]
            .filter(Boolean)
            .join(' '),
          summary: {
            lastContact: {
              attemptedAt: new Date().toISOString(),
              channel: draft.channel,
              result: draft.result,
            },
            ...nextPatch,
          },
        });
      } else {
        await crmApi.updateNextContact(expedienteId, nextContactAt ?? null);
        close();
        onSaved({
          message: nextText || 'Se quitó el próximo contacto.',
          summary: { nextContactAt: nextContactAt ?? null },
        });
      }
    } catch (error) {
      const fieldMessage =
        error instanceof ApiError ? NEXT_CONTACT_ERRORS[error.code ?? ''] : undefined;
      if (fieldMessage) {
        fail(choice === 'other' ? { date: fieldMessage } : { choice: fieldMessage });
      } else {
        setServerError(
          getSafeCrmErrorMessage(
            error,
            registering
              ? 'No fue posible registrar el contacto.'
              : 'No fue posible guardar la fecha.',
          ),
        );
      }
    } finally {
      setSaving(false);
    }
  };

  const busy = editing !== null || editDisabled;
  const when = (value: string) => (timeZone ? formatWhen(value, timeZone) : TIME_UNAVAILABLE_LABEL);
  const canPlan = canManage && !stageClosed && summary !== null;

  const radios = (
    legend: string,
    key: 'channel' | 'result' | 'choice',
    options: readonly { value: string; label: string }[],
    onChange: (value: string) => void,
  ) => (
    <div id={key === 'choice' ? `${id}-choice` : undefined} className="@md:col-span-2">
      <RadioGroup
        appearance="chip"
        legend={legend}
        value={(key === 'choice' ? choice : draft?.[key]) || undefined}
        onValueChange={onChange}
        invalid={Boolean(errors[key])}
        {...(errors[key] ? { 'aria-describedby': `${id}-${key}-error` } : {})}
      >
        {options.map((option) => (
          <Radio
            key={option.value}
            id={`${id}-${key}-${option.value}`}
            value={option.value}
            label={option.label}
          />
        ))}
      </RadioGroup>
      {errors[key] ? (
        <p id={`${id}-${key}-error`} className="mt-1 text-xs text-error-700 dark:text-error-400">
          {errors[key]}
        </p>
      ) : null}
    </div>
  );

  const nextOptions =
    !timeZone || !draft
      ? []
      : [
          ...(registering && !rescheduled && isFuture(next)
            ? [{ value: 'keep', label: `Mantener: ${when(next!).toLocaleLowerCase('es-CO')}` }]
            : []),
          // Al cambiar solo la fecha, «Sin próximo contacto» la quita.
          ...((registering && !rescheduled) || (!registering && next)
            ? [{ value: 'none', label: 'Sin próximo contacto' }]
            : []),
          ...dateShortcuts(timeZone),
          { value: 'other', label: 'Otra fecha' },
        ];

  const fields = draft ? (
    <>
      {registering ? (
        <>
          {radios('¿Por dónde?', 'channel', CONTACT_CHANNELS, (channel) => change({ channel }))}
          {radios('¿Qué pasó?', 'result', CONTACT_RESULTS, (result) =>
            // Con `choice` se limpia también su aviso.
            change({ result, choice: draft.choice }),
          )}
          <Textarea
            id={`${id}-notes`}
            label="Notas (opcional)"
            rows={2}
            maxLength={2000}
            value={draft.notes}
            onChange={(event) => change({ notes: event.target.value })}
            containerClassName="@md:col-span-2"
          />
          {showMinutes ? (
            <Input
              id={`${id}-minutes`}
              type="number"
              inputMode="numeric"
              min={1}
              max={480}
              label="Minutos (opcional)"
              value={draft.minutes}
              error={errors.minutes}
              onChange={(event) => change({ minutes: event.target.value })}
            />
          ) : null}
        </>
      ) : null}
      {stageClosed || !summary ? null : timeZone ? (
        <>
          {radios(registering ? 'Próximo contacto' : '¿Cuándo?', 'choice', nextOptions, (choice) =>
            change({ choice: choice as NextContactChoice }),
          )}
          {needsDateAndTime(choice) ? (
            <div className="flex flex-wrap items-start gap-3 @md:col-span-2">
              {choice === 'other' ? (
                <DatePicker
                  id={`${id}-date`}
                  label="Fecha"
                  className="w-full @xs:w-44"
                  value={draft.date ? new Date(`${draft.date}T12:00:00`) : undefined}
                  error={errors.date}
                  onChange={(date) =>
                    change({
                      date: date
                        ? dayKeyOf(date, Intl.DateTimeFormat().resolvedOptions().timeZone)
                        : '',
                    })
                  }
                />
              ) : null}
              <FormField
                label="Hora"
                {...(errors.time ? { error: errors.time } : {})}
                className="w-full @xs:w-40"
              >
                <TimePicker
                  id={`${id}-time`}
                  value={draft.time}
                  step={15}
                  invalid={Boolean(errors.time)}
                  onValueChange={(time) => change({ time })}
                />
              </FormField>
            </div>
          ) : null}
        </>
      ) : (
        <p role="status" className={`${MUTED} @md:col-span-2`}>
          {zone.status === 'error' ? zone.message : 'Cargando la hora de la empresa…'}
        </p>
      )}
    </>
  ) : null;

  const linksDisabled = editing !== null;
  const openFrom = (channel: string) => () => {
    if (canManage && !busy) open('contact', channel);
  };

  return (
    <div role="region" aria-label="Contacto con el cliente">
      <EditableCard
        title="Contacto con el cliente"
        headingLevel={2}
        icon={<Phone />}
        density="compact"
        keepContent
        editLabel={last ? 'Registrar contacto' : 'Registrar primer contacto'}
        saveLabel={editing === 'next' ? 'Guardar fecha' : 'Guardar contacto'}
        editable={canManage}
        editing={editing !== null && draft !== null}
        editDisabled={editDisabled}
        dirty={dirty}
        saving={saving}
        saved={notice !== null}
        {...(notice !== null ? { savedMessage: notice } : {})}
        onDismissSaved={onDismissNotice}
        error={serverError ? { title: serverError } : undefined}
        statusMessage={Object.keys(errors).length > 0 ? 'Revisa lo marcado' : undefined}
        initialFocusId={initialFocus}
        onEdit={() => open('contact')}
        onCancel={close}
        onSave={(event) => void save(event)}
        fields={fields}
      >
        <dl className="grid grid-cols-2 gap-x-4 gap-y-3 @lg:grid-cols-3">
          <div className="col-span-2 border-b border-line-subtle pb-3 @lg:col-span-1 @lg:border-b-0 @lg:pb-0">
            <dt className={FACT_LABEL}>Teléfono principal</dt>
            <dd>
              {phone.status === 'restricted' ? (
                <p className="mt-0.5">
                  <RestrictedByRole />
                </p>
              ) : phone.status === 'loading' ? (
                <p role="status" className={MUTED}>
                  Consultando teléfono…
                </p>
              ) : phone.status === 'empty' ? (
                <p className={MUTED}>Sin registrar</p>
              ) : phone.status === 'error' ? (
                <>
                  <p className={MUTED}>No se pudo consultar.</p>
                  <Button type="button" variant="link" size="sm" onClick={phone.retry}>
                    Reintentar
                  </Button>
                </>
              ) : (
                <div className="flex flex-wrap items-center justify-between gap-x-4 @lg:block">
                  <p className={`${FACT_VALUE} tabular-nums`}>{phone.value}</p>
                  {phone.dialable && !readOnly ? (
                    <div className="flex flex-wrap gap-x-4">
                      <ContactLink
                        href={`tel:${phone.dialable}`}
                        disabled={linksDisabled}
                        onClick={openFrom('TELEFONO')}
                      >
                        Llamar
                      </ContactLink>
                      <ContactLink
                        href={`https://wa.me/${phone.dialable.slice(1)}`}
                        disabled={linksDisabled}
                        onClick={openFrom('WHATSAPP')}
                        external
                      >
                        WhatsApp
                      </ContactLink>
                    </div>
                  ) : null}
                </div>
              )}
            </dd>
          </div>
          <div
            className={`@lg:border-l @lg:border-line-subtle @lg:pl-4 ${stageClosed ? 'col-span-2' : ''}`}
          >
            <dt className={FACT_LABEL}>Último contacto</dt>
            <dd>
              {last ? (
                <>
                  <p className={FACT_VALUE}>{when(last.attemptedAt)}</p>
                  <p className="text-xs text-iwana-neutral-700 dark:text-iwana-neutral-400">
                    {formatContactChannel(last.channel)} · {formatContactResult(last.result)}
                  </p>
                </>
              ) : (
                <p className={MUTED}>{summary ? 'Aún no hay contactos' : 'No disponible'}</p>
              )}
            </dd>
          </div>
          {stageClosed ? null : (
            <div className="border-l border-line-subtle pl-4">
              <dt className={FACT_LABEL}>Próximo contacto</dt>
              <dd>
                {next ? (
                  <>
                    <p className={FACT_VALUE}>{when(next)}</p>
                    {!isFuture(next) ? <Badge variant="warning">Atrasado</Badge> : null}
                  </>
                ) : canPlan ? null : (
                  <p className={MUTED}>{summary ? 'Sin programar' : 'No disponible'}</p>
                )}
                {canPlan ? (
                  <p>
                    <Button
                      ref={nextButtonRef}
                      type="button"
                      variant="link"
                      size="sm"
                      disabled={busy}
                      aria-label={next ? 'Cambiar próximo contacto' : 'Programar próximo contacto'}
                      onClick={() => open('next')}
                    >
                      {next ? 'Cambiar' : '+ Programar'}
                    </Button>
                  </p>
                ) : null}
              </dd>
            </div>
          )}
        </dl>
      </EditableCard>
    </div>
  );
}
