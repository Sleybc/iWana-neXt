'use client';

import { Input, Select } from '@iwana/ui';
import type { FieldErrors, UseFormRegister } from 'react-hook-form';
import type { SubscriberFormValues } from './SubscriberForm';
import { validateNitVerificationDigit } from './subscriber-fiscal';
import { DOCUMENT_TYPE_OPTIONS } from './subscriber-ui';

interface JuridicaPersonFieldsProps {
  register: UseFormRegister<SubscriberFormValues>;
  errors: FieldErrors<SubscriberFormValues>;
  nitValue: string;
  digitValue: string;
  onNitChange: (value: string) => void;
}

export function JuridicaPersonFields({
  register,
  errors,
  nitValue,
  digitValue,
  onNitChange,
}: JuridicaPersonFieldsProps) {
  // Validación en vivo con la misma regla que la API, solo cuando ya hay algo que validar.
  const liveDigitError =
    nitValue.trim() && digitValue.trim()
      ? validateNitVerificationDigit(nitValue, digitValue)
      : null;
  const digitError = liveDigitError ?? errors.nitVerificationDigit?.message;

  return (
    <div className="space-y-4">
      <div className="grid gap-4 md:grid-cols-2">
        <Input
          label="NIT"
          inputMode="numeric"
          {...(errors.nit?.message ? { error: errors.nit.message } : {})}
          {...register('nit', { onChange: (event) => onNitChange(event.target.value) })}
        />
        <Input
          label="Dígito de verificación"
          inputMode="numeric"
          maxLength={1}
          required
          aria-required="true"
          {...(digitError ? { error: digitError } : {})}
          {...register('nitVerificationDigit')}
        />
        <Input
          label="Razón social"
          {...(errors.businessName?.message ? { error: errors.businessName.message } : {})}
          errorOrigin="submit"
          {...register('businessName')}
        />
        <Input
          label="Nombre comercial"
          {...(errors.commercialName?.message ? { error: errors.commercialName.message } : {})}
          errorOrigin="submit"
          {...register('commercialName')}
        />
      </div>

      <fieldset className="space-y-3">
        <legend className="text-sm font-semibold text-iwana-primary dark:text-white/90">
          Representante legal
        </legend>
        <div className="grid gap-4 md:grid-cols-3">
          <Input
            containerClassName="md:col-span-3"
            label="Nombre completo del representante legal"
            required
            aria-required="true"
            {...(errors.legalRepresentativeFullName?.message
              ? { error: errors.legalRepresentativeFullName.message }
              : {})}
            errorOrigin="submit"
            {...register('legalRepresentativeFullName')}
          />
          <Select
            label="Tipo de documento del representante"
            options={[...DOCUMENT_TYPE_OPTIONS]}
            required
            aria-required="true"
            {...(errors.legalRepresentativeDocumentType?.message
              ? { error: errors.legalRepresentativeDocumentType.message }
              : {})}
            errorOrigin="submit"
            {...register('legalRepresentativeDocumentType')}
          >
            <option value="">Selecciona</option>
          </Select>
          <Input
            containerClassName="md:col-span-2"
            label="Número de documento del representante"
            required
            aria-required="true"
            {...(errors.legalRepresentativeDocumentNumber?.message
              ? { error: errors.legalRepresentativeDocumentNumber.message }
              : {})}
            errorOrigin="submit"
            {...register('legalRepresentativeDocumentNumber')}
          />
        </div>
      </fieldset>
    </div>
  );
}
