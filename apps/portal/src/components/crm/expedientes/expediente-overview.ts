import { FISCAL_MISSING_FIELD_LABELS } from '@/components/crm/subscribers/subscriber-fiscal';
import type { CrmInstallationFieldWork } from '@/components/scheduling/visit-request-origin-orchestration';
import type {
  CompletenessMissingRequirement,
  ExpedienteStatus,
  ExpedienteSubscriberSummary,
  InstallationReadinessSummary,
} from '@/lib/api-client';
import type { AuthorizationItem, Authorizations } from './useExpedienteAuthorizations';
import {
  describeInstallationBlock,
  inSentence,
  NOT_VIABLE_FIELD_KEY,
} from './expediente-scheduling';
import { getStatusMeta } from './expediente-ui';
import { buildSubscriberPendingRows } from './SubscriberPendingList';
import type { SectionId } from './sections/types';

/**
 * Reglas de la «Vista general» de la ficha (spec MOD05 ficha §3 a §5): qué sigue y qué falta, sin
 * calcular completitud nueva.
 */

const PRE_INSTALLATION: readonly ExpedienteStatus[] = [
  'NUEVO_POTENCIAL',
  'PRECALIFICADO',
  'VALIDANDO_COBERTURA',
  'EN_COTIZACION',
];

const STAGE_ORDER: readonly ExpedienteStatus[] = [
  ...PRE_INSTALLATION,
  'LISTO_PARA_INSTALACION',
  'INSTALACION_AGENDADA',
  'CLIENTE_ACTIVO',
  'DESCARTADO',
];

/** Preselección del diálogo: la etapa siguiente, nunca «Cliente activo» ni «Descartado». */
export function getDefaultTransitionTarget(status: ExpedienteStatus): ExpedienteStatus | '' {
  const next = STAGE_ORDER[STAGE_ORDER.indexOf(status) + 1];
  if (STAGE_ORDER.indexOf(status) < 0 || !next) return '';
  return next === 'CLIENTE_ACTIVO' || next === 'DESCARTADO' ? '' : next;
}

// ─── Autorizaciones ─────────────────────────────────────────────────────────

/** La autorización de tratamiento que frena el avance: la de la oportunidad o la contractual. */
export function getTreatmentAuthorization(
  authorizations: Authorizations,
): AuthorizationItem | null {
  return (
    authorizations.items.find(
      (item) => item.purpose === 'DATA_TREATMENT' || item.purpose === 'CONTRACTUAL',
    ) ?? null
  );
}

/** `true` si se sabe que falta o se revocó; sin datos no se afirma nada. */
function isTreatmentMissing(authorizations: Authorizations, dataConsentRevoked: boolean): boolean {
  if (authorizations.state !== 'ready') return dataConsentRevoked;
  const treatment = getTreatmentAuthorization(authorizations);
  return treatment !== null && treatment.status !== 'valid';
}

// ─── Pendientes ─────────────────────────────────────────────────────────────

export type PendingLevel = 'blocks' | 'activation' | 'complete' | 'recommended';
export type ExpedienteSectionTarget = SectionId | 'document_support' | 'authorizations';

export const PENDING_LEVEL_META: Record<
  PendingLevel,
  { label: string; variant: 'error' | 'warning' | 'neutral' }
> = {
  blocks: { label: 'Bloquea avanzar', variant: 'error' },
  activation: { label: 'Frena la activación', variant: 'warning' },
  complete: { label: 'Por completar', variant: 'neutral' },
  recommended: { label: 'Recomendado', variant: 'neutral' },
};
const LEVEL_ORDER = Object.keys(PENDING_LEVEL_META) as PendingLevel[];

export type PendingTarget =
  | { kind: 'section'; section: ExpedienteSectionTarget; name: string }
  | { kind: 'authorizations'; name: string }
  | { kind: 'subscriber'; href: string }
  | { kind: 'none' };

