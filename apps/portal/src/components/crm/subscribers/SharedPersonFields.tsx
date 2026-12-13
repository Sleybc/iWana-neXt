'use client';

import { Input, Select } from '@iwana/ui';
import type { FieldErrors, UseFormRegister } from 'react-hook-form';
import type { SubscriberFormValues } from './SubscriberForm';
import { CUSTOMER_SEGMENT_OPTIONS } from './subscriber-ui';

interface SharedPersonFieldsProps {
  register: UseFormRegister<SubscriberFormValues>;
  errors: FieldErrors<SubscriberFormValues>;
}

export function SharedPersonFields({ register, errors }: SharedPersonFieldsProps) {
  return (
    <div className="grid gap-4 md:grid-cols-2">
      <Select
        label="Segmento"
        options={[...CUSTOMER_SEGMENT_OPTIONS]}
        {...(errors.customerSegment?.message ? { error: errors.customerSegment.message } : {})}
        errorOrigin="submit"
        {...register('customerSegment')}
      >
        <option value="">Selecciona</option>
      </Select>
      <Input
        label="Correo"
        type="email"
        {...(errors.email?.message ? { error: errors.email.message } : {})}
        errorOrigin="submit"
        {...register('email')}
      />
      <Input
        label="Teléfono"
        {...(errors.phone?.message ? { error: errors.phone.message } : {})}
        errorOrigin="submit"
        {...register('phone')}
      />
      <Input
        label="WhatsApp"
        {...(errors.whatsapp?.message ? { error: errors.whatsapp.message } : {})}
        errorOrigin="submit"
        {...register('whatsapp')}
      />
      <Input
        containerClassName="md:col-span-2"
        label="Dirección"
        {...(errors.address?.message ? { error: errors.address.message } : {})}
        errorOrigin="submit"
        {...register('address')}
      />
      <Input
        label="Barrio"
        {...(errors.neighborhood?.message ? { error: errors.neighborhood.message } : {})}
        errorOrigin="submit"
        {...register('neighborhood')}
      />
      <Input
        label="Ciudad"
        {...(errors.city?.message ? { error: errors.city.message } : {})}
        errorOrigin="submit"
        {...register('city')}
      />
      <Input
        label="Departamento"
        {...(errors.department?.message ? { error: errors.department.message } : {})}
        errorOrigin="submit"
        {...register('department')}
      />
      <Input
        label="Código postal"
        {...(errors.postalCode?.message ? { error: errors.postalCode.message } : {})}
        errorOrigin="submit"
        {...register('postalCode')}
      />
    </div>
  );
}
