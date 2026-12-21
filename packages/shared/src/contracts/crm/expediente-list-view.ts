import { ExpedienteStatus } from '../../enums/crm/expediente-status.enum';

/** Vistas del listado de oportunidades (expedientes); `all` no restringe la etapa. */
export const EXPEDIENTE_LIST_VIEWS = ['open', 'converted', 'archive', 'all'] as const;
export type ExpedienteListView = (typeof EXPEDIENTE_LIST_VIEWS)[number];

/** Única definición de la agrupación de etapas por vista. D4: «Listo para instalación» va en «En instalación» (`converted`). */
export const EXPEDIENTE_VIEW_STATUSES: Record<
  ExpedienteListView,
  readonly ExpedienteStatus[] | null
> = {
  open: [
    ExpedienteStatus.NUEVO_POTENCIAL,
    ExpedienteStatus.PRECALIFICADO,
    ExpedienteStatus.VALIDANDO_COBERTURA,
    ExpedienteStatus.EN_COTIZACION,
  ],
  converted: [ExpedienteStatus.LISTO_PARA_INSTALACION, ExpedienteStatus.INSTALACION_AGENDADA],
  archive: [ExpedienteStatus.CLIENTE_ACTIVO, ExpedienteStatus.DESCARTADO],
  all: null,
};

/** Estados de una vista, o `null` para `all` (sin partición). */
export function resolveExpedienteStatusesForView(
  view: ExpedienteListView,
): ExpedienteStatus[] | null {
  const statuses = EXPEDIENTE_VIEW_STATUSES[view];
  return statuses ? [...statuses] : null;
}

/** Vista a la que pertenece una etapa (inversa de la agrupación; una etapa desconocida cae en `archive`, como en el portal). */
export function resolveExpedienteViewForStatus(
  status: ExpedienteStatus,
): Exclude<ExpedienteListView, 'all'> {
  for (const view of ['open', 'converted', 'archive'] as const) {
    if (EXPEDIENTE_VIEW_STATUSES[view]?.includes(status)) return view;
  }
  return 'archive';
}

/** Convierte el query param a una vista tipada; ignora valores inválidos. */
export function parseExpedienteListView(raw?: string): ExpedienteListView | undefined {
  return EXPEDIENTE_LIST_VIEWS.find((view) => view === raw);
}

/** Campos por los que se ordena el listado: `fullName` es el nombre; `createdAt`, la fecha de creación. */
export const EXPEDIENTE_LIST_SORT_FIELDS = ['createdAt', 'fullName'] as const;
export type ExpedienteListSortField = (typeof EXPEDIENTE_LIST_SORT_FIELDS)[number];
export const EXPEDIENTE_LIST_SORT_ORDERS = ['asc', 'desc'] as const;
export type ExpedienteListSortOrder = (typeof EXPEDIENTE_LIST_SORT_ORDERS)[number];
