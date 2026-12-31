import {
  ACCESS_PROFILE_PURPOSE_MAX_LENGTH,
  ACCESS_PROFILE_PURPOSE_MIN_LENGTH,
  AccessPermissionAvailability,
  BusinessHoursWeekday,
  OrganizationSiteCapability,
  OrganizationSiteType,
  type SettingsPriorityKey,
} from '@iwana/shared';

export const formatAccessCount = (count: number): string =>
  `${count} ${count === 1 ? 'acceso' : 'accesos'}`;

export const ORGANIZATION_SITE_TYPE_LABELS: Record<OrganizationSiteType, string> = {
  [OrganizationSiteType.OFFICE]: 'Oficina',
  [OrganizationSiteType.WAREHOUSE]: 'Bodega',
  [OrganizationSiteType.TECH_BASE]: 'Base técnica',
  [OrganizationSiteType.CUSTOMER_SERVICE]: 'Atención al cliente',
  [OrganizationSiteType.COLLECTION_POINT]: 'Punto de recaudo',
  [OrganizationSiteType.NOC]: 'Monitoreo operativo',
  [OrganizationSiteType.MIXED]: 'Sede mixta',
};

export const ORGANIZATION_SITE_CAPABILITY_LABELS: Record<OrganizationSiteCapability, string> = {
  [OrganizationSiteCapability.CUSTOMER_SERVICE]: 'Atención al cliente',
  [OrganizationSiteCapability.TECH_DISPATCH]: 'Despacho técnico',
  [OrganizationSiteCapability.WAREHOUSE]: 'Bodega',
  [OrganizationSiteCapability.COLLECTION_POINT]: 'Recaudo',
  [OrganizationSiteCapability.ADMIN_OFFICE]: 'Gestión administrativa',
  [OrganizationSiteCapability.NOC]: 'Monitoreo operativo',
  [OrganizationSiteCapability.SALES_OFFICE]: 'Ventas',
};

export const BUSINESS_HOURS_WEEKDAY_LABELS: Record<BusinessHoursWeekday, string> = {
  [BusinessHoursWeekday.MONDAY]: 'Lunes',
  [BusinessHoursWeekday.TUESDAY]: 'Martes',
  [BusinessHoursWeekday.WEDNESDAY]: 'Miércoles',
  [BusinessHoursWeekday.THURSDAY]: 'Jueves',
  [BusinessHoursWeekday.FRIDAY]: 'Viernes',
  [BusinessHoursWeekday.SATURDAY]: 'Sábado',
  [BusinessHoursWeekday.SUNDAY]: 'Domingo',
};

export const BUSINESS_HOURS_WEEKDAY_ORDER: BusinessHoursWeekday[] = [
  BusinessHoursWeekday.MONDAY,
  BusinessHoursWeekday.TUESDAY,
  BusinessHoursWeekday.WEDNESDAY,
  BusinessHoursWeekday.THURSDAY,
  BusinessHoursWeekday.FRIDAY,
  BusinessHoursWeekday.SATURDAY,
  BusinessHoursWeekday.SUNDAY,
];

export const ACCESS_PERMISSION_AVAILABILITY_LABELS: Record<AccessPermissionAvailability, string> = {
  [AccessPermissionAvailability.ASSIGNABLE]: 'Disponible',
  [AccessPermissionAvailability.RESERVED]: 'Reservado',
  [AccessPermissionAvailability.ADMIN_ONLY]: 'Solo administrador',
};

export const SETTINGS_HUB_COPY = {
  pageTitle: 'Configuración empresarial',
  loadingSubtitle: 'Cargando opciones de configuración',
  errorSubtitle: 'No pudimos cargar esta vista',
  pageSubtitle: 'Revisa y administra las áreas clave de tu empresa desde un solo lugar.',
  sessionUnavailable: 'No pudimos validar tu sesión en el portal.',
  registryForbidden:
    'Tu perfil puede entrar a esta vista, pero todavía no tiene acceso a las secciones disponibles.',
  registryUnavailable: 'No fue posible cargar las opciones de configuración.',
  permissionsForbidden: 'No pudimos confirmar qué secciones puedes usar con esta cuenta.',
  permissionsUnavailable: 'No fue posible validar los accesos de esta cuenta.',
  priorityEyebrow: 'Recomendado ahora',
  panelEyebrow: 'Configuración',
  panelTitle: 'Secciones de configuración',
  panelDescription:
    'Aquí encontrarás las áreas que puedes consultar o administrar dentro del portal.',
  restrictedMessage:
    'Tu perfil no puede administrar esta área ahora. Solicita apoyo a una persona administradora si necesitas usarla.',
  emptyTitle: 'Aún no hay secciones disponibles',
  emptyDescription:
    'Cuando haya nuevas opciones de configuración para tu empresa, aparecerán aquí.',
  unavailableDescription: 'Esta sección todavía no está lista para usarse en el portal.',
  futureEyebrow: 'Más opciones',
  futureTitle: 'Próximas capacidades',
  futureDescription: 'Estas áreas aparecerán aquí cuando estén listas para usarse en el portal.',
  retryAction: 'Reintentar',
  openSectionAction: 'Abrir sección',
} as const;

export const SETTINGS_PRIORITY_COPY: Record<
  SettingsPriorityKey,
  { title: string; description: string; actionLabel: string }
> = {
  MFA_POLICY_DISABLED: {
    title: 'Activa la verificación en dos pasos',
    description:
      'Protege el acceso de toda la empresa haciendo obligatoria la verificación en dos pasos.',
    actionLabel: 'Configurar verificación',
  },
  MFA_ENROLLMENT_INCOMPLETE: {
    title: 'Completa la verificación del equipo',
    description: 'Aún hay personas activas sin verificación en dos pasos.',
    actionLabel: 'Revisar autenticación',
  },
  NO_ACTIVE_ORGANIZATION_SITE: {
    title: 'Registra una sede activa',
    description: 'La empresa necesita al menos una sede activa para organizar su operación.',
    actionLabel: 'Revisar sedes',
  },
  COMPANY_HOURS_NOT_CONFIGURED: {
    title: 'Define el horario de la empresa',
    description: 'Configura al menos un día abierto para orientar jornadas y atención.',
    actionLabel: 'Configurar horario',
  },
  BRANDING_NOT_CUSTOMIZED: {
    title: 'Personaliza la marca de tu empresa',
    description: 'Añade los recursos visuales que identificarán a tu empresa en el portal.',
    actionLabel: 'Revisar marca',
  },
};

