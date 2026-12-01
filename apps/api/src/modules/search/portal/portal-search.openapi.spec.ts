import type { SchemaObject } from '@nestjs/swagger/dist/interfaces/open-api-spec.interface';
import { z } from 'zod';
import {
  PortalSearchContractItemSchema,
  PortalSearchEquipmentItemSchema,
  PortalSearchExactMatchSchema,
  PortalSearchExecutionOrderItemSchema,
  PortalSearchGroupSchema,
  PortalSearchInvoiceItemSchema,
  PortalSearchOpportunityItemSchema,
  PortalSearchRateLimitedSchema,
  PortalSearchRequestSchema,
  PortalSearchResponseSchema,
  PortalSearchResultSchema,
  PortalSearchSubscriberItemSchema,
  PortalSearchTicketItemSchema,
  PortalSearchUserItemSchema,
} from '@iwana/shared';
import {
  PORTAL_SEARCH_ITEM_OPENAPI_SCHEMAS,
  PORTAL_SEARCH_RATE_LIMITED_OPENAPI_SCHEMA,
  PORTAL_SEARCH_REQUEST_OPENAPI_SCHEMA,
  PORTAL_SEARCH_RESPONSE_OPENAPI_SCHEMA,
} from './portal-search.openapi';

/** Lo que el espejo OpenAPI debe reflejar de un campo Zod: opcionalidad, null y vocabulario. */
interface FieldShape {
  optional: boolean;
  nullable: boolean;
  enumValues: string[] | null;
  itemEnumValues: string[] | null;
}

/** Esquema validado de un pipe: `preprocess` lo deja en `out`; `transform`, en `in`. */
function innerOfPipe(pipe: z.ZodPipe): z.ZodTypeAny {
  return (pipe.in instanceof z.ZodTransform ? pipe.out : pipe.in) as z.ZodTypeAny;
}

function fieldShape(schema: z.ZodTypeAny): FieldShape {
  const shape: FieldShape = {
    optional: false,
    nullable: false,
    enumValues: null,
    itemEnumValues: null,
  };
  let current: z.ZodTypeAny = schema;
  for (;;) {
    if (current instanceof z.ZodOptional) {
      shape.optional = true;
      current = current.unwrap() as z.ZodTypeAny;
    } else if (current instanceof z.ZodDefault) {
      shape.optional = true;
      current = current.removeDefault() as z.ZodTypeAny;
    } else if (current instanceof z.ZodNullable) {
      shape.nullable = true;
      current = current.unwrap() as z.ZodTypeAny;
    } else if (current instanceof z.ZodPipe) {
      current = innerOfPipe(current);
    } else break;
  }
  // En zod 4 `z.nativeEnum` también es `ZodEnum`; `options` trae sus valores.
  if (current instanceof z.ZodEnum) shape.enumValues = [...(current.options as string[])];
  else if (current instanceof z.ZodLiteral) shape.enumValues = [current.value as string];
  else if (current instanceof z.ZodArray) {
    const item = fieldShape(current.element as z.ZodTypeAny);
    shape.itemEnumValues = item.enumValues;
  }
  return shape;
}

function objectShape(schema: z.ZodTypeAny): Record<string, z.ZodTypeAny> {
  const inner = schema instanceof z.ZodPipe ? innerOfPipe(schema) : schema;
  return (inner as z.ZodObject<Record<string, z.ZodTypeAny>>).shape;
}

const sorted = (values: readonly unknown[]) =>
  values
    .filter((v) => v !== null)
    .map(String)
    .sort();

/** Compara claves, `required`, `nullable` y enums de un objeto OpenAPI con su esquema Zod. */
function expectParity(label: string, zod: z.ZodTypeAny, openapi: SchemaObject): void {
  const zodFields = objectShape(zod);
  const properties = (openapi.properties ?? {}) as Record<string, SchemaObject>;
  const required = new Set(openapi.required ?? []);

  expect({ label, keys: Object.keys(properties).sort() }).toEqual({
    label,
    keys: Object.keys(zodFields).sort(),
  });
  expect(openapi.additionalProperties).toBe(false);
  for (const [key, field] of Object.entries(zodFields)) {
    const expected = fieldShape(field);
    const actual = properties[key]!;
    const where = `${label}.${key}`;
    expect({ where, required: required.has(key) }).toEqual({ where, required: !expected.optional });
    expect({ where, nullable: actual.nullable === true }).toEqual({
      where,
      nullable: expected.nullable,
    });
    if (expected.enumValues) {
      expect({ where, values: sorted(actual.enum ?? []) }).toEqual({
        where,
        values: sorted(expected.enumValues),
      });
    }
    if (expected.itemEnumValues) {
      const items = actual.items as SchemaObject;
      expect({ where, values: sorted(items.enum ?? []) }).toEqual({
        where,
        values: sorted(expected.itemEnumValues),
      });
    }
  }
}

describe('Espejo OpenAPI de la búsqueda del portal ↔ contrato Zod v2 (deriva cero)', () => {
  const items = {
    subscriber: PortalSearchSubscriberItemSchema,
    contract: PortalSearchContractItemSchema,
    opportunity: PortalSearchOpportunityItemSchema,
    ticket: PortalSearchTicketItemSchema,
    execution_order: PortalSearchExecutionOrderItemSchema,
    invoice: PortalSearchInvoiceItemSchema,
    equipment: PortalSearchEquipmentItemSchema,
    user: PortalSearchUserItemSchema,
  };

  it.each(Object.entries(items))('ítem %s', (type, schema) => {
    expectParity(`item.${type}`, schema, PORTAL_SEARCH_ITEM_OPENAPI_SCHEMAS[type]!);
  });

  it('cubre todos los tipos de ítem del contrato', () => {
    expect(Object.keys(PORTAL_SEARCH_ITEM_OPENAPI_SCHEMAS).sort()).toEqual(
      Object.keys(items).sort(),
    );
  });

  it('petición, respuesta, resultado, grupo, exactMatch y 429', () => {
    expectParity('request', PortalSearchRequestSchema, PORTAL_SEARCH_REQUEST_OPENAPI_SCHEMA);
    expectParity('response', PortalSearchResponseSchema, PORTAL_SEARCH_RESPONSE_OPENAPI_SCHEMA);
    const data = PORTAL_SEARCH_RESPONSE_OPENAPI_SCHEMA.properties!['data'] as SchemaObject;
    expectParity('result', PortalSearchResultSchema, data);
    const groups = data.properties!['groups'] as SchemaObject;
    expectParity('group', PortalSearchGroupSchema, groups.items as SchemaObject);
    expectParity(
      'exactMatch',
      PortalSearchExactMatchSchema,
      data.properties!['exactMatch'] as SchemaObject,
    );
    expectParity(
      'rateLimited',
      PortalSearchRateLimitedSchema,
      PORTAL_SEARCH_RATE_LIMITED_OPENAPI_SCHEMA,
    );
  });

  it('matchedBy admite null en el enum, como exige OpenAPI 3.0 con nullable', () => {
    const matchedBy = PORTAL_SEARCH_ITEM_OPENAPI_SCHEMAS['ticket']!.properties!['matchedBy'] as {
      enum: unknown[];
      nullable: boolean;
    };
    expect(matchedBy.nullable).toBe(true);
    expect(matchedBy.enum).toContain(null);
  });
});
