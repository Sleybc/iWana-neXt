import type { SchemaObject } from '@nestjs/swagger/dist/interfaces/open-api-spec.interface';
import {
  EXECUTION_ORDER_ACTIVITY_TYPES,
  EXECUTION_ORDER_TEMPLATE_EDITABLE_KINDS,
  EXECUTION_ORDER_TEMPLATE_MAX_REQUIREMENTS,
  InventoryDisposition,
  WfmWorkType,
} from '@iwana/shared';

const uuid: SchemaObject = { type: 'string', format: 'uuid' };
const workType: SchemaObject = { type: 'string', enum: Object.values(WfmWorkType) };
const name: SchemaObject = { type: 'string', minLength: 1, maxLength: 200 };

const requirement = (kinds: readonly string[]): SchemaObject => ({
  type: 'object',
  required: ['key', 'label', 'required', 'kind'],
  description:
    'Cada tipo admite solo sus propiedades. FIELD y MEASUREMENT no pueden ser obligatorios. ' +
    'La firma del cliente usa la clave CUSTOMER_SIGNATURE.',
  properties: {
    key: { type: 'string', minLength: 1, maxLength: 64 },
    label: name,
    required: { type: 'boolean' },
    kind: { type: 'string', enum: [...kinds] },
    activityType: { type: 'string', enum: [...EXECUTION_ORDER_ACTIVITY_TYPES] },
    evidenceType: { type: 'string', enum: ['PHOTO', 'DOCUMENT', 'SIGNATURE'] },
    ...(kinds.length > EXECUTION_ORDER_TEMPLATE_EDITABLE_KINDS.length
      ? {
          fieldType: { type: 'string', enum: ['TEXT', 'NUMBER', 'BOOLEAN', 'SELECT'] },
          options: { type: 'array', maxItems: 50, items: { type: 'string' } },
          measurement: { type: 'string', enum: ['NUMBER', 'TEXT'] },
          unit: { type: 'string', maxLength: 32 },
          itemCategory: { type: 'string', maxLength: 64 },
          finalDisposition: { type: 'string', enum: Object.values(InventoryDisposition) },
          policyKey: { type: 'string', maxLength: 64 },
        }
      : {}),
  },
});

const ALL_KINDS = [
  'FIELD',
  'ACTIVITY',
  'MEASUREMENT',
  'EVIDENCE',
  'MATERIAL',
  'COMPLIANCE',
  'PROVISIONING',
];

const requirements = (kinds: readonly string[]): SchemaObject => ({
  type: 'array',
  maxItems: EXECUTION_ORDER_TEMPLATE_MAX_REQUIREMENTS,
  items: requirement(kinds),
});

const reasonCatalogs: SchemaObject = {
  type: 'array',
  maxItems: 50,
  items: { type: 'string', maxLength: 64 },
};

export const CREATE_TEMPLATE_OPENAPI: SchemaObject = {
  type: 'object',
  additionalProperties: false,
  required: ['key', 'label', 'workType'],
  properties: {
    key: { type: 'string', minLength: 1, maxLength: 64 },
    label: name,
    workType,
    requirements: requirements(ALL_KINDS),
    reasonCatalogs,
  },
};

export const CREATE_TEMPLATE_VERSION_OPENAPI: SchemaObject = {
  type: 'object',
  additionalProperties: false,
  required: ['label', 'requirements'],
  properties: {
    label: name,
    requirements: requirements(ALL_KINDS),
    reasonCatalogs,
    effectiveFrom: { type: 'string', format: 'date-time' },
  },
};

export const PUBLISH_TEMPLATE_OPENAPI: SchemaObject = {
  type: 'object',
  additionalProperties: false,
  required: ['workType', 'name', 'requirements', 'basedOnVersionId'],
  properties: {
    workType,
    name,
    requirements: requirements(EXECUTION_ORDER_TEMPLATE_EDITABLE_KINDS),
    basedOnVersionId: { ...uuid, nullable: true },
  },
};

const inUse: SchemaObject = {
  type: 'object',
  required: ['workType', 'current'],
  properties: {
    workType,
    current: {
      type: 'object',
      nullable: true,
      required: ['templateId', 'versionId', 'version', 'name', 'publishedAt', 'requirements'],
      properties: {
        templateId: uuid,
        versionId: uuid,
        version: { type: 'integer', minimum: 1 },
        name,
        publishedAt: { type: 'string', format: 'date-time', nullable: true },
        requirements: requirements(ALL_KINDS),
      },
    },
  },
};

export const TEMPLATES_IN_USE_OPENAPI: SchemaObject = {
  type: 'object',
  required: ['data'],
  properties: { data: { type: 'array', minItems: 5, maxItems: 5, items: inUse } },
};

export const PUBLISHED_TEMPLATE_OPENAPI: SchemaObject = {
  type: 'object',
  required: ['workType', 'current', 'madeOptionalKeys'],
  properties: {
    ...inUse.properties,
    madeOptionalKeys: { type: 'array', items: { type: 'string' } },
  },
};
