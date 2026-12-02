/**
 * Claves de CRM Suscriptores de cada categoría para los mocks de `effectivePermissions`
 * (ADR-120 ola 1, PRD-MOD00 §4.3.5).
 *
 * Es el espejo de `CRM_SUBSCRIBERS_TEMPLATE_KEYS` en
 * `apps/api/src/modules/access-control/access-control.constants.ts` (las plantillas de cada
 * categoría); ADMIN recibe todas las claves asignables. Si la plantilla cambia, este archivo cambia
 * con ella. `crm.subscribers.document.read` no entra: no es de CRM Suscriptores ola 1 y los mocks
 * anteriores tampoco lo traían, así que el documento sigue enmascarado como antes.
 */
const ADMIN = [
  'crm.subscribers.list',
  'crm.subscribers.lookup',
  'crm.subscribers.read',
  'crm.subscribers.read_assigned',
  'crm.subscribers.lifecycle.read',
  'crm.subscribers.lifecycle.note.read',
  'crm.subscribers.dashboard.read',
  'crm.subscribers.documents.read',
  'crm.subscribers.notes.read',
  'crm.subscribers.notes.read_assigned',
  'crm.subscribers.tags.read',
  'crm.subscribers.tax.read',
  'crm.subscribers.create',
  'crm.subscribers.delete',
  'crm.subscribers.tags.manage',
  'crm.subscribers.status.manage',
  'crm.subscribers.annotate',
  'crm.subscribers.tax.manage',
  'crm.subscribers.override',
  'crm.billing_cycles.read',
  'crm.expedientes.retry_conversion',
  'crm.subscribers.contact.read',
  'crm.subscribers.contact.read_assigned',
  'crm.subscribers.contact.list',
  'crm.subscribers.contact.email.list',
  'crm.subscribers.address.read',
  'crm.subscribers.address.read_assigned',
  'crm.subscribers.address.list',
  'crm.subscribers.document.list',
  'crm.subscribers.personal.read',
] as const;

const SUPPORT = [
  'crm.subscribers.list',
  'crm.subscribers.lookup',
  'crm.subscribers.read',
  'crm.subscribers.lifecycle.read',
  'crm.subscribers.lifecycle.note.read',
  'crm.subscribers.documents.read',
  'crm.subscribers.notes.read',
  'crm.subscribers.tags.read',
  'crm.billing_cycles.read',
  'crm.subscribers.status.manage',
  'crm.subscribers.annotate',
  'crm.subscribers.contact.read',
  'crm.subscribers.contact.list',
  'crm.subscribers.address.read',
  'crm.subscribers.address.list',
  'crm.subscribers.document.list',
  'crm.subscribers.personal.read',
] as const;

const SALES = [
  'crm.subscribers.list',
  'crm.subscribers.lookup',
  'crm.subscribers.read',
  'crm.subscribers.lifecycle.read',
  'crm.subscribers.lifecycle.note.read',
  'crm.subscribers.dashboard.read',
  'crm.subscribers.documents.read',
  'crm.subscribers.notes.read',
  'crm.subscribers.tags.read',
  'crm.billing_cycles.read',
  'crm.subscribers.create',
  'crm.subscribers.annotate',
  'crm.subscribers.contact.read',
  'crm.subscribers.address.read',
  'crm.subscribers.personal.read',
] as const;

const ACCOUNTANT = [
  'crm.subscribers.list',
  'crm.subscribers.lookup',
  'crm.subscribers.read',
  'crm.subscribers.lifecycle.read',
  'crm.subscribers.lifecycle.note.read',
  'crm.subscribers.dashboard.read',
  'crm.subscribers.documents.read',
  'crm.subscribers.notes.read',
  'crm.subscribers.tags.read',
  'crm.subscribers.tax.read',
  'crm.subscribers.tax.manage',
  'crm.billing_cycles.read',
  'crm.subscribers.contact.read',
  'crm.subscribers.address.read',
  'crm.subscribers.document.list',
  'crm.subscribers.personal.read',
] as const;

const AUDITOR = [
  'crm.subscribers.read',
  'crm.subscribers.lifecycle.read',
  'crm.subscribers.documents.read',
  'crm.subscribers.notes.read',
  'crm.subscribers.tags.read',
  'crm.billing_cycles.read',
  'crm.subscribers.contact.read',
  'crm.subscribers.address.read',
  'crm.subscribers.personal.read',
] as const;

export const CRM_SUBSCRIBER_KEYS = { ADMIN, SUPPORT, SALES, ACCOUNTANT, AUDITOR } as const;

export type CrmSubscriberRole = keyof typeof CRM_SUBSCRIBER_KEYS;

/** Claves de escritura: las que antes daba `crm.subscribers.manage` más el reintento de conversión. */
const WRITE_KEYS: ReadonlySet<string> = new Set([
  'crm.subscribers.create',
  'crm.subscribers.delete',
  'crm.subscribers.tags.manage',
  'crm.subscribers.status.manage',
  'crm.subscribers.annotate',
  'crm.subscribers.tax.manage',
  'crm.subscribers.override',
  'crm.expedientes.retry_conversion',
]);

/** Claves de lectura de la categoría: lo que antes daba `crm.subscribers.read` sin `manage`. */
export function crmSubscriberReadKeys(role: CrmSubscriberRole): string[] {
  return CRM_SUBSCRIBER_KEYS[role].filter((key) => !WRITE_KEYS.has(key));
}
