'use client';

import { useCallback, useEffect, useState } from 'react';
import type { CompanyZoneState } from '@/components/shared/company-zone';
import {
  crmApi,
  type ExpedienteContactSummary,
  type ExpedienteRecord,
  type ExpedienteTimelineEvent,
  type ExpedienteTimelineFilter,
} from '@/lib/api-client';
import { ContactCard, type ContactCardSaved, type ContactEditor } from './ContactCard';
import {
  getCachedExpedienteTimelinePage,
  invalidateExpedienteTimelineCache,
  resolveExpedienteCacheScope,
} from './expediente-detail-cache';
import {
  ExpedienteTimelinePanel,
  TIMELINE_MAX_EVENTS,
  TIMELINE_PAGE_SIZE,
  dedupeTimelineEvents,
} from './ExpedienteTimelinePanel';
import { usePrimaryPhone } from './usePrimaryPhone';

interface SeguimientoTabProps {
  expedienteId: string;
  tenantScope?: string;
  /** Sube con cada cambio de la ficha: el historial se relee desde la página 1. */
  timelineRevision?: number;
  contactSummary: ExpedienteContactSummary | null;
  loadDetail: () => Promise<ExpedienteRecord>;
  zone: CompanyZoneState;
  stageClosed: boolean;
  /** Datos bloqueados o suprimidos: se leen, sin enlaces ni acciones. */
  readOnly?: boolean;
  /** `crm.expedientes.manage`: registrar contactos y programar el próximo. */
  canManageExpediente: boolean;
  editing: ContactEditor | null;
  editDisabled: boolean;
  onEdit: (editor: ContactEditor) => void;
  onClose: () => void;
  onDirtyChange: (dirty: boolean) => void;
  notice: string | null;
  onDismissNotice: () => void;
  onSaved: (saved: ContactCardSaved) => void;
}

interface TimelineView {
  page: number;
  filter: ExpedienteTimelineFilter;
  revision: number;
}

export function SeguimientoTab({
  expedienteId,
  tenantScope,
  timelineRevision = 0,
  contactSummary,
  loadDetail,
  zone,
  stageClosed,
  readOnly = false,
  canManageExpediente,
  editing,
  editDisabled,
  onEdit,
  onClose,
  onDirtyChange,
  notice,
  onDismissNotice,
  onSaved,
}: SeguimientoTabProps) {
  const scope = tenantScope ?? resolveExpedienteCacheScope();
  const phone = usePrimaryPhone(loadDetail);
  const [view, setView] = useState<TimelineView>({
    page: 1,
    filter: 'all',
    revision: timelineRevision,
  });
  const [attempt, setAttempt] = useState(0);
  const [events, setEvents] = useState<ExpedienteTimelineEvent[]>([]);
  const [total, setTotal] = useState(0);
  const [totalPages, setTotalPages] = useState(1);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Algo cambió en la ficha: vuelta a «Todo», página 1; lo pintado sigue hasta que llega la relectura.
  if (view.revision !== timelineRevision) {
    setView({ page: 1, filter: 'all', revision: timelineRevision });
    setLoading(true);
  }

  const { page, filter, revision } = view;

  useEffect(() => {
    // La limpieza descarta la respuesta de una carga que ya no corresponde.
    let cancelled = false;
    setLoading(true);
    setError(null);
    if (revision > 0 || attempt > 0) invalidateExpedienteTimelineCache(scope, expedienteId);
    getCachedExpedienteTimelinePage(scope, expedienteId, page, TIMELINE_PAGE_SIZE, filter, () =>
      crmApi.getExpedienteTimelinePage(expedienteId, {
        page,
        limit: TIMELINE_PAGE_SIZE,
        filter,
      }),
    )
      .then((response) => {
        if (cancelled) return;
        // La API solo sirve páginas completas dentro del tope: floor(500 / 8).
        const lastPage = Math.floor(TIMELINE_MAX_EVENTS / TIMELINE_PAGE_SIZE);
        const pages = Math.min(Math.max(1, response.meta.totalPages), lastPage);
        setEvents(dedupeTimelineEvents(response.data.events));
        setTotal(Math.min(response.meta.total, lastPage * TIMELINE_PAGE_SIZE));
        setTotalPages(pages);
        setLoading(false);
        if (page > pages) setView((current) => ({ ...current, page: pages }));
      })
      .catch(() => {
        if (cancelled) return;
        setError('Intenta de nuevo para consultar la actividad de esta oportunidad.');
        setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [attempt, expedienteId, filter, page, revision, scope]);

  // `loading` sube en el mismo render: el paginador conserva el foco hasta que llega la página.
  const changePage = useCallback((next: number) => {
    setLoading(true);
    setView((current) => ({ ...current, page: next }));
  }, []);
  const changeFilter = useCallback((next: ExpedienteTimelineFilter) => {
    setLoading(true);
    setEvents([]);
    setView((current) => ({ ...current, filter: next, page: 1 }));
  }, []);

  return (
    <div className="space-y-4">
      <ContactCard
        expedienteId={expedienteId}
        summary={contactSummary}
        phone={phone}
        zone={zone}
        stageClosed={stageClosed}
        canManage={canManageExpediente && !readOnly}
        readOnly={readOnly}
        editing={editing}
        editDisabled={editDisabled}
        onEdit={onEdit}
        onClose={onClose}
        onDirtyChange={onDirtyChange}
        notice={notice}
        onDismissNotice={onDismissNotice}
        onSaved={onSaved}
      />
      <ExpedienteTimelinePanel
        events={events}
        total={total}
        page={page}
        totalPages={totalPages}
        filter={filter}
        loading={loading}
        error={error}
        zone={zone}
        onFilterChange={changeFilter}
        onPageChange={changePage}
        onRetry={() => setAttempt((current) => current + 1)}
      />
    </div>
  );
}