export const SETTINGS_HUB_SECTION_COPY: Partial<
  Record<
    string,
    {
      title: string;
      description: string;
      actionLabel?: string;
      emphasis?: 'primary' | 'secondary';
    }
  >
> = {
  organization: {
    title: 'Perfil empresarial y organización',
    description: 'Datos de la empresa, configuración base y sedes registradas.',
    actionLabel: 'Revisar empresa',
    emphasis: 'primary',
  },
  access: {
    title: 'Perfiles y autenticación',
    description: 'Perfiles de acceso, autenticación y control de quién puede usar cada área.',
    actionLabel: 'Revisar perfiles y autenticación',
    emphasis: 'primary',
  },
  calendar: {
    title: 'Calendario operativo y jornadas',
    description: 'Horarios de atención, jornadas por sede y cambios puntuales de operación.',
    actionLabel: 'Revisar calendario',
    emphasis: 'secondary',
  },
  rules: {
    title: 'Reglas',
    description:
      'Impuestos, aplicación de impuestos, reemplazos de catálogo y simulador tributario.',
    actionLabel: 'Revisar reglas',
    emphasis: 'secondary',
  },
  branding: {
    title: 'Marca',
    description: 'Imagen institucional y activos visuales de la empresa.',
    actionLabel: 'Revisar marca',
    emphasis: 'secondary',
  },
  billing: {
    title: 'Facturación',
    description:
      'Aquí podrás revisar y ajustar la configuración de facturación cuando esta capacidad esté disponible.',
  },
  inventory: {
    title: 'Inventario',
    description:
      'Aquí podrás administrar reglas y parámetros de inventario cuando esta capacidad esté disponible.',
  },
  integrations: {
    title: 'Integraciones',
    description:
      'Aquí podrás conectar y revisar integraciones empresariales cuando estén habilitadas.',
  },
};

