import type { RetentionPolicy } from '@iwana/shared';

/** Textos de «Conservación de datos» (spec MOD00 §14.1 y §14.4). */
export const RETENTION_COPY = {
  title: 'Conservación de datos',
  description: 'Cuánto tiempo se conserva cada tipo de dato.',
  scope: 'Esta lista no cubre el expediente de vinculación ni el historial de actividad.',
  unused: 'Hoy ningún proceso automático usa este plazo.',
  listTitle: 'Plazos de conservación',
  nameColumn: 'Qué se guarda',
  termColumn: 'Plazo',
  undefinedTerm: 'Sin definir',
  emptyTitle: 'No hay plazos de conservación',
  emptyMessage: 'Escribe a soporte: esta lista la prepara el sistema.',
  loadError: 'No pudimos cargar los plazos',
  loadErrorHint: 'Revisa la conexión e intenta de nuevo.',
  retry: 'Reintentar',
} as const;

interface RetentionCategory {
  name: string;
  startsAt: string;
  /** Hoy ningún proceso automático usa este plazo. */
  unused?: true;
}

/** En el orden de la spec. Ni el código ni la cita legal llegan a la pantalla. */
const CATEGORIES: Record<string, RetentionCategory> = {
  IDENTIFICACION_DIRECCION_CONTRATO_SUSCRIPTOR: {
    name: 'Identificación, dirección y contrato del suscriptor',
    startsAt: 'Se cuenta desde que termina el último contrato.',
  },
  FACTURACION_SOPORTES_CONTABLES: {
    name: 'Facturas y soportes contables',
    startsAt: 'Se cuenta desde el último asiento o documento.',
  },
  PQR_SOPORTES: {
    name: 'Peticiones, quejas y reclamos (PQR)',
    startsAt:
      'Se cuenta desde que se notifica la respuesta o, si no hay constancia, desde la respuesta.',
  },
  SOLICITUDES_TITULAR: {
    name: 'Solicitudes sobre datos personales',
    startsAt: 'Se cuenta desde que se resuelve la solicitud.',
  },
  PROSPECTO_SIN_CONTRATO: {
    name: 'Interesados que no firmaron contrato',
    startsAt: 'Se cuenta desde que se descarta.',
  },
  AUTORIZACIONES_EVIDENCIA: {
    name: 'Autorizaciones de datos y su prueba',
    startsAt: 'Se cuenta desde que se suprime el último dato de la persona.',
    unused: true,
  },
  SOPORTE_ESTRATO: {
    name: 'Soporte del estrato',
    startsAt: 'El mismo plazo de las facturas: se cuenta desde el último documento facturado.',
    unused: true,
  },
  LOGS_IP_CONEXION: {
    name: 'Registros de conexión a internet',
    startsAt: 'Plazo pendiente de concepto jurídico.',
  },
};

/** Una categoría que el portal aún no conoce se muestra sin su código. */
const UNKNOWN_CATEGORY: RetentionCategory = {
  name: 'Otro tipo de dato',
  startsAt: 'Escribe a soporte para saber desde cuándo se cuenta.',
};

const ORDER = Object.keys(CATEGORIES);
const rank = (category: string) => {
  const index = ORDER.indexOf(category);
  return index === -1 ? ORDER.length : index;
};

export interface RetentionRow extends RetentionCategory {
  id: string;
  term: string | null;
}

export function toRetentionRows(policies: readonly RetentionPolicy[]): RetentionRow[] {
  return [...policies]
    .sort((a, b) => rank(a.category) - rank(b.category))
    .map(({ category, years }) => ({
      ...(Object.hasOwn(CATEGORIES, category) ? CATEGORIES[category]! : UNKNOWN_CATEGORY),
      id: category,
      term: years === 0 ? null : `${years} ${years === 1 ? 'año' : 'años'}`,
    }));
}
