'use client';

import { useEffect, useState } from 'react';
import { AccessPermissionKey } from '@iwana/shared';
import { usePermissions } from '@/components/access-control/permissions-context';
import { isUuid } from '@/components/assurance/assurance-ticket-links';
import { assuranceApi } from '@/lib/api-client';

/**
 * Número del caso vinculado. Solo se pide con la clave de lectura completa: con la de asignados la
 * API puede responder 403. `null` = sin permiso, sin respuesta aún o sin acceso.
 */
export function useTaskCaseNumber(ticketId: string | null): string | null {
  const { status, hasPermission } = usePermissions();
  const canRead = status === 'ready' && hasPermission(AccessPermissionKey.ASSURANCE_TICKETS_READ);
  const [ticket, setTicket] = useState<{ id: string; number: string } | null>(null);

  useEffect(() => {
    if (!canRead || !isUuid(ticketId)) return undefined;
    let cancelled = false;
    assuranceApi.tickets
      .get(ticketId)
      .then((found) => {
        if (!cancelled) setTicket({ id: ticketId, number: found.ticketNumber });
      })
      .catch(() => {
        // Sin alcance sobre ese caso: queda genérico.
      });
    return () => {
      cancelled = true;
    };
  }, [ticketId, canRead]);

  return canRead && ticket && ticket.id === ticketId ? ticket.number : null;
}
