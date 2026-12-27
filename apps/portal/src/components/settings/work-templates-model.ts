import {
  EXECUTION_ORDER_SIGNATURE_REQUIREMENT_KEY as SIGNATURE_KEY,
  EXECUTION_ORDER_TEMPLATE_EDITABLE_KINDS,
  type ExecutionOrderTemplateInUseVersion,
  type ExecutionOrderTemplateRequirement,
  type PublishExecutionOrderTemplateInput,
  type WfmWorkType,
} from '@iwana/shared';
import { EXECUTION_ORDER_WORK_TYPE_LABELS } from '@/components/operations/operations-labels';

export const WORK_TEMPLATES_COPY = {
  title: 'Plantillas de órdenes de trabajo',
  description: 'Qué debe registrar el equipo técnico para poder cerrar cada tipo de trabajo.',
  listLabel: 'Tipos de trabajo',
  none: 'Sin plantilla. Las órdenes que se creen así no se pueden cerrar.',
  change: 'Cambiar',
  create: 'Crear',
  view: 'Ver',
  back: 'Plantillas',
  noVersion: 'Todavía no hay plantilla para este trabajo.',
  name: 'Nombre',
  requirementsTitle: 'Requisitos para cerrar',
  requirement: 'Requisito',
  kind: 'Qué se registra',
  required: 'Obligatorio',
  optional: 'Opcional',
  remove: 'Quitar',
  removed: 'se quita',
  missing: 'no estaba',
  add: 'Agregar requisito',
  limit: 'Máximo 50 requisitos.',
  kept: 'Se conserva como está',
  keptOptional: 'Quedará opcional al publicar.',
  nameError: 'Escribe el nombre de la plantilla.',
  requiredError: 'Deja al menos un requisito obligatorio.',
  labelError: 'Escribe el nombre de cada requisito.',
  kindError: 'Elige qué se registra en cada requisito.',
  effect:
    'Se aplica a las órdenes que se creen desde ahora. Las órdenes abiertas conservan la plantilla con la que se crearon.',
  unsaved: 'Cambios sin publicar',
  noChanges: 'No hay cambios por publicar',
  discard: 'Descartar',
  publish: 'Publicar cambios',
  confirm: 'Publicar',
  cancel: 'Cancelar',
  published: 'Plantilla publicada',
  conflictTitle: 'Otra persona publicó una versión mientras editabas',
  conflictText:
    'No publicamos nada. Lo que escribiste sigue aquí; carga la versión en uso para compararla.',
  loadCurrent: 'Cargar la versión en uso',
  loadCurrentError: 'No pudimos cargar la versión en uso. Intenta de nuevo.',
  publishError: 'No pudimos publicar la plantilla. Revisa la conexión e intenta de nuevo.',
  invalidError: 'No publicamos la plantilla. Revisa los requisitos e intenta de nuevo.',
  loadError: 'No pudimos cargar las plantillas',
  loadErrorHint: 'Revisa la conexión e intenta de nuevo.',
  retry: 'Reintentar',
} as const;

export const workTypeLabel = (workType: WfmWorkType) => EXECUTION_ORDER_WORK_TYPE_LABELS[workType];

export const editorTitle = (workType: WfmWorkType) =>
  `Plantilla de ${workTypeLabel(workType).toLocaleLowerCase('es-CO')}`;

export const confirmTitle = (workType: WfmWorkType) =>
  `¿Publicar la plantilla de ${workTypeLabel(workType).toLocaleLowerCase('es-CO')}?`;

export const versionLine = (version: number) =>
  `Versión ${version} en uso. Al publicar se crea una versión nueva; las anteriores no se modifican.`;

export const madeOptionalMessage = (names: string[]) =>
  `Estos requisitos quedaron opcionales porque hoy impedían cerrar la orden: ${names.join(', ')}.`;

export function requiredCountText(requirements: ExecutionOrderTemplateRequirement[]): string {
  const total = requirements.filter((item) => item.required).length;
  return total === 1 ? '1 requisito obligatorio' : `${total} requisitos obligatorios`;
}

const publishedFormat = new Intl.DateTimeFormat('es-CO', {
  day: 'numeric',
  month: 'long',
  year: 'numeric',
  timeZone: 'America/Bogota',
});

export function versionSummary(current: ExecutionOrderTemplateInUseVersion): string {
  const date = current.publishedAt
    ? ` · publicada el ${publishedFormat.format(new Date(current.publishedAt))}`
    : '';
  return `${current.name} · versión ${current.version}${date}`;
}