export const ACCESS_SETTINGS_COPY = {
  pageTitle: 'Perfiles de acceso',
  loadingSubtitle: 'Cargando perfiles y accesos',
  restrictedTitle: 'No tienes acceso a los perfiles de acceso',
  restrictedDescription:
    'Tu cuenta no incluye el acceso para consultarlos. Solicítalo a una persona administradora.',
  pageSubtitle:
    'Crear un perfil aquí no cambia a quién lo usa. Para que alguien deje el perfil sugerido, debes reemplazarlo en Usuarios.',
  authPolicyEyebrow: 'Políticas de autenticación',
  authPolicyTitle: 'Verificación en dos pasos',
  authPolicyRequiredValue: 'Obligatoria',
  authPolicyOptionalValue: 'Opcional',
  authPolicyRequireEffect:
    'Quien no la tenga deberá configurarla. Las sesiones abiertas sin ella se cerrarán en unos minutos.',
  authPolicyOptionalEffect:
    'Quien ya la configuró la seguirá usando; podrá quitarla si su cuenta no la exige.',
  authPolicyDescription:
    'Define si toda la empresa debe configurar verificación en dos pasos antes de entrar al portal.',
  authPolicyToggleTitle: 'Verificación en dos pasos obligatoria para toda la empresa',
  authPolicyToggleLabel: 'Activar verificación en dos pasos obligatoria',
  authPolicyToggleDescription:
    'Si se activa, cada persona deberá verificar su identidad antes de entrar al portal.',
  authPolicyStatusEnabled: 'Verificación en dos pasos global activa',
  authPolicyStatusDisabled: 'Verificación en dos pasos global opcional',
  authPolicySaveAction: 'Guardar política',
  authPolicySaveSuccess: 'Política de verificación en dos pasos actualizada correctamente.',
  authPolicyLoadError: 'No fue posible cargar la política de verificación en dos pasos.',
  authPolicySaveError:
    'No fue posible guardar la política de verificación en dos pasos. Intenta de nuevo.',
  authPolicyForbiddenError:
    'Necesitas acceso para cambiar la política de autenticación. Solicítalo a una persona administradora.',
  authPolicyAdminHint:
    'Este ajuste aplica a toda la empresa y requiere el acceso para cambiar la política de autenticación.',
  templatesTitle: 'Perfiles sugeridos',
  peekListIntro:
    'Ya están en uso y no se editan aquí. Elegir no mueve a nadie: en Usuarios quitas el sugerido y dejas solo el nuevo.',
  templateFallbackDescription: 'Perfil sugerido',
  suggestedMeta: (roleLabel: string, accessCount: number) =>
    `${roleLabel} · ${formatAccessCount(accessCount)}`,
  profilesTitle: 'Perfiles personalizados',
  profilesDescription:
    'Crea perfiles propios para tu empresa y define qué puede hacer cada uno. Las personas no los usan hasta que los asignas en Usuarios.',
  profilesEmptyPostCutTitle: 'Tus equipos ya usan los perfiles sugeridos',
  profilesEmptyPostCutDescription:
    'No se editan aquí. Crear uno a partir del sugerido no mueve a nadie: después debes ir a Usuarios, quitar el perfil sugerido y dejar solo el nuevo.',
  profilesEmptyTitle: 'Aún no has creado perfiles personalizados',
  profilesEmptyDescription:
    'Cuando crees tu primer perfil, aparecerá aquí para que puedas editarlo y revisar sus accesos.',
  createProfileAction: 'Crear perfil',
  previewAction: 'Ver lo que permite',
  previewSuggestedAria: (name: string) => `Ver lo que permite ${name}`,
  startFromScratchLabel: 'Empezar desde cero',
  startFromScratchHelp: 'Define los accesos paso a paso. Luego asígnalo en Usuarios.',
  peekDetailHeading: 'Lo que permite este perfil',
  peekEmptyDescription: 'Sin accesos asignados a este perfil sugerido.',
  useThisProfileAction: 'Usar este perfil',
  backToListAction: 'Volver a la lista',
  saveChangesAction: 'Guardar cambios',
  saveDraftAction: 'Guardar perfil',
  changeAccessAction: 'Cambiar accesos',
  viewAccessAction: 'Ver accesos',
  searchLabel: 'Buscar en todos los accesos',
  searchScopeDescription: 'Resultados de todas las secciones.',
  searchResultsLabel: 'Resultados de la búsqueda',
  searchEmptyTitle: 'No encontramos accesos con esa búsqueda',
  searchEmptyDescription:
    'Buscamos en todas las secciones. Prueba con otra palabra o con el nombre de una sección.',
  clearSearchAction: 'Limpiar búsqueda',
  permissionFallback: 'Acceso sin descripción',
  keepProfileActiveLabel: 'Mantener perfil activo',
  retryAction: 'Reintentar',
  sessionExpiredError: 'Tu sesión expiró. Inicia sesión nuevamente.',
  forbiddenProfilesError:
    'Necesitas acceso para gestionar perfiles de acceso. Solicítalo a una persona administradora.',
  loadProfilesError: 'No pudimos cargar los perfiles de acceso. Intenta nuevamente.',
  saveProfileError: 'No pudimos guardar los cambios. Intenta nuevamente.',
  deleteProfileError: 'No pudimos eliminar el perfil. Intenta nuevamente.',
  discardDialogTitle: (name: string) => `¿Abrir «${name}» sin guardar?`,
  discardChangesDescription: (name: string) =>
    `Los cambios de «${name}» que no has guardado se perderán.`,
  discardDraftDescription: 'El perfil nuevo que estás preparando se perderá.',
  discardConfirmAction: 'Abrir sin guardar',
  keepEditingAction: 'Seguir editando',
  deleteDialogTitle: (name: string) => `¿Eliminar el perfil «${name}»?`,
  deleteDialogDescription:
    'Las personas que lo tengan asignado dejarán de usarlo. Esta acción no se puede deshacer.',
  deleteConfirmAction: 'Eliminar perfil',
  cancelAction: 'Cancelar',
  roleColumnLabel: 'Tipo de usuario',
  selectedProfileDescription: (profileName: string) =>
    `Revisa lo que «${profileName}» puede ver o hacer en cada sección.`,
  draftBannerTitle: 'Nuevo perfil en preparación',
  draftBannerDescription: (sourceName: string | null) =>
    sourceName
      ? `Estás creando un nuevo perfil basado en ${sourceName}. Los accesos de ese perfil sugerido ya están seleccionados y puedes ajustar el resto antes de guardarlo.`
      : 'Estás creando un nuevo perfil. Revisa sus datos y ajusta sus accesos antes de guardarlo.',
  draftSelectedProfileDescription: (profileName: string) =>
    `Revisa lo que «${profileName}» podrá ver o hacer en cada sección.`,
  noCompatiblePermissionsTitle: 'Sin accesos disponibles',
  noCompatiblePermissionsDescription:
    'No hay accesos para mostrar en este perfil. Consulta con soporte si esperabas ver opciones aquí.',
  noProfileSelectedDescription: 'Elige un perfil de la lista para revisar o cambiar sus accesos.',
  editProfileDescription:
    'Modifica el nombre, la descripción, el tipo de usuario y la finalidad de este perfil. Los accesos se cambian con «Cambiar accesos», en la lista de perfiles.',
  createProfileDescription:
    'Crea un perfil de acceso para organizar lo que cada equipo puede ver o usar.',
  draftFieldsTitle: 'Datos del nuevo perfil',
  roleFieldLabel: 'Tipo de usuario (opcional)',
  roleFieldHelp:
    'Solo es una referencia: este perfil se puede asignar a cualquier persona interna del equipo.',
  roleFieldEmptyOption: 'Sin tipo de usuario',
  purposeFieldLabel: 'Finalidad del uso de datos personales',
  purposeFieldHelpRequired: `Obligatoria porque este perfil incluye accesos con datos personales. Explica para qué los usará el equipo, entre ${ACCESS_PROFILE_PURPOSE_MIN_LENGTH} y ${ACCESS_PROFILE_PURPOSE_MAX_LENGTH} caracteres.`,
  purposeFieldHelpOptional:
    'Se pide cuando el perfil incluye accesos con datos personales. Explica para qué los usará el equipo.',
  purposeRequiredError:
    'Escribe la finalidad: este perfil incluye accesos con datos personales y hay que explicar para qué se usarán.',
  personalDataPermissionHint: 'Incluye datos personales: el perfil necesita una finalidad.',
  companyOnlyPermissionHint:
    'Solo se concede a toda la empresa: un perfil limitado a una sede no puede incluirlo.',
  companyOnlyPermissionError:
    'El acceso al despacho solo se concede a toda la empresa, no a una sede. Quítalo del perfil o quita la sede e intenta de nuevo.',
  adminOnlyPermissionError:
    'Algunos accesos solo los tiene la categoría Administrador y no se pueden incluir en un perfil. Quítalos e intenta de nuevo.',
  nextStepBannerTitle: 'Perfil creado. Debes asignarlo en Usuarios',
  nextStepBannerFromSuggestedDescription: (name: string) =>
    `Nadie cambió de perfil. En Usuarios, abre a la persona y deja marcado solo «${name}»: quita el perfil sugerido. Si dejas ambos, sumará los accesos de los dos.`,
  nextStepBannerFromScratchDescription: (name: string) =>
    `Nadie usa este perfil todavía. En Usuarios, abre a la persona y deja marcado «${name}».`,
  nextStepBannerAction: 'Ir a Usuarios',
  usersPath: '/dashboard/users',
  usersSuggestedHelpPrefix: 'Un perfil sugerido no se edita en ',
  usersSuggestedHelpLinkLabel: 'Perfiles de acceso',
  usersSuggestedHelpSuffix:
    '. Para cambiar lo que permite, créalo allí y, en esta lista, deja solo el nuevo: quita el sugerido. Si dejas ambos, sumará los accesos.',
  accessSettingsPath: '/dashboard/settings/access',
} as const;

