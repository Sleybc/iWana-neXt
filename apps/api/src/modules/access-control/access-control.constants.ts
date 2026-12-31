import {
  AccessPermissionAvailability,
  AccessPermissionCatalogVersion,
  AccessPermissionKey,
  UserRole,
} from '@iwana/shared';

interface PermissionSeedDefinition {
  permissionKey: AccessPermissionKey;
  moduleKey: string;
  action: string;
  description: string;
  catalogVersion: AccessPermissionCatalogVersion;
  availability: AccessPermissionAvailability;
}

interface SystemRoleTemplateDefinition {
  name: string;
  description: string;
  baseRoleConstraint: UserRole;
  permissionKeys: AccessPermissionKey[];
  /** Finalidad sembrada de la plantilla (RF-ACC-29); la misma que siembra la migración tenant 225. */
  purpose?: string;
}

const version = AccessPermissionCatalogVersion.MOD00_ACCESS_V1;
const versionV2 = AccessPermissionCatalogVersion.MOD00_ACCESS_V2;
const networkVersion = AccessPermissionCatalogVersion.MOD13_NETWORK_V1;

/**
 * Claves congeladas v1.1 de CRM Suscriptores (ADR-120 ola 1, PRD-MOD00 §4.3.5). Riesgo residual
 * (SR-14): lo que muestran OT, tickets, contratos y expedientes del suscriptor todavía no se rige
 * por estos grupos; se corta en las olas 4 y 5.
 */
const CRM_SUBSCRIBERS_KEYS: ReadonlyArray<readonly [AccessPermissionKey, string, string]> = [
  [
    AccessPermissionKey.CRM_SUBSCRIBERS_LIST,
    'list',
    'Ver el listado de suscriptores y buscar por nombre, con municipio y alias del servicio y, en la búsqueda global, los últimos 4 dígitos del documento. Aún no limita lo que muestran órdenes de trabajo, tickets, contratos y oportunidades.',
  ],
  [
    AccessPermissionKey.CRM_SUBSCRIBERS_LOOKUP,
    'lookup',
    'Buscar suscriptores por documento, teléfono o correo',
  ],
  [
    AccessPermissionKey.CRM_SUBSCRIBERS_READ,
    'read',
    'Ver la ficha de cualquier suscriptor. Aún no limita lo que muestran órdenes de trabajo, tickets, contratos y oportunidades.',
  ],
  [
    AccessPermissionKey.CRM_SUBSCRIBERS_READ_ASSIGNED,
    'read_assigned',
    'Ver la ficha de los suscriptores con trabajo asignado. Aún no limita lo que muestran órdenes de trabajo, tickets, contratos y oportunidades.',
  ],
  [
    AccessPermissionKey.CRM_SUBSCRIBERS_LIFECYCLE_READ,
    'lifecycle.read',
    'Ver el historial de estados del suscriptor',
  ],
  [
    AccessPermissionKey.CRM_SUBSCRIBERS_LIFECYCLE_NOTE_READ,
    'lifecycle.note.read',
    'Ver la nota de cancelación en el historial',
  ],
  [
    AccessPermissionKey.CRM_SUBSCRIBERS_DASHBOARD_READ,
    'dashboard.read',
    'Ver el resumen de suscriptores',
  ],
  [
    AccessPermissionKey.CRM_SUBSCRIBERS_DOCUMENTS_READ,
    'documents.read',
    'Ver y descargar los documentos y contratos firmados del suscriptor',
  ],
  [
    AccessPermissionKey.CRM_SUBSCRIBERS_NOTES_READ,
    'notes.read',
    'Ver las notas de cualquier suscriptor',
  ],
  [
    AccessPermissionKey.CRM_SUBSCRIBERS_NOTES_READ_ASSIGNED,
    'notes.read_assigned',
    'Ver las notas de los suscriptores con trabajo asignado',
  ],
  [
    AccessPermissionKey.CRM_SUBSCRIBERS_TAGS_READ,
    'tags.read',
    'Ver el catálogo de etiquetas de suscriptor',
  ],
  [
    AccessPermissionKey.CRM_SUBSCRIBERS_TAX_READ,
    'tax.read',
    'Ver el perfil tributario del suscriptor',
  ],
  [AccessPermissionKey.CRM_SUBSCRIBERS_CREATE, 'create', 'Crear y editar suscriptores'],
  [AccessPermissionKey.CRM_SUBSCRIBERS_DELETE, 'delete', 'Eliminar suscriptores'],
  [
    AccessPermissionKey.CRM_SUBSCRIBERS_TAGS_MANAGE,
    'tags.manage',
    'Administrar el catálogo de etiquetas de suscriptor',
  ],
  [
    AccessPermissionKey.CRM_SUBSCRIBERS_STATUS_MANAGE,
    'status.manage',
    'Cambiar el estado del suscriptor y de sus servicios',
  ],
  [
    AccessPermissionKey.CRM_SUBSCRIBERS_ANNOTATE,
    'annotate',
    'Agregar notas y etiquetas a los suscriptores',
  ],
  [
    AccessPermissionKey.CRM_SUBSCRIBERS_TAX_MANAGE,
    'tax.manage',
    'Registrar el perfil tributario del suscriptor',
  ],
  [
    AccessPermissionKey.CRM_SUBSCRIBERS_OVERRIDE,
    'override',
    'Crear suscriptores fuera del flujo automático',
  ],
  [
    AccessPermissionKey.CRM_BILLING_CYCLES_READ,
    'billing_cycles.read',
    'Ver los ciclos de facturación y la agenda de cortes',
  ],
  [
    AccessPermissionKey.CRM_EXPEDIENTES_RETRY_CONVERSION,
    'retry_conversion',
    'Reintentar la conversión de una oportunidad en suscriptor',
  ],
  [
    AccessPermissionKey.CRM_SUBSCRIBERS_CONTACT_READ,
    'contact.read',
    'Ver el contacto en la ficha de cualquier suscriptor. Aún no limita lo que muestran órdenes de trabajo, tickets, contratos y oportunidades.',
  ],
  [
    AccessPermissionKey.CRM_SUBSCRIBERS_CONTACT_READ_ASSIGNED,
    'contact.read_assigned',
    'Ver el contacto en la ficha de los suscriptores con trabajo asignado. Aún no limita lo que muestran órdenes de trabajo, tickets, contratos y oportunidades.',
  ],
  [
    AccessPermissionKey.CRM_SUBSCRIBERS_CONTACT_LIST,
    'contact.list',
    'Ver los teléfonos en el listado de suscriptores. Aún no limita lo que muestran órdenes de trabajo, tickets, contratos y oportunidades.',
  ],
  [
    AccessPermissionKey.CRM_SUBSCRIBERS_CONTACT_EMAIL_LIST,
    'contact.email.list',
    'Ver el correo en el listado de suscriptores. Aún no limita lo que muestran órdenes de trabajo, tickets, contratos y oportunidades.',
  ],
  [
    AccessPermissionKey.CRM_SUBSCRIBERS_ADDRESS_READ,
    'address.read',
    'Ver la dirección en la ficha de cualquier suscriptor. Aún no limita lo que muestran órdenes de trabajo, tickets, contratos y oportunidades.',
  ],
  [
    AccessPermissionKey.CRM_SUBSCRIBERS_ADDRESS_READ_ASSIGNED,
    'address.read_assigned',
    'Ver la dirección en la ficha de los suscriptores con trabajo asignado. Aún no limita lo que muestran órdenes de trabajo, tickets, contratos y oportunidades.',
  ],
  [
    AccessPermissionKey.CRM_SUBSCRIBERS_ADDRESS_LIST,
    'address.list',
    'Ver la dirección en el listado de suscriptores. Aún no limita lo que muestran órdenes de trabajo, tickets, contratos y oportunidades.',
  ],
  [
    AccessPermissionKey.CRM_SUBSCRIBERS_DOCUMENT_LIST,
    'document.list',
    'Ver el documento enmascarado en el listado de suscriptores. Aún no limita lo que muestran órdenes de trabajo, tickets, contratos y oportunidades.',
  ],
  [
    AccessPermissionKey.CRM_SUBSCRIBERS_PERSONAL_READ,
    'personal.read',
    'Ver los datos complementarios del suscriptor. Aún no limita lo que muestran órdenes de trabajo, tickets, contratos y oportunidades.',
  ],
];

const CRM_SUBSCRIBERS_CATALOG: PermissionSeedDefinition[] = CRM_SUBSCRIBERS_KEYS.map(
  ([permissionKey, action, description]) => ({
    permissionKey,
    moduleKey: 'crm',
    action,
    description,
    catalogVersion: versionV2,
    availability: AccessPermissionAvailability.ASSIGNABLE,
  }),
);

/**
 * Claves de CRM de la ola 5 de ADR-120 (oportunidades, contratos y cotizaciones): clave, acción y
 * descripción. `read` y `manage` cambian de significado (la 233 los traduce y conserva el nombre).
 * La migración tenant 233 siembra los mismos textos.
 */
const CRM_OLA5_KEYS: ReadonlyArray<readonly [AccessPermissionKey, string, string]> = [
  [
    AccessPermissionKey.CRM_EXPEDIENTES_READ,
    'read',
    'Ver la ficha de la oportunidad, su actividad y el resumen del pipeline',
  ],
  [
    AccessPermissionKey.CRM_EXPEDIENTES_MANAGE,
    'manage',
    'Crear y editar oportunidades, sus secciones, intentos de contacto y soportes documentales',
  ],
  [
    AccessPermissionKey.CRM_EXPEDIENTES_LIST,
    'list',
    'Ver el listado de oportunidades y buscarlas desde la búsqueda global',
  ],
  [
    AccessPermissionKey.CRM_EXPEDIENTES_TRANSITION,
    'transition',
    'Cambiar el estado de una oportunidad y reactivarla',
  ],
  // Fuera de la ola 5: la siembra la migración tenant 242 (ADR-027, enmienda del 2026-12-21).
  [
    AccessPermissionKey.CRM_EXPEDIENTES_CLOSE_EXCEPTION,
    'close_exception',
    'Cerrar oportunidades como cliente activo',
  ],
  [
    AccessPermissionKey.CRM_EXPEDIENTES_CONSENTS_MANAGE,
    'consents.manage',
    'Registrar las autorizaciones de tratamiento de datos de una oportunidad',
  ],
  [
    AccessPermissionKey.CRM_EXPEDIENTES_CONSENTS_REVOKE,
    'consents.revoke',
    'Revocar las autorizaciones de tratamiento de datos de una oportunidad',
  ],
  [
    AccessPermissionKey.CRM_EXPEDIENTES_SUPPORTS_READ,
    'supports.read',
    'Ver y descargar los soportes documentales de una oportunidad, que incluyen copias del documento de identidad',
  ],
  [
    AccessPermissionKey.CRM_EXPEDIENTES_COVERAGE_READ,
    'coverage.read',
    'Ver las verificaciones de cobertura de una oportunidad',
  ],
  [
    AccessPermissionKey.CRM_EXPEDIENTES_COVERAGE_CHECK,
    'coverage.check',
    'Registrar una verificación de cobertura en una oportunidad',
  ],
  [
    AccessPermissionKey.CRM_EXPEDIENTES_RESPONSIBILITY_READ,
    'responsibility.read',
    'Ver el responsable de una oportunidad y su historial de reasignaciones',
  ],
  [
    AccessPermissionKey.CRM_EXPEDIENTES_RESPONSIBILITY_MANAGE,
    'responsibility.manage',
    'Reasignar el responsable de una oportunidad',
  ],
  [
    AccessPermissionKey.CRM_EXPEDIENTES_ATTRIBUTION_READ,
    'attribution.read',
    'Ver el originador comercial de una oportunidad y su historial',
  ],
  [
    AccessPermissionKey.CRM_EXPEDIENTES_ATTRIBUTION_MANAGE,
    'attribution.manage',
    'Crear, reatribuir y revocar el originador comercial de una oportunidad',
  ],
  [
    AccessPermissionKey.CRM_CONTRACTS_READ,
    'read',
    'Ver el listado y la ficha de los contratos, la evidencia de estrato y la permanencia',
  ],
  [
    AccessPermissionKey.CRM_CONTRACTS_MANAGE,
    'manage',
    'Crear, editar y activar contratos, cambiar de plan y registrar la permanencia',
  ],
  [
    AccessPermissionKey.CRM_CONTRACTS_OVERRIDE,
    'override',
    'Activar un contrato de forma manual y archivar contratos',
  ],
  [
    AccessPermissionKey.CRM_CONTRACTS_SIGN,
    'sign',
    'Generar el documento del contrato y firmarlo en la visita de instalación',
  ],
  [AccessPermissionKey.CRM_QUOTES_READ, 'read', 'Ver el listado y el detalle de las cotizaciones'],
  [AccessPermissionKey.CRM_QUOTES_MANAGE, 'manage', 'Crear y editar cotizaciones'],
  [AccessPermissionKey.CRM_QUOTES_ACCEPT, 'accept', 'Aceptar una cotización'],
];

const CRM_OLA5_CATALOG: PermissionSeedDefinition[] = CRM_OLA5_KEYS.map(
  ([permissionKey, action, description]) => ({
    permissionKey,
    moduleKey: 'crm',
    action,
    description,
    catalogVersion: versionV2,
    availability: AccessPermissionAvailability.ASSIGNABLE,
  }),
);

/**
 * Claves de comercial e impuestos de la ola 6 de ADR-120: clave, módulo, acción y descripción. Una
 * por techo de hoy. `commercial.catalog.manage` cambia de significado (estructura del catálogo; la
 * 234 la traduce y conserva el nombre) y `commercial.catalog.read` cambia solo su descripción
 * (SR6-03). Ninguna expone datos personales. La migración tenant 234 siembra los mismos textos.
 */
const COMMERCIAL_OLA6_KEYS: ReadonlyArray<
  readonly [AccessPermissionKey, moduleKey: string, action: string, description: string]
> = [
  [
    AccessPermissionKey.COMMERCIAL_CATALOG_READ,
    'commercial',
    'read',
    'Ver el catálogo comercial: planes, productos y servicios con su precio vigente, y el resumen comercial, que incluye nombres de promociones y combos y conteos tributarios',
  ],
  [
    AccessPermissionKey.COMMERCIAL_CATALOG_MANAGE,
    'commercial',
    'manage',
    'Gestionar la estructura del catálogo comercial: planes, productos, servicios, combos y reglas de compatibilidad',
  ],
  [
    AccessPermissionKey.COMMERCIAL_OFFERS_READ,
    'commercial',
    'offers.read',
    'Ver los combos y las promociones del catálogo comercial',
  ],
  [
    AccessPermissionKey.COMMERCIAL_PRICES_READ,
    'commercial',
    'prices.read',
    'Ver el historial de precios de los planes y el precio de los combos; el precio vigente se ve con «Ver el catálogo comercial»',
  ],
  [
    AccessPermissionKey.COMMERCIAL_COMPATIBILITY_READ,
    'commercial',
    'compatibility.read',
    'Ver las reglas de compatibilidad del catálogo y validar una combinación de planes y adicionales',
  ],
  [
    AccessPermissionKey.COMMERCIAL_PRICING_MANAGE,
    'commercial',
    'pricing.manage',
    'Registrar los precios de los planes y gestionar las promociones',
  ],
  [
    AccessPermissionKey.TAXATION_READ,
    'taxation',
    'read',
    'Ver el catálogo de impuestos, las reglas tributarias y sus aplicaciones',
  ],
  [
    AccessPermissionKey.TAXATION_MANAGE,
    'taxation',
    'manage',
    'Gestionar impuestos: crear y editar definiciones, reglas tributarias y sus aplicaciones; cambia los impuestos que se aplican al facturar',
  ],
  [
    AccessPermissionKey.TAXATION_DEFINITIONS_DELETE,
    'taxation',
    'definitions.delete',
    'Eliminar una definición de impuesto; desactivarla al editarla sigue con «Gestionar impuestos»',
  ],
  [
    AccessPermissionKey.TAXATION_SIMULATE,
    'taxation',
    'simulate',
    'Simular los impuestos de una venta con las reglas tributarias vigentes',
  ],
];

const COMMERCIAL_OLA6_CATALOG: PermissionSeedDefinition[] = COMMERCIAL_OLA6_KEYS.map(
  ([permissionKey, moduleKey, action, description]) => ({
    permissionKey,
    moduleKey,
    action,
    description,
    catalogVersion: versionV2,
    availability: AccessPermissionAvailability.ASSIGNABLE,
  }),
);

/**
 * Claves de gobierno y transversales de la ola 7 de ADR-120: clave, módulo, acción, descripción y
 * disponibilidad. Una por techo de hoy. `users.read` ya existía y solo cambia su descripción; las
 * finalidades de las que exponen datos personales están en `PERSONAL_DATA_PERMISSION_PURPOSES`.
 * `tenant.settings.manage` es `ADMIN_ONLY` (D-5). La migración tenant 235 siembra los mismos textos.
 */