export interface PendingRow {
  key: string;
  level: PendingLevel;
  text: string;
  target: PendingTarget;
  /** El dato está, pero hay que corregirlo: la acción es «Revisar», no «Completar». */
  review?: true;
  /** Posición dentro del rótulo: el orden de secciones de la spec. */
  order: number;
  /** Claves de los datos agrupados en la fila; las insignias de «Gestión» las cuentan. */
  fields: readonly string[];
}

const SECTION_BY_KEY: Record<string, ExpedienteSectionTarget> = {
  identification: 'identification',
  address: 'location',
  contact: 'contact',
  technicalFeasibility: 'technical_feasibility',
  customerInterest: 'commercial_interest',
  legalCompliance: 'authorizations',
  documentSupport: 'document_support',
};
const SECTION_ORDER = Object.keys(SECTION_BY_KEY);
const AUTHORIZATION_ORDER = -1;
// El requisito «Teléfono o correo» no es un campo: se completa en cualquiera de estos dos.
const PHONE_OR_EMAIL_FIELDS = ['phonePrimaryEncrypted', 'emailPrimaryEncrypted'];
const DATA_TREATMENT_ID = 'legalCompliance.dataTreatment';
const requirementId = (item: CompletenessMissingRequirement) =>
  `${item.sectionKey}.${item.fieldKey}`;
const SUBSCRIBER_ORDER = SECTION_ORDER.length + 1;

export interface PendingInput {
  status: ExpedienteStatus;
  anonymized: boolean;
  suggestedStatus: ExpedienteStatus | null;
  blockingRequirements: CompletenessMissingRequirement[];
  missingRequirements: CompletenessMissingRequirement[];
  informationalRequirements: CompletenessMissingRequirement[];
  readiness: InstallationReadinessSummary | null;
  authorizations: Authorizations;
  dataConsentRevoked: boolean;
  subscriber: ExpedienteSubscriberSummary | null;
  canOpenSubscriber: boolean;
  canReadSupports: boolean;
}

/** `S` de la spec §4: la sugerencia, sin las etapas que nunca se proponen. */
export function getProposedStage(
  status: ExpedienteStatus,
  suggestedStatus: ExpedienteStatus | null,
): ExpedienteStatus | null {
  if (!PRE_INSTALLATION.includes(status) || !suggestedStatus) return null;
  return suggestedStatus === status ||
    ['INSTALACION_AGENDADA', 'CLIENTE_ACTIVO', 'DESCARTADO'].includes(suggestedStatus)
    ? null
    : suggestedStatus;
}

