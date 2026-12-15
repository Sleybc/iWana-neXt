'use client';

import { AlertTriangle } from 'lucide-react';
import { Badge, Button, EmptyState, Panel } from '@iwana/ui';
import type { WfmDashboardAlert } from '@/lib/api-client';
import {
  formatWfmDateTime,
  getDashboardAlertSeverityLabel,
  getDashboardAlertVariant,
} from './scheduling-ui';
import { useAgendaTimeZone } from './agenda-zone';

interface SchedulingAlertRailProps {
  alerts: WfmDashboardAlert[];
  onOpenEvent: (eventId: string) => void;
  onFilterTechnician: (technicianId: string) => void;
  title?: string;
  description?: string;
}

export function SchedulingAlertRail({
  alerts,
  onOpenEvent,
  onFilterTechnician,
  title = 'Alertas de agenda',
  description = 'Alertas calculadas con la información disponible sobre horarios, carga y seguimiento.',
}: SchedulingAlertRailProps) {
  const timeZone = useAgendaTimeZone();
  return (
    <Panel title={title} description={description}>
      {alerts.length === 0 ? (
        <EmptyState
          variant="embedded"
          icon={<AlertTriangle />}
          title="Sin alertas activas"
          message="No hay atrasos, borradores inmediatos ni saturación alta en la ventana actual."
        />
      ) : (
        <div className="space-y-3">
          {alerts.map((alert) => (
            <article
              key={alert.id}
              className="rounded-2xl border border-gray-200 bg-white p-4 dark:border-dark-border dark:bg-dark-surface-2"
            >
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="font-medium text-gray-900 dark:text-white">{alert.title}</p>
                  <p className="mt-1 text-sm text-gray-600 dark:text-gray-300">
                    {alert.description}
                  </p>
                  <p className="mt-1 text-xs text-gray-500 dark:text-gray-400">
                    {alert.scheduledStartAt
                      ? formatWfmDateTime(alert.scheduledStartAt, timeZone)
                      : 'Sin franja asociada'}
                  </p>
                </div>
                <Badge variant={getDashboardAlertVariant(alert.severity)}>
                  {getDashboardAlertSeverityLabel(alert.severity)}
                </Badge>
              </div>
              <div className="mt-3 flex flex-wrap gap-2">
                {alert.eventId && (
                  <Button
                    type="button"
                    variant="secondary"
                    onClick={() => onOpenEvent(alert.eventId as string)}
                    aria-label={`Abrir detalle de la alerta ${alert.title}`}
                  >
                    Abrir detalle
                  </Button>
                )}
                {alert.assignedUserId && (
                  <Button
                    type="button"
                    variant="ghost"
                    onClick={() => onFilterTechnician(alert.assignedUserId as string)}
                  >
                    Filtrar técnico
                  </Button>
                )}
              </div>
            </article>
          ))}
        </div>
      )}
    </Panel>
  );
}