const GOVERNANCE_OLA7_KEYS: ReadonlyArray<
  readonly [
    AccessPermissionKey,
    moduleKey: string,
    action: string,
    description: string,
    availability: AccessPermissionAvailability,
  ]
> = [
  [
    AccessPermissionKey.USERS_EXPORT,
    'users',
    'export',
    'Exportar el listado de usuarios internos a un archivo',
    AccessPermissionAvailability.ASSIGNABLE,
  ],
  [
    AccessPermissionKey.USERS_SECURITY_READ,
    'users',
    'security.read',
    'Ver los datos de seguridad de las cuentas: categoría, MFA, verificación de correo, último ingreso y administrador principal',
    AccessPermissionAvailability.ASSIGNABLE,
  ],
  [
    AccessPermissionKey.USERS_DATA_MANAGE,
    'users',
    'data.manage',
    'Editar los datos de contacto del personal interno: nombre, apellido, teléfono, cargo, documento y avatar',
    AccessPermissionAvailability.ASSIGNABLE,
  ],
  [
    AccessPermissionKey.SETTINGS_PRIORITY_READ,
    'settings',
    'priority.read',
    'Ver la prioridad de configuración que el centro de configuración sugiere a la empresa',
    AccessPermissionAvailability.ASSIGNABLE,
  ],
  [
    AccessPermissionKey.AUDIT_LOGS_READ,
    'audit',
    'logs.read',
    'Ver el historial de auditoría de la empresa: quién hizo qué y cuándo',
    AccessPermissionAvailability.ASSIGNABLE,
  ],
  [
    AccessPermissionKey.AUDIT_LOGS_EXPORT,
    'audit',
    'logs.export',
    'Exportar el historial de auditoría de la empresa a un archivo',
    AccessPermissionAvailability.ASSIGNABLE,
  ],
  [
    AccessPermissionKey.TENANT_READ,
    'tenant',
    'read',
    'Ver la ficha de la empresa, sus ajustes, planes, productos adicionales y cobertura',
    AccessPermissionAvailability.ASSIGNABLE,
  ],
  [
    AccessPermissionKey.TENANT_SUMMARY_READ,
    'tenant',
    'summary.read',
    'Ver el resumen de uso y estado de la empresa',
    AccessPermissionAvailability.ASSIGNABLE,
  ],
  [
    AccessPermissionKey.TENANT_PROFILE_MANAGE,
    'tenant',
    'profile.manage',
    'Editar la identidad legal de la empresa',
    AccessPermissionAvailability.ASSIGNABLE,
  ],
  [
    AccessPermissionKey.TENANT_SETTINGS_MANAGE,
    'tenant',
    'settings.manage',
    'Cambiar los ajustes generales de la empresa, incluida la exigencia de MFA a todos los usuarios',
    AccessPermissionAvailability.ADMIN_ONLY,
  ],
  [
    AccessPermissionKey.TENANT_BRANDING_MANAGE,
    'tenant',
    'branding.manage',
    'Editar la marca de la empresa y subir o borrar sus archivos de uso genérico',
    AccessPermissionAvailability.ASSIGNABLE,
  ],
  [
    AccessPermissionKey.TENANT_CATALOG_MANAGE,
    'tenant',
    'catalog.manage',
    'Crear, editar y eliminar los planes y productos adicionales de la empresa',
    AccessPermissionAvailability.ASSIGNABLE,
  ],
  [
    AccessPermissionKey.TENANT_COVERAGE_MANAGE,
    'tenant',
    'coverage.manage',
    'Crear, editar y eliminar los nodos y zonas de cobertura de la empresa',
    AccessPermissionAvailability.ASSIGNABLE,
  ],
  [
    AccessPermissionKey.MEDIA_GENERIC_READ,
    'media',
    'generic.read',
    'Obtener el enlace de descarga de los archivos de uso genérico, como el logo y las imágenes de marca',
    AccessPermissionAvailability.ASSIGNABLE,
  ],
  [
    AccessPermissionKey.PARTIES_READ,
    'parties',
    'read',
    'Ver los terceros de la empresa y sus contactos',
    AccessPermissionAvailability.ASSIGNABLE,
  ],
  [
    AccessPermissionKey.PARTIES_MANAGE,
    'parties',
    'manage',
    'Crear, editar y dar de baja terceros, sus contactos y sus roles',
    AccessPermissionAvailability.ASSIGNABLE,
  ],
];

const GOVERNANCE_OLA7_CATALOG: PermissionSeedDefinition[] = GOVERNANCE_OLA7_KEYS.map(
  ([permissionKey, moduleKey, action, description, availability]) => ({
    permissionKey,
    moduleKey,
    action,
    description,
    catalogVersion: versionV2,
    availability,
  }),
);

/**
 * Claves de WFM y de la búsqueda global de la ola 8 de ADR-120: clave, módulo, acción y descripción,
 * todas `ASSIGNABLE`. Una por techo de hoy, con lectura y escritura separadas; las finalidades están en
 * `PERSONAL_DATA_PERMISSION_PURPOSES`. Las respuestas de WFM incrustan dirección, ubicación y nombre
 * del cliente sin los grupos `crm.subscribers.*` (SR8-11): la descripción lo dice.
 */
const WFM_OLA8_KEYS: ReadonlyArray<
  readonly [AccessPermissionKey, moduleKey: string, action: string, description: string]
> = [
  [
    AccessPermissionKey.WFM_DISPATCH_READ,
    'wfm',
    'dispatch.read',
    'Ver la agenda y las solicitudes de visita de todo el personal y de todos los orígenes, con dirección, ubicación y nombre del cliente, y la disponibilidad y ausencias del personal',
  ],
  [
    AccessPermissionKey.WFM_DISPATCH_MANAGE,
    'wfm',
    'dispatch.manage',
    'Reagendar, editar, retirar y eliminar visitas, revisar sus causas, registrar la disponibilidad del personal y cambiar el estado de visitas y órdenes de otros; trae la dirección del cliente',
  ],
  [
    AccessPermissionKey.WFM_VISIT_REQUESTS_READ,
    'wfm',
    'visit_requests.read',
    'Ver una solicitud de visita con la dirección, la ubicación y el nombre del cliente',
  ],
  [
    AccessPermissionKey.WFM_VISIT_REQUESTS_MANAGE,
    'wfm',
    'visit_requests.manage',
    'Completar, recomendar, agendar, cancelar y rechazar solicitudes de visita y crear visitas en la agenda; las respuestas traen la dirección y la ubicación del cliente',
  ],
  [
    AccessPermissionKey.WFM_PLANNING_READ,
    'wfm',
    'planning.read',
    'Ver los responsables operativos elegibles, con su nombre, correo y cargo, y la ventana operativa para planear la agenda',
  ],
  [
    AccessPermissionKey.WFM_EVENTUALITIES_MANAGE,
    'wfm',
    'eventualities.manage',
    'Registrar, cambiar de estado y eliminar las eventualidades operativas del personal, con su motivo',
  ],
  [
    AccessPermissionKey.PORTAL_SEARCH_USE,
    'search',
    'use',
    'Usar la búsqueda global del portal; cada grupo de resultados exige además el permiso de su listado',
  ],
];

const WFM_OLA8_CATALOG: PermissionSeedDefinition[] = WFM_OLA8_KEYS.map(
  ([permissionKey, moduleKey, action, description]) => ({
    permissionKey,
    moduleKey,
    action,
    description,
    catalogVersion: versionV2,
    availability: AccessPermissionAvailability.ASSIGNABLE,
  }),
);

export const MOD00_ACCESS_V1_CATALOG: PermissionSeedDefinition[] = [
  {
    permissionKey: AccessPermissionKey.SETTINGS_READ,
    moduleKey: 'settings',
    action: 'read',
    description: 'Ver centro de Configuración',
    catalogVersion: version,
    availability: AccessPermissionAvailability.ASSIGNABLE,
  },
  {
    permissionKey: AccessPermissionKey.SETTINGS_MANAGE,
    moduleKey: 'settings',
    action: 'manage',
    description: 'Administrar la configuración general',
    catalogVersion: version,
    availability: AccessPermissionAvailability.ASSIGNABLE,
  },
  {
    permissionKey: AccessPermissionKey.ORGANIZATION_SITES_READ,
    moduleKey: 'organization',
    action: 'read',
    description: 'Ver sedes de la empresa',
    catalogVersion: version,
    availability: AccessPermissionAvailability.ASSIGNABLE,
  },
  {
    permissionKey: AccessPermissionKey.ORGANIZATION_SITES_MANAGE,
    moduleKey: 'organization',
    action: 'manage',
    description: 'Crear, editar, activar/desactivar y eliminar sedes',
    catalogVersion: version,
    availability: AccessPermissionAvailability.ASSIGNABLE,
  },
  {
    permissionKey: AccessPermissionKey.ORGANIZATION_HOURS_MANAGE,
    moduleKey: 'organization',
    action: 'manage',
    description: 'Gestionar horarios institucionales de sedes',
    catalogVersion: version,
    availability: AccessPermissionAvailability.ASSIGNABLE,
  },
  {
    permissionKey: AccessPermissionKey.ORGANIZATION_ASSIGNMENTS_MANAGE,
    moduleKey: 'organization',
    action: 'manage',
    description: 'Gestionar asignaciones y responsables de sedes',
    catalogVersion: version,
    availability: AccessPermissionAvailability.ASSIGNABLE,
  },
  {
    permissionKey: AccessPermissionKey.USERS_READ,
    moduleKey: 'users',
    action: 'read',
    description: 'Ver usuarios internos de la empresa',
    catalogVersion: version,
    availability: AccessPermissionAvailability.ASSIGNABLE,
  },
  {
    permissionKey: AccessPermissionKey.USERS_MANAGE,
    moduleKey: 'users',
    action: 'manage',
    description: 'Crear, editar y desactivar usuarios internos',
    catalogVersion: version,
    availability: AccessPermissionAvailability.ASSIGNABLE,
  },
  {
    permissionKey: AccessPermissionKey.ACCESS_PERMISSIONS_READ,
    moduleKey: 'access',
    action: 'read',
    description: 'Ver los accesos disponibles para cada perfil',
    catalogVersion: version,
    availability: AccessPermissionAvailability.ASSIGNABLE,
  },
  {
    permissionKey: AccessPermissionKey.ACCESS_PROFILES_READ,
    moduleKey: 'access',
    action: 'read',
    description: 'Ver perfiles de acceso',
    catalogVersion: version,
    availability: AccessPermissionAvailability.ASSIGNABLE,
  },
  {
    permissionKey: AccessPermissionKey.ACCESS_PROFILES_MANAGE,
    moduleKey: 'access',
    action: 'manage',
    description: 'Crear, editar y desactivar perfiles de acceso',
    catalogVersion: version,
    availability: AccessPermissionAvailability.ASSIGNABLE,
  },
  {
    permissionKey: AccessPermissionKey.ACCESS_ASSIGNMENTS_MANAGE,
    moduleKey: 'access',
    action: 'manage',
    description: 'Asignar perfiles de acceso a usuarios de la empresa',
    catalogVersion: version,
    availability: AccessPermissionAvailability.ASSIGNABLE,
  },
  {
    permissionKey: AccessPermissionKey.WFM_SCHEDULE_READ,
    moduleKey: 'wfm',
    action: 'read',
    description: 'Ver agenda de visitas',
    catalogVersion: version,
    availability: AccessPermissionAvailability.ASSIGNABLE,
  },
  {
    permissionKey: AccessPermissionKey.WFM_SCHEDULE_MANAGE,
    moduleKey: 'wfm',
    action: 'manage',
    description: 'Gestionar agenda de visitas',
    catalogVersion: version,
    availability: AccessPermissionAvailability.ASSIGNABLE,
  },
  {
    permissionKey: AccessPermissionKey.WFM_WORK_ORDERS_EXECUTE,
    moduleKey: 'wfm',
    action: 'execute',
    description: 'Ejecutar órdenes de trabajo asignadas',
    catalogVersion: version,
    availability: AccessPermissionAvailability.ASSIGNABLE,
  },
  {
    permissionKey: AccessPermissionKey.OPERATIONS_EXECUTION_ORDERS_READ,
    moduleKey: 'operations',
    action: 'read',
    description: 'Consultar órdenes de ejecución asignadas y supervisadas',
    catalogVersion: version,
    availability: AccessPermissionAvailability.ASSIGNABLE,
  },
  {
    permissionKey: AccessPermissionKey.OPERATIONS_EXECUTION_ORDERS_EXECUTE,
    moduleKey: 'operations',
    action: 'execute',
    description: 'Ejecutar actividades, evidencias y cierre de órdenes asignadas',
    catalogVersion: version,
    availability: AccessPermissionAvailability.ASSIGNABLE,
  },
  {
    permissionKey: AccessPermissionKey.OPERATIONS_EXECUTION_ORDERS_SUPERVISE,
    moduleKey: 'operations',
    action: 'supervise',
    description: 'Asignar y supervisar órdenes de ejecución',
    catalogVersion: version,
    availability: AccessPermissionAvailability.ASSIGNABLE,
  },
  {
    permissionKey: AccessPermissionKey.OPERATIONS_EXECUTION_ORDER_TEMPLATES_READ,
    moduleKey: 'operations',
    action: 'read',
    description: 'Consultar plantillas de ejecución',
    catalogVersion: version,
    availability: AccessPermissionAvailability.ASSIGNABLE,
  },
  {
    permissionKey: AccessPermissionKey.OPERATIONS_EXECUTION_ORDER_TEMPLATES_MANAGE,
    moduleKey: 'operations',
    action: 'manage',
    description: 'Administrar versiones de plantillas de ejecución',
    catalogVersion: version,
    availability: AccessPermissionAvailability.ASSIGNABLE,
  },
  {
    permissionKey: AccessPermissionKey.OPERATIONS_EXECUTION_EVENTS_REDRIVE,
    moduleKey: 'operations',
    action: 'redrive',
    description: 'Reintentar eventos fallidos de ejecución con ticket operativo',
    catalogVersion: version,
    availability: AccessPermissionAvailability.ASSIGNABLE,
  },
  {
    permissionKey: AccessPermissionKey.OPERATIONS_TASKS_READ,
    moduleKey: 'operations',
    action: 'read',
    description: 'Ver tareas operativas de la empresa',
    catalogVersion: version,
    availability: AccessPermissionAvailability.ASSIGNABLE,
  },
  {
    permissionKey: AccessPermissionKey.OPERATIONS_TASKS_MANAGE,
    moduleKey: 'operations',
    action: 'manage',
    description: 'Crear, asignar y actualizar tareas operativas',
    catalogVersion: version,
    availability: AccessPermissionAvailability.ASSIGNABLE,
  },
  {
    permissionKey: AccessPermissionKey.CRM_CUSTOMERS_READ,
    moduleKey: 'crm',
    action: 'read',
    description: 'Ver expedientes CRM en fase futura',
    catalogVersion: version,
    availability: AccessPermissionAvailability.RESERVED,
  },
  {
    permissionKey: AccessPermissionKey.CRM_CUSTOMERS_MANAGE,
    moduleKey: 'crm',
    action: 'manage',
    description: 'Gestionar expedientes CRM en fase futura',
    catalogVersion: version,
    availability: AccessPermissionAvailability.RESERVED,
  },
  {
    permissionKey: AccessPermissionKey.COMMERCIAL_CATALOG_READ,
    moduleKey: 'commercial',
    action: 'read',
    description: 'Ver catálogo comercial en fase futura',
    catalogVersion: version,
    availability: AccessPermissionAvailability.RESERVED,
  },
  {
    permissionKey: AccessPermissionKey.COMMERCIAL_CATALOG_MANAGE,
    moduleKey: 'commercial',
    action: 'manage',
    description: 'Gestionar catálogo comercial en fase futura',
    catalogVersion: version,
    availability: AccessPermissionAvailability.RESERVED,
  },
  {
    permissionKey: AccessPermissionKey.ASSURANCE_TICKETS_READ,
    moduleKey: 'assurance',
    action: 'read',
    description: 'Ver tickets/PQR en fase futura',
    catalogVersion: version,
    availability: AccessPermissionAvailability.RESERVED,
  },
  {
    permissionKey: AccessPermissionKey.ASSURANCE_TICKETS_MANAGE,
    moduleKey: 'assurance',
    action: 'manage',
    description: 'Gestionar tickets/PQR en fase futura',
    catalogVersion: version,
    availability: AccessPermissionAvailability.RESERVED,
  },
  {
    permissionKey: AccessPermissionKey.INVENTORY_STOCK_READ,
    moduleKey: 'inventory',
    action: 'read',
    description: 'Ver inventario futuro',
    catalogVersion: version,
    availability: AccessPermissionAvailability.RESERVED,
  },
  {
    permissionKey: AccessPermissionKey.INVENTORY_STOCK_MANAGE,
    moduleKey: 'inventory',
    action: 'manage',
    description: 'Gestionar inventario futuro',
    catalogVersion: version,
    availability: AccessPermissionAvailability.RESERVED,
  },
  {
    permissionKey: AccessPermissionKey.BILLING_PAYMENTS_READ,
    moduleKey: 'billing',
    action: 'read',
    description: 'Consultar recaudos de los suscriptores',
    catalogVersion: version,
    availability: AccessPermissionAvailability.ASSIGNABLE,
  },
  {
    permissionKey: AccessPermissionKey.BILLING_PAYMENTS_REGISTER,
    moduleKey: 'billing',
    action: 'register',
    description: 'Registrar y anular recaudos de los suscriptores',
    catalogVersion: version,
    availability: AccessPermissionAvailability.ASSIGNABLE,
  },
  {
    permissionKey: AccessPermissionKey.BILLING_INVOICES_READ,
    moduleKey: 'billing',
    action: 'read',
    description: 'Consultar documentos de cobro',
    catalogVersion: version,
    availability: AccessPermissionAvailability.ASSIGNABLE,
  },
  {
    permissionKey: AccessPermissionKey.BILLING_INVOICES_MANAGE,
    moduleKey: 'billing',
    action: 'manage',
    description: 'Generar, emitir y anular documentos de cobro',
    catalogVersion: version,
    availability: AccessPermissionAvailability.ASSIGNABLE,
  },
  {
    permissionKey: AccessPermissionKey.BILLING_POLICY_MANAGE,
    moduleKey: 'billing',
    action: 'manage_policy',
    description: 'Administrar la política de facturación',
    catalogVersion: version,
    availability: AccessPermissionAvailability.ASSIGNABLE,
  },
];