export const OPERATIONAL_EVENTUALITY_TYPE_LABELS = {
  extra_availability: 'Disponibilidad extra',
  operational_block: 'Cierre temporal',
  early_entry: 'Entrada anticipada',
  extended_shift: 'Extensión de horario',
  emergency_response: 'Atención de emergencia',
} as const;

export const OPERATIONAL_EVENTUALITY_STATUS_LABELS = {
  pending: 'Pendiente',
  confirmed: 'Confirmada',
  cancelled: 'Cancelada',
} as const;

export const CALENDAR_SETTINGS_COPY = {
  pageTitle: 'Horarios y calendario',
  loadingSubtitle: 'Cargando tu calendario',
  pageSubtitle:
    'Consulta en una sola vista los horarios habituales y los cambios por fecha que afectan la operación.',
  refreshPendingChangesWarning:
    'Tienes cambios pendientes en un horario. Guárdalos antes de actualizar para no perderlos.',
  calendarLoadingAnnouncement: 'Cargando calendario operativo',
  calendarLoadError: 'No fue posible cargar el calendario operativo. Intenta nuevamente.',
  calendarBlockUnavailableTitle: 'Bloque temporalmente no disponible',
  calendarLoadFailedTitle: 'No fue posible cargar el calendario',
  calendarRetryAction: 'Reintentar',
  sessionUnavailableSubtitle: 'Sesión no disponible',
  sessionUnavailableTitle: 'No fue posible abrir la vista',
  sessionUnavailableDescription: 'Inicia sesión nuevamente para consultar esta sección.',
  restrictedSubtitle: 'Acceso restringido',
  restrictedTitle: 'Sin autorización',
  restrictedDescription:
    'Tu perfil no puede consultar el calendario operativo. Solicita apoyo a una persona administradora si necesitas usarlo.',
  calendarReadOnlyHint: 'Tu perfil puede consultar estos horarios, pero no modificarlos.',
  organizationEyebrow: 'Base empresarial',
  organizationTitle: 'Horario base de la empresa',
  organizationDescription:
    'Define el horario semanal que servirá como referencia para toda la empresa y para las sedes que no tengan un ajuste propio.',
  organizationStatusTitle: 'Referencia para las sedes',
  organizationStatusDescription:
    'Las sedes sin ajuste propio usarán este horario como base operativa.',
  organizationSaveAction: 'Guardar horario base',
  hoursEffect: 'Se usará al programar visitas desde ahora; las ya programadas no se mueven.',
  hoursSaturdayEffect: 'Abrir el sábado acorta los plazos de las PQR abiertas.',
  hoursClosedValue: 'Cerrado',
  hoursMissingTime: 'sin hora',
  hoursOpenNoTimesValue: 'Abierto, sin horas',
  hoursNeverDefinedReason: 'Abre al menos un día para definir el horario',
  organizationSaveSuccess: 'Horario base actualizado correctamente.',
  organizationSaveError: 'No fue posible guardar el horario base. Intenta nuevamente.',
  organizationHoursValidationError:
    'Revisa los horarios marcados: cada día abierto necesita inicio y fin, y el fin debe ser posterior.',
  organizationLoadError:
    'No pudimos cargar el horario base. Este bloque queda bloqueado hasta que vuelvas a actualizar.',
  siteEyebrow: 'Por sede',
  sitePanelTitle: 'Horarios por sede',
  sitePanelDescription:
    'Revisa qué sede sigue el horario base y cuál necesita un ajuste propio antes de guardar cambios.',
  siteSelectorLabel: 'Sede',
  siteSelectorHint:
    'Elige una sede para revisar si usa el horario base o si necesita un horario propio.',
  siteEmptyTitle: 'Sin sedes registradas',
  siteEmptyDescription: 'Crea al menos una sede para configurar su horario.',
  createSiteAction: 'Crear sede',
  siteEmptyReadOnlyDescription:
    'Aún no hay sedes registradas. Una persona administradora puede crear la primera.',
  siteDetailLoadError: 'No fue posible cargar el detalle de la sede. Intenta nuevamente.',
  siteDetailRetryAction: 'Reintentar detalle de la sede',
  siteLoadingStatus: 'Cargando detalle de la sede seleccionada.',
  siteChangeDialogTitle: '¿Cambiar de sede sin guardar?',
  siteChangeDialogDescription:
    'Tienes cambios pendientes en esta sede. Si cambias ahora, se descartarán. Puedes cancelar y guardarlos primero.',
  siteChangeDialogConfirm: 'Descartar y cambiar de sede',
  siteSaveAction: 'Guardar horario de la sede',
  siteInheritedUnavailable: 'No pudimos cargar el horario base que hereda esta sede.',
  siteSaveSuccess: 'Horario personalizado guardado correctamente.',
  siteSaveError: 'No fue posible guardar el horario personalizado. Intenta nuevamente.',
  siteHoursValidationError:
    'Revisa los horarios marcados: cada día abierto necesita inicio y fin, y el fin debe ser posterior.',
  siteLoadError:
    'No pudimos cargar las sedes. Este bloque queda bloqueado hasta que vuelvas a actualizar.',
  siteClearAction: 'Volver al horario base',
  siteClearDialogTitle: '¿Quitar el horario personalizado?',
  siteClearDialogDescription:
    'Esta sede volverá a usar el horario base de la empresa. Podrás definir un horario propio de nuevo cuando lo necesites.',
  cancelAction: 'Cancelar',
  siteClearSuccess: 'La sede volvió a usar el horario base de la empresa.',
  siteClearError: 'No fue posible quitar el horario personalizado. Intenta nuevamente.',
  siteOverrideActive: 'Horario personalizado activo: esta sede usa su propio horario.',
  siteOverrideInactive:
    'Sin horario personalizado: esta sede usa el horario base de la empresa. Configura los días para crear uno.',
  siteSelectedEyebrow: 'Sede seleccionada',
  siteSelectedTitle: (siteName: string, siteCode: string) => `${siteName} (${siteCode})`,
  siteOverrideAlertTitle: 'Horario propio activo',
  siteOverrideAlertDescription:
    'Los cambios que guardes aquí solo afectan a esta sede. Si ya no necesita un horario propio, puedes volver al horario base.',
  siteBaseAlertTitle: 'Usa el horario base',
  siteBaseAlertDescription:
    'Si guardas cambios en este bloque, crearás un horario propio solo para esta sede.',
  exceptionsEyebrow: 'Por fecha',
  exceptionsTitle: 'Cierres por fecha y aperturas especiales',
  exceptionsDescription:
    'Registra fechas concretas en las que la atención cambia por festivos, cierres o aperturas extraordinarias.',
  exceptionsCreateTitle: 'Registrar una fecha especial',
  exceptionsFormDescription:
    'Úsalo solo cuando necesites un cierre, festivo o apertura puntual. El listado sigue siendo la referencia principal.',
  exceptionsShowFormAction: 'Registrar fecha especial',
  exceptionsHideFormAction: 'Cancelar registro',
  exceptionsNameLabel: 'Nombre del cierre o apertura',
  exceptionsDateLabel: 'Fecha afectada',
  exceptionsSiteLabel: 'Sede afectada (opcional)',
  exceptionsSiteAllLabel: 'Todas las sedes',
  exceptionsSiteUnavailableLabel: 'Sede no disponible',
  exceptionsOpenLabel: 'Abrir ese día',
  exceptionsRecurringLabel: 'Repetir cada año',
  exceptionsOpensAtLabel: 'Desde',
  exceptionsClosesAtLabel: 'Hasta',
  exceptionsNamePlaceholder: 'Ej: Día festivo nacional',
  exceptionsCreateAction: 'Agregar festivo o cierre',
  exceptionsCreated: 'Festivo o cierre especial creado correctamente.',
  exceptionsCreateError: 'No fue posible crear el festivo o cierre especial. Intenta nuevamente.',
  exceptionsNameRequired: 'Escribe un nombre para la fecha especial.',
  exceptionsDateRequired: 'Selecciona la fecha afectada.',
  exceptionsOpenHoursRequired: 'Si abres ese día, define hora de inicio y de fin.',
  exceptionsOpenAtRequired: 'Define la hora de inicio.',
  exceptionsCloseAtRequired: 'Define la hora de fin.',
  exceptionsOpenHoursOrder: 'La hora de cierre debe ser posterior a la hora de inicio.',
  exceptionsOpenHoursHelper: 'Si marcas «Abrir ese día», define la hora de inicio y de fin.',
  exceptionsLoadError:
    'No pudimos cargar los cierres por fecha. Este bloque queda bloqueado hasta que vuelvas a actualizar.',
  exceptionsDeleteConfirm: '¿Eliminar este festivo o cierre especial?',
  exceptionsDeleteDialogDescription:
    'El festivo o cierre especial dejará de aplicarse en la fecha indicada. Esta acción no se puede deshacer.',
  exceptionsDeleted: 'Festivo o cierre especial eliminado.',
  exceptionsDeleteError:
    'No fue posible eliminar este festivo o cierre especial. Intenta nuevamente.',
  exceptionsDeleteAction: 'Eliminar',
  exceptionsTableNameColumn: 'Nombre',
  exceptionsTableDateColumn: 'Fecha',
  exceptionsTableStatusColumn: 'Estado',
  exceptionsTableSiteColumn: 'Sede',
  exceptionsRecurringBadge: 'Recurrente anual',
  exceptionsOpenStatus: 'Abierto',
  exceptionsClosedStatus: 'Cerrado',
  exceptionsEmptyTitle: 'Sin festivos ni cierres especiales',
  exceptionsEmptyDescription: 'No hay festivos ni cierres especiales registrados para tu empresa.',
  eventualitiesEyebrow: 'Cambios puntuales',
  eventualitiesTitle: 'Cambios puntuales de disponibilidad',
  eventualitiesDescription:
    'Registra ajustes temporales para personas o turnos sin alterar el horario base de la empresa.',
  eventualitiesLoadingStatus: 'Cargando cambios puntuales de disponibilidad.',
  eventualitiesLoadError:
    'No se pudieron cargar los cambios puntuales de disponibilidad. Intenta de nuevo.',
  eventualitiesCursorUnavailable:
    'El servidor no habilitó carga progresiva para este listado. Actualiza la vista o solicita soporte técnico.',
  eventualitiesUsersUnavailableTitle: 'Directorio de personal no disponible',
  eventualitiesUsersUnavailableDescription:
    'Puedes revisar la lista actual, pero espera a que esta vista se actualice antes de registrar un nuevo cambio puntual.',
  eventualitiesDirectoryRetryAction: 'Reintentar directorio',
  eventualitiesValidationRequired: 'Completa los campos obligatorios.',
  eventualitiesValidationDates: 'La fecha de inicio debe ser anterior a la fecha de fin.',
  eventualitiesFormTitle: 'Registrar un cambio puntual',
  eventualitiesFormDescription:
    'Úsalo cuando necesites ajustar una persona o un turno fuera del horario habitual. El listado sigue siendo la referencia principal.',
  eventualitiesShowFormAction: 'Registrar cambio puntual',
  eventualitiesHideFormAction: 'Cancelar registro',
  eventualitiesTableUserColumn: 'Personal',
  eventualitiesTableTypeColumn: 'Tipo',
  eventualitiesTableStartsAtColumn: 'Inicio',
  eventualitiesTableEndsAtColumn: 'Fin',
  eventualitiesTableStatusColumn: 'Estado',
  eventualitiesTableActionsColumn: 'Acciones',
  eventualitiesMobileScheduleLabel: 'Horario',
  eventualitiesMobileScopeLabel: 'Alcance',
  eventualitiesMobileScopeOrganization: 'Organización',
  eventualitiesMobileScopeSite: 'Sede asociada',
  eventualitiesConfirmAction: 'Confirmar',
  eventualitiesCancelAction: 'Cancelar',
  eventualitiesDeleteAction: 'Eliminar',
  eventualitiesUnknownUserLabel: 'Registro sin persona asociada',
  eventualitiesUserLabel: 'Persona afectada *',
  eventualitiesUserPlaceholder: 'Selecciona una persona',
  eventualitiesTypeLabel: 'Tipo de ajuste *',
  eventualitiesTypePlaceholder: 'Selecciona un tipo',
  eventualitiesStartsAtLabel: 'Inicio del cambio *',
  eventualitiesEndsAtLabel: 'Fin del cambio *',
  eventualitiesReasonLabel: 'Motivo operativo',
  eventualitiesReasonPlaceholder: 'Motivo (opcional)',
  eventualitiesOriginLabel: 'Origen del aviso',
  eventualitiesOriginPlaceholder: 'Origen (opcional)',
  eventualitiesRequiresReviewLabel: 'Requiere revisión de RR. HH.',
  eventualitiesSaveAction: 'Guardar cambio',
  eventualitiesSavingAction: 'Guardando cambio…',
  eventualitiesCreated: 'Cambio puntual registrado.',
  eventualitiesCreateError: 'No se pudo registrar el cambio puntual.',
  eventualitiesConfirmed: 'Cambio puntual confirmado.',
  eventualitiesCancelled: 'Cambio puntual cancelado.',
  eventualitiesDeleted: 'Cambio puntual eliminado.',
  eventualitiesStatusError: 'No se pudo actualizar el estado.',
  eventualitiesDeleteConfirm: '¿Eliminar este cambio puntual de disponibilidad?',
  eventualitiesDeleteDialogDescription:
    'El cambio puntual dejará de aplicarse a la persona o al turno afectado. Esta acción no se puede deshacer.',
  eventualitiesDeleteError: 'No se pudo eliminar el cambio puntual.',
  eventualitiesEmptyTitle: 'Sin cambios puntuales registrados',
  eventualitiesEmptyDescription: 'No hay cambios puntuales de disponibilidad registrados.',
  eventualitiesOperationalScopeHint:
    'Estos cambios son evidencia operativa puntual; no son gestión laboral ni modifican jornadas o condiciones laborales.',
  editorWeekdayColumn: 'Día',
  editorOpenColumn: 'Abierto',
  editorStartsAtColumn: 'Inicio',
  editorEndsAtColumn: 'Fin',
  editorOpenYesLabel: 'Sí',
  editorOpenNoLabel: 'No',
  editorStartsAtMobileLabel: 'Desde',
  editorEndsAtMobileLabel: 'Hasta',
  editorActiveStatusLabel: 'Horario activo',
  editorClosedDayStatusLabel: 'Día cerrado',
  editorOpenAriaSuffix: 'abierto',
  editorStartsAtAriaSuffix: 'desde',
  editorEndsAtAriaSuffix: 'hasta',
  editorTimeRequiredError: 'Define una hora de inicio y de fin para este día abierto.',
  editorCloseAfterStartError: 'La hora de fin debe ser posterior a la hora de inicio.',
} as const;

