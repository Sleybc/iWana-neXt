'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { AccessPermissionKey, formatFullName } from '@iwana/shared';
import { guardLeave } from '@iwana/ui';
import { wfmApi, type ExpedienteRecord, type ExpedienteStatus } from '@/lib/api-client';
import { usePermissions } from '@/components/access-control/permissions-context';
import {
  hasAnyOf,
  PENDING_VISITS_READ_PERMISSIONS,
} from '@/components/access-control/permission-groups';
import type { VisitRequestNextAction } from '@/components/scheduling/visit-request-origin-orchestration';
import { getSafeCrmErrorMessage } from './crm-error-message';
import { INSTALLATION_STATUSES } from './expediente-ui';
import type { VisitState } from './expediente-overview';
import { useCrmInstallationFieldWork } from './useCrmInstallationFieldWork';
import { useCrmVisitRequestAction } from './useCrmVisitRequestAction';

/**
 * La visita de instalación de la ficha: consultarla según los permisos, resolver el técnico y
 * coordinarla sin duplicar trabajo activo.
 */
export function useExpedienteVisit({
  expedienteId,
  tenantScope,
  status,
  active,
  loadDetail,
}: {
  expedienteId: string;
  tenantScope: string;
  status: ExpedienteStatus | undefined;
  /** `false` con datos bloqueados o anonimizados: no se consulta nada. */
  active: boolean;
  loadDetail: () => Promise<ExpedienteRecord>;
}) {
  const router = useRouter();
  const { status: permissionsStatus, hasPermission } = usePermissions();
  const canReadAgenda = hasPermission(AccessPermissionKey.WFM_SCHEDULE_READ);
  const canReadVisitRequests =
    hasPermission(AccessPermissionKey.WFM_DISPATCH_READ) ||
    hasPermission(AccessPermissionKey.WFM_VISIT_REQUESTS_READ);
  const canReadAssignees = hasPermission(AccessPermissionKey.WFM_PLANNING_READ);
  const access = useMemo(
    () => ({ events: canReadAgenda, visitRequests: canReadAgenda && canReadVisitRequests }),
    [canReadAgenda, canReadVisitRequests],
  );
  const enabled =
    active && canReadAgenda && Boolean(status && INSTALLATION_STATUSES.includes(status));

  const { fieldWork, isLoading, isResolved, error, load } = useCrmInstallationFieldWork(
    expedienteId,
    enabled,
    tenantScope,
    access,
  );
  const {
    error: coordinationError,
    setError: setCoordinationError,
    isSubmitting,
    submit,
  } = useCrmVisitRequestAction();
  const [preparing, setPreparing] = useState(false);
  const preparingRef = useRef(false);
  const [technician, setTechnician] = useState<{ userId: string; name: string } | null>(null);
  const assignedUserId = enabled && canReadAssignees ? fieldWork.assignedUserId : null;

  useEffect(() => {
    if (!assignedUserId) return;
    let current = true;
    void wfmApi.eligibleAssignees
      .list()
      .then((assignees) => {
        const match = assignees.find((assignee) => assignee.id === assignedUserId);
        const name = match ? formatFullName(match.firstName, match.lastName).trim() : '';
        if (current && name) setTechnician({ userId: assignedUserId, name });
      })
      // Sin técnico la tarjeta se lee igual: se omite en silencio.
      .catch(() => undefined);
    return () => {
      current = false;
    };
  }, [assignedUserId]);

  const state: VisitState =
    permissionsStatus !== 'ready'
      ? { state: 'loading' }
      : !canReadAgenda
        ? { state: 'forbidden' }
        : error
          ? { state: 'error' }
          : !isResolved
            ? { state: 'loading' }
            : {
                state: 'ready',
                fieldWork,
                technician: technician?.userId === assignedUserId ? technician.name : null,
              };

  const refresh = useCallback(() => {
    if (enabled) void load(true).catch(() => undefined);
  }, [enabled, load]);

  const coordinate = async (
    nextAction: VisitRequestNextAction,
    options: { canCoordinate: boolean; additionalReason?: string },
  ): Promise<string | null> => {
    if (preparingRef.current || isSubmitting) return null;
    const additional = Boolean(options.additionalReason);
    if (!additional && !options.canCoordinate) return null;

    preparingRef.current = true;
    setPreparing(true);
    setCoordinationError(null);
    try {
      const detail = await loadDetail();
      // Antes de crear se vuelve a mirar: con un fallo de consulta no se crea nada.
      if (!additional && canReadAgenda) {
        const current = await load(true);
        if (current.kind !== 'none') {
          if (!current.href) {
            return 'Ya hay una visita de instalación registrada. Revísala en Programación.';
          }
          const { href } = current;
          guardLeave(() => router.push(href));
          return null;
        }
      }
      return await submit(
        {
          expedienteId: detail.id,
          tenantScope,
          customerLabel: detail.fullName,
          municipality: detail.municipality,
          address: detail.address,
          sector: detail.neighborhood ?? null,
          latitude: detail.latitude ?? null,
          longitude: detail.longitude ?? null,
          access: { events: canReadAgenda, visitRequests: canReadVisitRequests },
        },
        nextAction,
        additional
          ? { isAdditional: true, additionalReason: options.additionalReason ?? null }
          : undefined,
      );
    } catch (failure) {
      const message = getSafeCrmErrorMessage(
        failure,
        'No fue posible preparar la información para coordinar la visita.',
      );
      setCoordinationError(message);
      return message;
    } finally {
      preparingRef.current = false;
      setPreparing(false);
    }
  };

  return {
    state,
    activeHref: isResolved && fieldWork.kind !== 'none' ? fieldWork.href : null,
    hasActiveWork: isResolved && fieldWork.kind !== 'none',
    isLoading,
    isBusy: isSubmitting || preparing,
    coordinationError,
    coordinate,
    refresh,
    canOpenPendingVisits: hasAnyOf(hasPermission, PENDING_VISITS_READ_PERMISSIONS),
  };
}