export const ROLE_ASSIGNABLE_PERMISSION_MATRIX: Record<UserRole, AccessPermissionKey[]> = {
  [UserRole.ADMIN]: MOD00_ACCESS_V1_CATALOG.filter(
    (entry) => entry.availability === AccessPermissionAvailability.ASSIGNABLE,
  ).map((entry) => entry.permissionKey),
  [UserRole.NOC]: [
    AccessPermissionKey.SETTINGS_READ,
    AccessPermissionKey.ORGANIZATION_SITES_READ,
    AccessPermissionKey.WFM_SCHEDULE_READ,
    AccessPermissionKey.OPERATIONS_EXECUTION_ORDERS_READ,
    AccessPermissionKey.OPERATIONS_EXECUTION_ORDERS_SUPERVISE,
    AccessPermissionKey.OPERATIONS_TASKS_READ,
    AccessPermissionKey.OPERATIONS_TASKS_MANAGE,
  ],
  [UserRole.SUPPORT]: [
    AccessPermissionKey.SETTINGS_READ,
    AccessPermissionKey.ORGANIZATION_SITES_READ,
    AccessPermissionKey.USERS_READ,
    AccessPermissionKey.BILLING_INVOICES_READ,
    AccessPermissionKey.BILLING_PAYMENTS_READ,
    AccessPermissionKey.WFM_SCHEDULE_READ,
    AccessPermissionKey.OPERATIONS_EXECUTION_ORDERS_READ,
    AccessPermissionKey.OPERATIONS_TASKS_READ,
    AccessPermissionKey.OPERATIONS_TASKS_MANAGE,
  ],
  [UserRole.SALES]: [
    AccessPermissionKey.SETTINGS_READ,
    AccessPermissionKey.ORGANIZATION_SITES_READ,
    AccessPermissionKey.BILLING_INVOICES_READ,
    AccessPermissionKey.BILLING_PAYMENTS_READ,
    AccessPermissionKey.OPERATIONS_TASKS_READ,
    AccessPermissionKey.OPERATIONS_TASKS_MANAGE,
  ],
  [UserRole.TECHNICIAN]: [
    AccessPermissionKey.SETTINGS_READ,
    AccessPermissionKey.ORGANIZATION_SITES_READ,
    AccessPermissionKey.WFM_SCHEDULE_READ,
    AccessPermissionKey.WFM_WORK_ORDERS_EXECUTE,
    AccessPermissionKey.OPERATIONS_EXECUTION_ORDERS_READ,
    AccessPermissionKey.OPERATIONS_EXECUTION_ORDERS_EXECUTE,
    AccessPermissionKey.OPERATIONS_TASKS_READ,
    AccessPermissionKey.OPERATIONS_TASKS_MANAGE,
  ],
  [UserRole.ACCOUNTANT]: [
    AccessPermissionKey.SETTINGS_READ,
    AccessPermissionKey.ORGANIZATION_SITES_READ,
    AccessPermissionKey.BILLING_INVOICES_READ,
    AccessPermissionKey.BILLING_INVOICES_MANAGE,
    AccessPermissionKey.BILLING_PAYMENTS_READ,
    AccessPermissionKey.BILLING_PAYMENTS_REGISTER,
  ],
  [UserRole.HR]: [
    AccessPermissionKey.SETTINGS_READ,
    AccessPermissionKey.ORGANIZATION_SITES_READ,
    AccessPermissionKey.USERS_READ,
  ],
  [UserRole.SUBSCRIBER]: [],
  [UserRole.CONTRACTOR]: [
    AccessPermissionKey.SETTINGS_READ,
    AccessPermissionKey.ORGANIZATION_SITES_READ,
    AccessPermissionKey.WFM_SCHEDULE_READ,
    AccessPermissionKey.WFM_WORK_ORDERS_EXECUTE,
    AccessPermissionKey.OPERATIONS_EXECUTION_ORDERS_READ,
    AccessPermissionKey.OPERATIONS_EXECUTION_ORDERS_EXECUTE,
    AccessPermissionKey.OPERATIONS_TASKS_READ,
  ],
  [UserRole.PARTNER]: [],
  [UserRole.AUDITOR]: [
    AccessPermissionKey.SETTINGS_READ,
    AccessPermissionKey.ORGANIZATION_SITES_READ,
    AccessPermissionKey.USERS_READ,
    AccessPermissionKey.ACCESS_PERMISSIONS_READ,
    AccessPermissionKey.ACCESS_PROFILES_READ,
    AccessPermissionKey.BILLING_INVOICES_READ,
    AccessPermissionKey.BILLING_PAYMENTS_READ,
  ],
  [UserRole.INVESTOR]: [],
  // Categoría posterior a V1 (migración 253): sin claves en el catálogo anterior.
  [UserRole.WAREHOUSE]: [],
};

export const MOD00_ACCESS_V1_SYSTEM_ROLE_TEMPLATES: SystemRoleTemplateDefinition[] = [
  {
    name: 'Administrador general',
    description: 'Plantilla inicial para la administración general de la empresa.',
    baseRoleConstraint: UserRole.ADMIN,
    permissionKeys: ROLE_ASSIGNABLE_PERMISSION_MATRIX[UserRole.ADMIN],
  },
  {
    name: 'Monitoreo operativo',
    description: 'Plantilla inicial para monitoreo operativo.',
    baseRoleConstraint: UserRole.NOC,
    permissionKeys: ROLE_ASSIGNABLE_PERMISSION_MATRIX[UserRole.NOC],
  },
  {
    name: 'Soporte inicial',
    description: 'Plantilla inicial para soporte operativo.',
    baseRoleConstraint: UserRole.SUPPORT,
    permissionKeys: ROLE_ASSIGNABLE_PERMISSION_MATRIX[UserRole.SUPPORT],
  },
  {
    name: 'Técnico de campo',
    description: 'Plantilla inicial para agenda y ejecucion de trabajo de campo.',
    baseRoleConstraint: UserRole.TECHNICIAN,
    permissionKeys: ROLE_ASSIGNABLE_PERMISSION_MATRIX[UserRole.TECHNICIAN],
  },
  {
    name: 'Contratista',
    description: 'Plantilla inicial para operacion de campo limitada.',
    baseRoleConstraint: UserRole.CONTRACTOR,
    permissionKeys: ROLE_ASSIGNABLE_PERMISSION_MATRIX[UserRole.CONTRACTOR],
  },
  {
    name: 'Auditor',
    description: 'Plantilla inicial de consulta para auditoría.',
    baseRoleConstraint: UserRole.AUDITOR,
    permissionKeys: ROLE_ASSIGNABLE_PERMISSION_MATRIX[UserRole.AUDITOR],
  },
];

// ─────────────────────────────────────────────────────────────────────────────
// MOD00_ACCESS_V2 — catálogo, matriz y plantillas estándar (PRD §4.3.4 / HLD §6.6)
// ─────────────────────────────────────────────────────────────────────────────

export const MOD00_ACCESS_V2_DEPRECATED_KEYS: AccessPermissionKey[] = [
  AccessPermissionKey.CRM_CUSTOMERS_READ,
  AccessPermissionKey.CRM_CUSTOMERS_MANAGE,
  // Dividida en las claves de escritura de CRM Suscriptores (ADR-120 ola 1, migración 228).
  AccessPermissionKey.CRM_SUBSCRIBERS_MANAGE,
  // Dividida en clientes, usuarios y conexión (ADR-120 ola 2, D-3, migración 230).
  AccessPermissionKey.MIGRATION_IMPORT_MANAGE,
];

/** SR2-08: declara lo que escribe la importación de clientes; la migración 230 siembra el mismo texto. */
export const MIGRATION_CLIENTS_IMPORT_DESCRIPTION =
  'Importar clientes desde otro sistema por lotes: simular, promover, conciliar y revertir. Escribe en CRM, facturación, soporte y órdenes de trabajo, y complementa a los titulares que ya existen.';