export function getPendingRows(input: PendingInput): PendingRow[] {
  const { status, subscriber, authorizations } = input;
  if (input.anonymized || status === 'DESCARTADO') return [];

  const beforeReady = PRE_INSTALLATION.includes(status);
  const installing = status === 'LISTO_PARA_INSTALACION' || status === 'INSTALACION_AGENDADA';
  const proposed = getProposedStage(status, input.suggestedStatus);
  // En estas dos etapas solo bloquean los requisitos del paso (spec MOD05 2026-12-29, §4).
  const required =
    status === 'EN_COTIZACION' || status === 'LISTO_PARA_INSTALACION'
      ? input.readiness?.blockingRequirements
      : undefined;
  const rows: PendingRow[] = [];

  // Secciones de la oportunidad: un dato una sola vez, agrupado por rótulo y sección.
  const blocking = new Set((required ?? input.blockingRequirements).map(requirementId));
  const seen = new Set<string>();
  const groups = new Map<
    string,
    {
      level: PendingLevel;
      key: string;
      label: string;
      notViable: boolean;
      fields: string[];
      fieldKeys: string[];
    }
  >();
  // La fila de la autorización de tratamiento ya lo dice: no se repite como dato de sección.
  const treatmentListed =
    authorizations.state === 'ready'
      ? isTreatmentMissing(authorizations, false)
      : input.dataConsentRevoked && !subscriber;
  for (const item of [
    ...(required ?? []),
    ...input.missingRequirements,
    ...input.blockingRequirements,
    ...input.informationalRequirements,
  ]) {
    const id = requirementId(item);
    const fieldId = `${id}.${item.fieldLabel}`;
    // `operational` (ticket y orden) lo resuelve la visita.
    if (item.sectionKey === 'operational' || seen.has(fieldId)) continue;
    if (id === DATA_TREATMENT_ID && treatmentListed) continue;
    // «Falta teléfono o correo» ya los nombra a los dos.
    if (
      item.sectionKey === 'contact' &&
      PHONE_OR_EMAIL_FIELDS.includes(item.fieldKey) &&
      blocking.has('contact.phoneOrEmail')
    ) {
      continue;
    }
    seen.add(fieldId);

    let level: PendingLevel = 'recommended';
    if (item.sectionKey !== 'documentSupport') {
      if (blocking.has(id)) level = 'blocks';
      else if (!required && beforeReady && !proposed) level = 'complete';
    }
    const notViable = item.fieldKey === NOT_VIABLE_FIELD_KEY;
    const groupKey = `${level}:${item.sectionKey}${notViable ? ':not-viable' : ''}`;
    const group = groups.get(groupKey) ?? {
      level,
      key: item.sectionKey,
      label: item.sectionLabel,
      notViable,
      fields: [],
      fieldKeys: [],
    };
    group.fields.push(notViable ? item.fieldLabel : inSentence(item.fieldLabel));
    if (item.fieldKey === 'phoneOrEmail') group.fieldKeys.push(...PHONE_OR_EMAIL_FIELDS);
    else if (!notViable) group.fieldKeys.push(item.fieldKey);
    groups.set(groupKey, group);
  }
  for (const [groupKey, group] of groups) {
    const section = SECTION_BY_KEY[group.key];
    const index = SECTION_ORDER.indexOf(group.key);
    const reachable = section && (section !== 'document_support' || input.canReadSupports);
    rows.push({
      key: groupKey,
      level: group.level,
      text: group.notViable ? group.fields[0]! : `${group.label}: falta ${group.fields.join(', ')}`,
      target: reachable ? { kind: 'section', section, name: group.label } : { kind: 'none' },
      order: index < 0 ? SECTION_ORDER.length : index,
      fields: group.fieldKeys,
      ...(group.notViable ? { review: true as const } : {}),
    });
  }

  // Autorizaciones.
  const authorizationRow = (
    purpose: string,
    label: string,
    revoked: boolean,
    level: PendingLevel,
  ) => {
    rows.push({
      key: `authorization:${purpose}`,
      level,
      text: `Autorizaciones: ${revoked ? 'se revocó' : 'falta'} ${inSentence(label)}`,
      target: { kind: 'authorizations', name: inSentence(label) },
      order: AUTHORIZATION_ORDER,
      fields: [],
    });
  };
  if (authorizations.state === 'ready') {
    for (const item of authorizations.items) {
      if (item.status === 'valid') continue;
      let level: PendingLevel = 'recommended';
      if (item.purpose === 'DATA_TREATMENT') {
        level = beforeReady || blocking.has(DATA_TREATMENT_ID) ? 'blocks' : 'activation';
      } else if (item.purpose === 'CONTRACTUAL') level = 'complete';
      authorizationRow(item.purpose, item.label, item.status === 'revoked', level);
    }
  } else if (input.dataConsentRevoked && !subscriber) {
    authorizationRow(
      'DATA_TREATMENT',
      'Tratamiento de datos',
      true,
      beforeReady ? 'blocks' : 'activation',
    );
  }

  // Suscriptor en prospecto; en «Cliente activo» sus datos viven en el aviso E4.
  if (subscriber?.status === 'PROSPECT' && status !== 'CLIENTE_ACTIVO') {
    const recordHref = (tab: string) => `/dashboard/crm/subscribers/${subscriber.id}?tab=${tab}`;
    const toRecord = (href: string): PendingTarget =>
      input.canOpenSubscriber ? { kind: 'subscriber', href } : { kind: 'none' };
    const requirements = subscriber.activationRequirements;
    if (!requirements) {
      rows.push({
        key: 'subscriber:unknown',
        level: 'complete',
        text: 'Suscriptor: revisa en su ficha si falta algo',
        target: toRecord(`/dashboard/crm/subscribers/${subscriber.id}`),
        order: SUBSCRIBER_ORDER,
        fields: [],
      });
    } else if (installing) {
      for (const row of buildSubscriberPendingRows(requirements)) {
        rows.push({
          key: `subscriber:${row.key}`,
          level: 'activation',
          text: row.text,
          target: toRecord(recordHref(row.tab)),
          order: SUBSCRIBER_ORDER,
          fields: [],
        });
      }
    }
  }

  return rows.sort(
    (left, right) =>
      LEVEL_ORDER.indexOf(left.level) - LEVEL_ORDER.indexOf(right.level) ||
      left.order - right.order,
  );
}

