/** Valor de un campo del historial en español, con los mapas de etiquetas que ya existen. */
import { ADDITIONAL_PRODUCT_CATEGORY_LABELS } from '@iwana/shared';
import { PLATFORM_UI_COPY } from '@/lib/platform-ui-copy';
import { COMPANY_TYPE_OPTIONS, LANGUAGE_OPTIONS } from '@/lib/tenant-form-options';
import { isTenantStatus, labelForTenantStatus } from '@/lib/tenant-status-label';
import {
  findWebUserRoleLabel,
  findWebUserStatusLabel,
  WEB_DOCUMENT_TYPE_OPTIONS,
} from '@/lib/user-labels';

export interface AuditValueContext {
  field: string;
  entityType: string;
  /** En Lectura un código sin etiqueta no sale; en Detalle sí. */
  mode: 'reading' | 'detail';
}

/** Texto que escribe una persona: en mayúsculas sigue siendo texto, no un código. */
const FREE_TEXT_FIELDS = new Set(
  (
    'name legalName companyName displayName fullName businessName firstName lastName jobTitle ' +
    'documentNumber nit nitDv address city department postalCode coordinates description code ' +
    'purpose economicSector technology pqrOperatorCode productName surfaceName metadataTitle ' +
    'metadataDescription brandingProductName brandingSurfaceName brandingMetadataTitle ' +
    'brandingMetadataDescription slug schemaName'
  ).split(' '),
);

const CODE = /^[A-Z][A-Z0-9]*(_[A-Z0-9]+)*$/;

const optionLabel = (options: ReadonlyArray<{ value: string; label: string }>, value: string) =>
  options.find((option) => option.value === value)?.label;

const isoName = (type: 'currency' | 'region', value: string) => {
  try {
    const name = new Intl.DisplayNames(['es-CO'], { type, fallback: 'none' }).of(value);
    return name ? name.charAt(0).toUpperCase() + name.slice(1) : undefined;
  } catch {
    return undefined;
  }
};

function findLabel(value: string, { field, entityType }: AuditValueContext): string | undefined {
  switch (field) {
    case 'status': {
      const tenant = isTenantStatus(value)
        ? labelForTenantStatus(value, { form: 'singular' })
        : undefined;
      const user = findWebUserStatusLabel(value);
      return /^tenants?$/i.test(entityType) ? (tenant ?? user) : (user ?? tenant);
    }
    case 'role':
    case 'baseRoleConstraint':
    case 'grantedRoles':
      return findWebUserRoleLabel(value);
    case 'companyType':
      return optionLabel(COMPANY_TYPE_OPTIONS, value);
    case 'documentType':
      return optionLabel(WEB_DOCUMENT_TYPE_OPTIONS, value);
    case 'language':
      return optionLabel(LANGUAGE_OPTIONS, value);
    case 'currency':
      return isoName('currency', value);
    case 'country':
    case 'countryCode':
      return isoName('region', value);
    case 'category':
      return (ADDITIONAL_PRODUCT_CATEGORY_LABELS as Record<string, string>)[value];
    default:
      return undefined;
  }
}

/** Resumen en Lectura de una lista u objeto: cuántos hay, nunca su contenido. */
export function auditCompositeLabel(value: object, field: string): string {
  const copy = PLATFORM_UI_COPY.audit;
  if (!Array.isArray(value)) return copy.severalData;
  if (/permission/i.test(field)) return copy.countedValue(value.length, 'permiso', 'permisos');
  if (/accessProfile/i.test(field)) return copy.countedValue(value.length, 'perfil', 'perfiles');
  return copy.countedValue(value.length, 'elemento', 'elementos');
}

export function auditValueLabel(value: string, context: AuditValueContext): string {
  const label = findLabel(value, context);
  if (label) return label;
  if (context.mode === 'reading' && !FREE_TEXT_FIELDS.has(context.field) && CODE.test(value)) {
    return PLATFORM_UI_COPY.audit.unnamedValue;
  }
  return value;
}
