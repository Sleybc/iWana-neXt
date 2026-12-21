'use client';

import { useEffect, useId, useRef, useState, type FormEvent, type RefObject } from 'react';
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
  DialogHeader,
  DialogTitle,
  Input,
  Select,
} from '@iwana/ui';
import { AcquisitionChannel, CustomerSegment } from '@iwana/shared';
import { crmApi, type InternalUser } from '@/lib/api-client';
import { getSafeCrmErrorMessage } from './crm-error-message';
import { ACQUISITION_CHANNEL_OPTIONS, CUSTOMER_SEGMENT_OPTIONS } from './expediente-ui';

export interface ExpedienteCreatedResult {
  id: string;
  fullName: string;
  /** El alta salió bien pero el asesor de origen no se pudo guardar. */
  attributionFailed: boolean;
}

interface FieldErrors {
  fullName?: string;
  customerSegment?: string;
  acquisitionChannel?: string;
}

function validate(values: {
  fullName: string;
  customerSegment: string;
  acquisitionChannel: string;
}): FieldErrors {
  const fullName = values.fullName.trim();
  const errors: FieldErrors = {};
  if (!fullName) errors.fullName = 'Escribe el nombre de la oportunidad.';
  else if (fullName.length > 160) {
    errors.fullName = 'El nombre completo no puede superar 160 caracteres.';
  }
  if (!values.customerSegment) errors.customerSegment = 'Selecciona el tipo de cliente.';
  if (!values.acquisitionChannel) errors.acquisitionChannel = 'Selecciona el origen.';
  return errors;
}

/** Alta de oportunidad (spec CRM 2026-05-11 §9.4): cuatro datos, el origen sin valor por defecto. */
export function ExpedienteCreateDialog({
  employees,
  returnFocusRef,
  onClose,
  onCreated,
}: {
  employees: readonly InternalUser[];
  /** Destino del foco al cerrar si quien abrió el diálogo ya no existe (p. ej. el vacío del listado). */
  returnFocusRef: RefObject<HTMLElement | null>;
  onClose: () => void;
  onCreated: (result: ExpedienteCreatedResult) => void;
}) {
  const formId = useId();
  const nameRef = useRef<HTMLInputElement | null>(null);
  const formRef = useRef<HTMLFormElement | null>(null);
  const [values, setValues] = useState({
    fullName: '',
    customerSegment: '',
    acquisitionChannel: '',
    originadorId: '',
  });
  const [errors, setErrors] = useState<FieldErrors>({});
  const [failure, setFailure] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [attempts, setAttempts] = useState(0);

  // §9.4: con errores de campo el foco va al primero que falla.
  useEffect(() => {
    if (attempts > 0) {
      // El `<select>` nativo de `Select` está oculto: el control visible es su `combobox`.
      formRef.current
        ?.querySelector<HTMLElement>(
          'input[aria-invalid="true"], [role="combobox"][aria-invalid="true"]',
        )
        ?.focus();
    }
  }, [attempts]);

  const set = (key: keyof typeof values) => (value: string) =>
    setValues((current) => ({ ...current, [key]: value }));

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const found = validate(values);
    setErrors(found);
    if (Object.keys(found).length > 0) {
      setAttempts((count) => count + 1);
      return;
    }

    setCreating(true);
    setFailure(null);
    try {
      const fullName = values.fullName.trim();
      const acquisitionChannel = values.acquisitionChannel as AcquisitionChannel;
      const created = await crmApi.createExpediente({
        fullName,
        customerSegment: values.customerSegment as CustomerSegment,
        acquisitionChannel,
      });
      let attributionFailed = false;
      if (values.originadorId) {
        try {
          await crmApi.createAttribution(created.id, {
            actorId: values.originadorId,
            acquisitionChannel,
          });
        } catch {
          attributionFailed = true;
        }
      }
      onCreated({ id: created.id, fullName, attributionFailed });
    } catch (error) {
      setFailure(getSafeCrmErrorMessage(error, 'No fue posible crear la oportunidad.'));
      setCreating(false);
    }
  }

  return (
    <Dialog open onOpenChange={(next) => !next && !creating && onClose()}>
      <DialogContent
        size="sm"
        busy={creating}
        initialFocusRef={nameRef}
        returnFocusFallbackRef={returnFocusRef}
      >
        <DialogHeader>
          <DialogTitle>Nueva oportunidad</DialogTitle>
          <DialogDescription>
            Con estos cuatro datos empieza el seguimiento. El resto se completa en la ficha.
          </DialogDescription>
        </DialogHeader>
        <DialogBody>
          <form ref={formRef} id={formId} className="space-y-4" onSubmit={submit} noValidate>
            <Input
              ref={nameRef}
              label="Nombre completo (obligatorio)"
              required
              placeholder="Ej. Empresa Demo SAS"
              errorOrigin="submit"
              error={errors.fullName}
              value={values.fullName}
              onChange={(event) => set('fullName')(event.target.value)}
              maxLength={160}
              autoComplete="off"
            />
            <Select
              label="Tipo de cliente (obligatorio)"
              required
              errorOrigin="submit"
              {...(errors.customerSegment ? { error: errors.customerSegment } : {})}
              value={values.customerSegment}
              onChange={(event) => set('customerSegment')(event.target.value)}
              placeholder="Selecciona"
              options={CUSTOMER_SEGMENT_OPTIONS.map(({ value, label }) => ({ value, label }))}
            />
            <Select
              label="Origen (obligatorio)"
              required
              errorOrigin="submit"
              {...(errors.acquisitionChannel ? { error: errors.acquisitionChannel } : {})}
              value={values.acquisitionChannel}
              onChange={(event) => set('acquisitionChannel')(event.target.value)}
              placeholder="Selecciona"
              options={ACQUISITION_CHANNEL_OPTIONS.map(({ value, label }) => ({ value, label }))}
            />
            <Select
              label="Asesor de origen (opcional)"
              value={values.originadorId}
              onChange={(event) => set('originadorId')(event.target.value)}
              options={[
                { value: '', label: 'Sin asignar' },
                ...employees.map((employee) => ({
                  value: employee.id,
                  label: [
                    [employee.firstName, employee.lastName].filter(Boolean).join(' '),
                    employee.email,
                  ]
                    .filter(Boolean)
                    .join(' — '),
                })),
              ]}
            />
            {failure ? (
              <Alert variant="error">
                <AlertTitle>No se pudo crear la oportunidad</AlertTitle>
                <AlertDescription>{failure}</AlertDescription>
              </Alert>
            ) : null}
          </form>
        </DialogBody>
        <DialogFooter>
          <Button type="button" variant="secondary" disabled={creating} onClick={onClose}>
            Cancelar
          </Button>
          <Button type="submit" form={formId} loading={creating}>
            {creating ? 'Creando…' : 'Crear oportunidad'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