export const MOD00_ACCESS_V2_CATALOG: PermissionSeedDefinition[] = [
  {
    permissionKey: AccessPermissionKey.SETTINGS_READ,
    moduleKey: 'settings',
    action: 'read',
    description: 'Ver centro de Configuración',
    catalogVersion: versionV2,
    availability: AccessPermissionAvailability.ASSIGNABLE,
  },
  {
    permissionKey: AccessPermissionKey.SETTINGS_MANAGE,
    moduleKey: 'settings',
    action: 'manage',
    description: 'Administrar la configuración general',
    catalogVersion: versionV2,
    availability: AccessPermissionAvailability.ASSIGNABLE,
  },
  {
    permissionKey: AccessPermissionKey.ORGANIZATION_SITES_READ,
    moduleKey: 'organization',
    action: 'read',
    description: 'Ver sedes de la empresa',
    catalogVersion: versionV2,
    availability: AccessPermissionAvailability.ASSIGNABLE,
  },
  {
    permissionKey: AccessPermissionKey.ORGANIZATION_SITES_MANAGE,
    moduleKey: 'organization',
    action: 'manage',
    description: 'Crear, editar, activar/desactivar y eliminar sedes',
    catalogVersion: versionV2,
    availability: AccessPermissionAvailability.ASSIGNABLE,
  },
  {
    permissionKey: AccessPermissionKey.ORGANIZATION_HOURS_MANAGE,
    moduleKey: 'organization',
    action: 'manage',
    description: 'Gestionar horarios institucionales de sedes',
    catalogVersion: versionV2,
    availability: AccessPermissionAvailability.ASSIGNABLE,
  },
  {
    permissionKey: AccessPermissionKey.ORGANIZATION_ASSIGNMENTS_MANAGE,
    moduleKey: 'organization',
    action: 'manage',
    description: 'Gestionar asignaciones y responsables de sedes',
    catalogVersion: versionV2,
    availability: AccessPermissionAvailability.ADMIN_ONLY,
  },
  {
    permissionKey: AccessPermissionKey.USERS_READ,
    moduleKey: 'users',
    action: 'read',
    description:
      'Ver el listado y la ficha de los usuarios internos de la empresa, sin sus datos de seguridad',
    catalogVersion: versionV2,
    availability: AccessPermissionAvailability.ASSIGNABLE,
  },
  {
    permissionKey: AccessPermissionKey.USERS_MANAGE,
    moduleKey: 'users',
    action: 'manage',
    description: 'Crear, editar y desactivar usuarios internos',
    catalogVersion: versionV2,
    availability: AccessPermissionAvailability.ADMIN_ONLY,
  },
  {
    permissionKey: AccessPermissionKey.ACCESS_PERMISSIONS_READ,
    moduleKey: 'access',
    action: 'read',
    description: 'Ver los accesos disponibles para cada perfil',
    catalogVersion: versionV2,
    availability: AccessPermissionAvailability.ASSIGNABLE,
  },
  {
    permissionKey: AccessPermissionKey.ACCESS_PROFILES_READ,
    moduleKey: 'access',
    action: 'read',
    description: 'Ver perfiles de acceso',
    catalogVersion: versionV2,
    availability: AccessPermissionAvailability.ASSIGNABLE,
  },
  {
    permissionKey: AccessPermissionKey.ACCESS_PROFILES_MANAGE,
    moduleKey: 'access',
    action: 'manage',
    description: 'Crear, editar y desactivar perfiles de acceso',
    catalogVersion: versionV2,
    availability: AccessPermissionAvailability.ADMIN_ONLY,
  },
  {
    permissionKey: AccessPermissionKey.ACCESS_ASSIGNMENTS_MANAGE,
    moduleKey: 'access',
    action: 'manage',
    description: 'Asignar perfiles de acceso a usuarios de la empresa',
    catalogVersion: versionV2,
    availability: AccessPermissionAvailability.ADMIN_ONLY,
  },
  {
    permissionKey: AccessPermissionKey.WFM_SCHEDULE_READ,
    moduleKey: 'wfm',
    action: 'read',
    description: 'Ver agenda de visitas',
    catalogVersion: versionV2,
    availability: AccessPermissionAvailability.ASSIGNABLE,
  },
  {
    permissionKey: AccessPermissionKey.WFM_SCHEDULE_MANAGE,
    moduleKey: 'wfm',
    action: 'manage',
    description: 'Gestionar agenda de visitas',
    catalogVersion: versionV2,
    availability: AccessPermissionAvailability.ASSIGNABLE,
  },
  {
    permissionKey: AccessPermissionKey.WFM_WORK_ORDERS_EXECUTE,
    moduleKey: 'wfm',
    action: 'execute',
    // Ola 8 (SR8-07): sin «asignadas»; las ajenas exigen además `wfm.dispatch.manage`.
    description:
      'Cambiar el estado de las visitas y órdenes de trabajo propias, y de las de otros con wfm.dispatch.manage; trae la dirección del cliente',
    catalogVersion: versionV2,
    availability: AccessPermissionAvailability.ASSIGNABLE,
  },
  {
    permissionKey: AccessPermissionKey.OPERATIONS_EXECUTION_ORDERS_READ,
    moduleKey: 'operations',
    action: 'read',
    description:
      'Consultar todas las órdenes de ejecución, para coordinarlas. No permite ejecutarlas en campo',
    catalogVersion: versionV2,
    availability: AccessPermissionAvailability.ASSIGNABLE,
  },
  {
    permissionKey: AccessPermissionKey.OPERATIONS_EXECUTION_ORDERS_READ_ASSIGNED,
    moduleKey: 'operations',
    action: 'read_assigned',
    description:
      'Consultar las órdenes de ejecución asignadas al usuario y la bolsa sin asignar, salvo las recién creadas',
    catalogVersion: versionV2,
    availability: AccessPermissionAvailability.ASSIGNABLE,
  },
  {
    permissionKey: AccessPermissionKey.OPERATIONS_EXECUTION_ORDERS_RELAY_HEALTH_READ,
    moduleKey: 'operations',
    action: 'relay_health.read',
    description: 'Ver el estado del envío de eventos de las órdenes de ejecución',
    catalogVersion: versionV2,
    availability: AccessPermissionAvailability.ASSIGNABLE,
  },
  {
    permissionKey: AccessPermissionKey.OPERATIONS_EXECUTION_ORDERS_RECONCILE,
    moduleKey: 'operations',
    action: 'reconcile',
    description: 'Consultar la conciliación de inventario de una orden de ejecución',
    catalogVersion: versionV2,
    availability: AccessPermissionAvailability.ASSIGNABLE,
  },
  {
    permissionKey: AccessPermissionKey.OPERATIONS_EXECUTION_ORDERS_EXECUTE,
    moduleKey: 'operations',
    action: 'execute',
    description: 'Ejecutar actividades, evidencias y cierre de órdenes asignadas',
    catalogVersion: versionV2,
    availability: AccessPermissionAvailability.ASSIGNABLE,
  },
  {
    permissionKey: AccessPermissionKey.OPERATIONS_EXECUTION_ORDERS_SUPERVISE,
    moduleKey: 'operations',
    action: 'supervise',
    description: 'Asignar y supervisar órdenes de ejecución',
    catalogVersion: versionV2,
    availability: AccessPermissionAvailability.ASSIGNABLE,
  },
  {
    permissionKey: AccessPermissionKey.OPERATIONS_EXECUTION_ORDER_TEMPLATES_READ,
    moduleKey: 'operations',
    action: 'read',
    description: 'Consultar plantillas de ejecución',
    catalogVersion: versionV2,
    availability: AccessPermissionAvailability.ASSIGNABLE,
  },
  {
    permissionKey: AccessPermissionKey.OPERATIONS_EXECUTION_ORDER_TEMPLATES_MANAGE,
    moduleKey: 'operations',
    action: 'manage',
    description: 'Administrar versiones de plantillas de ejecución',
    catalogVersion: versionV2,
    availability: AccessPermissionAvailability.ASSIGNABLE,
  },
  {
    permissionKey: AccessPermissionKey.OPERATIONS_EXECUTION_EVENTS_REDRIVE,
    moduleKey: 'operations',
    action: 'redrive',
    description: 'Reintentar eventos fallidos de ejecución con ticket operativo',
    catalogVersion: versionV2,
    availability: AccessPermissionAvailability.ASSIGNABLE,
  },
  {
    permissionKey: AccessPermissionKey.OPERATIONS_TASKS_READ,
    moduleKey: 'operations',
    action: 'read',
    description: 'Ver todas las tareas operativas de la empresa',
    catalogVersion: versionV2,
    availability: AccessPermissionAvailability.ASSIGNABLE,
  },
  {
    permissionKey: AccessPermissionKey.OPERATIONS_TASKS_READ_ASSIGNED,
    moduleKey: 'operations',
    action: 'read_assigned',
    description: 'Ver solo las tareas operativas en las que el usuario es el responsable',
    catalogVersion: versionV2,
    availability: AccessPermissionAvailability.ASSIGNABLE,
  },
  {
    permissionKey: AccessPermissionKey.OPERATIONS_TASKS_READ_OWN,
    moduleKey: 'operations',
    action: 'read_own',
    description: 'Ver solo las instalaciones desde CRM que el usuario creó',
    catalogVersion: versionV2,
    availability: AccessPermissionAvailability.ASSIGNABLE,
  },
  {
    permissionKey: AccessPermissionKey.OPERATIONS_TASKS_CREATE,
    moduleKey: 'operations',
    action: 'create',
    description: 'Crear tareas operativas de cualquier tipo',
    catalogVersion: versionV2,
    availability: AccessPermissionAvailability.ASSIGNABLE,
  },
  {
    permissionKey: AccessPermissionKey.OPERATIONS_TASKS_CREATE_CRM_INSTALLATION,
    moduleKey: 'operations',
    action: 'create_crm_installation',
    description:
      'Crear tareas de instalación originadas desde CRM y dirigidas a prospectos o suscriptores',
    catalogVersion: versionV2,
    availability: AccessPermissionAvailability.ASSIGNABLE,
  },
  {
    permissionKey: AccessPermissionKey.OPERATIONS_TASKS_MANAGE,
    moduleKey: 'operations',
    action: 'manage',
    description: 'Editar, reasignar y vincular las tareas operativas',
    catalogVersion: versionV2,
    availability: AccessPermissionAvailability.ASSIGNABLE,
  },
  {
    permissionKey: AccessPermissionKey.OPERATIONS_TASKS_TRANSITION,
    moduleKey: 'operations',
    action: 'transition',
    description: 'Cambiar el estado de cualquier tarea operativa',
    catalogVersion: versionV2,
    availability: AccessPermissionAvailability.ASSIGNABLE,
  },
  {
    permissionKey: AccessPermissionKey.OPERATIONS_TASKS_TRANSITION_ASSIGNED,
    moduleKey: 'operations',
    action: 'transition_assigned',
    description:
      'Cambiar el estado de las tareas propias, solo a los destinos del trabajo de campo',
    catalogVersion: versionV2,
    availability: AccessPermissionAvailability.ASSIGNABLE,
  },
  // ── Nuevas ASSIGNABLE V2 ──
  // Ola 1 de ADR-120: `crm.subscribers.manage` se divide y `read` pasa a ser la ficha (228).
  ...CRM_SUBSCRIBERS_CATALOG,
  {
    permissionKey: AccessPermissionKey.CRM_SUBSCRIBERS_DOCUMENT_READ,
    moduleKey: 'crm',
    action: 'document.read',
    description: 'Ver y registrar el número de documento completo del suscriptor',
    catalogVersion: versionV2,
    availability: AccessPermissionAvailability.ASSIGNABLE,
  },
  {
    permissionKey: AccessPermissionKey.CRM_CONTRACTS_PENDING_SIGNATURE_NOTIFY,
    moduleKey: 'crm',
    action: 'pending_signature.notify',
    description: 'Recibir el aviso de contratos con servicio activo pendientes de firma',
    catalogVersion: versionV2,
    availability: AccessPermissionAvailability.ASSIGNABLE,
  },
  ...CRM_OLA5_CATALOG,
  {
    permissionKey: AccessPermissionKey.INVENTORY_PURCHASING_READ,
    moduleKey: 'inventory',
    action: 'read',
    description: 'Ver compras y cotizaciones',
    catalogVersion: versionV2,
    availability: AccessPermissionAvailability.ASSIGNABLE,
  },
  {
    permissionKey: AccessPermissionKey.INVENTORY_PURCHASING_MANAGE,
    moduleKey: 'inventory',
    action: 'manage',
    description: 'Gestionar compras y cotizaciones',
    catalogVersion: versionV2,
    availability: AccessPermissionAvailability.ASSIGNABLE,
  },
  // ── Promovidas RESERVED→ASSIGNABLE con descripción sin "en fase futura" ──
  ...COMMERCIAL_OLA6_CATALOG,
  ...GOVERNANCE_OLA7_CATALOG,
  ...WFM_OLA8_CATALOG,
  {
    permissionKey: AccessPermissionKey.ASSURANCE_TICKETS_READ,
    moduleKey: 'assurance',
    action: 'read',
    description: 'Ver todos los tickets y PQR',
    catalogVersion: versionV2,
    availability: AccessPermissionAvailability.ASSIGNABLE,
  },
  {
    permissionKey: AccessPermissionKey.ASSURANCE_TICKETS_READ_ASSIGNED,
    moduleKey: 'assurance',
    action: 'read_assigned',
    description: 'Ver solo los tickets y PQR cuyo responsable asignado es el usuario',
    catalogVersion: versionV2,
    availability: AccessPermissionAvailability.ASSIGNABLE,
  },
  {
    permissionKey: AccessPermissionKey.ASSURANCE_TICKETS_INTERNAL_COMMENTS_READ,
    moduleKey: 'assurance',
    action: 'internal_comments.read',
    description:
      'Ver los comentarios internos de los tickets, sus adjuntos y el resumen del listado',
    catalogVersion: versionV2,
    availability: AccessPermissionAvailability.ASSIGNABLE,
  },
  {
    permissionKey: AccessPermissionKey.ASSURANCE_TICKETS_MANAGE,
    moduleKey: 'assurance',
    action: 'manage',
    description: 'Gestionar todos los tickets y PQR',
    catalogVersion: versionV2,
    availability: AccessPermissionAvailability.ASSIGNABLE,
  },
  {
    permissionKey: AccessPermissionKey.ASSURANCE_TICKETS_MANAGE_ASSIGNED,
    moduleKey: 'assurance',
    action: 'manage_assigned',
    description: 'Gestionar solo los tickets y PQR cuyo responsable asignado es el usuario',
    catalogVersion: versionV2,
    availability: AccessPermissionAvailability.ASSIGNABLE,
  },
  {
    permissionKey: AccessPermissionKey.ASSURANCE_TICKETS_PQR_RECEIVED_AT_CORRECT,
    moduleKey: 'assurance',
    action: 'pqr_received_at.correct',
    description: 'Corregir la fecha de radicación de una PQR; mueve su plazo de respuesta',
    catalogVersion: versionV2,
    availability: AccessPermissionAvailability.ASSIGNABLE,
  },
  {
    permissionKey: AccessPermissionKey.ASSURANCE_DASHBOARD_READ,
    moduleKey: 'assurance',
    action: 'dashboard.read',
    description: 'Ver el panel y el resumen de soporte',
    catalogVersion: versionV2,
    availability: AccessPermissionAvailability.ASSIGNABLE,
  },
  {
    permissionKey: AccessPermissionKey.ASSURANCE_DASHBOARD_SERIES_READ,
    moduleKey: 'assurance',
    action: 'dashboard.series.read',
    description: 'Ver las series históricas del panel de soporte',
    catalogVersion: versionV2,
    availability: AccessPermissionAvailability.ASSIGNABLE,
  },
  {
    permissionKey: AccessPermissionKey.ASSURANCE_SLA_POLICIES_READ,
    moduleKey: 'assurance',
    action: 'sla_policies.read',
    description: 'Ver las políticas de SLA',
    catalogVersion: versionV2,
    availability: AccessPermissionAvailability.ASSIGNABLE,
  },
  {
    permissionKey: AccessPermissionKey.ASSURANCE_SLA_POLICIES_MANAGE,
    moduleKey: 'assurance',
    action: 'sla_policies.manage',
    description: 'Crear políticas de SLA; mueve los plazos de atención',
    catalogVersion: versionV2,
    availability: AccessPermissionAvailability.ASSIGNABLE,
  },
  {
    permissionKey: AccessPermissionKey.INVENTORY_STOCK_READ,
    moduleKey: 'inventory',
    action: 'read',
    description: 'Ver inventario',
    catalogVersion: versionV2,
    availability: AccessPermissionAvailability.ASSIGNABLE,
  },
  {
    permissionKey: AccessPermissionKey.INVENTORY_STOCK_MANAGE,
    moduleKey: 'inventory',
    action: 'manage',
    description: 'Gestionar inventario',
    catalogVersion: versionV2,
    availability: AccessPermissionAvailability.ASSIGNABLE,
  },
  {
    permissionKey: AccessPermissionKey.INVENTORY_STOCK_ADJUST,
    moduleKey: 'inventory',
    action: 'adjust',
    description: 'Ajustar existencias, cerrar conteos y aprobar o rechazar bajas',
    catalogVersion: versionV2,
    availability: AccessPermissionAvailability.ASSIGNABLE,
  },
  {
    permissionKey: AccessPermissionKey.INVENTORY_COSTS_READ,
    moduleKey: 'inventory',
    action: 'costs.read',
    description: 'Ver costos de inventario',
    catalogVersion: versionV2,
    availability: AccessPermissionAvailability.ASSIGNABLE,
  },
  {
    permissionKey: AccessPermissionKey.INVENTORY_OWN_UNIT_CONFIRM,
    moduleKey: 'inventory',
    action: 'own_unit.confirm',
    description: 'Ver mi unidad móvil y confirmar lo que recibo',
    catalogVersion: versionV2,
    availability: AccessPermissionAvailability.ASSIGNABLE,
  },
  {
    permissionKey: AccessPermissionKey.INVENTORY_MOBILE_UNITS_MANAGE,
    moduleKey: 'inventory',
    action: 'mobile_units.manage',
    description: 'Crear unidades móviles y gestionar sus integrantes',
    catalogVersion: versionV2,
    availability: AccessPermissionAvailability.ASSIGNABLE,
  },
  {
    permissionKey: AccessPermissionKey.PRIVACY_READ,
    moduleKey: 'privacy',
    action: 'read',
    description: 'Consultar registros de protección de datos personales',
    catalogVersion: versionV2,
    availability: AccessPermissionAvailability.ASSIGNABLE,
  },
  {
    permissionKey: AccessPermissionKey.PRIVACY_MANAGE,
    moduleKey: 'privacy',
    action: 'manage',
    description: 'Administrar controles de protección de datos personales',
    catalogVersion: versionV2,
    availability: AccessPermissionAvailability.ASSIGNABLE,
  },
  // ADR-120 ola 2, D-4 (migración 230): referencia sin dato personal y lectura sensible.
  {
    permissionKey: AccessPermissionKey.PRIVACY_REFERENCE_READ,
    moduleKey: 'privacy',
    action: 'reference.read',
    description: 'Consultar los textos legales vigentes y las finalidades de tratamiento',
    catalogVersion: versionV2,
    availability: AccessPermissionAvailability.ASSIGNABLE,
  },
  {
    permissionKey: AccessPermissionKey.PRIVACY_REQUESTS_SENSITIVE_READ,
    moduleKey: 'privacy',
    action: 'requests.sensitive.read',
    description:
      'Ver los datos del solicitante, la vista previa de supresión y la evidencia de las solicitudes de los titulares',
    catalogVersion: versionV2,
    availability: AccessPermissionAvailability.ASSIGNABLE,
  },
  {
    permissionKey: AccessPermissionKey.NETWORK_CATALOG_READ,
    moduleKey: 'network',
    action: 'read',
    description: 'Consultar routers y redes IPv4',
    catalogVersion: networkVersion,
    availability: AccessPermissionAvailability.ASSIGNABLE,
  },
  {
    permissionKey: AccessPermissionKey.NETWORK_CATALOG_MANAGE,
    moduleKey: 'network',
    action: 'manage',
    description: 'Administrar routers, redes IPv4 y perfiles de plan',
    catalogVersion: networkVersion,
    availability: AccessPermissionAvailability.ASSIGNABLE,
  },
  {
    permissionKey: AccessPermissionKey.NETWORK_PROVISIONING_READ,
    moduleKey: 'network',
    action: 'read',
    description: 'Consultar servicios y eventos de aprovisionamiento',
    catalogVersion: networkVersion,
    availability: AccessPermissionAvailability.ASSIGNABLE,
  },
  {
    permissionKey: AccessPermissionKey.NETWORK_PROVISIONING_EXECUTE,
    moduleKey: 'network',
    action: 'execute',
    description: 'Reservar y ejecutar el aprovisionamiento de red',
    catalogVersion: networkVersion,
    availability: AccessPermissionAvailability.ASSIGNABLE,
  },
  {
    permissionKey: AccessPermissionKey.NETWORK_PROVISIONING_CERTIFY,
    moduleKey: 'network',
    action: 'certify',
    description: 'Certificar el aprovisionamiento con evidencia',
    catalogVersion: networkVersion,
    availability: AccessPermissionAvailability.ASSIGNABLE,
  },
  {
    permissionKey: AccessPermissionKey.NETWORK_PROVISIONING_REGULARIZE,
    moduleKey: 'network',
    action: 'regularize',
    description: 'Regularizar órdenes de instalación cerradas sin certificación',
    catalogVersion: networkVersion,
    availability: AccessPermissionAvailability.ASSIGNABLE,
  },
  // ── Billing MOD14 Fase 01 ──
  {
    permissionKey: AccessPermissionKey.BILLING_PAYMENTS_READ,
    moduleKey: 'billing',
    action: 'read',
    description: 'Consultar recaudos de los suscriptores',
    catalogVersion: versionV2,
    availability: AccessPermissionAvailability.ASSIGNABLE,
  },
  {
    permissionKey: AccessPermissionKey.BILLING_PAYMENTS_REGISTER,
    moduleKey: 'billing',
    action: 'register',
    description: 'Registrar y anular recaudos de los suscriptores',
    catalogVersion: versionV2,
    availability: AccessPermissionAvailability.ASSIGNABLE,
  },
  {
    permissionKey: AccessPermissionKey.BILLING_INVOICES_READ,
    moduleKey: 'billing',
    action: 'read',
    description: 'Consultar documentos de cobro',
    catalogVersion: versionV2,
    availability: AccessPermissionAvailability.ASSIGNABLE,
  },
  {
    permissionKey: AccessPermissionKey.BILLING_INVOICES_MANAGE,
    moduleKey: 'billing',
    action: 'manage',
    description: 'Generar, emitir y anular documentos de cobro',
    catalogVersion: versionV2,
    availability: AccessPermissionAvailability.ASSIGNABLE,
  },
  {
    permissionKey: AccessPermissionKey.BILLING_POLICY_MANAGE,
    moduleKey: 'billing',
    action: 'manage_policy',
    description: 'Administrar la política de facturación',
    catalogVersion: versionV2,
    availability: AccessPermissionAvailability.ASSIGNABLE,
  },
  // Cortesías (spec MOD14 2026-11-12 D5; migración 204): solo ADMIN y ACCOUNTANT.
  {
    permissionKey: AccessPermissionKey.BILLING_COURTESIES_MANAGE,
    moduleKey: 'billing',
    action: 'courtesies.manage',
    description: 'Otorgar y anular cortesías sobre cobros',
    catalogVersion: versionV2,
    availability: AccessPermissionAvailability.ASSIGNABLE,
  },
  // Resumen del inicio (ADR-120 ola 3, D-3): solo sumas y conteos, sin datos personales.
  {
    permissionKey: AccessPermissionKey.BILLING_DASHBOARD_READ,
    moduleKey: 'billing',
    action: 'dashboard.read',
    description: 'Ver el resumen de facturación del inicio',
    catalogVersion: versionV2,
    availability: AccessPermissionAvailability.ASSIGNABLE,
  },
  // ── Importación desde UISP (ADR-110 D9; ADR-120 ola 2, D-3 y SR2-08, migración 230) ──
  {
    permissionKey: AccessPermissionKey.MIGRATION_CLIENTS_IMPORT_MANAGE,
    moduleKey: 'migration',
    action: 'clients.import.manage',
    description: MIGRATION_CLIENTS_IMPORT_DESCRIPTION,
    catalogVersion: versionV2,
    availability: AccessPermissionAvailability.ASSIGNABLE,
  },
  {
    permissionKey: AccessPermissionKey.MIGRATION_USERS_IMPORT_MANAGE,
    moduleKey: 'migration',
    action: 'users.import.manage',
    description: 'Importar usuarios desde otro sistema e invitarlos a la empresa',
    catalogVersion: versionV2,
    availability: AccessPermissionAvailability.ADMIN_ONLY,
  },
  {
    permissionKey: AccessPermissionKey.MIGRATION_UISP_CONNECTION_MANAGE,
    moduleKey: 'migration',
    action: 'uisp_connection.manage',
    description: 'Configurar la conexión con el sistema de origen de la importación',
    catalogVersion: versionV2,
    availability: AccessPermissionAvailability.ADMIN_ONLY,
  },
];