export const FIELD_OPERATIONS_SETTINGS_COPY = {
  pageTitle: 'Operaciones de campo',
  loadingSubtitle: 'Cargando horarios y cierres del calendario',
  authRequiredSubtitle: 'Acceso requerido',
  authRequiredDescription:
    'No pudimos iniciar tu sesión. Recarga la página o intenta de nuevo para continuar.',
  pageSubtitle: 'Consulta o ajusta los horarios y cierres de las operaciones de campo.',
  panelTitle: 'Horarios y jornadas',
  panelDescription:
    'Los horarios base, cambios por sede y cierres especiales se gestionan en el Calendario operativo.',
  canEditHint: 'Edita horarios y cierres desde el Calendario operativo.',
  readOnlyHint: 'Consulta los horarios y cierres en el Calendario operativo.',
  helperText: 'Horario base, cambios por sede y festivos especiales.',
} as const;

export const RULES_SETTINGS_COPY = {
  loadingSubtitle: 'Cargando reglas de catálogo e impuestos',
  restrictedTitle: 'No tienes acceso a las reglas',
  restrictedDescription:
    'Tu cuenta no incluye el acceso para ver impuestos, reemplazos ni el simulador. Solicítalo a una persona administradora.',
} as const;

/** Pie de guardado común (spec MOD00 2026-12-26 §6). */
export const SETTINGS_SAVE_COPY = {
  noChanges: 'No hay cambios por guardar',
  unsaved: (count: number) =>
    count === 0 ? '' : count === 1 ? '1 cambio sin guardar' : `${count} cambios sin guardar`,
} as const;

