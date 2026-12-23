'use client';

import { Input } from '@iwana/ui';
import { DOCUMENT_RESTRICTED_LABEL } from '../../subscribers/subscriber-document-access';
import { EMPTY_VALUE, FIELD_LABELS, FIELD_PLACEHOLDERS } from './constants';
import type { FieldErrors } from './section-save';
import type { DraftValues } from './types';

interface ContactSectionProps {
  draftValues: DraftValues;
  onChange: (field: string, value: string) => void;
  errors?: FieldErrors;
  /** Sin permiso de contacto los datos no llegan ni se envían: no se dejan escribir. */
  contactRestricted?: boolean;
}

export function ContactSection({
  draftValues,
  onChange,
  errors = {},
  contactRestricted = false,
}: ContactSectionProps) {
  const field = (name: keyof typeof FIELD_PLACEHOLDERS) => ({
    id: `contact-${name}`,
    label: FIELD_LABELS[name]!,
    value: draftValues[name] ?? EMPTY_VALUE,
    placeholder: FIELD_PLACEHOLDERS[name],
    error: errors[name],
    onChange: (event: React.ChangeEvent<HTMLInputElement>) => onChange(name, event.target.value),
  });
  const restricted = contactRestricted
    ? { readOnly: true, helperText: DOCUMENT_RESTRICTED_LABEL }
    : {};

  return (
    <div className="grid gap-3 sm:@xs:grid-cols-2">
      <div className="sm:@xs:col-span-2">
        <Input
          {...field('phonePrimary')}
          {...restricted}
          type="tel"
          inputMode="tel"
          maxLength={10}
        />
      </div>
      <div className="sm:@xs:col-span-2">
        <Input {...field('emailPrimary')} {...restricted} type="email" />
      </div>
      <Input {...field('altContactName')} {...restricted} maxLength={160} />
      <Input {...field('altContactPhone')} {...restricted} type="tel" maxLength={10} />
    </div>
  );
}