const v2KeysWithAvailability = (
  ...availability: AccessPermissionAvailability[]
): AccessPermissionKey[] =>
  MOD00_ACCESS_V2_CATALOG.filter((entry) => availability.includes(entry.availability)).map(
    (entry) => entry.permissionKey,
  );

/**
 * Acceso completo de ADMIN: `ASSIGNABLE ∪ ADMIN_ONLY` (ADR-120 D3.1, SR-2). Las claves
 * `ADMIN_ONLY` solo llegan por aquí; ninguna plantilla ni rol de empresa las lleva.
 */
export const ADMIN_FULL_ACCESS_PERMISSIONS: readonly AccessPermissionKey[] = v2KeysWithAvailability(
  AccessPermissionAvailability.ASSIGNABLE,
  AccessPermissionAvailability.ADMIN_ONLY,
);

/**
 * Finalidad de producto de cada permiso con datos personales (RF-ACC-29, PRD-MOD00 §4.3.5).
 * Su validez legal está pendiente (P-4). La migración tenant 225 siembra los mismos textos.
 */
/** Finalidades de producto de las claves de la ola 1 con datos personales (validez legal: P-4). */
const CRM_SUBSCRIBERS_PERSONAL_DATA_PURPOSES: Readonly<
  Partial<Record<AccessPermissionKey, string>>
> = {
  [AccessPermissionKey.CRM_SUBSCRIBERS_LIST]:
    'Ubicar al suscriptor en el listado para atender y gestionar su servicio.',
  [AccessPermissionKey.CRM_SUBSCRIBERS_LOOKUP]:
    'Identificar al titular por su documento, teléfono o correo cuando contacta a la empresa.',
  [AccessPermissionKey.CRM_SUBSCRIBERS_READ_ASSIGNED]:
    'Consultar la ficha del suscriptor al que se presta un trabajo asignado.',
  [AccessPermissionKey.CRM_SUBSCRIBERS_LIFECYCLE_READ]:
    'Consultar los cambios de estado del suscriptor para gestionar su servicio.',
  [AccessPermissionKey.CRM_SUBSCRIBERS_LIFECYCLE_NOTE_READ]:
    'Consultar el motivo registrado al cancelar el servicio del suscriptor.',
  [AccessPermissionKey.CRM_SUBSCRIBERS_DOCUMENTS_READ]:
    'Consultar los documentos y contratos firmados del suscriptor.',
  [AccessPermissionKey.CRM_SUBSCRIBERS_NOTES_READ]:
    'Consultar las notas de atención del suscriptor para dar continuidad a su servicio.',
  [AccessPermissionKey.CRM_SUBSCRIBERS_NOTES_READ_ASSIGNED]:
    'Consultar las notas del suscriptor al que se presta un trabajo asignado.',
  [AccessPermissionKey.CRM_SUBSCRIBERS_TAX_READ]:
    'Consultar los datos tributarios del suscriptor para facturar el servicio.',
  [AccessPermissionKey.CRM_SUBSCRIBERS_CREATE]:
    'Registrar y actualizar los datos del suscriptor para prestar el servicio contratado.',
  [AccessPermissionKey.CRM_SUBSCRIBERS_DELETE]:
    'Retirar el registro de un suscriptor creado por error o duplicado.',
  [AccessPermissionKey.CRM_SUBSCRIBERS_STATUS_MANAGE]:
    'Suspender, reactivar o terminar el servicio del suscriptor.',
  [AccessPermissionKey.CRM_SUBSCRIBERS_ANNOTATE]:
    'Registrar notas y etiquetas sobre la atención del suscriptor.',
  [AccessPermissionKey.CRM_SUBSCRIBERS_TAX_MANAGE]:
    'Registrar los datos tributarios del suscriptor para facturar el servicio.',
  [AccessPermissionKey.CRM_SUBSCRIBERS_OVERRIDE]:
    'Registrar suscriptores fuera del flujo automático cuando la operación lo exige.',
  [AccessPermissionKey.CRM_BILLING_CYCLES_READ]:
    'Consultar los cortes programados de los suscriptores para gestionar su cobro.',
  [AccessPermissionKey.CRM_EXPEDIENTES_RETRY_CONVERSION]:
    'Completar el alta del suscriptor a partir de los datos de su oportunidad de venta.',
  [AccessPermissionKey.CRM_SUBSCRIBERS_CONTACT_READ]:
    'Contactar al suscriptor para atender y gestionar su servicio.',
  [AccessPermissionKey.CRM_SUBSCRIBERS_CONTACT_READ_ASSIGNED]:
    'Contactar al suscriptor al que se presta un trabajo asignado.',
  [AccessPermissionKey.CRM_SUBSCRIBERS_CONTACT_LIST]:
    'Llamar al suscriptor desde el listado para atender su servicio.',
  [AccessPermissionKey.CRM_SUBSCRIBERS_CONTACT_EMAIL_LIST]:
    'Escribir al suscriptor desde el listado para atender su servicio.',
  [AccessPermissionKey.CRM_SUBSCRIBERS_ADDRESS_READ]:
    'Ubicar el domicilio del suscriptor para prestar el servicio contratado.',
  [AccessPermissionKey.CRM_SUBSCRIBERS_ADDRESS_READ_ASSIGNED]:
    'Ubicar el domicilio del suscriptor al que se presta un trabajo asignado.',
  [AccessPermissionKey.CRM_SUBSCRIBERS_ADDRESS_LIST]:
    'Ubicar el domicilio del suscriptor desde el listado para despachar trabajo.',
  [AccessPermissionKey.CRM_SUBSCRIBERS_DOCUMENT_LIST]:
    'Distinguir al titular en el listado por los últimos dígitos de su documento.',
  [AccessPermissionKey.CRM_SUBSCRIBERS_PERSONAL_READ]:
    'Consultar los datos complementarios del suscriptor para gestionar su servicio.',
};

/** Finalidades de producto de las claves de la ola 5 con datos personales (validez legal: P-4). */
const CRM_OLA5_PERSONAL_DATA_PURPOSES: Readonly<Partial<Record<AccessPermissionKey, string>>> = {
  [AccessPermissionKey.CRM_EXPEDIENTES_LIST]:
    'Ubicar al prospecto en el listado de oportunidades para darle seguimiento comercial.',
  [AccessPermissionKey.CRM_EXPEDIENTES_CONSENTS_MANAGE]:
    'Registrar la autorización del prospecto para tratar sus datos personales.',
  [AccessPermissionKey.CRM_EXPEDIENTES_CONSENTS_REVOKE]:
    'Registrar la revocación de la autorización del titular para tratar sus datos personales.',
  [AccessPermissionKey.CRM_EXPEDIENTES_SUPPORTS_READ]:
    'Consultar los documentos de identidad y de soporte del prospecto para validar su solicitud.',
  [AccessPermissionKey.CRM_EXPEDIENTES_COVERAGE_READ]:
    'Consultar las verificaciones de cobertura hechas a la dirección del prospecto.',
  [AccessPermissionKey.CRM_EXPEDIENTES_COVERAGE_CHECK]:
    'Verificar si la dirección del prospecto tiene cobertura del servicio.',
  [AccessPermissionKey.CRM_CONTRACTS_READ]:
    'Consultar los contratos de los suscriptores y su dirección de instalación para atender el servicio.',
  [AccessPermissionKey.CRM_CONTRACTS_MANAGE]:
    'Crear y actualizar el contrato del suscriptor con su dirección de instalación.',
  [AccessPermissionKey.CRM_CONTRACTS_SIGN]:
    'Generar el contrato del titular y recoger su firma durante la visita de instalación.',
  [AccessPermissionKey.CRM_QUOTES_READ]:
    'Consultar las cotizaciones hechas a los clientes y prospectos.',
  [AccessPermissionKey.CRM_QUOTES_MANAGE]:
    'Preparar y actualizar las cotizaciones hechas a los clientes y prospectos.',
};

export const PERSONAL_DATA_PERMISSION_PURPOSES: Readonly<
  Partial<Record<AccessPermissionKey, string>>
> = {
  [AccessPermissionKey.CRM_SUBSCRIBERS_READ]:
    'Consultar la ficha del suscriptor para prestar y gestionar el servicio contratado.',
  ...CRM_SUBSCRIBERS_PERSONAL_DATA_PURPOSES,
  [AccessPermissionKey.CRM_SUBSCRIBERS_DOCUMENT_READ]:
    'Ver y registrar el documento del titular para identificarlo en la relación con la empresa.',
  [AccessPermissionKey.CRM_BLOCKED_DATA_READ]:
    'Consultar datos de titulares con tratamiento bloqueado cuando la gestión lo exige.',
  [AccessPermissionKey.CRM_EXPEDIENTES_READ]:
    'Consultar los datos del prospecto para evaluar y preparar la venta del servicio.',
  [AccessPermissionKey.CRM_EXPEDIENTES_MANAGE]:
    'Registrar los datos del prospecto y sus soportes para preparar la venta del servicio.',
  ...CRM_OLA5_PERSONAL_DATA_PURPOSES,
  [AccessPermissionKey.USERS_READ]:
    'Consultar los datos de contacto del personal interno para coordinar la operación.',
  [AccessPermissionKey.USERS_MANAGE]:
    'Crear y administrar las cuentas del personal interno de la empresa.',
  [AccessPermissionKey.USERS_EXPORT]:
    'Exportar el listado del personal interno para su gestión administrativa.',
  [AccessPermissionKey.USERS_SECURITY_READ]:
    'Consultar el estado de seguridad de las cuentas del personal interno para revisar su acceso.',
  [AccessPermissionKey.USERS_DATA_MANAGE]:
    'Mantener al día los datos de contacto del personal interno de la empresa.',
  [AccessPermissionKey.INVENTORY_OWN_UNIT_CONFIRM]:
    'Mostrar a cada integrante quiénes comparten su unidad móvil y registrar lo que confirma.',
  [AccessPermissionKey.INVENTORY_MOBILE_UNITS_MANAGE]:
    'Registrar qué personal integra cada unidad móvil y responde por lo que tiene.',
  [AccessPermissionKey.AUDIT_LOGS_READ]:
    'Consultar quién hizo qué en el sistema para controlar su uso y revisar incidentes.',
  [AccessPermissionKey.AUDIT_LOGS_EXPORT]:
    'Exportar el historial de auditoría para revisarlo fuera del sistema.',
  [AccessPermissionKey.PARTIES_READ]:
    'Consultar los datos de los terceros y sus contactos para gestionar la relación con ellos.',
  [AccessPermissionKey.PARTIES_MANAGE]:
    'Registrar y mantener los datos de los terceros y sus contactos para gestionar la relación con ellos.',
  [AccessPermissionKey.MIGRATION_CLIENTS_IMPORT_MANAGE]:
    'Importar los datos de los clientes desde otro sistema al iniciar la operación.',
  [AccessPermissionKey.MIGRATION_USERS_IMPORT_MANAGE]:
    'Importar las cuentas del personal desde otro sistema al iniciar la operación.',
  [AccessPermissionKey.PRIVACY_READ]:
    'Consultar las autorizaciones y solicitudes de los titulares para responderlas.',
  [AccessPermissionKey.PRIVACY_MANAGE]:
    'Tramitar las solicitudes de los titulares sobre sus datos personales.',
  [AccessPermissionKey.PRIVACY_REQUESTS_SENSITIVE_READ]:
    'Verificar la identidad del solicitante y la evidencia al responder las solicitudes de los titulares.',
  [AccessPermissionKey.ASSURANCE_TICKETS_READ]:
    'Consultar los casos de soporte de los clientes para darles seguimiento.',
  [AccessPermissionKey.ASSURANCE_TICKETS_MANAGE]:
    'Registrar y atender los casos de soporte de los clientes.',
  [AccessPermissionKey.ASSURANCE_TICKETS_READ_ASSIGNED]:
    'Consultar los casos de soporte asignados al usuario para darles seguimiento.',
  [AccessPermissionKey.ASSURANCE_TICKETS_INTERNAL_COMMENTS_READ]:
    'Consultar las notas internas de los casos de soporte para darles continuidad.',
  [AccessPermissionKey.ASSURANCE_TICKETS_MANAGE_ASSIGNED]:
    'Registrar y atender los casos de soporte asignados al usuario.',
  [AccessPermissionKey.BILLING_PAYMENTS_READ]:
    'Consultar los pagos de los clientes para conciliar su cuenta.',
  [AccessPermissionKey.BILLING_PAYMENTS_REGISTER]:
    'Registrar los pagos de los clientes y enviarles su comprobante.',
  [AccessPermissionKey.BILLING_INVOICES_READ]:
    'Consultar los documentos de cobro emitidos a los clientes.',
  [AccessPermissionKey.BILLING_INVOICES_MANAGE]:
    'Generar, emitir y enviar los documentos de cobro de los clientes.',
  [AccessPermissionKey.BILLING_POLICY_MANAGE]:
    'Configurar las reglas de cobro que se aplican a los contratos de los clientes.',
  [AccessPermissionKey.BILLING_COURTESIES_MANAGE]:
    'Otorgar y anular cortesías sobre los cobros de los clientes.',
  [AccessPermissionKey.OPERATIONS_EXECUTION_ORDERS_READ]:
    'Consultar las órdenes de trabajo con la dirección y el contacto del cliente.',
  [AccessPermissionKey.OPERATIONS_EXECUTION_ORDERS_READ_ASSIGNED]:
    'Consultar las órdenes de trabajo asignadas, con la dirección y el contacto del cliente.',
  [AccessPermissionKey.OPERATIONS_EXECUTION_ORDERS_EXECUTE]:
    'Ejecutar las órdenes de trabajo en el domicilio del cliente y registrar sus evidencias.',
  [AccessPermissionKey.OPERATIONS_EXECUTION_ORDERS_SUPERVISE]:
    'Despachar y supervisar las órdenes de trabajo en el domicilio de los clientes.',
  [AccessPermissionKey.WFM_SCHEDULE_READ]:
    'Consultar la agenda de visitas con la dirección del cliente.',
  // Ola 8 (SR8-07): `schedule.manage` y `work_orders.execute` devuelven la dirección del cliente.
  [AccessPermissionKey.WFM_SCHEDULE_MANAGE]:
    'Registrar las solicitudes de visita al domicilio de los clientes.',
  [AccessPermissionKey.WFM_WORK_ORDERS_EXECUTE]:
    'Ejecutar las visitas en el domicilio del cliente y registrar su resultado.',
  [AccessPermissionKey.WFM_DISPATCH_READ]:
    'Coordinar la agenda de visitas de todo el personal en el domicilio de los clientes.',
  [AccessPermissionKey.WFM_DISPATCH_MANAGE]:
    'Reprogramar y supervisar las visitas del personal en el domicilio de los clientes.',
  [AccessPermissionKey.WFM_VISIT_REQUESTS_READ]:
    'Consultar las solicitudes de visita de los clientes para darles seguimiento.',
  [AccessPermissionKey.WFM_VISIT_REQUESTS_MANAGE]:
    'Gestionar y agendar las solicitudes de visita de los clientes.',
  [AccessPermissionKey.WFM_PLANNING_READ]:
    'Consultar los datos de contacto del personal operativo para asignarle visitas.',
  [AccessPermissionKey.WFM_EVENTUALITIES_MANAGE]:
    'Registrar las ausencias y eventualidades del personal para planear la agenda.',
  [AccessPermissionKey.PORTAL_SEARCH_USE]:
    'Buscar clientes y documentos por nombre o identificador para atenderlos.',
  [AccessPermissionKey.INVENTORY_PURCHASING_READ]:
    'Consultar los proveedores y sus contactos de compra.',
  [AccessPermissionKey.INVENTORY_PURCHASING_MANAGE]:
    'Registrar proveedores y sus contactos para gestionar las compras.',
  [AccessPermissionKey.NETWORK_PROVISIONING_READ]:
    'Consultar el aprovisionamiento del servicio del cliente en la red.',
  [AccessPermissionKey.NETWORK_PROVISIONING_EXECUTE]:
    'Asignar y liberar los recursos de red del servicio del cliente.',
  [AccessPermissionKey.NETWORK_PROVISIONING_CERTIFY]:
    'Certificar la instalación del servicio del cliente con sus evidencias.',
  [AccessPermissionKey.NETWORK_PROVISIONING_REGULARIZE]:
    'Regularizar los datos de red del servicio del cliente.',
  [AccessPermissionKey.OPERATIONS_TASKS_READ]:
    'Consultar las tareas operativas y a sus responsables.',
  [AccessPermissionKey.OPERATIONS_TASKS_READ_ASSIGNED]:
    'Consultar las tareas que el usuario tiene asignadas para ejecutarlas.',
  [AccessPermissionKey.OPERATIONS_TASKS_READ_OWN]:
    'Consultar las instalaciones que el usuario solicitó desde CRM para darles seguimiento.',
  [AccessPermissionKey.OPERATIONS_TASKS_CREATE]: 'Crear tareas operativas para el personal.',
  [AccessPermissionKey.OPERATIONS_TASKS_CREATE_CRM_INSTALLATION]:
    'Solicitar la instalación del servicio a un prospecto o a un suscriptor.',
  [AccessPermissionKey.OPERATIONS_TASKS_MANAGE]:
    'Asignar y actualizar tareas operativas al personal.',
  [AccessPermissionKey.OPERATIONS_TASKS_TRANSITION]:
    'Actualizar el estado de las tareas operativas.',
  [AccessPermissionKey.OPERATIONS_TASKS_TRANSITION_ASSIGNED]:
    'Actualizar el estado de las tareas que el usuario tiene asignadas.',
};