/** Lo que la pantalla puede elegir en «Qué se registra». */
export const REQUIREMENT_TYPE_OPTIONS = [
  { value: 'ACTIVITY:INSTALLATION', label: 'Actividad: instalación' },
  { value: 'ACTIVITY:CONFIGURATION', label: 'Actividad: configuración' },
  { value: 'ACTIVITY:TESTING', label: 'Actividad: prueba' },
  { value: 'ACTIVITY:FIELD_NOTE', label: 'Actividad: nota de campo' },
  { value: 'ACTIVITY:NOVELTY', label: 'Actividad: novedad' },
  { value: 'EVIDENCE:PHOTO', label: 'Foto' },
  { value: 'EVIDENCE:DOCUMENT', label: 'Documento' },
  { value: 'EVIDENCE:SIGNATURE', label: 'Firma del cliente' },
];
export const SIGNATURE_TYPE = 'EVIDENCE:SIGNATURE';

const KEPT_KIND_LABELS: Record<string, string> = {
  MATERIAL: 'Material',
  COMPLIANCE: 'Aceptación',
  PROVISIONING: 'Servicio certificado',
  FIELD: 'Dato',
  MEASUREMENT: 'Medición',
};

export interface EditableRow {
  uid: string;
  /** Clave guardada; `null` en un requisito nuevo. */
  key: string | null;
  label: string;
  /** Valor de `REQUIREMENT_TYPE_OPTIONS`; vacío si lo guardado no se ofrece. */
  type: string;
  required: boolean;
}
export interface KeptRow {
  uid: string;
  kept: ExecutionOrderTemplateRequirement;
}
export type TemplateRow = EditableRow | KeptRow;
export interface TemplateDraft {
  name: string;
  rows: TemplateRow[];
}

export const isKept = (row: TemplateRow): row is KeptRow => 'kept' in row;

export const keptKindLabel = (requirement: ExecutionOrderTemplateRequirement) =>
  KEPT_KIND_LABELS[requirement.kind] ?? 'Otro';

/** El cierre evalúa Dato y Medición vacíos: el servidor los publica como opcionales. */
export const becomesOptional = (requirement: ExecutionOrderTemplateRequirement) =>
  requirement.required && ['FIELD', 'MEASUREMENT'].includes(requirement.kind);

const isEditable = (requirement: ExecutionOrderTemplateRequirement) =>
  EXECUTION_ORDER_TEMPLATE_EDITABLE_KINDS.includes(requirement.kind);

function typeOf(requirement: ExecutionOrderTemplateRequirement): string {
  const detail =
    requirement.kind === 'ACTIVITY'
      ? requirement.activityType
      : requirement.kind === 'EVIDENCE'
        ? requirement.evidenceType
        : '';
  const value = `${requirement.kind}:${detail}`;
  return REQUIREMENT_TYPE_OPTIONS.some((option) => option.value === value) ? value : '';
}

function toRow(requirement: ExecutionOrderTemplateRequirement, index: number): TemplateRow {
  if (!isEditable(requirement)) return { uid: `k-${requirement.key}-${index}`, kept: requirement };
  return {
    uid: `e-${requirement.key}-${index}`,
    key: requirement.key,
    label: requirement.label,
    type: typeOf(requirement),
    required: requirement.required,
  };
}

/** Las sembradas llevan la versión en el nombre («… v3»): al editar se quita ese final. */
export const stripVersionSuffix = (name: string) => name.replace(/\s+v\d+$/i, '');

export const newRow = (uid: string): EditableRow => ({
  uid,
  key: null,
  label: '',
  type: 'ACTIVITY:INSTALLATION',
  required: true,
});

export function toDraft(
  workType: WfmWorkType,
  current: ExecutionOrderTemplateInUseVersion | null,
): TemplateDraft {
  return current
    ? { name: stripVersionSuffix(current.name), rows: current.requirements.map(toRow) }
    : { name: `${workTypeLabel(workType)} estándar`, rows: [newRow('n-0')] };
}

/** Los conservados salen de la versión en uso, que es de donde los copia el servidor. */
export function rebaseDraft(
  draft: TemplateDraft,
  current: ExecutionOrderTemplateInUseVersion | null,
): TemplateDraft {
  const rows: TemplateRow[] = draft.rows.filter((row) => !isKept(row));
  (current?.requirements ?? []).forEach((requirement, index) => {
    if (!isEditable(requirement)) {
      rows.splice(Math.min(index, rows.length), 0, toRow(requirement, index));
    }
  });
  return { ...draft, rows };
}

