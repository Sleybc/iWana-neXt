/**
 * Nombres visibles de las acciones y entidades del historial. Fuente única para el portal y la
 * exportación CSV de la empresa. Todo código de entidad que escriba el servidor debe tener nombre
 * aquí: lo exige `apps/api/src/modules/audit/audit-entity-labels.arch.spec.ts`.
 */
import type { AuditAction } from './audit-action.enum';

/** `MFA_SETUP` y `MFA_VERIFIED` no están en el enum, pero hay registros con ellas. */
const AUDIT_ACTION_LABELS: Record<AuditAction | 'MFA_SETUP' | 'MFA_VERIFIED', string> = {
  CREATE: 'Creación',
  UPDATE: 'Actualización',
  DELETE: 'Eliminación',
  LOGIN: 'Inicio de sesión',
  LOGOUT: 'Cierre de sesión',
  LOGIN_FAILED: 'Intento de acceso fallido',
  ACCOUNT_LOCKED: 'Cuenta bloqueada',
  PASSWORD_CHANGED: 'Cambio de contraseña',
  PASSWORD_RESET_REQUESTED: 'Solicitud de restablecimiento',
  PASSWORD_RESET_COMPLETED: 'Contraseña restablecida',
  MFA_ENABLED: 'Verificación en dos pasos activada',
  MFA_DISABLED: 'Verificación en dos pasos desactivada',
  MFA_SETUP_INITIATED: 'Inicio de verificación en dos pasos',
  MFA_SETUP: 'Configuración de verificación en dos pasos',
  MFA_VERIFIED: 'Verificación en dos pasos confirmada',
  TENANT_PROVISIONED: 'Empresa aprovisionada',
  TENANT_SUSPENDED: 'Empresa suspendida',
  TENANT_ACTIVATED: 'Empresa activada',
  REFRESH: 'Renovación de sesión',
  EMAIL_VERIFIED: 'Correo verificado',
  RECORD_ACCESS: 'Consulta de ficha',
  LIST_ACCESS: 'Consulta de listado',
};