export const BRANDING_SETTINGS_COPY = {
  pageTitle: 'Marca',
  saveEffect:
    'Se verá en el ingreso y en el portal. Facturas, documentos y correos no usan tu logo.',
  uploadEffect: 'Cada imagen se guarda al subirla.',
  currentImage: 'Imagen actual',
  validationError: 'Revisa los campos marcados.',
  showTenantNameChange: 'Nombre junto al sello',
  loadingSubtitle: 'Cargando identidad visual de la empresa',
  errorSubtitle: 'Error al cargar la vista',
  pageSubtitle:
    'Administra la identidad visual, los activos y los textos públicos del portal empresarial.',
  sessionUnavailable: 'No fue posible resolver la sesión del portal.',
  authExpired: 'Tu sesión expiró. Inicia sesión nuevamente.',
  forbidden: 'No tienes permisos para consultar la marca de la empresa.',
  loadError: 'No fue posible cargar la configuración de marca.',
  formDescription: 'Administra los activos de marca y los textos públicos del portal empresarial.',
  logoDescription: 'Acceso público y superficies amplias.',
  loginBackgroundDescription: 'Fondo del acceso público.',
  faviconAlt: 'Favicon de la empresa',
  showCompanyNameDescription:
    'Si se desactiva, el menú mostrará solo el sello sin texto. El acceso público seguirá la política configurada para mostrar el nombre comercial.',
  identitySectionDescription:
    'Definen cómo aparece tu empresa en el navegador y en la comunicación pública del portal.',
  productHelperText: 'Nombre visible de la empresa en el acceso público.',
  slotSourcePrefix: 'Fuente actual: ',
  slotSourceUploaded: 'Activo subido',
  slotSourceExternalUrl: 'Enlace externo',
  slotSourceNone: 'Sin configurar',
  slotPrecedenceHint: 'El archivo subido tiene prioridad. La URL se aplica al guardar.',
  slotImageLoadErrorTitle: 'La imagen no está disponible',
  slotImageLoadErrorDescription: 'Revisa la URL de esta variante o sube un archivo nuevo.',
  readOnlyNoticeTitle: 'Consulta sin edición',
  readOnlyNoticeDescription:
    'Tu perfil puede consultar la marca de la empresa, pero no modificarla. Una persona administradora puede actualizar los activos y los textos públicos.',
  restoreDialogConfirmMessage:
    'Confirma solo si deseas restaurar toda la configuración a la marca base.',
} as const;