const K = AccessPermissionKey;

/**
 * Claves de CRM Suscriptores de cada plantilla (ADR-120 D7.2, ola 1): cada categoría conserva lo
 * que hoy le admite cada techo, también en campos. El técnico recibe el alcance «asignados»
 * (P-2) y `personal.read`, que solo se ve dentro de esa ficha. HR y CONTRACTOR no reciben
 * ninguna (P-1); el administrador puede darlas en un rol de empresa con su finalidad. La
 * migración tenant 228 aplica las mismas listas.
 */
export const CRM_SUBSCRIBERS_TEMPLATE_KEYS: Readonly<
  Record<
    'NOC' | 'SUPPORT' | 'SALES' | 'TECHNICIAN' | 'ACCOUNTANT' | 'AUDITOR',
    AccessPermissionKey[]
  >
> = {
  [UserRole.NOC]: [
    K.CRM_SUBSCRIBERS_LIST,
    K.CRM_SUBSCRIBERS_LOOKUP,
    K.CRM_SUBSCRIBERS_NOTES_READ,
    K.CRM_SUBSCRIBERS_TAGS_READ,
    K.CRM_BILLING_CYCLES_READ,
  ],
  [UserRole.SUPPORT]: [
    K.CRM_SUBSCRIBERS_LIST,
    K.CRM_SUBSCRIBERS_LOOKUP,
    K.CRM_SUBSCRIBERS_READ,
    K.CRM_SUBSCRIBERS_LIFECYCLE_READ,
    K.CRM_SUBSCRIBERS_LIFECYCLE_NOTE_READ,
    K.CRM_SUBSCRIBERS_DOCUMENTS_READ,
    K.CRM_SUBSCRIBERS_NOTES_READ,
    K.CRM_SUBSCRIBERS_TAGS_READ,
    K.CRM_BILLING_CYCLES_READ,
    K.CRM_SUBSCRIBERS_STATUS_MANAGE,
    K.CRM_SUBSCRIBERS_ANNOTATE,
    K.CRM_SUBSCRIBERS_CONTACT_READ,
    K.CRM_SUBSCRIBERS_CONTACT_LIST,
    K.CRM_SUBSCRIBERS_ADDRESS_READ,
    K.CRM_SUBSCRIBERS_ADDRESS_LIST,
    K.CRM_SUBSCRIBERS_DOCUMENT_LIST,
    K.CRM_SUBSCRIBERS_PERSONAL_READ,
  ],
  [UserRole.SALES]: [
    K.CRM_SUBSCRIBERS_LIST,
    K.CRM_SUBSCRIBERS_LOOKUP,
    K.CRM_SUBSCRIBERS_READ,
    K.CRM_SUBSCRIBERS_LIFECYCLE_READ,
    K.CRM_SUBSCRIBERS_LIFECYCLE_NOTE_READ,
    K.CRM_SUBSCRIBERS_DASHBOARD_READ,
    K.CRM_SUBSCRIBERS_DOCUMENTS_READ,
    K.CRM_SUBSCRIBERS_NOTES_READ,
    K.CRM_SUBSCRIBERS_TAGS_READ,
    K.CRM_BILLING_CYCLES_READ,
    K.CRM_SUBSCRIBERS_CREATE,
    K.CRM_SUBSCRIBERS_ANNOTATE,
    K.CRM_SUBSCRIBERS_CONTACT_READ,
    K.CRM_SUBSCRIBERS_ADDRESS_READ,
    K.CRM_SUBSCRIBERS_PERSONAL_READ,
  ],
  [UserRole.TECHNICIAN]: [
    K.CRM_SUBSCRIBERS_READ_ASSIGNED,
    K.CRM_SUBSCRIBERS_NOTES_READ_ASSIGNED,
    K.CRM_SUBSCRIBERS_TAGS_READ,
    K.CRM_SUBSCRIBERS_CONTACT_READ_ASSIGNED,
    K.CRM_SUBSCRIBERS_ADDRESS_READ_ASSIGNED,
    K.CRM_SUBSCRIBERS_PERSONAL_READ,
  ],
  [UserRole.ACCOUNTANT]: [
    K.CRM_SUBSCRIBERS_LIST,
    K.CRM_SUBSCRIBERS_LOOKUP,
    K.CRM_SUBSCRIBERS_READ,
    K.CRM_SUBSCRIBERS_LIFECYCLE_READ,
    K.CRM_SUBSCRIBERS_LIFECYCLE_NOTE_READ,
    K.CRM_SUBSCRIBERS_DASHBOARD_READ,
    K.CRM_SUBSCRIBERS_DOCUMENTS_READ,
    K.CRM_SUBSCRIBERS_NOTES_READ,
    K.CRM_SUBSCRIBERS_TAGS_READ,
    K.CRM_SUBSCRIBERS_TAX_READ,
    K.CRM_SUBSCRIBERS_TAX_MANAGE,
    K.CRM_BILLING_CYCLES_READ,
    K.CRM_SUBSCRIBERS_CONTACT_READ,
    K.CRM_SUBSCRIBERS_ADDRESS_READ,
    K.CRM_SUBSCRIBERS_DOCUMENT_LIST,
    K.CRM_SUBSCRIBERS_PERSONAL_READ,
  ],
  [UserRole.AUDITOR]: [
    K.CRM_SUBSCRIBERS_READ,
    K.CRM_SUBSCRIBERS_LIFECYCLE_READ,
    K.CRM_SUBSCRIBERS_DOCUMENTS_READ,
    K.CRM_SUBSCRIBERS_NOTES_READ,
    K.CRM_SUBSCRIBERS_TAGS_READ,
    K.CRM_BILLING_CYCLES_READ,
    K.CRM_SUBSCRIBERS_CONTACT_READ,
    K.CRM_SUBSCRIBERS_ADDRESS_READ,
    K.CRM_SUBSCRIBERS_PERSONAL_READ,
  ],
};

/**
 * P-2: la plantilla del técnico solo trae el alcance «asignados», pero el administrador puede
 * habilitarle «todos» en un rol de empresa: estas claves son asignables al técnico y no van en su
 * plantilla.
 */
export const TECHNICIAN_ASSIGNABLE_ALL_SCOPE_KEYS: readonly AccessPermissionKey[] = [
  K.CRM_SUBSCRIBERS_READ,
  K.CRM_SUBSCRIBERS_NOTES_READ,
  K.CRM_SUBSCRIBERS_CONTACT_READ,
  K.CRM_SUBSCRIBERS_ADDRESS_READ,
];

/**
 * `organization.sites.read` solo está en NOC, SUPPORT, ACCOUNTANT y HR: es el techo que tenían las
 * tres rutas de sedes y contrato del operador (ADR-120 ola 3, D-4; migración tenant 231).
 * Comercial e impuestos (ola 6, migración 234): una clave por techo; ACCOUNTANT cambia
 * `commercial.catalog.manage` por `commercial.pricing.manage`, y la estructura del catálogo y el
 * borrado de definiciones tributarias quedan solo en ADMIN.
 * Gobierno y transversales (ola 7, migración 235): SUPPORT, HR y AUDITOR dejan de llevar
 * `users.read`, y AUDITOR las dos lecturas de access-control; el techo `@Roles(ADMIN)` ya las dejaba
 * sin efecto. NOC, SUPPORT y ACCOUNTANT reciben `tenant.read` y `media.generic.read`, y AUDITOR
 * `audit.logs.read`: el techo de hoy de esas rutas. AUDITOR recibe también `crm.subscribers.lookup`
 * para conservar la búsqueda por documento de expedientes y oportunidades (D-8bis).
 * WFM y búsqueda global (ola 8, migración 236): una clave por techo de hoy. NOC y SUPPORT reciben
 * además `wfm.work_orders.execute` (techo T-C) y CONTRACTOR conserva solo lo suyo más
 * `wfm.planning.read`. `portal.search.use` va en todas salvo HR, como el techo de hoy.
 */