/** Filas de datos del suscriptor, para el pie de quien no puede abrir su ficha. */
export function isSubscriberRow(row: PendingRow): boolean {
  return row.key in FISCAL_MISSING_FIELD_LABELS || row.key.startsWith('subscriber:');
}

// ─── Siguiente paso ─────────────────────────────────────────────────────────

export type VisitState =
  | { state: 'forbidden' | 'loading' | 'error' }
  | { state: 'ready'; fieldWork: CrmInstallationFieldWork; technician: string | null };

export type NextStepAction =
  | { kind: 'complete-data'; label: string; section?: ExpedienteSectionTarget }
  | { kind: 'authorizations'; label: string }
  | { kind: 'transition'; label: string; target: ExpedienteStatus }
  | { kind: 'schedule-now' | 'send-to-pending'; label: string }
  | { kind: 'another-visit' | 'reactivate' | 'retry-visit'; label: string }
  | { kind: 'link'; label: string; href: string };

export interface NextStep {
  lines: string[];
  primary?: NextStepAction;
  secondary?: NextStepAction;
  loading?: true;
}

export interface NextStepInput extends PendingInput {
  /** Resultado de viabilidad de la oportunidad. */
  feasibility: string | null;
  pendingRows: PendingRow[];
  visit: VisitState;
  canCoordinate: boolean;
  canTransition: boolean;
  canManage: boolean;
  canManageConsents: boolean;
  canOpenPendingVisits: boolean;
}

const AGENDA_HREF = '/dashboard/scheduling/agenda';
const NO_TRANSITION_LINE = 'Tu perfil no permite cambiar la etapa de la oportunidad.';

const STAGE_HINT: Partial<Record<ExpedienteStatus, string>> = {
  NUEVO_POTENCIAL: 'Completa la identificación, el contacto y la dirección del cliente.',
  PRECALIFICADO: 'Completa la dirección para validar la cobertura.',
  VALIDANDO_COBERTURA: 'Revisa la viabilidad técnica y elige el plan de interés.',
  EN_COTIZACION: 'Completa los datos pendientes para pasar a instalación.',
};

/** «10 de agosto de 2026» y «9:30 a. m.» en la zona de la empresa; sin zona no hay fecha. */
function formatVisitDate(value: string | null, timeZone: string | undefined) {
  if (!value || !timeZone) return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  return {
    date: new Intl.DateTimeFormat('es-CO', {
      day: 'numeric',
      month: 'long',
      year: 'numeric',
      timeZone,
    }).format(date),
    time: new Intl.DateTimeFormat('es-CO', {
      hour: 'numeric',
      minute: '2-digit',
      timeZone,
    }).format(date),
  };
}

const SITE_VALIDATION_NOTICE = 'La viabilidad está por validar en sitio.';

/** Solo el aviso: el resto de lo que dice la preparación ya está en el paso y en «Pendientes». */
function siteValidationLines(feasibility: string | null): string[] {
  return feasibility === 'VALIDATION_REQUIRED' ? [SITE_VALIDATION_NOTICE] : [];
}

