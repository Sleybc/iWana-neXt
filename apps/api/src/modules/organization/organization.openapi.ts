import type { SchemaObject } from '@nestjs/swagger/dist/interfaces/open-api-spec.interface';
import { BusinessHoursWeekday } from '@iwana/shared';

const businessHour: SchemaObject = {
  type: 'object',
  required: ['weekday', 'isOpen'],
  properties: {
    weekday: { type: 'string', enum: Object.values(BusinessHoursWeekday) },
    isOpen: { type: 'boolean' },
    opensAt: { type: 'string', example: '08:00', nullable: true },
    closesAt: { type: 'string', example: '18:00', nullable: true },
  },
};

const week: SchemaObject = { type: 'array', maxItems: 7, items: businessHour };

const replaceBusinessHoursSchema = (loaded: string): SchemaObject => ({
  type: 'object',
  required: ['businessHours', 'expectedBusinessHours'],
  properties: {
    businessHours: week,
    expectedBusinessHours: { ...week, description: `${loaded} (edición simultánea).` },
  },
});

export const replaceCompanyBusinessHoursRequestSchema = replaceBusinessHoursSchema(
  'Semana de la empresa tal como se cargó; `[]` si no había',
);

export const replaceSiteBusinessHoursRequestSchema = replaceBusinessHoursSchema(
  'Semana que regía en la sede al cargarla, propia o heredada de la empresa (`businessHoursResolved`)',
);
