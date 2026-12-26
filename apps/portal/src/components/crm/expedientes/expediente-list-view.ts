import { parseExpedienteListView, type ExpedienteListView } from '@iwana/shared';

export type { ExpedienteListView };

export function getDefaultExpedienteView(): ExpedienteListView {
  return 'open';
}

/** Hidrata la vista de oportunidades desde la dirección (CA-V2-05 / I-7). */
export function parseExpedienteViewFromSearchParams(
  params: URLSearchParams,
  fallback: ExpedienteListView = getDefaultExpedienteView(),
): ExpedienteListView {
  return parseExpedienteListView(params.get('view') ?? undefined) ?? fallback;
}

export function getExpedienteViewLabel(view: ExpedienteListView): string {
  const labels: Record<ExpedienteListView, string> = {
    open: 'Abiertas',
    converted: 'En instalación',
    archive: 'Cerradas',
    all: 'Todas las vistas',
  };
  return labels[view];
}

export type ExpedienteEmptyActionKind = 'create' | 'none';

/** Textos del listado vacío (spec CRM 2026-05-11 §9.5). */
export function getExpedienteEmptyCopy(view: ExpedienteListView): {
  title: string;
  description: string;
} {
  if (view === 'converted') {
    return {
      title: 'No hay oportunidades en instalación',
      description:
        'Aquí aparecen las que están listas para instalar o con la instalación agendada.',
    };
  }

  if (view === 'archive') {
    return {
      title: 'Aún no hay oportunidades cerradas',
      description: 'Aquí aparecen las que ya son clientes activos y las descartadas.',
    };
  }

  if (view === 'all') {
    return {
      title: 'Aún no hay oportunidades',
      description: 'Registra la primera para iniciar el seguimiento comercial.',
    };
  }

  return {
    title: 'No hay oportunidades abiertas',
    description: 'Cuando registres una, aparece aquí hasta que pase a instalación o se cierre.',
  };
}

/** Solo «Abiertas» y «Total» ofrecen el alta; En instalación y Cerradas, ninguna acción. */
export function getExpedienteEmptyActionKind(view: ExpedienteListView): ExpedienteEmptyActionKind {
  return view === 'open' || view === 'all' ? 'create' : 'none';
}
