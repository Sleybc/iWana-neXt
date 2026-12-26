/**
 * Contexto de CRM de «Nueva visita» (instalación desde un expediente): la verificación previa y los
 * vínculos posteriores a crear. Es la lógica que antes vivía en `SchedulingClient`
 * (`hydrateCreateFromExpediente` y `finalizeTaskSchedulingCreate`) con las mismas llamadas y el mismo
 * orden.
 */
import { WfmWorkType, WorkOrderSourceContext } from '@iwana/shared';
import { assuranceApi, crmApi, wfmApi } from '@/lib/api-client';
import {
  INSTALLATION_SCHEDULING_MIN_PROGRESS,
  canScheduleInstallation,
} from '@/components/crm/expedientes/expediente-scheduling';
import { mapSchedulingError } from './scheduling-errors';
import { syncExpedienteAfterScheduleEvent } from './scheduling-expediente-sync';
import { isScheduleEventTerminalStatus } from './scheduling-ui';
import type { VisitCreateInitial } from './visit-create-schema';

export const INVALID_EXPEDIENTE_MESSAGE =
  'El identificador del expediente no es válido para abrir el agendamiento.';

export interface InstallationContext {
  expedienteId: string;
  ticketId: string;
  /** Nombre para el aviso «Agendando instalación para {nombre}.» (CA-TR-06: nunca documento ni correo). */
  label: string;
  initial: VisitCreateInitial;
}

export type InstallationCheck =
  | { ok: true; context: InstallationContext }
  | { ok: false; message: string; activeEventId?: string };

type ExpedienteResponse = Awaited<ReturnType<typeof crmApi.getExpediente>>;

function buildInstallationInitial(response: ExpedienteResponse): VisitCreateInitial {
  const { data } = response;
  const name = data.fullName?.trim() || 'Prospecto';
  const workOrderNotes = [data.specialAccessNotes, data.technicalObservations]
    .filter((value): value is string => Boolean(value?.trim()))
    .join(' | ')
    .slice(0, 500);
  const hasCoordinates =
    data.latitude !== null &&
    data.latitude !== undefined &&
    data.longitude !== null &&
    data.longitude !== undefined;

  return {
    title: `Instalación - ${name}`.slice(0, 160),
    scheduleWorkType: WfmWorkType.INSTALLATION,
    address: data.address ?? '',
    municipality: data.municipality ?? '',
    sector: data.neighborhood ?? data.zoneType ?? '',
    coordinates: hasCoordinates ? `${data.latitude}, ${data.longitude}` : '',
    createWorkOrder: true,
    workOrderType: WfmWorkType.INSTALLATION,
    workOrderSourceContext: WorkOrderSourceContext.CRM,
    workOrderSourceRef: data.id,
    workOrderSummary: `Instalación asociada al expediente ${name}`.slice(0, 200),
    workOrderNotes,
  };
}

/**
 * Verificación previa: el expediente está listo para instalar y con el avance mínimo, no tiene un
 * evento activo y tiene su ticket de instalación (se crea si no existe; es idempotente).
 */
export async function verifyInstallationExpediente(
  expedienteId: string,
): Promise<InstallationCheck> {
  try {
    const response = await crmApi.getExpediente(expedienteId);
    const canSchedule = canScheduleInstallation({
      status: response.data.status,
      overallProgress:
        response.completeness?.overall ??
        response.data.completenessOverall ??
        response.data.pipelineProgress ??
        0,
      canTransition:
        response.completeness?.installationReadiness?.canTransition ??
        response.installationReadiness?.canTransition ??
        false,
    });

    if (!canSchedule) {
      return {
        ok: false,
        message: `El expediente aún no está habilitado para agendar instalación. Debe estar en Listo para instalación y alcanzar al menos el ${INSTALLATION_SCHEDULING_MIN_PROGRESS}% de avance.`,
      };
    }

    const expedienteEvents = await wfmApi.events.list({
      expedienteId: response.data.id,
      page: 1,
      limit: 100,
    });
    const activeEvent = expedienteEvents.data.find(
      (event) => !isScheduleEventTerminalStatus(event.status),
    );
    if (activeEvent) {
      return {
        ok: false,
        message:
          'Este expediente ya tiene una visita activa en Programación. Revisa la visita existente antes de crear una nueva.',
        activeEventId: activeEvent.id,
      };
    }

    let ticketId: string;
    try {
      const ticketResult = await assuranceApi.tickets.findOrCreateInstallation({
        expedienteId: response.data.id,
        expedienteFullName: response.data.fullName,
      });
      ticketId = ticketResult.ticket.id;
    } catch (ticketError) {
      return {
        ok: false,
        message: `No fue posible asegurar el ticket de instalación. ${mapSchedulingError(ticketError)}`,
      };
    }

    return {
      ok: true,
      context: {
        expedienteId: response.data.id,
        ticketId,
        label: response.data.fullName?.trim() || 'Prospecto',
        initial: buildInstallationInitial(response),
      },
    };
  } catch (error) {
    return { ok: false, message: mapSchedulingError(error) };
  }
}

export interface InstallationLinkOutcome {
  /** Texto que se suma a la confirmación cuando el expediente quedó marcado. */
  feedbackSuffix: string;
  /** La tarea se creó, pero el expediente no pudo actualizarse. */
  warning: string | null;
}

/** Tras crear: vincula la OT al ticket, las referencias al expediente y transiciona el expediente. */
export async function linkInstallationAfterCreate(
  context: InstallationContext,
  workOrderId: string | null | undefined,
  hasEvent: boolean,
): Promise<InstallationLinkOutcome> {
  const { ticketId, expedienteId } = context;

  if (workOrderId) {
    try {
      await assuranceApi.tickets.linkWorkOrder(ticketId, { workOrderId });
    } catch (linkError) {
      console.warn(
        'No fue posible vincular la orden de trabajo al ticket de instalación:',
        linkError,
      );
    }
  }

  if (!hasEvent) return { feedbackSuffix: '', warning: null };

  try {
    await crmApi.linkInstallationOperationalRefs(expedienteId, {
      ticketId,
      workOrderId: workOrderId ?? '',
    });
  } catch (linkError) {
    console.warn('No fue posible persistir las refs operativas en el expediente:', linkError);
  }

  try {
    const synced = await syncExpedienteAfterScheduleEvent({
      expedienteContextId: expedienteId,
      payloadExpedienteId: expedienteId,
      transitionExpedienteStatus: crmApi.transitionExpedienteStatus,
    });
    return {
      feedbackSuffix: synced ? ' El expediente quedó marcado como instalación agendada.' : '',
      warning: null,
    };
  } catch (transitionError) {
    return {
      feedbackSuffix: '',
      warning: `La tarea se creó, pero no fue posible actualizar el expediente automáticamente. ${mapSchedulingError(transitionError)}`,
    };
  }
}