export const ORGANIZATION_SETTINGS_COPY = {
  pageTitle: 'Datos de la empresa',
  pageSubtitle:
    'Revisa los datos de tu empresa, sus preferencias regionales y las sedes registradas.',
  companyProfileTitle: 'Perfil empresarial',
  companyProfileDescription: 'Datos legales y de contacto de la empresa.',
  companyProfileContactSection: 'Perfil y contacto',
  companyProfileIdentitySection: 'Identificación y ubicación',
  companyProfileSaveSuccess: 'Perfil empresarial actualizado correctamente.',
  companyProfileSaveError: 'No fue posible guardar el perfil empresarial. Intenta de nuevo.',
  companyProfileErrorTitle: 'No fue posible guardar el perfil',
  companyProfileSuccessTitle: 'Perfil actualizado',
  companyProfileEditableHint: 'Solo se guardan los campos que puedes editar en esta sección.',
  companyProfileReadOnlyHint: 'Tu acceso a esta sección es de solo lectura.',
  companyProfileSaveAction: 'Guardar perfil empresarial',
  operationalTitle: 'Preferencias regionales',
  operationalDescription: 'Zona horaria, país, idioma y moneda usados en el portal.',
  operationalLocationSection: 'Ubicación',
  operationalPreferencesSection: 'Preferencias',
  operationalTimezoneLabel: 'Zona horaria',
  operationalCountryLabel: 'País operativo',
  operationalLanguageLabel: 'Idioma',
  operationalCurrencyLabel: 'Moneda',
  operationalReadOnlyHint: 'Puedes consultar esta información, pero no cambiarla.',
  operationalEditableHint: 'Los cambios se aplicarán de inmediato al portal.',
  operationalSaveSuccess: 'Configuración operativa actualizada correctamente.',
  operationalSaveError: 'No fue posible guardar la configuración operativa. Intenta de nuevo.',
  operationalErrorTitle: 'No fue posible guardar la configuración',
  operationalSuccessTitle: 'Configuración actualizada',
  operationalSaveAction: 'Guardar configuración operativa',
  operationalPqrSection: 'Peticiones, quejas y reclamos',
  operationalPqrOperatorCodeLabel: 'Código de operador (CUN)',
  operationalPqrOperatorCodeHelp: 'Lo asigna la SIC. Cambiarlo solo afecta a los CUN nuevos.',
  operationalPqrOperatorCodeError: 'Son 4 dígitos, tal como los asignó la SIC.',
  operationalPqrOperatorCodeMissing: 'Sin configurar',
  /** Aviso del detalle de una PQR con el CUN pendiente; neutro: el IO puede ya existir. */
  operationalPqrCunPendingNotice: 'CUN pendiente: revisa el código de operador en Configuración.',
  /** Días hábiles del plazo PQR según el horario de atención de la empresa (spec MOD10 §3.7). */
  operationalPqrBusinessDaysWithSaturday:
    'Días hábiles para PQR: lunes a sábado, según tu horario de atención.',
  operationalPqrBusinessDaysWithoutSaturday:
    'Días hábiles para PQR: lunes a viernes, según tu horario de atención.',
  operationalPqrBusinessDaysHelp:
    'Domingos y festivos nunca cuentan. Solo abrir el sábado acorta plazos de PQR abiertas; cambiar sus horas o cerrarlo no los altera.',
  operationalPqrBusinessDaysAction: 'Cambiar horario de atención',
  /** Sin acceso al horario de la empresa (permiso o red): la regla, sin el día concreto. */
  operationalPqrBusinessDaysUnknown:
    'Días hábiles para PQR: según el horario de atención de la empresa. Domingos y festivos nunca cuentan.',
  operationalPqrOperatorCodeMissingWarning:
    'Sin código de operador, las PQR nuevas quedan con el CUN pendiente y no se puede entregar al usuario.',
  sitesPanelTitle: 'Sedes registradas',
  sitesPanelDescription: 'Revisa y administra las sedes de tu empresa.',
  emptySitesTitle: 'Sin sedes registradas',
  emptySitesDescription:
    'Aún no hay sedes registradas. Crea la primera para organizar la operación de tu empresa.',
  emptySitesReadOnlyDescription:
    'Aún no hay sedes registradas. Una persona administradora puede crear la primera.',
  sitesReadOnlyNotice: 'Puedes consultar las sedes, pero no modificarlas.',
  sitesDeniedDescription: 'No tienes permisos para consultar las sedes.',
  sitesPermissionsUnavailable: 'No pudimos confirmar tus permisos para gestionar sedes.',
  retryPermissionsAction: 'Reintentar permisos',
  retrySitesAction: 'Reintentar sedes',
  siteDialogErrorTitle: 'No fue posible guardar la sede',
  createSiteAction: 'Crear sede',
  createFirstSiteAction: 'Crear primera sede',
  noServices: 'Sin servicios activos',
  activeStatus: 'Activa',
  inactiveStatus: 'Inactiva',
  noActions: 'Sin acciones disponibles',
  editSiteAction: 'Editar sede',
  deactivateSiteAction: 'Dar de baja sede',
  deactivateDialogTitle: (name: string) => `¿Dar de baja «${name}»?`,
  deactivateDialogDescription:
    'La sede dejará de estar disponible para la operación. La información histórica se conservará.',
  deactivateConfirmAction: 'Dar de baja',
  createDialogTitle: 'Crear sede',
  editDialogTitle: 'Editar sede',
  createDialogDescription:
    'Registra una nueva sede para tu empresa y define sus servicios activos.',
  editDialogDescription:
    'Actualiza la información principal y los servicios de la sede seleccionada.',
  informationTab: 'Información de la sede',
  servicesTab: 'Servicios',
} as const;