export const ROLE_ASSIGNABLE_PERMISSION_MATRIX_V2: Record<UserRole, AccessPermissionKey[]> = {
  [UserRole.ADMIN]: [...ADMIN_FULL_ACCESS_PERMISSIONS],
  [UserRole.NOC]: [
    AccessPermissionKey.SETTINGS_READ,
    AccessPermissionKey.PRIVACY_REFERENCE_READ,
    AccessPermissionKey.TENANT_READ,
    AccessPermissionKey.MEDIA_GENERIC_READ,
    AccessPermissionKey.ORGANIZATION_SITES_READ,
    AccessPermissionKey.WFM_SCHEDULE_READ,
    AccessPermissionKey.WFM_WORK_ORDERS_EXECUTE,
    AccessPermissionKey.WFM_DISPATCH_READ,
    AccessPermissionKey.WFM_DISPATCH_MANAGE,
    AccessPermissionKey.WFM_VISIT_REQUESTS_READ,
    AccessPermissionKey.WFM_VISIT_REQUESTS_MANAGE,
    AccessPermissionKey.WFM_PLANNING_READ,
    AccessPermissionKey.PORTAL_SEARCH_USE,
    AccessPermissionKey.OPERATIONS_EXECUTION_ORDERS_READ,
    AccessPermissionKey.OPERATIONS_EXECUTION_ORDERS_SUPERVISE,
    AccessPermissionKey.OPERATIONS_EXECUTION_ORDERS_RECONCILE,
    AccessPermissionKey.OPERATIONS_EXECUTION_ORDERS_RELAY_HEALTH_READ,
    AccessPermissionKey.OPERATIONS_TASKS_READ,
    AccessPermissionKey.OPERATIONS_TASKS_CREATE,
    AccessPermissionKey.OPERATIONS_TASKS_MANAGE,
    AccessPermissionKey.OPERATIONS_TASKS_TRANSITION,
    AccessPermissionKey.CRM_EXPEDIENTES_LIST,
    AccessPermissionKey.ASSURANCE_TICKETS_READ,
    AccessPermissionKey.ASSURANCE_TICKETS_INTERNAL_COMMENTS_READ,
    AccessPermissionKey.ASSURANCE_DASHBOARD_READ,
    AccessPermissionKey.ASSURANCE_DASHBOARD_SERIES_READ,
    AccessPermissionKey.ASSURANCE_SLA_POLICIES_READ,
    AccessPermissionKey.ASSURANCE_TICKETS_MANAGE,
    AccessPermissionKey.INVENTORY_STOCK_READ,
    AccessPermissionKey.INVENTORY_STOCK_MANAGE,
    AccessPermissionKey.INVENTORY_PURCHASING_READ,
    AccessPermissionKey.INVENTORY_COSTS_READ,
    AccessPermissionKey.INVENTORY_PURCHASING_MANAGE,
    AccessPermissionKey.COMMERCIAL_CATALOG_READ,
    AccessPermissionKey.NETWORK_CATALOG_READ,
    AccessPermissionKey.NETWORK_CATALOG_MANAGE,
    AccessPermissionKey.NETWORK_PROVISIONING_READ,
    AccessPermissionKey.NETWORK_PROVISIONING_EXECUTE,
    AccessPermissionKey.NETWORK_PROVISIONING_CERTIFY,
    AccessPermissionKey.NETWORK_PROVISIONING_REGULARIZE,
    AccessPermissionKey.CRM_CONTRACTS_PENDING_SIGNATURE_NOTIFY,
    ...CRM_SUBSCRIBERS_TEMPLATE_KEYS[UserRole.NOC],
  ],
  [UserRole.SUPPORT]: [
    AccessPermissionKey.SETTINGS_READ,
    AccessPermissionKey.PRIVACY_REFERENCE_READ,
    AccessPermissionKey.TENANT_READ,
    AccessPermissionKey.MEDIA_GENERIC_READ,
    AccessPermissionKey.ORGANIZATION_SITES_READ,
    AccessPermissionKey.BILLING_INVOICES_READ,
    AccessPermissionKey.BILLING_PAYMENTS_READ,
    AccessPermissionKey.WFM_SCHEDULE_READ,
    AccessPermissionKey.WFM_WORK_ORDERS_EXECUTE,
    AccessPermissionKey.WFM_DISPATCH_READ,
    AccessPermissionKey.WFM_DISPATCH_MANAGE,
    AccessPermissionKey.WFM_VISIT_REQUESTS_READ,
    AccessPermissionKey.WFM_VISIT_REQUESTS_MANAGE,
    AccessPermissionKey.WFM_PLANNING_READ,
    AccessPermissionKey.PORTAL_SEARCH_USE,
    AccessPermissionKey.OPERATIONS_EXECUTION_ORDERS_READ,
    AccessPermissionKey.OPERATIONS_TASKS_READ,
    AccessPermissionKey.OPERATIONS_TASKS_CREATE,
    AccessPermissionKey.OPERATIONS_TASKS_MANAGE,
    AccessPermissionKey.OPERATIONS_TASKS_TRANSITION,
    AccessPermissionKey.CRM_SUBSCRIBERS_DOCUMENT_READ,
    AccessPermissionKey.CRM_EXPEDIENTES_LIST,
    AccessPermissionKey.CRM_EXPEDIENTES_READ,
    AccessPermissionKey.CRM_EXPEDIENTES_MANAGE,
    AccessPermissionKey.CRM_EXPEDIENTES_SUPPORTS_READ,
    AccessPermissionKey.CRM_EXPEDIENTES_RESPONSIBILITY_READ,
    AccessPermissionKey.CRM_EXPEDIENTES_RESPONSIBILITY_MANAGE,
    AccessPermissionKey.CRM_EXPEDIENTES_ATTRIBUTION_READ,
    AccessPermissionKey.CRM_CONTRACTS_READ,
    AccessPermissionKey.CRM_CONTRACTS_MANAGE,
    AccessPermissionKey.CRM_QUOTES_READ,
    AccessPermissionKey.CRM_QUOTES_MANAGE,
    AccessPermissionKey.ASSURANCE_TICKETS_READ,
    AccessPermissionKey.ASSURANCE_TICKETS_INTERNAL_COMMENTS_READ,
    AccessPermissionKey.ASSURANCE_DASHBOARD_READ,
    AccessPermissionKey.ASSURANCE_DASHBOARD_SERIES_READ,
    AccessPermissionKey.ASSURANCE_SLA_POLICIES_READ,
    AccessPermissionKey.ASSURANCE_TICKETS_MANAGE,
    AccessPermissionKey.INVENTORY_STOCK_READ,
    AccessPermissionKey.INVENTORY_STOCK_MANAGE,
    AccessPermissionKey.INVENTORY_PURCHASING_READ,
    AccessPermissionKey.INVENTORY_COSTS_READ,
    AccessPermissionKey.INVENTORY_PURCHASING_MANAGE,
    AccessPermissionKey.COMMERCIAL_CATALOG_READ,
    AccessPermissionKey.COMMERCIAL_OFFERS_READ,
    AccessPermissionKey.COMMERCIAL_COMPATIBILITY_READ,
    ...CRM_SUBSCRIBERS_TEMPLATE_KEYS[UserRole.SUPPORT],
  ],
  [UserRole.SALES]: [
    AccessPermissionKey.SETTINGS_READ,
    AccessPermissionKey.PRIVACY_REFERENCE_READ,
    AccessPermissionKey.BILLING_INVOICES_READ,
    AccessPermissionKey.BILLING_PAYMENTS_READ,
    AccessPermissionKey.BILLING_DASHBOARD_READ,
    AccessPermissionKey.WFM_VISIT_REQUESTS_READ,
    AccessPermissionKey.WFM_VISIT_REQUESTS_MANAGE,
    AccessPermissionKey.WFM_PLANNING_READ,
    AccessPermissionKey.PORTAL_SEARCH_USE,
    AccessPermissionKey.OPERATIONS_TASKS_READ_OWN,
    AccessPermissionKey.OPERATIONS_TASKS_CREATE_CRM_INSTALLATION,
    AccessPermissionKey.CRM_SUBSCRIBERS_DOCUMENT_READ,
    AccessPermissionKey.CRM_EXPEDIENTES_LIST,
    AccessPermissionKey.CRM_EXPEDIENTES_READ,
    AccessPermissionKey.CRM_EXPEDIENTES_MANAGE,
    AccessPermissionKey.CRM_EXPEDIENTES_TRANSITION,
    AccessPermissionKey.CRM_EXPEDIENTES_CONSENTS_MANAGE,
    AccessPermissionKey.CRM_EXPEDIENTES_SUPPORTS_READ,
    AccessPermissionKey.CRM_EXPEDIENTES_COVERAGE_READ,
    AccessPermissionKey.CRM_EXPEDIENTES_COVERAGE_CHECK,
    AccessPermissionKey.CRM_EXPEDIENTES_RESPONSIBILITY_READ,
    AccessPermissionKey.CRM_EXPEDIENTES_RESPONSIBILITY_MANAGE,
    AccessPermissionKey.CRM_EXPEDIENTES_ATTRIBUTION_READ,
    AccessPermissionKey.CRM_CONTRACTS_READ,
    AccessPermissionKey.CRM_CONTRACTS_MANAGE,
    AccessPermissionKey.CRM_QUOTES_READ,
    AccessPermissionKey.CRM_QUOTES_MANAGE,
    AccessPermissionKey.CRM_QUOTES_ACCEPT,
    AccessPermissionKey.COMMERCIAL_CATALOG_READ,
    AccessPermissionKey.COMMERCIAL_OFFERS_READ,
    AccessPermissionKey.COMMERCIAL_PRICES_READ,
    AccessPermissionKey.COMMERCIAL_COMPATIBILITY_READ,
    AccessPermissionKey.TAXATION_SIMULATE,
    ...CRM_SUBSCRIBERS_TEMPLATE_KEYS[UserRole.SALES],
  ],
  [UserRole.TECHNICIAN]: [
    AccessPermissionKey.SETTINGS_READ,
    AccessPermissionKey.PRIVACY_REFERENCE_READ,
    AccessPermissionKey.WFM_SCHEDULE_READ,
    AccessPermissionKey.WFM_WORK_ORDERS_EXECUTE,
    AccessPermissionKey.WFM_PLANNING_READ,
    AccessPermissionKey.PORTAL_SEARCH_USE,
    AccessPermissionKey.OPERATIONS_EXECUTION_ORDERS_READ_ASSIGNED,
    AccessPermissionKey.OPERATIONS_EXECUTION_ORDERS_EXECUTE,
    AccessPermissionKey.OPERATIONS_TASKS_READ_ASSIGNED,
    AccessPermissionKey.OPERATIONS_TASKS_TRANSITION_ASSIGNED,
    AccessPermissionKey.ASSURANCE_TICKETS_READ_ASSIGNED,
    AccessPermissionKey.INVENTORY_STOCK_READ,
    AccessPermissionKey.INVENTORY_OWN_UNIT_CONFIRM,
    AccessPermissionKey.CRM_EXPEDIENTES_COVERAGE_CHECK,
    AccessPermissionKey.CRM_EXPEDIENTES_RESPONSIBILITY_READ,
    AccessPermissionKey.CRM_EXPEDIENTES_RESPONSIBILITY_MANAGE,
    AccessPermissionKey.CRM_CONTRACTS_SIGN,
    ...CRM_SUBSCRIBERS_TEMPLATE_KEYS[UserRole.TECHNICIAN],
    ...TECHNICIAN_ASSIGNABLE_ALL_SCOPE_KEYS,
  ],
  [UserRole.ACCOUNTANT]: [
    AccessPermissionKey.SETTINGS_READ,
    AccessPermissionKey.PRIVACY_REFERENCE_READ,
    AccessPermissionKey.TENANT_READ,
    AccessPermissionKey.MEDIA_GENERIC_READ,
    AccessPermissionKey.ORGANIZATION_SITES_READ,
    AccessPermissionKey.BILLING_INVOICES_READ,
    AccessPermissionKey.BILLING_INVOICES_MANAGE,
    AccessPermissionKey.BILLING_PAYMENTS_READ,
    AccessPermissionKey.BILLING_PAYMENTS_REGISTER,
    AccessPermissionKey.BILLING_COURTESIES_MANAGE,
    AccessPermissionKey.BILLING_DASHBOARD_READ,
    AccessPermissionKey.PORTAL_SEARCH_USE,
    AccessPermissionKey.CRM_SUBSCRIBERS_DOCUMENT_READ,
    AccessPermissionKey.COMMERCIAL_CATALOG_READ,
    AccessPermissionKey.COMMERCIAL_OFFERS_READ,
    AccessPermissionKey.COMMERCIAL_PRICES_READ,
    AccessPermissionKey.COMMERCIAL_PRICING_MANAGE,
    AccessPermissionKey.TAXATION_READ,
    AccessPermissionKey.TAXATION_MANAGE,
    AccessPermissionKey.TAXATION_SIMULATE,
    AccessPermissionKey.CRM_CONTRACTS_PENDING_SIGNATURE_NOTIFY,
    ...CRM_SUBSCRIBERS_TEMPLATE_KEYS[UserRole.ACCOUNTANT],
  ],
  [UserRole.HR]: [
    AccessPermissionKey.SETTINGS_READ,
    AccessPermissionKey.PRIVACY_REFERENCE_READ,
    AccessPermissionKey.ORGANIZATION_SITES_READ,
  ],
  [UserRole.SUBSCRIBER]: [],
  [UserRole.CONTRACTOR]: [
    AccessPermissionKey.SETTINGS_READ,
    AccessPermissionKey.PRIVACY_REFERENCE_READ,
    AccessPermissionKey.WFM_SCHEDULE_READ,
    AccessPermissionKey.WFM_WORK_ORDERS_EXECUTE,
    AccessPermissionKey.WFM_PLANNING_READ,
    AccessPermissionKey.PORTAL_SEARCH_USE,
    AccessPermissionKey.OPERATIONS_EXECUTION_ORDERS_READ_ASSIGNED,
    AccessPermissionKey.OPERATIONS_EXECUTION_ORDERS_EXECUTE,
    AccessPermissionKey.OPERATIONS_TASKS_READ_ASSIGNED,
    AccessPermissionKey.ASSURANCE_TICKETS_READ_ASSIGNED,
    AccessPermissionKey.INVENTORY_OWN_UNIT_CONFIRM,
  ],
  [UserRole.PARTNER]: [],
  [UserRole.AUDITOR]: [
    AccessPermissionKey.SETTINGS_READ,
    AccessPermissionKey.PRIVACY_REFERENCE_READ,
    AccessPermissionKey.AUDIT_LOGS_READ,
    AccessPermissionKey.PORTAL_SEARCH_USE,
    AccessPermissionKey.BILLING_INVOICES_READ,
    AccessPermissionKey.BILLING_PAYMENTS_READ,
    AccessPermissionKey.CRM_EXPEDIENTES_LIST,
    AccessPermissionKey.CRM_EXPEDIENTES_READ,
    AccessPermissionKey.CRM_EXPEDIENTES_SUPPORTS_READ,
    AccessPermissionKey.CRM_CONTRACTS_READ,
    AccessPermissionKey.CRM_QUOTES_READ,
    AccessPermissionKey.ASSURANCE_TICKETS_READ,
    AccessPermissionKey.ASSURANCE_TICKETS_INTERNAL_COMMENTS_READ,
    AccessPermissionKey.ASSURANCE_DASHBOARD_READ,
    AccessPermissionKey.ASSURANCE_SLA_POLICIES_READ,
    AccessPermissionKey.INVENTORY_STOCK_READ,
    AccessPermissionKey.INVENTORY_PURCHASING_READ,
    AccessPermissionKey.INVENTORY_COSTS_READ,
    AccessPermissionKey.COMMERCIAL_CATALOG_READ,
    AccessPermissionKey.COMMERCIAL_OFFERS_READ,
    AccessPermissionKey.COMMERCIAL_PRICES_READ,
    AccessPermissionKey.COMMERCIAL_COMPATIBILITY_READ,
    AccessPermissionKey.PRIVACY_READ,
    AccessPermissionKey.PRIVACY_MANAGE,
    AccessPermissionKey.PRIVACY_REQUESTS_SENSITIVE_READ,
    ...CRM_SUBSCRIBERS_TEMPLATE_KEYS[UserRole.AUDITOR],
    // Búsqueda por documento de expedientes y oportunidades (ola 7, D-8bis, migración 235). Va aquí
    // y no en la lista de suscriptores: AUDITOR sigue sin `crm.subscribers.list`.
    AccessPermissionKey.CRM_SUBSCRIBERS_LOOKUP,
  ],
  [UserRole.INVESTOR]: [],
  // Sin `inventory.stock.adjust`: el ajuste se concede aparte, con un rol propio. Sin las claves
  // transversales de las demás plantillas (migraciones 253 y 255).
  [UserRole.WAREHOUSE]: [
    AccessPermissionKey.COMMERCIAL_CATALOG_READ,
    AccessPermissionKey.INVENTORY_COSTS_READ,
    AccessPermissionKey.INVENTORY_PURCHASING_MANAGE,
    AccessPermissionKey.INVENTORY_PURCHASING_READ,
    AccessPermissionKey.INVENTORY_STOCK_MANAGE,
    AccessPermissionKey.INVENTORY_STOCK_READ,
    AccessPermissionKey.USERS_READ,
    AccessPermissionKey.INVENTORY_MOBILE_UNITS_MANAGE,
  ],
};

export const MOD00_ACCESS_V2_SYSTEM_ROLE_TEMPLATES: SystemRoleTemplateDefinition[] = [
  {
    name: 'Administrador general',
    description: 'Acceso completo para administrar toda la empresa.',
    purpose: 'Administrar la operación completa de la empresa y su personal.',
    baseRoleConstraint: UserRole.ADMIN,
    // Solo ASSIGNABLE: las claves ADMIN_ONLY las da el acceso completo, no la plantilla (SR-2).
    permissionKeys: v2KeysWithAvailability(AccessPermissionAvailability.ASSIGNABLE),
  },
  {
    name: 'Acceso estándar NOC',
    description: 'Para monitoreo y supervisión operativa de la red y el servicio.',
    purpose: 'Monitorear la red y supervisar la operación del servicio de los clientes.',
    baseRoleConstraint: UserRole.NOC,
    permissionKeys: ROLE_ASSIGNABLE_PERMISSION_MATRIX_V2[UserRole.NOC],
  },
  {
    name: 'Acceso estándar Soporte',
    description: 'Para atención y soporte a clientes.',
    purpose: 'Atender y dar soporte a los clientes sobre su servicio.',
    baseRoleConstraint: UserRole.SUPPORT,
    permissionKeys: ROLE_ASSIGNABLE_PERMISSION_MATRIX_V2[UserRole.SUPPORT],
  },
  {
    name: 'Acceso estándar Comercial',
    description: 'Para gestión comercial y ventas.',
    purpose: 'Gestionar la venta y la relación comercial con los clientes.',
    baseRoleConstraint: UserRole.SALES,
    permissionKeys: ROLE_ASSIGNABLE_PERMISSION_MATRIX_V2[UserRole.SALES],
  },
  {
    name: 'Acceso estándar Técnico',
    description: 'Para agenda y trabajo de campo.',
    purpose: 'Ejecutar el trabajo de campo en el domicilio de los clientes.',
    baseRoleConstraint: UserRole.TECHNICIAN,
    permissionKeys: ROLE_ASSIGNABLE_PERMISSION_MATRIX_V2[UserRole.TECHNICIAN].filter(
      (permissionKey) => !TECHNICIAN_ASSIGNABLE_ALL_SCOPE_KEYS.includes(permissionKey),
    ),
  },
  {
    name: 'Acceso estándar Contable',
    description: 'Para gestión contable y facturación.',
    purpose: 'Gestionar la facturación y los pagos de los clientes.',
    baseRoleConstraint: UserRole.ACCOUNTANT,
    permissionKeys: ROLE_ASSIGNABLE_PERMISSION_MATRIX_V2[UserRole.ACCOUNTANT],
  },
  {
    name: 'Acceso estándar RRHH',
    description: 'Para gestión de talento humano.',
    purpose: 'Gestionar la información del personal interno de la empresa.',
    baseRoleConstraint: UserRole.HR,
    permissionKeys: ROLE_ASSIGNABLE_PERMISSION_MATRIX_V2[UserRole.HR],
  },
  {
    name: 'Acceso estándar Contratista',
    description: 'Para trabajo de campo externo.',
    purpose: 'Ejecutar trabajo de campo externo en el domicilio de los clientes.',
    baseRoleConstraint: UserRole.CONTRACTOR,
    permissionKeys: ROLE_ASSIGNABLE_PERMISSION_MATRIX_V2[UserRole.CONTRACTOR],
  },
  {
    name: 'Acceso estándar Auditoría',
    description: 'Para consulta y auditoría.',
    purpose: 'Consultar la operación para la auditoría interna de la empresa.',
    baseRoleConstraint: UserRole.AUDITOR,
    permissionKeys: ROLE_ASSIGNABLE_PERMISSION_MATRIX_V2[UserRole.AUDITOR].filter(
      (permissionKey) =>
        permissionKey !== AccessPermissionKey.PRIVACY_READ &&
        permissionKey !== AccessPermissionKey.PRIVACY_MANAGE &&
        permissionKey !== AccessPermissionKey.PRIVACY_REQUESTS_SENSITIVE_READ,
    ),
  },
  {
    name: 'Acceso estándar Compras y almacén',
    description: 'Para registrar productos, bodegas, existencias, proveedores y compras.',
    purpose: 'Gestionar las compras y el almacén de la empresa junto con su personal.',
    baseRoleConstraint: UserRole.WAREHOUSE,
    permissionKeys: ROLE_ASSIGNABLE_PERMISSION_MATRIX_V2[UserRole.WAREHOUSE],
  },
];

/**
 * Techo de hoy de cada clave de la ola 2 que la migración 230 puede suspender por usuario
 * (ADR-120 D7.4, SR2-05), sin ADMIN, que lo tiene todo. Debe coincidir con `OLA2_230_CEILINGS`,
 * `OLA3_231_CEILINGS`, `OLA4_232_CEILINGS`, `OLA5_233_CEILINGS`, `OLA6_234_CEILINGS`, `OLA7_235_CEILINGS`, `OLA8_236_CEILINGS`, `INVENTORY_COSTS_249_CEILINGS`, `MOBILE_UNITS_255_CEILINGS` y `WAREHOUSE_253_CEILINGS` (se suma a los anteriores) de las migraciones. Al cambiar de categoría se levantan las suspensiones que la nueva admite.
 */
export const SUSPENSION_CEILINGS: Readonly<
  Partial<Record<AccessPermissionKey, readonly UserRole[]>>
