'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { useParams, useRouter } from 'next/navigation';
import { ArrowLeft, SearchX } from 'lucide-react';
import { AccessPermissionKey } from '@iwana/shared';
import { Button, Card, EmptyState, SkeletonBlock, PageHeader } from '@iwana/ui';
import type { InternalUser } from '@/lib/api-client';
import { usePermissions } from '@/components/access-control/permissions-context';
import { useAuth } from '@/components/auth/AuthProvider';
import { useSessionUser } from '@/components/auth/use-session-user';
import { buildLinkedTaskHref } from '@/components/operations/task-return-to';
import { AssuranceTicketDetail } from './AssuranceTicketDetail';
import {
  ASSURANCE_PATH,
  getAssuranceCreateFromTicketPath,
  getAssuranceTicketPath,
} from './assurance-routes';
import { AssuranceAccessState } from './assurance-ui';
import {
  canOperateAssuranceTicket,
  getAssuranceAccess,
  loadOperationalUsers,
  useAssuranceTicketDetail,
} from './use-assurance-ticket-detail';

function readTicketId(value: string | string[] | undefined): string | null {
  const raw = Array.isArray(value) ? value[0] : value;
  if (!raw) return null;
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

const backLink = (
  <Button asChild variant="link">
    <Link href={ASSURANCE_PATH}>
      <ArrowLeft className="size-4" aria-hidden="true" />
      Volver a la mesa de ayuda
    </Link>
  </Button>
);

/**
 * Página propia del ticket (`/dashboard/assurance/tickets/[id]`, spec MOD10 §3 K y CA-11): el
 * mismo contenido que el panel, con la misma carga de datos y los mismos permisos que la bandeja.
 * El permiso de página (`read` o `read_assigned`) lo aplica el layout de la mesa de ayuda.
 */
export function AssuranceTicketPageClient() {
  const params = useParams<{ id: string }>();
  const ticketId = readTicketId(params?.id);
  const router = useRouter();
  const { user, isLoading: authLoading } = useAuth();
  const { hasPermission } = usePermissions();
  const { canView, canManage } = getAssuranceAccess(hasPermission);
  const [assignees, setAssignees] = useState<InternalUser[]>([]);
  const ticketDetail = useAssuranceTicketDetail();
  const { open } = ticketDetail;

  const [assigneesFailed, setAssigneesFailed] = useState(false);
  const ticketUser = useSessionUser(user, Boolean(ticketDetail.detailProps.error));
  const assigneesUser = useSessionUser(user, assigneesFailed);

  useEffect(() => {
    if (authLoading || !ticketUser || !canView || !ticketId) return;
    void open(ticketId);
  }, [authLoading, canView, open, ticketId, ticketUser]);

  // Igual que la bandeja: los responsables se cargan para cualquier rol con acceso.
  useEffect(() => {
    if (authLoading || !assigneesUser || !canView || !ticketId) return;
    setAssigneesFailed(false);
    loadOperationalUsers()
      .then(setAssignees)
      .catch(() => {
        setAssignees([]);
        setAssigneesFailed(true);
      });
  }, [assigneesUser, authLoading, canView, ticketId]);

  if (authLoading) {
    return (
      <div className="space-y-6" aria-busy="true">
        <PageHeader title="Detalle del ticket" description="Cargando el caso…" actions={backLink} />
        <SkeletonBlock className="h-96" />
      </div>
    );
  }

  if (!user) {
    return <AssuranceAccessState reason="session" />;
  }

  if (!canView) {
    return <AssuranceAccessState reason="role" />;
  }

  if (!ticketId || ticketDetail.errorStatus === 404) {
    return (
      <div className="space-y-6">
        <PageHeader title="Ticket no encontrado" actions={backLink} />
        <Card>
          <EmptyState
            variant="block"
            icon={<SearchX />}
            title="Este ticket no existe o ya no está disponible."
            message="Vuelve a la mesa de ayuda para elegir otro caso."
            action={backLink}
          />
        </Card>
      </div>
    );
  }

  const { ticket, error } = ticketDetail.detailProps;

  return (
    <AssuranceTicketDetail
      {...ticketDetail.detailProps}
      // Antes de la primera respuesta no hay ticket ni error: es carga, no «no disponible».
      isLoading={ticketDetail.detailProps.isLoading || (!ticket && !error)}
      assignees={assignees}
      canManage={canManage}
      canOperate={canOperateAssuranceTicket(hasPermission, ticket, user?.id)}
      canConfigurePqrOperatorCode={hasPermission(AccessPermissionKey.TENANT_SETTINGS_MANAGE)}
      canCorrectPqrReceivedAt={hasPermission(
        AccessPermissionKey.ASSURANCE_TICKETS_PQR_RECEIVED_AT_CORRECT,
      )}
      emptyDescription="Vuelve a la mesa de ayuda para elegir otro caso."
      // Ticket cerrado: la creación vive en Mesa de ayuda; se abre allí con su cliente (§2).
      onCreateFollowUpTicket={
        canManage ? (source) => router.push(getAssuranceCreateFromTicketPath(source.id)) : undefined
      }
      onCreateLinkedTask={() => {
        // D5-3: «Cancelar» en la tarea nueva vuelve a este caso.
        router.push(buildLinkedTaskHref(ticketId, getAssuranceTicketPath(ticketId)));
      }}
    >
      {({ content, composer }) => (
        <div className="space-y-6">
          <PageHeader
            title={ticket?.ticketNumber ?? 'Detalle del ticket'}
            description={ticket?.subject ?? 'Consulta comentarios, historial y acciones del caso.'}
            actions={backLink}
          />
          <Card role="region" aria-label="Detalle del ticket">
            <div className="px-5 py-4">{content}</div>
            {composer ? (
              <div className="sticky bottom-0 rounded-b-2xl border-t border-line-subtle bg-white px-5 py-4 dark:bg-dark-surface-2">
                {composer}
              </div>
            ) : null}
          </Card>
        </div>
      )}
    </AssuranceTicketDetail>
  );
}
