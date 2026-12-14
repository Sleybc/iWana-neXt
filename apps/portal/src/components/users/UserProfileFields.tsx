'use client';

import { DocumentType } from '@iwana/shared';
import { Checkbox, FormField, Input, Select } from '@iwana/ui';
import type { FieldErrors, FieldValues, Path, UseFormRegister } from 'react-hook-form';
import { getPortalDocumentTypeLabel } from '@/lib/user-labels';
import { OptionCheckboxCard } from './OptionCheckboxCard';

type ProfileFieldName =
  | 'jobTitle'
  | 'firstName'
  | 'lastName'
  | 'phone'
  | 'documentType'
  | 'documentNumber'
  | 'mfaRequired'
  | 'isOperationalResource';

interface UserProfileFieldsProps<TFieldValues extends FieldValues> {
  idPrefix: 'create' | 'edit';
  register: UseFormRegister<TFieldValues>;
  errors: FieldErrors<TFieldValues>;
  isSubmitting: boolean;
  /** Texto de ayuda del flag operativo (create/edit difieren a propósito). */
  operationalResourceDescription: string;
  /**
   * Valor vigente del tipo de documento. El `Select` del DS no lee el valor que `register` escribe
   * en el `<select>` oculto: sin esto, el panel de edición mostraría «Selecciona» con un tipo guardado.
   */
  documentTypeValue: string;
  /** Create usa ancho completo; edit mantiene 2 columnas con tipo de documento. */
  documentNumberFullWidth?: boolean;
  phonePlaceholder?: string;
  /**
   * Muestra la verificación en dos pasos y el despacho operativo (gobierno de la cuenta). Se oculta
   * en la edición de solo datos (`users.data.manage`, ADR-120 ola 7 D-2).
   */
  showGovernanceFields?: boolean;
}

function fieldPath<TFieldValues extends FieldValues>(name: ProfileFieldName): Path<TFieldValues> {
  return name as Path<TFieldValues>;
}

/**
 * Campos de perfil compartidos por CreateUserModal y EditUserModal.
 * Conserva prefijos de id (`create-` / `edit-`).
 */
export function UserProfileFields<TFieldValues extends FieldValues>({
  idPrefix,
  register,
  errors,
  isSubmitting,
  operationalResourceDescription,
  documentTypeValue,
  documentNumberFullWidth = false,
  phonePlaceholder,
  showGovernanceFields = true,
}: UserProfileFieldsProps<TFieldValues>) {
  const phoneMessage = errors[fieldPath<TFieldValues>('phone')]?.message;
  const documentNumberMessage = errors[fieldPath<TFieldValues>('documentNumber')]?.message;

  return (
    <>
      <FormField label="Cargo">
        <Input
          id={`${idPrefix}-jobTitle`}
          type="text"
          disabled={isSubmitting}
          {...register(fieldPath<TFieldValues>('jobTitle'))}
        />
      </FormField>

      <FormField label="Nombre">
        <Input
          id={`${idPrefix}-firstName`}
          type="text"
          disabled={isSubmitting}
          {...register(fieldPath<TFieldValues>('firstName'))}
        />
      </FormField>

      <FormField label="Apellido">
        <Input
          id={`${idPrefix}-lastName`}
          type="text"
          disabled={isSubmitting}
          {...register(fieldPath<TFieldValues>('lastName'))}
        />
      </FormField>

      <FormField
        label="Teléfono"
        errorOrigin="submit"
        {...(phoneMessage ? { error: String(phoneMessage) } : {})}
      >
        <Input
          id={`${idPrefix}-phone`}
          type="tel"
          placeholder={phonePlaceholder}
          disabled={isSubmitting}
          {...register(fieldPath<TFieldValues>('phone'))}
        />
      </FormField>

      <FormField label="Tipo de documento">
        <Select
          id={`${idPrefix}-documentType`}
          disabled={isSubmitting}
          value={documentTypeValue}
          {...register(fieldPath<TFieldValues>('documentType'))}
        >
          <option value="">Selecciona</option>
          {Object.values(DocumentType).map((dt) => (
            <option key={dt} value={dt}>
              {getPortalDocumentTypeLabel(dt)}
            </option>
          ))}
        </Select>
      </FormField>

      <FormField
        label="Número de documento"
        errorOrigin="submit"
        {...(documentNumberFullWidth ? { className: 'col-span-full' } : {})}
        {...(documentNumberMessage ? { error: String(documentNumberMessage) } : {})}
      >
        <Input
          id={`${idPrefix}-documentNumber`}
          type="text"
          placeholder="123456789"
          disabled={isSubmitting}
          {...register(fieldPath<TFieldValues>('documentNumber'))}
        />
      </FormField>

      {showGovernanceFields && (
        <>
          <div className="col-span-full">
            <Checkbox
              label="Requerir verificación en dos pasos"
              disabled={isSubmitting}
              {...register(fieldPath<TFieldValues>('mfaRequired'))}
            />
          </div>

          <div className="col-span-full">
            <OptionCheckboxCard
              label="Disponible para despacho operativo"
              description={operationalResourceDescription}
              disabled={isSubmitting}
              {...register(fieldPath<TFieldValues>('isOperationalResource'))}
            />
          </div>
        </>
      )}
    </>
  );
}
