export enum AccessPermissionKey {
  SETTINGS_READ = 'settings.read',
  SETTINGS_MANAGE = 'settings.manage',
  ORGANIZATION_SITES_READ = 'organization.sites.read',
  ORGANIZATION_SITES_MANAGE = 'organization.sites.manage',
  ORGANIZATION_HOURS_MANAGE = 'organization.hours.manage',
  ORGANIZATION_ASSIGNMENTS_MANAGE = 'organization.assignments.manage',
  USERS_READ = 'users.read',
  USERS_MANAGE = 'users.manage',
  ACCESS_PERMISSIONS_READ = 'access.permissions.read',
  ACCESS_PROFILES_READ = 'access.profiles.read',
  ACCESS_PROFILES_MANAGE = 'access.profiles.manage',
  ACCESS_ASSIGNMENTS_MANAGE = 'access.assignments.manage',
  WFM_SCHEDULE_READ = 'wfm.schedule.read',
  WFM_SCHEDULE_MANAGE = 'wfm.schedule.manage',
  /**
   * @deprecated Usar {@link OPERATIONS_EXECUTION_ORDERS_EXECUTE}.
   * Retirable cuando cero consumidores y Task 10 complete (ver INFORME-MOD11-FLOW-CABLEADO-v1.0.md §9.3).
   */
  WFM_WORK_ORDERS_EXECUTE = 'wfm.work_orders.execute',
  /** Todas las órdenes, con alcance de supervisión (ADR-120 ola 4, D-3). No ejecuta en lo técnico. */
  OPERATIONS_EXECUTION_ORDERS_READ = 'operations.execution_orders.read',
  /** Solo las órdenes asignadas al usuario y la bolsa sin asignar, salvo `CREATED` (ola 4). */
  OPERATIONS_EXECUTION_ORDERS_READ_ASSIGNED = 'operations.execution_orders.read_assigned',
  /** `GET /tasks/execution-orders/health/relay` (ola 4). */
  OPERATIONS_EXECUTION_ORDERS_RELAY_HEALTH_READ = 'operations.execution_orders.relay_health.read',
  /** `GET /tasks/execution-orders/:id/reconciliation`, antes bajo `supervise` (ola 4, SR4-02). */
  OPERATIONS_EXECUTION_ORDERS_RECONCILE = 'operations.execution_orders.reconcile',
  OPERATIONS_EXECUTION_ORDERS_EXECUTE = 'operations.execution_orders.execute',
  OPERATIONS_EXECUTION_ORDERS_SUPERVISE = 'operations.execution_orders.supervise',
  OPERATIONS_EXECUTION_ORDER_TEMPLATES_READ = 'operations.execution_order_templates.read',
  OPERATIONS_EXECUTION_ORDER_TEMPLATES_MANAGE = 'operations.execution_order_templates.manage',
  OPERATIONS_EXECUTION_EVENTS_REDRIVE = 'operations.execution_events.redrive',
  /** Todas las tareas. Hasta la migración 232 también cubría las asignadas y las propias. */
  OPERATIONS_TASKS_READ = 'operations.tasks.read',
  /** Solo las tareas con el usuario como responsable (ADR-120 ola 4). */
  OPERATIONS_TASKS_READ_ASSIGNED = 'operations.tasks.read_assigned',
  /** Solo las instalaciones de origen CRM creadas por el usuario (ola 4). */
  OPERATIONS_TASKS_READ_OWN = 'operations.tasks.read_own',
  /** Alta de tareas de cualquier tipo (ola 4). */
  OPERATIONS_TASKS_CREATE = 'operations.tasks.create',
  /** Alta de tareas con la política comercial: solo instalaciones de origen CRM (ola 4). */
  OPERATIONS_TASKS_CREATE_CRM_INSTALLATION = 'operations.tasks.create_crm_installation',
  /** Editar, asignar y vincular tareas. Hasta la 232 también creaba y transicionaba. */
  OPERATIONS_TASKS_MANAGE = 'operations.tasks.manage',
  /** Cambiar el estado de cualquier tarea a cualquier destino (ola 4). */
  OPERATIONS_TASKS_TRANSITION = 'operations.tasks.transition',
  /** Cambiar el estado de las tareas propias, con los destinos del técnico (ola 4). */
  OPERATIONS_TASKS_TRANSITION_ASSIGNED = 'operations.tasks.transition_assigned',
  /**
   * @deprecated Clave deprecada en MOD00_ACCESS_V2 — nunca asignable.
   * Conservada por estabilidad del enum (HLD §6.6).
   */
  CRM_CUSTOMERS_READ = 'crm.customers.read',
  /**
   * @deprecated Clave deprecada en MOD00_ACCESS_V2 — nunca asignable.
   * Conservada por estabilidad del enum (HLD §6.6).
   */
  CRM_CUSTOMERS_MANAGE = 'crm.customers.manage',
  /**
   * Ficha y 360° de cualquier suscriptor (ADR-120 ola 1). Hasta la migración 228 también daba
   * el listado y la búsqueda; la 228 traduce los perfiles con el significado anterior.
   */
  CRM_SUBSCRIBERS_READ = 'crm.subscribers.read',
  /**
   * @deprecated Dividida en la ola 1 de ADR-120 (migración 228) en las claves de escritura
   * `crm.subscribers.*`. Conservada por estabilidad del enum; inactiva en el catálogo.
   */
  CRM_SUBSCRIBERS_MANAGE = 'crm.subscribers.manage',
  /** Ver y escribir el número de documento completo del titular; sin él la API lo enmascara. */
  CRM_SUBSCRIBERS_DOCUMENT_READ = 'crm.subscribers.document.read',
  // ── Ola 1 de ADR-120: claves congeladas v1.1 de CRM Suscriptores (PRD-MOD00 §4.3.5) ──
  /** Listado, conteos de colas y búsqueda por texto. */
  CRM_SUBSCRIBERS_LIST = 'crm.subscribers.list',
  /** Búsqueda exacta por documento, NIT, correo o teléfono. */
  CRM_SUBSCRIBERS_LOOKUP = 'crm.subscribers.lookup',
  /** Ficha y 360° solo de suscriptores con OT o visita activa del usuario. */
  CRM_SUBSCRIBERS_READ_ASSIGNED = 'crm.subscribers.read_assigned',
  CRM_SUBSCRIBERS_LIFECYCLE_READ = 'crm.subscribers.lifecycle.read',
  /** Nota de cancelación en el historial de ciclo de vida. */
  CRM_SUBSCRIBERS_LIFECYCLE_NOTE_READ = 'crm.subscribers.lifecycle.note.read',
  CRM_SUBSCRIBERS_DASHBOARD_READ = 'crm.subscribers.dashboard.read',
  /** Pestaña de documentos y contratos firmados: lectura y descarga. */
  CRM_SUBSCRIBERS_DOCUMENTS_READ = 'crm.subscribers.documents.read',
  CRM_SUBSCRIBERS_NOTES_READ = 'crm.subscribers.notes.read',
  CRM_SUBSCRIBERS_NOTES_READ_ASSIGNED = 'crm.subscribers.notes.read_assigned',
  CRM_SUBSCRIBERS_TAGS_READ = 'crm.subscribers.tags.read',
  /** Solo `GET tax-profile`; los campos tributarios de ficha y listado siguen con read y list. */
  CRM_SUBSCRIBERS_TAX_READ = 'crm.subscribers.tax.read',
  /** Alta y edición del suscriptor. */
  CRM_SUBSCRIBERS_CREATE = 'crm.subscribers.create',
  CRM_SUBSCRIBERS_DELETE = 'crm.subscribers.delete',
  CRM_SUBSCRIBERS_TAGS_MANAGE = 'crm.subscribers.tags.manage',
  /** Estado del suscriptor y suspender, reactivar o terminar sus servicios y contratos. */
  CRM_SUBSCRIBERS_STATUS_MANAGE = 'crm.subscribers.status.manage',
  /** Alta de notas, asignación y retiro de etiquetas. */
  CRM_SUBSCRIBERS_ANNOTATE = 'crm.subscribers.annotate',
  CRM_SUBSCRIBERS_TAX_MANAGE = 'crm.subscribers.tax.manage',
  /** Alta manual fuera del flujo automático (`manualOverrideReason`). */
  CRM_SUBSCRIBERS_OVERRIDE = 'crm.subscribers.override',
  CRM_BILLING_CYCLES_READ = 'crm.billing_cycles.read',
  CRM_EXPEDIENTES_RETRY_CONVERSION = 'crm.expedientes.retry_conversion',
  /** Grupo Contacto completo en la ficha. */
  CRM_SUBSCRIBERS_CONTACT_READ = 'crm.subscribers.contact.read',
  CRM_SUBSCRIBERS_CONTACT_READ_ASSIGNED = 'crm.subscribers.contact.read_assigned',
  /** Teléfono, teléfono alterno y WhatsApp en el listado (sin correo ni contacto alterno). */
  CRM_SUBSCRIBERS_CONTACT_LIST = 'crm.subscribers.contact.list',
  /** Correo en el listado (v1.1). */
  CRM_SUBSCRIBERS_CONTACT_EMAIL_LIST = 'crm.subscribers.contact.email.list',
  /** Grupo Dirección completo en la ficha. */
  CRM_SUBSCRIBERS_ADDRESS_READ = 'crm.subscribers.address.read',
  CRM_SUBSCRIBERS_ADDRESS_READ_ASSIGNED = 'crm.subscribers.address.read_assigned',
  /** Dirección, barrio, ciudad y departamento en el listado. */
  CRM_SUBSCRIBERS_ADDRESS_LIST = 'crm.subscribers.address.list',
  /** Documento en el listado: enmascarado, completo solo con `document.read`. */
  CRM_SUBSCRIBERS_DOCUMENT_LIST = 'crm.subscribers.document.list',
  /** Fecha de nacimiento, motivo de alta manual y notas comerciales. */
  CRM_SUBSCRIBERS_PERSONAL_READ = 'crm.subscribers.personal.read',
  /** Ficha del expediente, resumen del pipeline y su actividad. Antes (hasta la 233) cubría también el listado. */
  CRM_EXPEDIENTES_READ = 'crm.expedientes.read',
  /** Alta y edición del expediente, sus secciones, intentos de contacto y soportes (ADR-120 ola 5). */
  CRM_EXPEDIENTES_MANAGE = 'crm.expedientes.manage',
  /** Listado de expedientes y búsqueda de oportunidades del portal (ola 5). */
  CRM_EXPEDIENTES_LIST = 'crm.expedientes.list',
  /** Cambiar el estado del expediente y reactivarlo (ola 5). */
  CRM_EXPEDIENTES_TRANSITION = 'crm.expedientes.transition',
  /** Cierre manual a CLIENTE_ACTIVO como excepción, con motivo (ADR-027 enmienda 2026-12-21). */
  CRM_EXPEDIENTES_CLOSE_EXCEPTION = 'crm.expedientes.close_exception',
  /** Registrar consentimientos del expediente (ola 5). */
  CRM_EXPEDIENTES_CONSENTS_MANAGE = 'crm.expedientes.consents.manage',
  /** Revocar consentimientos del expediente (ola 5). */
  CRM_EXPEDIENTES_CONSENTS_REVOKE = 'crm.expedientes.consents.revoke',
  /** Listar y descargar los soportes documentales del expediente, que incluyen escaneos de identidad (ola 5). */
  CRM_EXPEDIENTES_SUPPORTS_READ = 'crm.expedientes.supports.read',
  /** Consultar las verificaciones de cobertura del expediente (ola 5). */
  CRM_EXPEDIENTES_COVERAGE_READ = 'crm.expedientes.coverage.read',
  /** Registrar una verificación de cobertura (ola 5). */
  CRM_EXPEDIENTES_COVERAGE_CHECK = 'crm.expedientes.coverage.check',
  /** Ver el responsable operativo del expediente y su historial (ola 5). */
  CRM_EXPEDIENTES_RESPONSIBILITY_READ = 'crm.expedientes.responsibility.read',
  /** Reasignar el responsable operativo del expediente (ola 5). */
  CRM_EXPEDIENTES_RESPONSIBILITY_MANAGE = 'crm.expedientes.responsibility.manage',
  /** Ver la atribución comercial del expediente y su historial (ola 5). */
  CRM_EXPEDIENTES_ATTRIBUTION_READ = 'crm.expedientes.attribution.read',
  /** Crear, reatribuir y revocar la atribución comercial (ola 5). */
  CRM_EXPEDIENTES_ATTRIBUTION_MANAGE = 'crm.expedientes.attribution.manage',
  /** Listado, ficha y búsqueda de contratos, evidencia de estrato y permanencia (ola 5). */
  CRM_CONTRACTS_READ = 'crm.contracts.read',
  /** Alta, edición, activación y cambio de plan de contratos (ola 5). */
  CRM_CONTRACTS_MANAGE = 'crm.contracts.manage',
  /** Activación manual y archivado de contratos: excepciones del administrador (ola 5). */
  CRM_CONTRACTS_OVERRIDE = 'crm.contracts.override',
  /** Generar el documento del contrato y firmarlo en la visita de instalación (ola 5). */
  CRM_CONTRACTS_SIGN = 'crm.contracts.sign',
  /** Listar y consultar cotizaciones (ola 5). */
  CRM_QUOTES_READ = 'crm.quotes.read',
  /** Crear y editar cotizaciones (ola 5). */
  CRM_QUOTES_MANAGE = 'crm.quotes.manage',
  /** Aceptar una cotización (ola 5). */
  CRM_QUOTES_ACCEPT = 'crm.quotes.accept',
  /** Recibir el aviso diario de contratos pendientes de firma (spec cierre de venta G5; ADR-109 D3). */
  CRM_CONTRACTS_PENDING_SIGNATURE_NOTIFY = 'crm.contracts.pending_signature.notify',
  /** Catálogo, ficha del plan, precio vigente, resumen comercial y buscadores (ADR-120 ola 6). */
  COMMERCIAL_CATALOG_READ = 'commercial.catalog.read',
  /** Estructura del catálogo, combos y compatibilidad. Hasta la 234 cubría también precios y promociones. */
  COMMERCIAL_CATALOG_MANAGE = 'commercial.catalog.manage',
  /** Combos y promociones (ola 6). */
  COMMERCIAL_OFFERS_READ = 'commercial.offers.read',
  /** Historial de precios y precio del combo (ola 6). */
  COMMERCIAL_PRICES_READ = 'commercial.prices.read',
  /** Reglas de compatibilidad y su validación (ola 6). */
  COMMERCIAL_COMPATIBILITY_READ = 'commercial.compatibility.read',
  /** Registrar precios y gestionar promociones (ola 6). */
  COMMERCIAL_PRICING_MANAGE = 'commercial.pricing.manage',
  /** Catálogo y reglas tributarias (ola 6). */
  TAXATION_READ = 'taxation.read',
  /** Crear y editar definiciones, reglas y aplicaciones tributarias (ola 6). */
  TAXATION_MANAGE = 'taxation.manage',
  /** Borrar una definición tributaria (ola 6). */
  TAXATION_DEFINITIONS_DELETE = 'taxation.definitions.delete',
  /** Simulador tributario (ola 6). */
  TAXATION_SIMULATE = 'taxation.simulate',
  /** Todos los tickets. Hasta la migración 232 también cubría las asignadas y los paneles. */
  ASSURANCE_TICKETS_READ = 'assurance.tickets.read',
  /** Solo los tickets asignados al usuario (ADR-120 ola 4). */
  ASSURANCE_TICKETS_READ_ASSIGNED = 'assurance.tickets.read_assigned',
  /** Comentarios internos del ticket, sus adjuntos y el resumen del listado (ola 4). */
  ASSURANCE_TICKETS_INTERNAL_COMMENTS_READ = 'assurance.tickets.internal_comments.read',
  /** Gestionar cualquier ticket. Hasta la 232 también cubría los asignados al usuario. */
  ASSURANCE_TICKETS_MANAGE = 'assurance.tickets.manage',
  /** Gestionar solo los tickets asignados al usuario (ola 4). */
  ASSURANCE_TICKETS_MANAGE_ASSIGNED = 'assurance.tickets.manage_assigned',
  /** Corregir la fecha de radicación de una PQR; mueve el plazo (ola 4, BL-2). */
  ASSURANCE_TICKETS_PQR_RECEIVED_AT_CORRECT = 'assurance.tickets.pqr_received_at.correct',
  ASSURANCE_DASHBOARD_READ = 'assurance.dashboard.read',
  ASSURANCE_DASHBOARD_SERIES_READ = 'assurance.dashboard.series.read',
  ASSURANCE_SLA_POLICIES_READ = 'assurance.sla_policies.read',
  /** Crear políticas de SLA; mueve los plazos de atención (ola 4, BL-2). */
  ASSURANCE_SLA_POLICIES_MANAGE = 'assurance.sla_policies.manage',
  INVENTORY_STOCK_READ = 'inventory.stock.read',
  INVENTORY_STOCK_MANAGE = 'inventory.stock.manage',
  /** Ajustar existencias, cerrar conteos y aprobar o rechazar bajas (ADR-120 ola 3, D-1). */
  INVENTORY_STOCK_ADJUST = 'inventory.stock.adjust',
  /** Ver y escribir costos de inventario; sin él la API los entrega en null (PRD MOD12, adenda 2026-12-25). */
  INVENTORY_COSTS_READ = 'inventory.costs.read',
  /** Ver la unidad móvil propia y confirmar lo recibido; no abre las demás (ADR-123 D8). */
  INVENTORY_OWN_UNIT_CONFIRM = 'inventory.own_unit.confirm',
  /** Crear unidades móviles, cambiar integrantes y ver quiénes son (ADR-123 D8). */
  INVENTORY_MOBILE_UNITS_MANAGE = 'inventory.mobile_units.manage',
  INVENTORY_PURCHASING_READ = 'inventory.purchasing.read',
  INVENTORY_PURCHASING_MANAGE = 'inventory.purchasing.manage',
  BILLING_PAYMENTS_READ = 'billing.payments.read',
  BILLING_PAYMENTS_REGISTER = 'billing.payments.register',
  BILLING_INVOICES_READ = 'billing.invoices.read',
  BILLING_INVOICES_MANAGE = 'billing.invoices.manage',
  BILLING_POLICY_MANAGE = 'billing.policy.manage',
  /** Otorgar y anular cortesías sobre cobros (spec MOD14 2026-11-12 D4/D5): solo ADMIN y ACCOUNTANT. */
  BILLING_COURTESIES_MANAGE = 'billing.courtesies.manage',
  /** Resumen de facturación del inicio: solo sumas y conteos (ADR-120 ola 3, D-3). */
  BILLING_DASHBOARD_READ = 'billing.dashboard.read',
  PRIVACY_READ = 'privacy.read',
  PRIVACY_MANAGE = 'privacy.manage',
  /** Textos legales vigentes y finalidades, sin dato personal (ADR-120 ola 2, D-4). */
  PRIVACY_REFERENCE_READ = 'privacy.reference.read',
  /** Solicitante, vista previa de supresión y evidencia de las solicitudes (D-4, SR2-06). */
  PRIVACY_REQUESTS_SENSITIVE_READ = 'privacy.requests.sensitive.read',
  CRM_BLOCKED_DATA_READ = 'crm.blocked_data.read',
  NETWORK_CATALOG_READ = 'network.catalog.read',
  NETWORK_CATALOG_MANAGE = 'network.catalog.manage',
  NETWORK_PROVISIONING_READ = 'network.provisioning.read',
  NETWORK_PROVISIONING_EXECUTE = 'network.provisioning.execute',
  NETWORK_PROVISIONING_CERTIFY = 'network.provisioning.certify',
  NETWORK_PROVISIONING_REGULARIZE = 'network.provisioning.regularize',
  /**
   * @deprecated Dividida por la migración tenant 230 (ADR-120 ola 2, D-3) en las tres claves
   * siguientes; queda inactiva en el catálogo.
   */
  MIGRATION_IMPORT_MANAGE = 'migration.import.manage',
  /** Lotes, equivalencias y autores de la importación de clientes (D-3, SR2-08). */
  MIGRATION_CLIENTS_IMPORT_MANAGE = 'migration.clients.import.manage',
  /** Importación e invitación de usuarios desde UISP (`ADMIN_ONLY`, D-3). */
  MIGRATION_USERS_IMPORT_MANAGE = 'migration.users.import.manage',
  /** Credencial compartida de la conexión con UISP (`ADMIN_ONLY`, D-3). */
  MIGRATION_UISP_CONNECTION_MANAGE = 'migration.uisp_connection.manage',
  /** Exportar el listado de usuarios (ADR-120 ola 7, D-3). Antes iba con `users.read`. */
  USERS_EXPORT = 'users.export',
  /** Campos de seguridad de la ficha, el listado y la exportación de usuarios (ola 7, D-3). */
  USERS_SECURITY_READ = 'users.security.read',
  /** Editar los datos de contacto de un usuario por `PATCH /users/:id/profile` (ola 7, D-2). */
  USERS_DATA_MANAGE = 'users.data.manage',
  /** Prioridad del centro de configuración. Antes iba con `settings.read` y el techo ADMIN (ola 7). */
  SETTINGS_PRIORITY_READ = 'settings.priority.read',
  /** Historial de auditoría de la empresa (ola 7). */
  AUDIT_LOGS_READ = 'audit.logs.read',
  /** Exportación del historial de auditoría (ola 7). */
  AUDIT_LOGS_EXPORT = 'audit.logs.export',
  /** Ficha de la empresa, sus ajustes, planes, productos adicionales y cobertura (ola 7). */
  TENANT_READ = 'tenant.read',
  /** Resumen de uso y estado de la empresa (ola 7). */
  TENANT_SUMMARY_READ = 'tenant.summary.read',
  /** Identidad legal de la empresa (ola 7). */
  TENANT_PROFILE_MANAGE = 'tenant.profile.manage',
  /** Ajustes generales de la empresa, incluida la exigencia de MFA a todos (`ADMIN_ONLY`, ola 7, D-5). */
  TENANT_SETTINGS_MANAGE = 'tenant.settings.manage',
  /** Marca de la empresa y archivos de uso genérico (ola 7). */
  TENANT_BRANDING_MANAGE = 'tenant.branding.manage',
  /** Planes y productos adicionales de la empresa (ola 7). */
  TENANT_CATALOG_MANAGE = 'tenant.catalog.manage',
  /** Nodos y zonas de cobertura (ola 7). */
  TENANT_COVERAGE_MANAGE = 'tenant.coverage.manage',
  /** Enlace de descarga de archivos de uso genérico (ola 7, D-6). */
  MEDIA_GENERIC_READ = 'media.generic.read',
  /** Terceros y sus contactos (ola 7). */
  PARTIES_READ = 'parties.read',
  /** Altas, ediciones y bajas de terceros (ola 7). */
  PARTIES_MANAGE = 'parties.manage',
  /** Agenda y solicitudes de todo el personal y de todos los orígenes (ADR-120 ola 8). */
  WFM_DISPATCH_READ = 'wfm.dispatch.read',
  /** Reagendar, editar y cambiar el estado de eventos y órdenes ajenos (ola 8). */
  WFM_DISPATCH_MANAGE = 'wfm.dispatch.manage',
  /** Ficha de una solicitud de visita (ola 8). */
  WFM_VISIT_REQUESTS_READ = 'wfm.visit_requests.read',
  /** Completar, recomendar, agendar, cancelar y rechazar solicitudes, y crear eventos (ola 8). */
  WFM_VISIT_REQUESTS_MANAGE = 'wfm.visit_requests.manage',
  /** Responsables elegibles y ventana operativa para planear la agenda (ola 8). */
  WFM_PLANNING_READ = 'wfm.planning.read',
  /** Alta, cambio de estado y baja de eventualidades operativas (ola 8). */
  WFM_EVENTUALITIES_MANAGE = 'wfm.eventualities.manage',
  /** Caja de búsqueda global del portal (ola 8, D-8). */
  PORTAL_SEARCH_USE = 'portal.search.use',
}

/**
 * Cualquiera de estas claves deja ver el nombre o el enlace del suscriptor que incrustan tickets y
 * órdenes de ejecución (ADR-120 ola 1, SR-07): equivale al `crm.subscribers.read` anterior a la
 * migración 228. Se corta por grupo de campos en la ola 4.
 */
export const CRM_SUBSCRIBER_EMBED_READ_PERMISSIONS: readonly AccessPermissionKey[] = [
  AccessPermissionKey.CRM_SUBSCRIBERS_LIST,
  AccessPermissionKey.CRM_SUBSCRIBERS_READ,
  AccessPermissionKey.CRM_SUBSCRIBERS_READ_ASSIGNED,
];