export const SETTINGS_ACCESS_SHORTCUTS_COPY = {
  eyebrow: 'Configuración',
  title: 'Rutas rápidas de configuración',
  description:
    'Usa estas rutas para entrar a Empresa y organización, Operaciones de campo y Perfiles de acceso sin salir del centro de configuración.',
  administrationBadge: 'Administración',
  readOnlyBadge: 'Consulta',
  cards: {
    organization: {
      title: 'Empresa y organización',
      description: 'Consulta sedes, servicios disponibles y el horario base de la empresa.',
    },
    access: {
      title: 'Perfiles de acceso',
      description:
        'Crea perfiles nuevos a partir de los sugeridos. Para que alguien los use, debes reemplazar el perfil sugerido en Usuarios.',
    },
    fieldOperations: {
      title: 'Operaciones de campo',
      description:
        'Abre la configuración operativa de las operaciones de campo y consulta la referencia de despacho técnico sin salir del centro de configuración.',
    },
  },
} as const;

export function getOrganizationSiteTypeLabel(value: OrganizationSiteType): string {
  return ORGANIZATION_SITE_TYPE_LABELS[value] ?? value;
}

export function getOrganizationSiteCapabilityLabel(value: OrganizationSiteCapability): string {
  return ORGANIZATION_SITE_CAPABILITY_LABELS[value] ?? value;
}

export function getBusinessHoursWeekdayLabel(value: BusinessHoursWeekday): string {
  return BUSINESS_HOURS_WEEKDAY_LABELS[value] ?? value;
}

export function getAccessPermissionAvailabilityLabel(value: AccessPermissionAvailability): string {
  return ACCESS_PERMISSION_AVAILABILITY_LABELS[value] ?? value;
}

export function getAccessModuleLabel(moduleKey: string): string {
  const labels: Record<string, string> = {
    settings: 'Configuración',
    organization: 'Sedes y horarios',
    users: 'Usuarios',
    access: 'Perfiles y asignaciones',
    'access-control': 'Perfiles y asignaciones',
    operations: 'Operaciones',
    wfm: 'Operaciones de campo',
    crm: 'Suscriptores y oportunidades',
    commercial: 'Comercial',
    taxation: 'Impuestos',
    assurance: 'Mesa de ayuda',
    inventory: 'Inventario',
    billing: 'Facturación',
    migration: 'Importación de datos',
    audit: 'Historial de cambios',
    tenant: 'Empresa',
    media: 'Archivos',
    parties: 'Terceros',
    network: 'Red',
    privacy: 'Datos personales',
    portal: 'Búsqueda global',
    search: 'Búsqueda global',
  };

  return labels[moduleKey] ?? 'Sección';
}

/** Edición simultánea (spec 2026-12-26 §15). */
export const SECTION_CHANGED_COPY = {
  companyHoursTitle: 'Otra persona cambió el horario de la empresa mientras lo editabas',
  siteHoursTitle: 'Otra persona cambió el horario de la sede mientras lo editabas',
  profileTitle: 'Otra persona cambió los datos de la empresa mientras los editabas',
  settingsTitle: 'Otra persona cambió las preferencias de operación mientras las editabas',
  contractTitle: 'Otra persona cambió los datos del operador mientras los editabas',
  siteTitle: 'Otra persona cambió los datos de la sede mientras los editabas',
  permissionsTitle: 'Otra persona cambió los accesos del perfil mientras los editabas',
  text: 'No guardamos nada. Al cargar la versión actual conservamos lo que cambiaste, para que lo revises antes de guardar.',
  textPurposeSaved:
    'Guardamos la finalidad, pero no los accesos. Al cargar la versión actual conservamos lo que cambiaste, para que lo revises antes de guardar.',
  profileDataTitle: 'Otra persona cambió los datos del perfil mientras los editabas',
  action: 'Cargar la versión actual',
  blocked: 'Carga la versión actual antes de guardar.',
  reloadFailed: 'No pudimos cargar la versión actual. Intenta de nuevo.',
  siteGone: 'La sede ya no existe. Lo que cambiaste sigue aquí, pero no se puede guardar.',
  siteNotSaved: (name: string) =>
    `Otra persona cambió los datos de la sede «${name}» mientras la guardabas. No guardamos nada. Ábrela de nuevo para ver la versión actual.`,
  profileNotSaved: (name: string, purposeSaved: boolean) =>
    `Otra persona cambió los accesos del perfil «${name}» mientras lo guardabas. ${
      purposeSaved ? 'Guardamos la finalidad, pero no los accesos.' : 'No guardamos nada.'
    } Vuelve a ese perfil y guarda de nuevo para ver la versión actual.`,
  profileDataNotSaved: (name: string) =>
    `Otra persona cambió los datos del perfil «${name}» mientras lo guardabas. No guardamos nada. Ábrelo de nuevo: al guardar podrás cargar la versión actual.`,
  profileDataGone:
    'El perfil ya no existe. Lo que escribiste sigue aquí, pero no se puede guardar.',
  profileRemoved: (name: string) => `El perfil «${name}» ya no existe. No guardamos nada.`,
  profileAlreadyDeleted: (name: string) =>
    `El perfil «${name}» ya no existe. Lo quitamos de la lista.`,
  profileGone: 'El perfil ya no existe. Lo que marcaste sigue aquí, pero no se puede guardar.',
} as const;
