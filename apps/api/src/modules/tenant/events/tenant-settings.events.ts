/** La empresa fijó o cambió el IO del CUN; assurance compone los CUN pendientes. */
export const TENANT_PQR_OPERATOR_CODE_SET_EVENT = 'tenant.pqr-operator-code.set';

/** Solo identificadores: sin datos de la empresa. */
export interface TenantPqrOperatorCodeSetEvent {
  tenantId: string;
  schemaName: string;
}
