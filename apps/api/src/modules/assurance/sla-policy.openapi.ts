import type { SchemaObject } from '@nestjs/swagger/dist/interfaces/open-api-spec.interface';
import { SLA_POLICY_TICKET_TYPES, TicketPriority } from '@iwana/shared';

// Sin límites: una regla guardada antes de ellos puede salirse. Las entradas sí los exigen.
const minutes: SchemaObject = { type: 'integer' };

export const SLA_POLICY_OPENAPI: SchemaObject = {
  type: 'object',
  required: [
    'id',
    'tenantId',
    'name',
    'appliesToType',
    'appliesToPriority',
    'firstResponseMinutes',
    'resolutionMinutes',
    'isActive',
    'createdAt',
    'updatedAt',
  ],
  properties: {
    id: { type: 'string', format: 'uuid' },
    tenantId: { type: 'string', format: 'uuid' },
    name: { type: 'string', maxLength: 100 },
    appliesToType: { type: 'string', nullable: true, enum: [...SLA_POLICY_TICKET_TYPES] },
    appliesToPriority: { type: 'string', nullable: true, enum: Object.values(TicketPriority) },
    firstResponseMinutes: minutes,
    resolutionMinutes: minutes,
    isActive: { type: 'boolean' },
    createdAt: { type: 'string', format: 'date-time' },
    updatedAt: { type: 'string', format: 'date-time' },
  },
};

export const SLA_POLICY_LIST_OPENAPI: SchemaObject = {
  type: 'array',
  items: SLA_POLICY_OPENAPI,
};
