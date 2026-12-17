'use client';

import { DatePicker, Input, Select } from '@iwana/ui';
import { Controller, type Control, type FieldErrors, type UseFormRegister } from 'react-hook-form';
import type { SubscriberFormValues } from './SubscriberForm';
import { STRATUM_COMMERCIAL_LABEL } from '../stratum-commercial';
import { DOCUMENT_TYPE_OPTIONS, STRATUM_COMMERCIAL_VALUE, STRATUM_OPTIONS } from './subscriber-ui';

/**
 * Estado del número de documento según el acceso de quien captura: editable,
 * solo lectura (valor ya enmascarado por la API) o deshabilitado (alta sin permiso).
 */
export type NaturalDocumentFieldState =
  | { mode: 'editable' }
  | { mode: 'readonly' | 'disabled'; help?: string };

interface NaturalPersonFieldsProps {
  control: Control<SubscriberFormValues>;
  register: UseFormRegister<SubscriberFormValues>;
  errors: FieldErrors<SubscriberFormValues>;
  documentField?: NaturalDocumentFieldState;
  /** Con uso residencial el estrato 1–6 es obligatorio; si no, el campo vacío equivale a la opción 0. */
  stratumRequired?: boolean;
}

function toDateFromLocalDateValue(value: string): Date | undefined {
  if (!value) return undefined;
  const [year, month, day] = value.split('-').map(Number);
  if (!year || !month || !day) return undefined;
  return new Date(year, month - 1, day);
}

function toLocalDateValue(date: Date | undefined): string {
  if (!date) return '';
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function NaturalPersonFields({
  control,
  register,
  errors,
  documentField = { mode: 'editable' },
  stratumRequired = true,
}: NaturalPersonFieldsProps) {
  const birthDateError =
    typeof errors.birthDate?.message === 'string' ? errors.birthDate.message : undefined;

  return (
    <div className="grid gap-4 md:grid-cols-2">
      <Select
        label="Tipo de documento"
        options={[...DOCUMENT_TYPE_OPTIONS]}
        {...(errors.documentType?.message ? { error: errors.documentType.message } : {})}
        errorOrigin="submit"
        {...register('documentType')}
      >
        <option value="">Selecciona</option>
      </Select>
      <Input
        label="Número de documento"
        {...(errors.documentNumber?.message ? { error: errors.documentNumber.message } : {})}
        errorOrigin="submit"
        {...register('documentNumber')}
        readOnly={documentField.mode === 'readonly'}
        disabled={documentField.mode === 'disabled'}
        helperText={documentField.mode === 'editable' ? undefined : documentField.help}
      />
      <Input
        label="Nombre"
        {...(errors.firstName?.message ? { error: errors.firstName.message } : {})}
        errorOrigin="submit"
        {...register('firstName')}
      />
      <Input
        label="Apellido"
        {...(errors.lastName?.message ? { error: errors.lastName.message } : {})}
        errorOrigin="submit"
        {...register('lastName')}
      />
      <Controller
        name="stratum"
        control={control}
        render={({ field }) => (
          <Select
            name={field.name}
            ref={field.ref}
            label="Estrato"
            options={[
              ...STRATUM_OPTIONS,
              { value: STRATUM_COMMERCIAL_VALUE, label: STRATUM_COMMERCIAL_LABEL },
            ]}
            value={!stratumRequired && field.value === '' ? STRATUM_COMMERCIAL_VALUE : field.value}
            onChange={(event) => field.onChange(event.target.value)}
            onBlur={field.onBlur}
            {...(errors.stratum?.message ? { error: errors.stratum.message } : {})}
            errorOrigin="submit"
          >
            <option value="">Selecciona</option>
          </Select>
        )}
      />
      <div>
        <Controller
          name="birthDate"
          control={control}
          render={({ field }) => (
            <DatePicker
              id="subscriber-birth-date"
              name={field.name}
              label="Fecha de nacimiento"
              value={toDateFromLocalDateValue(field.value)}
              onChange={(date) => field.onChange(toLocalDateValue(date))}
              onBlur={field.onBlur}
              error={birthDateError}
              placeholder="Selecciona la fecha"
            />
          )}
        />
      </div>
    </div>
  );
}
