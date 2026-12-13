'use client';

import { UsersRound } from 'lucide-react';
import { Badge, Button, EmptyState, Panel, ProgressMeter } from '@iwana/ui';
import type { EligibleAssignee, WfmDashboardSummary } from '@/lib/api-client';
import {
  getTechnicianDisplayName,
  getTechnicianLoadRiskTitle,
  getTechnicianLoadRiskVariant,
} from './scheduling-ui';

interface TechnicianLoadStripProps {
  summary: WfmDashboardSummary | null;
  techniciansById: Map<string, EligibleAssignee>;
  selectedTechnicianId: string;
  onFilterTechnician: (technicianId: string) => void;
}

export function TechnicianLoadStrip({
  summary,
  techniciansById,
  selectedTechnicianId,
  onFilterTechnician,
}: TechnicianLoadStripProps) {
  const loadItems = summary?.technicianLoad ?? [];

  return (
    <Panel
      title="Saturación por responsable"
      description="Banda diaria calculada sobre minutos programados y eventos activos."
    >
      {loadItems.length === 0 ? (
        <EmptyState
          variant="embedded"
          icon={<UsersRound />}
          title="Sin carga operativa"
          message="No hay técnicos con eventos activos en la jornada consultada."
        />
      ) : (
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
          {loadItems.map((item) => {
            const technician = techniciansById.get(item.assignedUserId);
            const isSelected = selectedTechnicianId === item.assignedUserId;

            return (
              <article
                key={item.assignedUserId}
                className="rounded-2xl border border-gray-200 bg-white p-4 dark:border-dark-border dark:bg-dark-surface-2"
              >
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <p className="font-medium text-gray-900 dark:text-white">
                      {technician
                        ? getTechnicianDisplayName(technician)
                        : 'Responsable no disponible'}
                    </p>
                    <p className="mt-1 text-sm text-gray-500 dark:text-gray-400">
                      {item.todayCount} eventos · {item.overdueCount} atrasados
                    </p>
                  </div>
                  <Badge variant={getTechnicianLoadRiskVariant(item.riskLevel)}>
                    {getTechnicianLoadRiskTitle(item.riskLevel)}
                  </Badge>
                </div>
                <ProgressMeter
                  compact
                  className="mt-3"
                  value={Math.min(100, item.utilizationPercent)}
                  ariaLabel={`${technician ? getTechnicianDisplayName(technician) : 'Técnico'} ${item.utilizationPercent}% de saturación`}
                />
                <div className="mt-3 flex items-center justify-between gap-3">
                  <span className="text-xs text-gray-500 dark:text-gray-400">
                    {item.utilizationPercent}% · {item.totalScheduledMinutes} min
                  </span>
                  <Button
                    type="button"
                    variant={isSelected ? 'primary' : 'secondary'}
                    size="sm"
                    onClick={() => onFilterTechnician(item.assignedUserId)}
                  >
                    Filtrar
                  </Button>
                </div>
              </article>
            );
          })}
        </div>
      )}
    </Panel>
  );
}