/** No cumple para `purpose`: nombra lo que falta y ofrece completarlo. */
function getBlockedStep(
  input: NextStepInput,
  completeData: NextStepAction & { kind: 'complete-data' },
  purpose: string,
): NextStep {
  const blockers = input.readiness?.blockingRequirements ?? [];
  const data = blockers.filter((item) => requirementId(item) !== DATA_TREATMENT_ID);
  const treatmentMissing =
    data.length < blockers.length ||
    isTreatmentMissing(input.authorizations, input.dataConsentRevoked && !input.subscriber);

  if (treatmentMissing && data.length === 0) {
    return {
      lines: [`Registra la autorización de tratamiento de datos para ${purpose}.`],
      primary: {
        kind: 'authorizations',
        // La autorización de un suscriptor no se registra desde la oportunidad.
        label:
          input.canManageConsents && !input.subscriber
            ? 'Registrar autorización'
            : 'Ver autorizaciones',
      },
    };
  }
  const first = data[0];
  if (!first) return { lines: [input.readiness!.title], primary: completeData };

  const treatment = treatmentMissing
    ? [
        {
          sectionKey: 'legalCompliance',
          sectionLabel: 'Autorizaciones',
          fieldKey: 'dataTreatment',
          fieldLabel: 'Autorización de tratamiento de datos',
        },
      ]
    : [];
  const section = SECTION_BY_KEY[first.sectionKey];
  return {
    lines: [describeInstallationBlock(purpose, [...data, ...treatment])],
    primary: {
      ...completeData,
      ...(first.fieldKey === NOT_VIABLE_FIELD_KEY && input.canManage
        ? { label: 'Revisar viabilidad' }
        : {}),
      ...(section ? { section } : {}),
    },
  };
}

/** `null`: no hay tarjeta (el paso es el aviso E4 o los datos están bloqueados). */
export function getNextStep(input: NextStepInput): NextStep | null {
  const { status, subscriber, canTransition } = input;
  if (input.anonymized) {
    return {
      lines: [
        'Los datos personales de esta oportunidad fueron anonimizados. No admite cambios de etapa.',
      ],
    };
  }

  const completeData = {
    kind: 'complete-data' as const,
    label: input.canManage ? 'Completar datos' : 'Ver datos',
  };
  const withPermissionNote = (step: NextStep): NextStep =>
    canTransition ? step : { ...step, lines: [...step.lines, NO_TRANSITION_LINE] };

  if (PRE_INSTALLATION.includes(status)) {
    const proposed = getProposedStage(status, input.suggestedStatus);
    // En cotización manda la preparación, no la sugerencia.
    const aimsReady =
      proposed === 'LISTO_PARA_INSTALACION' ||
      (status === 'EN_COTIZACION' && input.readiness !== null);
    if (
      aimsReady &&
      (input.readiness?.canTransition === false ||
        isTreatmentMissing(input.authorizations, input.dataConsentRevoked && !subscriber))
    ) {
      return withPermissionNote(
        getBlockedStep(input, completeData, 'pasar a Listo para instalación'),
      );
    }
    const target = aimsReady ? 'LISTO_PARA_INSTALACION' : proposed;
    if (target) {
      const label = getStatusMeta(target).label;
      return withPermissionNote({
        lines: [
          `Ya cumple para pasar a ${label}.`,
          ...(aimsReady && input.readiness ? siteValidationLines(input.feasibility) : []),
        ],
        ...(canTransition
          ? { primary: { kind: 'transition' as const, label: `Pasar a ${label}`, target } }
          : {}),
      });
    }
    if (input.pendingRows.length === 0) {
      return withPermissionNote({ lines: ['Cambia la etapa cuando corresponda.'] });
    }
    return withPermissionNote({ lines: [STAGE_HINT[status]!], primary: completeData });
  }

  if (status === 'CLIENTE_ACTIVO') {
    if (subscriber?.status === 'PROSPECT') return null;
    if (!subscriber) return { lines: ['La oportunidad quedó como cliente activo.'] };
    return {
      lines: ['La operación posterior se gestiona desde Suscriptores.'],
      ...(input.canOpenSubscriber
        ? {
            primary: {
              kind: 'link' as const,
              label: 'Ir al suscriptor',
              href: `/dashboard/crm/subscribers/${subscriber.id}`,
            },
          }
        : {}),
    };
  }

  if (status === 'DESCARTADO') {
    return withPermissionNote({
      lines: ['La oportunidad está descartada. Reactívala para retomar el trabajo.'],
      ...(canTransition
        ? { primary: { kind: 'reactivate' as const, label: 'Reactivar oportunidad' } }
        : {}),
    });
  }

  const step = getInstallationStep(input, completeData);
  if (step.loading) return step;
  if (subscriber?.status === 'PROSPECT') {
    const clear =
      Boolean(subscriber.activationRequirements) &&
      buildSubscriberPendingRows(subscriber.activationRequirements).length === 0;
    step.lines.push(
      clear
        ? 'No le falta ningún dato al suscriptor. Se activa solo cuando termina la instalación.'
        : 'El suscriptor se activa solo cuando termina la instalación. Completa lo marcado en Pendientes.',
    );
  }
  return withPermissionNote(step);
}