const typeText = (type: string) =>
  (
    REQUIREMENT_TYPE_OPTIONS.find((option) => option.value === type)?.label ?? 'sin tipo'
  ).toLocaleLowerCase('es-CO');

const describe = (label: string, kind: string, required: boolean) =>
  `${label.trim() || 'sin nombre'} (${kind}, ${required ? 'obligatorio' : 'opcional'})`;

/** «Antes → Después» de lo que se publicará frente a la versión en uso. */
export function templateChanges(
  draft: TemplateDraft,
  current: ExecutionOrderTemplateInUseVersion | null,
) {
  const changes: { id: string; label: string; before: string; after: string }[] = [];
  const { name: baseName, rows: baseRows } = current
    ? { name: stripVersionSuffix(current.name), rows: current.requirements.map(toRow) }
    : { name: '', rows: [] as TemplateRow[] };
  if (draft.name.trim() !== baseName) {
    changes.push({
      id: 'name',
      label: WORK_TEMPLATES_COPY.name,
      before: baseName,
      after: draft.name.trim(),
    });
  }
  const before = new Map(baseRows.flatMap((row) => (isKept(row) ? [] : [[row.key, row] as const])));
  const add = (id: string, was: string, now: string) =>
    changes.push({ id, label: WORK_TEMPLATES_COPY.requirement, before: was, after: now });
  const text = (row: EditableRow) => describe(row.label, typeText(row.type), row.required);
  for (const row of draft.rows) {
    if (isKept(row)) {
      if (becomesOptional(row.kept)) {
        const kind = keptKindLabel(row.kept).toLocaleLowerCase('es-CO');
        add(row.uid, describe(row.kept.label, kind, true), 'opcional');
      }
      continue;
    }
    const previous = row.key === null ? undefined : before.get(row.key);
    if (row.key !== null) before.delete(row.key);
    if (!previous) add(row.uid, WORK_TEMPLATES_COPY.missing, text(row));
    else if (text(previous) !== text(row)) add(row.uid, text(previous), text(row));
  }
  for (const row of before.values()) add(row.uid, text(row), WORK_TEMPLATES_COPY.removed);
  return changes;
}

/** Primer motivo que impide publicar. */
export function templateError(draft: TemplateDraft): string | undefined {
  const editable = draft.rows.filter((row): row is EditableRow => !isKept(row));
  if (!draft.name.trim()) return WORK_TEMPLATES_COPY.nameError;
  const oneRequired =
    editable.some((row) => row.required) ||
    draft.rows.some((row) => isKept(row) && row.kept.required && !becomesOptional(row.kept));
  if (!oneRequired) return WORK_TEMPLATES_COPY.requiredError;
  if (editable.some((row) => !row.label.trim())) return WORK_TEMPLATES_COPY.labelError;
  if (editable.some((row) => !row.type)) return WORK_TEMPLATES_COPY.kindError;
  return undefined;
}

export function toPublication(
  workType: WfmWorkType,
  draft: TemplateDraft,
  current: ExecutionOrderTemplateInUseVersion | null,
): PublishExecutionOrderTemplateInput {
  // Las claves de la versión en uso no se reciclan, ni las de requisitos quitados.
  const taken = new Set([
    ...(current?.requirements.map((requirement) => requirement.key) ?? []),
    ...draft.rows.flatMap((row) => (!isKept(row) && row.key ? [row.key] : [])),
  ]);
  let next = 1;
  const freshKey = () => {
    while (taken.has(`REQ_${next}`)) next += 1;
    const key = `REQ_${next}`;
    taken.add(key);
    return key;
  };

  return {
    workType,
    name: draft.name.trim(),
    basedOnVersionId: current?.versionId ?? null,
    requirements: draft.rows.flatMap((row) => {
      if (isKept(row)) return [];
      const [kind, detail] = row.type.split(':') as ['ACTIVITY' | 'EVIDENCE', string];
      const signature = row.type === SIGNATURE_TYPE;
      // La firma usa la clave reservada; quien deja de ser firma no puede conservarla.
      const key = signature
        ? SIGNATURE_KEY
        : row.key && row.key !== SIGNATURE_KEY
          ? row.key
          : freshKey();
      const base = { key, label: row.label.trim(), required: row.required };
      return [
        kind === 'ACTIVITY'
          ? { ...base, kind, activityType: detail as 'INSTALLATION' }
          : { ...base, kind, evidenceType: detail as 'PHOTO' },
      ];
    }),
  };
}