/** En minúscula: cada superficie decide la mayúscula inicial. */
const AUDIT_ENTITY_TYPE_LABELS: Record<string, string> = {
  // Usuarios, acceso y empresa
  User: 'usuario',
  user: 'usuario',
  Users: 'usuario',
  UsersBulk: 'carga masiva de usuarios',
  UserProfile: 'perfil de usuario',
  UserExport: 'exportación de usuarios',
  UserBulkImportCredentials: 'credenciales de carga masiva',
  UserLoginEmail: 'correo de ingreso',
  UserLoginEmailAdmin: 'correo de ingreso',
  UserPasswordReset: 'restablecimiento de contraseña',
  Auth: 'acceso',
  Session: 'sesión',
  AccessControl: 'perfil de acceso',
  AccessProfile: 'perfil de acceso',
  access_profile: 'perfil de acceso',
  access_profile_permissions: 'permisos del perfil de acceso',
  user_access_profiles: 'perfiles de acceso del usuario',
  Role: 'categoría base',
  PlatformUser: 'usuario de plataforma',
  PlatformUsers: 'usuario de plataforma',
  Tenant: 'empresa',
  tenant: 'empresa',
  TenantProfile: 'datos de la empresa',
  TenantBranding: 'marca de la empresa',
  TenantPrincipalAdmin: 'administrador principal',
  TenantAdminRecovery: 'recuperación del administrador',
  TenantUsage: 'consumo de la empresa',
  TenantUsageVisibility: 'visibilidad del consumo',
  TenantSettings: 'configuración de la empresa',
  tenant_settings: 'configuración de la empresa',
  Settings: 'configuración',
  PlatformBrandingSettings: 'imagen de la plataforma',
  AuditLog: 'historial',
  Audit: 'historial',
  AuditExport: 'exportación del historial',
  Media: 'archivo',
  Search: 'búsqueda',
  PlatformGlobalSearch: 'búsqueda general',
  PortalGlobalSearch: 'búsqueda general',
  PortalSearch: 'búsqueda general',

  // Organización
  Organization: 'organización',
  organization_site: 'sede',
  organization_site_assignments: 'asignaciones de la sede',
  organization_site_responsibilities: 'responsabilidades de la sede',
  organization_site_business_hours: 'horario de la sede',
  organization_company_business_hours: 'horario de la empresa',
  organization_business_hours_exception: 'excepción de horario',
  Responsibilities: 'responsabilidad',

  // Clientes y ventas
  Subscriber: 'suscriptor',
  subscriber: 'suscriptor',
  SUBSCRIBER: 'suscriptor',
  Subscribers: 'suscriptor',
  SubscriberList: 'listado de suscriptores',
  SubscriberLookup: 'búsqueda de suscriptores',
  SubscriberNote: 'nota del suscriptor',
  SubscriberNotes: 'nota del suscriptor',
  SubscriberTag: 'etiqueta de suscriptor',
  SubscriberTagCatalog: 'etiqueta de suscriptor',
  SubscriberTagAssignment: 'asignación de etiqueta',
  SubscriberTax: 'perfil tributario del suscriptor',
  SubscriberTaxProfile: 'perfil tributario del suscriptor',
  SubscriberDocument: 'documento del suscriptor',
  SubscriberAccessAlert: 'alerta de consulta de suscriptores',
  SubscriberAccessAlertThresholds: 'límites de alertas de consulta',
  Contact: 'contacto',
  Contacts: 'contacto',
  ContactAttempt: 'intento de contacto',
  ConsentRecord: 'autorización de datos',
  Party: 'persona o empresa',
  Parties: 'persona o empresa',
  PotentialLead: 'interesado',
  Potentials: 'interesado',
  ProspectCase: 'solicitud de interesado',
  Prospects: 'interesado',
  Opportunity: 'oportunidad',
  Opportunities: 'oportunidad',
  Expediente: 'oportunidad',
  expediente: 'oportunidad',
  Expedientes: 'oportunidad',
  ExpedienteRecord: 'oportunidad',
  expedienterecord: 'oportunidad',
  ExpedienteList: 'listado de oportunidades',
  ExpedienteBootstrap: 'ficha de oportunidad',
  Reviews: 'revisión',
  CoverageCheck: 'verificación de cobertura',
  CoverageZone: 'zona de cobertura',
  CustomerActivation: 'activación de cliente',
  Quote: 'cotización',
  Quotes: 'cotización',

  // Contratos
  Contract: 'contrato',
  CONTRACT: 'contrato',
  Contracts: 'contrato',
  ContractList: 'listado de contratos',
  ContractDocuments: 'documento de contrato',
  ContractDocumentGeneration: 'documento de contrato',
  ContractSignature: 'firma de contrato',
  ContractPermanence: 'permanencia del contrato',
  ContractPlanChange: 'cambio de plan',
  ContractSegmentSync: 'segmento del contrato',
  ContractServicePoint: 'punto de servicio',
  ContractStratumEvidence: 'soporte de estrato',
  STRATUM_EVIDENCE_ACCESS: 'consulta del soporte de estrato',
  operator_contract_profile: 'datos del operador en contratos',
  OperatorContractProfile: 'datos del operador en contratos',

  // Comercial y catálogo
  CommercialPlan: 'plan comercial',
  Plan: 'plan comercial',
  plan: 'plan comercial',
  Catalog: 'catálogo comercial',
  CommercialNode: 'elemento del catálogo',
  PlanCatalogItem: 'elemento del plan',
  PlanPermanenceOffer: 'permanencia del plan',
  Bundle: 'paquete',
  Promotion: 'promoción',
  Compatibility: 'compatibilidad comercial',
  Attributions: 'atribución comercial',
  CommercialTaxAlias: 'equivalencia de impuesto',
  TaxRules: 'regla tributaria',
  Taxation: 'impuestos',

  // Facturación
  BillingDocument: 'documento de cobro',
  BillingDocuments: 'documento de cobro',
  BillingPayment: 'pago',
  BillingPayments: 'pago',
  BillingPaymentAllocation: 'aplicación de pago',
  BillingPolicy: 'política de facturación',
  BillingContractPolicy: 'política de facturación del contrato',
  BillingFirstCharge: 'primer cobro',
  BillingInstallationBreakdown: 'detalle del cobro de instalación',
  BillingCourtesy: 'cortesía',
  BillingCourtesies: 'cortesía',
  BillingEmail: 'correo de facturación',
  BillingEmails: 'correo de facturación',
  BillingEmailLog: 'envío de correo de facturación',
  BillingSubscriberStatement: 'estado de cuenta',
  BillingCycleCutoffAgenda: 'agenda de cortes',

  // Operación
  AssuranceTicket: 'caso de mesa de ayuda',
  Assurance: 'caso de mesa de ayuda',
  Ticket: 'caso de mesa de ayuda',
  SupportTicket: 'caso de mesa de ayuda',
  TicketComment: 'comentario del caso',
  TicketCommentAttachment: 'adjunto del caso',
  TicketSlaPolicy: 'regla de tiempos de atención',
  WorkOrder: 'orden de trabajo',
  ExecutionOrders: 'orden de trabajo',
  ExecutionOrderTemplates: 'plantilla de orden de trabajo',
  OperationalTask: 'tarea',
  Visit: 'visita',
  VisitRequest: 'solicitud de visita',
  ScheduleEvent: 'evento de agenda',
  Wfm: 'agenda de campo',

  // Inventario y compras
  InventoryItem: 'producto operativo',
  inventory_item: 'producto operativo',
  Inventory: 'inventario',
  Purchasing: 'compra',

  // Red
  NetworkCatalog: 'catálogo de red',
  NetworkRouter: 'router',
  NetworkRouterInterface: 'interfaz de router',
  NetworkRouterInterfaceIpv4Address: 'dirección de interfaz',
  Ipv4Network: 'segmento de red',
  NetworkPlanProfile: 'perfil de red del plan',
  NetworkSettings: 'configuración de red',
  NetworkProvisioning: 'activación del servicio',
  ServiceProvisioning: 'activación del servicio',

  // Privacidad
  HabeasData: 'solicitud de datos personales',
  DataAuthorization: 'autorización de datos',
  DataSubjectRequest: 'solicitud sobre datos personales',
  LegalText: 'texto legal',
  Purposes: 'finalidad de datos',
  PrivacyPurposeSetting: 'finalidad de datos',
  PrivacyIncident: 'incidente de datos personales',
  PrivacyInventory: 'inventario de datos personales',
  PrivacyEvidence: 'prueba de autorización',
  RetentionPolicy: 'plazo de conservación',
  RetentionExpiryRun: 'revisión de plazos de conservación',

  // Traslado de datos
  MigrationBatch: 'importación de datos',
  MigrationMapping: 'equivalencia de la importación de datos',
  MigrationSourceConnection: 'conexión con el sistema de origen',
  MigrationUispUsers: 'traslado de usuarios',
};

/** Acción legible; un código desconocido no sale crudo. */
export function auditActionLabel(action: string): string {
  const normalized = action.trim().toUpperCase() as keyof typeof AUDIT_ACTION_LABELS;
  return AUDIT_ACTION_LABELS[normalized] ?? 'Cambio registrado';
}

/** Entidad legible. Vacío si no hay nombre. */
export function auditEntityTypeLabel(entityType: string): string {
  const normalized = entityType.trim();
  return (
    AUDIT_ENTITY_TYPE_LABELS[normalized] ?? AUDIT_ENTITY_TYPE_LABELS[normalized.toLowerCase()] ?? ''
  );
}
