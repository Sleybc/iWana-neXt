import { z } from 'zod';
import { InventoryDisposition } from '../../enums/inventory';
import { WfmWorkType } from '../../enums/wfm';
import type { ExecutionOrderTemplateRequirement } from './execution-orders';

/** Plantillas de órdenes de trabajo (MOD00 §14.3). */
export const EXECUTION_ORDER_TEMPLATE_MAX_REQUIREMENTS = 50;
/** Único `key` que el cierre reconoce como firma del cliente. */
export const EXECUTION_ORDER_SIGNATURE_REQUIREMENT_KEY = 'CUSTOMER_SIGNATURE';
/** Los tipos de actividad que el ejecutor puede registrar en una orden. */
export const EXECUTION_ORDER_ACTIVITY_TYPES = [
  'INSTALLATION',
  'CONFIGURATION',
  'TESTING',
  'FIELD_NOTE',
  'NOVELTY',
] as const;
/** Lo que la pantalla edita; el resto lo copia el servidor desde la versión en uso. */
export const EXECUTION_ORDER_TEMPLATE_EDITABLE_KINDS: readonly string[] = ['ACTIVITY', 'EVIDENCE'];

export const EXECUTION_ORDER_TEMPLATE_ERROR_CODES = {
  CHANGED: 'EXECUTION_ORDER_TEMPLATE_CHANGED',
  INVALID: 'EXECUTION_ORDER_TEMPLATE_INVALID',
  REQUIREMENTS_REMOVED: 'EXECUTION_ORDER_TEMPLATE_REQUIREMENTS_REMOVED',
  REQUIRED_IN_USE: 'EXECUTION_ORDER_TEMPLATE_REQUIRED_IN_USE',
} as const;

const text = (max: number, empty: string) =>
  z.string().trim().min(1, empty).max(max, `Usa máximo ${max} caracteres.`);

const base = z.object({
  key: text(64, 'Cada requisito necesita una clave.'),
  label: text(200, 'Escribe el nombre de cada requisito.'),
  required: z.boolean(),
});

const activity = base.extend({
  kind: z.literal('ACTIVITY'),
  activityType: z.enum(EXECUTION_ORDER_ACTIVITY_TYPES),
});
const evidence = base.extend({
  kind: z.literal('EVIDENCE'),
  evidenceType: z.enum(['PHOTO', 'DOCUMENT', 'SIGNATURE']),
});
const field = base.extend({
  kind: z.literal('FIELD'),
  fieldType: z.enum(['TEXT', 'NUMBER', 'BOOLEAN', 'SELECT']),
  options: z.array(text(200, 'Escribe cada opción.')).max(50).optional(),
});
const measurement = base.extend({
  kind: z.literal('MEASUREMENT'),
  measurement: z.enum(['NUMBER', 'TEXT']),
  unit: z.string().trim().max(32).optional(),
});
const material = base.extend({
  kind: z.literal('MATERIAL'),
  itemCategory: text(64, 'Indica la categoría del material.'),
  finalDisposition: z.nativeEnum(InventoryDisposition).optional(),
});
const compliance = base.extend({
  kind: z.literal('COMPLIANCE'),
  policyKey: text(64, 'Indica la política de aceptación.'),
});
const provisioning = base.extend({ kind: z.literal('PROVISIONING') });

type AnyRequirement = z.output<typeof base> & {
  kind: string;
  evidenceType?: string | undefined;
};

function checkRequirement(requirement: AnyRequirement, ctx: z.RefinementCtx): void {
  const issue = (path: string, message: string) =>
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: [path], message });

  // El cierre evalúa Dato y Medición siempre vacíos: uno obligatorio lo bloquearía para siempre.
  if (requirement.required && ['FIELD', 'MEASUREMENT'].includes(requirement.kind)) {
    issue('required', 'Un dato o una medición no pueden ser obligatorios.');
  }
  const isSignature = requirement.kind === 'EVIDENCE' && requirement.evidenceType === 'SIGNATURE';
  if (isSignature !== (requirement.key === EXECUTION_ORDER_SIGNATURE_REQUIREMENT_KEY)) {
    issue(
      'key',
      `La firma del cliente usa la clave reservada ${EXECUTION_ORDER_SIGNATURE_REQUIREMENT_KEY}.`,
    );
  }
}