function getInstallationStep(
  input: NextStepInput,
  completeData: NextStepAction & { kind: 'complete-data' },
): NextStep {
  const ready = input.status === 'LISTO_PARA_INSTALACION';
  const { visit } = input;

  if (visit.state === 'loading') {
    return { lines: ['Consultando la visita de instalación…'], loading: true };
  }
  if (visit.state === 'error') {
    return {
      lines: ['No pudimos consultar la visita.'],
      primary: { kind: 'retry-visit', label: 'Reintentar' },
    };
  }
  if (visit.state === 'forbidden' && !ready) {
    return { lines: ['La instalación está agendada. Tu perfil no permite ver la agenda.'] };
  }

  const fieldWork = visit.state === 'ready' ? visit.fieldWork : null;
  const another: NextStepAction = { kind: 'another-visit', label: 'Coordinar otra visita' };

  if (!fieldWork || fieldWork.kind === 'none') {
    if (!ready) {
      return {
        lines: ['No encontramos una visita de instalación vigente. Revísala en Programación.'],
        primary: { kind: 'link', label: 'Ir a Programación', href: AGENDA_HREF },
      };
    }
    if (!input.canCoordinate) {
      if (input.readiness?.blockingRequirements?.length) {
        return getBlockedStep(input, completeData, 'coordinar la visita');
      }
      return { lines: ['Completa los datos antes de coordinar la visita.'], primary: completeData };
    }
    return {
      lines: [
        'Coordina la visita de instalación.',
        ...(input.readiness ? siteValidationLines(input.feasibility) : []),
      ],
      primary: { kind: 'schedule-now', label: 'Agendar ahora' },
      secondary: { kind: 'send-to-pending', label: 'Enviar a pendientes' },
    };
  }

  if (fieldWork.kind === 'pending_inbox') {
    const open: NextStepAction | undefined =
      input.canOpenPendingVisits && fieldWork.href
        ? { kind: 'link', label: 'Abrir en pendientes', href: fieldWork.href }
        : undefined;
    return {
      lines: [
        ready
          ? 'La solicitud de instalación está en pendientes.'
          : 'La visita aún no tiene fecha. La solicitud está en pendientes.',
      ],
      ...(open ? { primary: open } : {}),
      ...(ready ? { secondary: another } : {}),
    };
  }

  const view: NextStepAction = {
    kind: 'link',
    label: 'Ver visita',
    href: fieldWork.href ?? AGENDA_HREF,
  };
  const when = formatVisitDate(fieldWork.scheduledStartAt, fieldWork.timeZone);
  if (!when) {
    return {
      lines: ['Hay una visita de instalación registrada, sin fecha para mostrar.'],
      primary: view,
    };
  }
  // «9:30 a. m.» ya termina en punto: no se duplica.
  const at = `${when.date} a las ${when.time.replace(/\.$/u, '')}.`;
  const technician =
    visit.state === 'ready' && visit.technician ? [`Técnico: ${visit.technician}`] : [];
  if (fieldWork.kind === 'in_progress') {
    return {
      lines: [`Visita en progreso, programada para el ${at}`, ...technician],
      primary: view,
    };
  }
  return {
    lines: [`Visita agendada para el ${at}`, ...technician],
    primary: view,
    secondary: another,
  };
}