> = {
  [AccessPermissionKey.NETWORK_CATALOG_READ]: [UserRole.NOC],
  [AccessPermissionKey.NETWORK_CATALOG_MANAGE]: [UserRole.NOC],
  [AccessPermissionKey.NETWORK_PROVISIONING_READ]: [UserRole.NOC],
  [AccessPermissionKey.NETWORK_PROVISIONING_EXECUTE]: [UserRole.NOC],
  [AccessPermissionKey.NETWORK_PROVISIONING_CERTIFY]: [UserRole.NOC],
  [AccessPermissionKey.NETWORK_PROVISIONING_REGULARIZE]: [UserRole.NOC],
  [AccessPermissionKey.PRIVACY_READ]: [UserRole.AUDITOR],
  [AccessPermissionKey.PRIVACY_MANAGE]: [UserRole.AUDITOR],
  [AccessPermissionKey.PRIVACY_REQUESTS_SENSITIVE_READ]: [UserRole.AUDITOR],
  [AccessPermissionKey.MIGRATION_CLIENTS_IMPORT_MANAGE]: [],
  // Ola 3 (migración 231, `OLA3_231_CEILINGS`): claves con un solo techo. `organization.hours.manage`
  // no entra: tenía dos techos y se controla con `db:adr120:ola3-pending` y el corte de despliegue.
  [AccessPermissionKey.BILLING_COURTESIES_MANAGE]: [UserRole.ACCOUNTANT],
  [AccessPermissionKey.BILLING_DASHBOARD_READ]: [UserRole.ACCOUNTANT, UserRole.SALES],
  [AccessPermissionKey.BILLING_INVOICES_MANAGE]: [UserRole.ACCOUNTANT],
  [AccessPermissionKey.BILLING_INVOICES_READ]: [
    UserRole.ACCOUNTANT,
    UserRole.AUDITOR,
    UserRole.SALES,
    UserRole.SUPPORT,
  ],
  [AccessPermissionKey.BILLING_PAYMENTS_READ]: [
    UserRole.ACCOUNTANT,
    UserRole.AUDITOR,
    UserRole.SALES,
    UserRole.SUPPORT,
  ],
  [AccessPermissionKey.BILLING_PAYMENTS_REGISTER]: [
    UserRole.ACCOUNTANT,
    UserRole.AUDITOR,
    UserRole.SALES,
    UserRole.SUPPORT,
  ],
  [AccessPermissionKey.BILLING_POLICY_MANAGE]: [],
  [AccessPermissionKey.INVENTORY_PURCHASING_MANAGE]: [
    UserRole.NOC,
    UserRole.SUPPORT,
    UserRole.WAREHOUSE,
  ],
  [AccessPermissionKey.INVENTORY_PURCHASING_READ]: [
    UserRole.AUDITOR,
    UserRole.NOC,
    UserRole.SUPPORT,
    UserRole.WAREHOUSE,
  ],
  // Migración 249: quien tenía suspendida `inventory.purchasing.read` no gana los costos.
  [AccessPermissionKey.INVENTORY_COSTS_READ]: [
    UserRole.AUDITOR,
    UserRole.NOC,
    UserRole.SUPPORT,
    UserRole.WAREHOUSE,
  ],
  // Migración 255: la hereda quien tenía suspendida `inventory.stock.manage`.
  [AccessPermissionKey.INVENTORY_MOBILE_UNITS_MANAGE]: [UserRole.WAREHOUSE],
  [AccessPermissionKey.INVENTORY_STOCK_ADJUST]: [],
  [AccessPermissionKey.INVENTORY_STOCK_MANAGE]: [
    UserRole.NOC,
    UserRole.SUPPORT,
    UserRole.WAREHOUSE,
  ],
  [AccessPermissionKey.INVENTORY_STOCK_READ]: [
    UserRole.AUDITOR,
    UserRole.NOC,
    UserRole.SUPPORT,
    UserRole.TECHNICIAN,
    UserRole.WAREHOUSE,
  ],
  [AccessPermissionKey.ORGANIZATION_SITES_MANAGE]: [],
  [AccessPermissionKey.ORGANIZATION_SITES_READ]: [
    UserRole.ACCOUNTANT,
    UserRole.HR,
    UserRole.NOC,
    UserRole.SUPPORT,
  ], // Ola 4 (migración 232, `OLA4_232_CEILINGS`): tareas, órdenes de ejecución y soporte. Las claves que no
  // cambian de nombre también entran: llegan por cualquier perfil, plantillas incluidas.
  [AccessPermissionKey.OPERATIONS_TASKS_READ]: [UserRole.NOC, UserRole.SUPPORT],
  [AccessPermissionKey.OPERATIONS_TASKS_READ_ASSIGNED]: [UserRole.TECHNICIAN, UserRole.CONTRACTOR],
  [AccessPermissionKey.OPERATIONS_TASKS_READ_OWN]: [UserRole.SALES],
  [AccessPermissionKey.OPERATIONS_TASKS_CREATE]: [UserRole.NOC, UserRole.SUPPORT],
  [AccessPermissionKey.OPERATIONS_TASKS_CREATE_CRM_INSTALLATION]: [UserRole.SALES],
  [AccessPermissionKey.OPERATIONS_TASKS_MANAGE]: [UserRole.NOC, UserRole.SUPPORT],
  [AccessPermissionKey.OPERATIONS_TASKS_TRANSITION]: [UserRole.NOC, UserRole.SUPPORT],
  [AccessPermissionKey.OPERATIONS_TASKS_TRANSITION_ASSIGNED]: [UserRole.TECHNICIAN],
  [AccessPermissionKey.OPERATIONS_EXECUTION_ORDERS_READ]: [UserRole.NOC, UserRole.SUPPORT],
  [AccessPermissionKey.OPERATIONS_EXECUTION_ORDERS_READ_ASSIGNED]: [
    UserRole.TECHNICIAN,
    UserRole.CONTRACTOR,
  ],
  [AccessPermissionKey.OPERATIONS_EXECUTION_ORDERS_RELAY_HEALTH_READ]: [UserRole.NOC],
  [AccessPermissionKey.OPERATIONS_EXECUTION_ORDERS_EXECUTE]: [
    UserRole.TECHNICIAN,
    UserRole.CONTRACTOR,
  ],
  [AccessPermissionKey.OPERATIONS_EXECUTION_ORDERS_RECONCILE]: [UserRole.NOC],
  [AccessPermissionKey.OPERATIONS_EXECUTION_ORDERS_SUPERVISE]: [UserRole.NOC, UserRole.SUPPORT],
  [AccessPermissionKey.OPERATIONS_EXECUTION_ORDER_TEMPLATES_READ]: [UserRole.NOC, UserRole.SUPPORT],
  [AccessPermissionKey.OPERATIONS_EXECUTION_ORDER_TEMPLATES_MANAGE]: [UserRole.NOC],
  [AccessPermissionKey.OPERATIONS_EXECUTION_EVENTS_REDRIVE]: [UserRole.NOC],
  [AccessPermissionKey.ASSURANCE_TICKETS_READ]: [UserRole.AUDITOR, UserRole.NOC, UserRole.SUPPORT],
  [AccessPermissionKey.ASSURANCE_TICKETS_READ_ASSIGNED]: [UserRole.TECHNICIAN, UserRole.CONTRACTOR],
  [AccessPermissionKey.ASSURANCE_TICKETS_INTERNAL_COMMENTS_READ]: [
    UserRole.AUDITOR,
    UserRole.NOC,
    UserRole.SUPPORT,
  ],
  [AccessPermissionKey.ASSURANCE_TICKETS_MANAGE]: [UserRole.NOC, UserRole.SUPPORT],
  [AccessPermissionKey.ASSURANCE_TICKETS_MANAGE_ASSIGNED]: [
    UserRole.TECHNICIAN,
    UserRole.CONTRACTOR,
  ],
  [AccessPermissionKey.ASSURANCE_TICKETS_PQR_RECEIVED_AT_CORRECT]: [],
  [AccessPermissionKey.ASSURANCE_DASHBOARD_READ]: [
    UserRole.AUDITOR,
    UserRole.NOC,
    UserRole.SUPPORT,
  ],
  [AccessPermissionKey.ASSURANCE_DASHBOARD_SERIES_READ]: [UserRole.NOC, UserRole.SUPPORT],
  [AccessPermissionKey.ASSURANCE_SLA_POLICIES_READ]: [
    UserRole.AUDITOR,
    UserRole.NOC,
    UserRole.SUPPORT,
  ],
  [AccessPermissionKey.ASSURANCE_SLA_POLICIES_MANAGE]: [],
  // Ola 5 (migración 233, `OLA5_233_CEILINGS`): oportunidades, contratos y cotizaciones. `read` y
  // `manage` cambian de significado; `retry_conversion` ya existía y solo la atendía el administrador.
  [AccessPermissionKey.CRM_EXPEDIENTES_LIST]: [
    UserRole.AUDITOR,
    UserRole.NOC,
    UserRole.SALES,
    UserRole.SUPPORT,
  ],
  [AccessPermissionKey.CRM_EXPEDIENTES_READ]: [UserRole.AUDITOR, UserRole.SALES, UserRole.SUPPORT],
  [AccessPermissionKey.CRM_EXPEDIENTES_MANAGE]: [UserRole.SALES, UserRole.SUPPORT],
  [AccessPermissionKey.CRM_EXPEDIENTES_TRANSITION]: [UserRole.SALES],
  [AccessPermissionKey.CRM_EXPEDIENTES_CONSENTS_MANAGE]: [UserRole.SALES],
  [AccessPermissionKey.CRM_EXPEDIENTES_CONSENTS_REVOKE]: [],
  [AccessPermissionKey.CRM_EXPEDIENTES_SUPPORTS_READ]: [
    UserRole.AUDITOR,
    UserRole.SALES,
    UserRole.SUPPORT,
  ],
  [AccessPermissionKey.CRM_EXPEDIENTES_COVERAGE_READ]: [UserRole.SALES],
  [AccessPermissionKey.CRM_EXPEDIENTES_COVERAGE_CHECK]: [UserRole.SALES, UserRole.TECHNICIAN],
  [AccessPermissionKey.CRM_EXPEDIENTES_RESPONSIBILITY_READ]: [
    UserRole.SALES,
    UserRole.SUPPORT,
    UserRole.TECHNICIAN,
  ],
  [AccessPermissionKey.CRM_EXPEDIENTES_RESPONSIBILITY_MANAGE]: [
    UserRole.SALES,
    UserRole.SUPPORT,
    UserRole.TECHNICIAN,
  ],
  [AccessPermissionKey.CRM_EXPEDIENTES_ATTRIBUTION_READ]: [UserRole.SALES, UserRole.SUPPORT],
  [AccessPermissionKey.CRM_EXPEDIENTES_ATTRIBUTION_MANAGE]: [],
  [AccessPermissionKey.CRM_EXPEDIENTES_RETRY_CONVERSION]: [],
  [AccessPermissionKey.CRM_CONTRACTS_READ]: [UserRole.AUDITOR, UserRole.SALES, UserRole.SUPPORT],
  [AccessPermissionKey.CRM_CONTRACTS_MANAGE]: [UserRole.SALES, UserRole.SUPPORT],
  [AccessPermissionKey.CRM_CONTRACTS_OVERRIDE]: [],
  [AccessPermissionKey.CRM_CONTRACTS_SIGN]: [UserRole.SUPPORT, UserRole.TECHNICIAN],
  [AccessPermissionKey.CRM_QUOTES_READ]: [UserRole.AUDITOR, UserRole.SALES, UserRole.SUPPORT],
  [AccessPermissionKey.CRM_QUOTES_MANAGE]: [UserRole.SALES, UserRole.SUPPORT],
  [AccessPermissionKey.CRM_QUOTES_ACCEPT]: [UserRole.SALES],
  [AccessPermissionKey.CRM_SUBSCRIBERS_STATUS_MANAGE]: [UserRole.SUPPORT],
  [AccessPermissionKey.CRM_BILLING_CYCLES_READ]: [
    UserRole.NOC,
    UserRole.SALES,
    UserRole.SUPPORT,
    UserRole.ACCOUNTANT,
    UserRole.AUDITOR,
  ],
  // Ola 6 (migración 234, `OLA6_234_CEILINGS`): comercial e impuestos. `catalog.read` y
  // `catalog.manage` ya existían; impuestos no tenía clave y solo la decidía el rol.
  [AccessPermissionKey.COMMERCIAL_CATALOG_READ]: [
    UserRole.NOC,
    UserRole.SUPPORT,
    UserRole.SALES,
    UserRole.ACCOUNTANT,
    UserRole.AUDITOR,
    UserRole.WAREHOUSE,
  ],
  [AccessPermissionKey.COMMERCIAL_OFFERS_READ]: [
    UserRole.SUPPORT,
    UserRole.SALES,
    UserRole.ACCOUNTANT,
    UserRole.AUDITOR,
  ],
  [AccessPermissionKey.COMMERCIAL_PRICES_READ]: [
    UserRole.SALES,
    UserRole.ACCOUNTANT,
    UserRole.AUDITOR,
  ],
  [AccessPermissionKey.COMMERCIAL_COMPATIBILITY_READ]: [
    UserRole.SUPPORT,
    UserRole.SALES,
    UserRole.AUDITOR,
  ],
  [AccessPermissionKey.COMMERCIAL_CATALOG_MANAGE]: [],
  [AccessPermissionKey.COMMERCIAL_PRICING_MANAGE]: [UserRole.ACCOUNTANT],
  [AccessPermissionKey.TAXATION_READ]: [UserRole.ACCOUNTANT],
  [AccessPermissionKey.TAXATION_MANAGE]: [UserRole.ACCOUNTANT],
  [AccessPermissionKey.TAXATION_DEFINITIONS_DELETE]: [],
  [AccessPermissionKey.TAXATION_SIMULATE]: [UserRole.SALES, UserRole.ACCOUNTANT],
  // Ola 7 (migración 235, `OLA7_235_CEILINGS`): gobierno y transversales. Las tres lecturas que ya
  // existían (`users.read` y las dos de access-control) solo las abría ADMIN por `@Roles`.
  [AccessPermissionKey.USERS_READ]: [UserRole.WAREHOUSE],
  [AccessPermissionKey.USERS_EXPORT]: [],
  [AccessPermissionKey.USERS_SECURITY_READ]: [],
  [AccessPermissionKey.USERS_DATA_MANAGE]: [],
  [AccessPermissionKey.ACCESS_PERMISSIONS_READ]: [],
  [AccessPermissionKey.ACCESS_PROFILES_READ]: [],
  [AccessPermissionKey.SETTINGS_PRIORITY_READ]: [],
  [AccessPermissionKey.AUDIT_LOGS_READ]: [UserRole.AUDITOR],
  [AccessPermissionKey.AUDIT_LOGS_EXPORT]: [],
  [AccessPermissionKey.TENANT_READ]: [UserRole.NOC, UserRole.SUPPORT, UserRole.ACCOUNTANT],
  [AccessPermissionKey.TENANT_SUMMARY_READ]: [],
  [AccessPermissionKey.TENANT_PROFILE_MANAGE]: [],
  [AccessPermissionKey.TENANT_BRANDING_MANAGE]: [],
  [AccessPermissionKey.TENANT_CATALOG_MANAGE]: [],
  [AccessPermissionKey.TENANT_COVERAGE_MANAGE]: [],
  [AccessPermissionKey.MEDIA_GENERIC_READ]: [UserRole.NOC, UserRole.SUPPORT, UserRole.ACCOUNTANT],
  [AccessPermissionKey.PARTIES_READ]: [],
  [AccessPermissionKey.PARTIES_MANAGE]: [],
  // Ola 8 (migración 236, `OLA8_236_CEILINGS`, SR8-04): WFM y búsqueda global. Las tres que ya
  // existían (`schedule.read`, `schedule.manage`, `work_orders.execute`) entran con su techo T-C o T-B.
  [AccessPermissionKey.WFM_SCHEDULE_READ]: [
    UserRole.NOC,
    UserRole.SUPPORT,
    UserRole.TECHNICIAN,
    UserRole.CONTRACTOR,
  ],
  [AccessPermissionKey.WFM_WORK_ORDERS_EXECUTE]: [
    UserRole.NOC,
    UserRole.SUPPORT,
    UserRole.TECHNICIAN,
    UserRole.CONTRACTOR,
  ],
  [AccessPermissionKey.WFM_SCHEDULE_MANAGE]: [UserRole.NOC, UserRole.SUPPORT, UserRole.SALES],
  [AccessPermissionKey.WFM_VISIT_REQUESTS_READ]: [UserRole.NOC, UserRole.SUPPORT, UserRole.SALES],
  [AccessPermissionKey.WFM_VISIT_REQUESTS_MANAGE]: [UserRole.NOC, UserRole.SUPPORT, UserRole.SALES],
  [AccessPermissionKey.WFM_DISPATCH_READ]: [UserRole.NOC, UserRole.SUPPORT],
  [AccessPermissionKey.WFM_DISPATCH_MANAGE]: [UserRole.NOC, UserRole.SUPPORT],
  [AccessPermissionKey.WFM_PLANNING_READ]: [
    UserRole.NOC,
    UserRole.SUPPORT,
    UserRole.SALES,
    UserRole.TECHNICIAN,
    UserRole.CONTRACTOR,
  ],
  [AccessPermissionKey.WFM_EVENTUALITIES_MANAGE]: [],
  [AccessPermissionKey.PORTAL_SEARCH_USE]: [
    UserRole.NOC,
    UserRole.SUPPORT,
    UserRole.SALES,
    UserRole.TECHNICIAN,
    UserRole.ACCOUNTANT,
    UserRole.CONTRACTOR,
    UserRole.AUDITOR,
  ],
};

/**
 * Claves suspendibles: el cálculo de permisos efectivos solo consulta las suspensiones si el
 * usuario recibe alguna de estas claves.
 */
export const SUSPENDABLE_PERMISSION_KEYS = Object.keys(
  SUSPENSION_CEILINGS,
) as readonly AccessPermissionKey[];

/** Claves suspendibles cuyo techo admite la categoría (ADMIN las admite todas). */
export function suspensionKeysAllowedFor(role: string): AccessPermissionKey[] {
  return SUSPENDABLE_PERMISSION_KEYS.filter(
    (key) =>
      role === UserRole.ADMIN ||
      (SUSPENSION_CEILINGS[key] ?? []).some((allowed) => allowed === role),
  );
}
