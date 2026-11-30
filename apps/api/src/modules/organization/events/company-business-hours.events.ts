/** Cambió si el sábado es hábil en el horario de la empresa; assurance recalcula plazos PQR. */
export const COMPANY_SATURDAY_CHANGED_EVENT =
  'organization.company-business-hours.saturday-changed';

/** Solo identificadores: sin datos de la empresa. */
export interface CompanySaturdayChangedEvent {
  tenantId: string;
  schemaName: string;
}
