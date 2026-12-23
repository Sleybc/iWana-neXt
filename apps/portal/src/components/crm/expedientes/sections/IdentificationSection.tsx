'use client';

import { Input, Select } from '@iwana/ui';
import {
  DOCUMENT_TYPE_OPTIONS,
  EMPTY_VALUE,
  FIELD_LABELS,
  FIELD_PLACEHOLDERS,
  canonicalizeExpedientePersonType,
} from './constants';
import type { FieldErrors } from './section-save';
import type { DraftValues } from './types';
import {
  DOCUMENT_RESTRICTED_CREATE_HELP,
  DOCUMENT_RESTRICTED_EDIT_HELP,
  DOCUMENT_RESTRICTED_LABEL,
} from '../../subscribers/subscriber-document-access';

interface IdentificationSectionProps {
  draftValues: DraftValues;
  onChange: (field: string, value: string) => void;
  errors?: FieldErrors;
  /** Sin acceso al documento: llega enmascarado, es de solo lectura y no se envía. */
  documentRestricted?: boolean;
  /** Sin permiso de contacto el nombre del contacto principal es de solo lectura. */
  contactRestricted?: boolean;
}

export function IdentificationSection({
  draftValues,
  onChange,
  errors = {},
  documentRestricted = false,
  contactRestricted = false,
}: IdentificationSectionProps) {
  const field = (name: string) => ({
    id: `identification-${name}`,
    label: FIELD_LABELS[name]!,
    value: draftValues[name] ?? EMPTY_VALUE,
    ...(errors[name] ? { error: errors[name] } : {}),
  });
  const text = (name: keyof typeof FIELD_PLACEHOLDERS, className?: string) => (
    <div className={className}>
      <Input
        {...field(name)}
        {...(contactRestricted && name === 'primaryContactName'
          ? { readOnly: true, helperText: DOCUMENT_RESTRICTED_LABEL }
          : {})}
        placeholder={FIELD_PLACEHOLDERS[name]}
        onChange={(event) => onChange(name, event.target.value)}
      />
    </div>
  );
  const juridica = canonicalizeExpedientePersonType(draftValues.personType) === 'PERSONA_JURIDICA';

  return (
    <div className="grid gap-3 sm:@xs:grid-cols-2">
      {juridica ? (
        <>
          {text('companyName', 'sm:@xs:col-span-2')}
          {text('primaryContactName')}
          {text('primaryContactRole')}
        </>
      ) : (
        <>
          {text('firstName')}
          {text('lastName')}
        </>
      )}
      <div className="sm:@xs:col-span-2">
        <Select
          {...field('documentType')}
          onChange={(event) => onChange('documentType', event.target.value)}
          placeholder="Selecciona el tipo"
        >
          {DOCUMENT_TYPE_OPTIONS.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </Select>
      </div>
      <Input
        {...field('documentNumber')}
        onChange={(event) => onChange('documentNumber', event.target.value)}
        placeholder={FIELD_PLACEHOLDERS.documentNumber}
        readOnly={documentRestricted}
        helperText={
          documentRestricted
            ? draftValues.documentNumber
              ? DOCUMENT_RESTRICTED_EDIT_HELP
              : DOCUMENT_RESTRICTED_CREATE_HELP
            : undefined
        }
      />
      <Select
        {...field('identityVerified')}
        value={draftValues.identityVerified || 'NOT_VERIFIED'}
        onChange={(event) => onChange('identityVerified', event.target.value)}
      >
        <option value="NOT_VERIFIED">Sin verificar</option>
        <option value="VERIFIED">Verificada</option>
      </Select>
      <div className="sm:@xs:col-span-2">
        <Select
          {...field('personType')}
          onChange={(event) => onChange('personType', event.target.value)}
          placeholder="Selecciona el tipo de persona"
        >
          <option value="PERSONA_NATURAL">Persona natural</option>
          <option value="PERSONA_JURIDICA">Persona jurídica</option>
        </Select>
      </div>
    </div>
  );
}