/** Entrada de un requisito: estricta, sin propiedades desconocidas. */
export const ExecutionOrderTemplateRequirementSchema = z
  .discriminatedUnion('kind', [
    activity.strict(),
    evidence.strict(),
    field.strict(),
    measurement.strict(),
    material.strict(),
    compliance.strict(),
    provisioning.strict(),
  ])
  .superRefine(checkRequirement);

/** Requisito ya guardado: tolera propiedades de más, que la orden tampoco lee. */
const storedRequirement = z
  .discriminatedUnion('kind', [
    activity,
    evidence,
    field,
    measurement,
    material,
    compliance,
    provisioning,
  ])
  .superRefine(checkRequirement);

const listOf = <T extends z.ZodType<AnyRequirement>>(item: T) =>
  z
    .array(item)
    .max(
      EXECUTION_ORDER_TEMPLATE_MAX_REQUIREMENTS,
      `Máximo ${EXECUTION_ORDER_TEMPLATE_MAX_REQUIREMENTS} requisitos.`,
    )
    .superRefine((list, ctx) => {
      if (new Set(list.map((requirement) => requirement.key)).size !== list.length) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: 'Cada requisito necesita una clave distinta.',
        });
      }
    });

const oneRequired = [
  (list: AnyRequirement[]) => list.some((requirement) => requirement.required),
  'Deja al menos un requisito obligatorio.',
] as const;

/** Lista completa de una versión que se va a publicar. */
export const PublishableExecutionOrderRequirementsSchema = listOf(storedRequirement).refine(
  ...oneRequired,
);

const templateName = text(200, 'Escribe el nombre de la plantilla.');
const reasonCatalogs = z.array(z.string().trim().min(1).max(64)).max(50).optional();

/** `POST /tasks/execution-order-templates`: los requisitos se validan pero no se guardan. */
export const CreateExecutionOrderTemplateSchema = z
  .object({
    key: text(64, 'Escribe la clave de la plantilla.'),
    label: templateName,
    workType: z.nativeEnum(WfmWorkType),
    requirements: listOf(ExecutionOrderTemplateRequirementSchema).default([]),
    reasonCatalogs,
  })
  .strict();

export const CreateExecutionOrderTemplateVersionSchema = z
  .object({
    label: templateName,
    requirements: listOf(ExecutionOrderTemplateRequirementSchema).refine(...oneRequired),
    reasonCatalogs,
    effectiveFrom: z.string().datetime({ offset: true }).optional(),
  })
  .strict();

export const ListExecutionOrderTemplatesQuerySchema = z.object({
  workType: z.nativeEnum(WfmWorkType).optional(),
  status: z.enum(['DRAFT', 'PUBLISHED', 'RETIRED']).optional(),
});
export type ListExecutionOrderTemplatesQuery = z.output<
  typeof ListExecutionOrderTemplatesQuerySchema
>;

/** Publicación en una operación. Solo admite los tipos editables. */
export const PublishExecutionOrderTemplateSchema = z
  .object({
    workType: z.nativeEnum(WfmWorkType),
    name: templateName,
    requirements: listOf(
      z
        .discriminatedUnion('kind', [activity.strict(), evidence.strict()])
        .superRefine(checkRequirement),
    ),
    /** Versión en uso que se editó; `null` si el tipo de trabajo no tenía plantilla. */
    // `guid`, no `uuid`: las versiones sembradas tienen id `md5(...)::uuid`, sin versión RFC.
    basedOnVersionId: z.string().guid().nullable(),
  })
  .strict();
export type PublishExecutionOrderTemplateInput = z.output<
  typeof PublishExecutionOrderTemplateSchema
>;

export interface ExecutionOrderTemplateInUseVersion {
  templateId: string;
  versionId: string;
  version: number;
  name: string;
  publishedAt: string | null;
  requirements: ExecutionOrderTemplateRequirement[];
}

export interface ExecutionOrderTemplateInUse {
  workType: WfmWorkType;
  current: ExecutionOrderTemplateInUseVersion | null;
}

export interface PublishExecutionOrderTemplateResult extends ExecutionOrderTemplateInUse {
  /** Datos y mediciones que eran obligatorios y se publicaron como opcionales. */
  madeOptionalKeys: string[];
}
