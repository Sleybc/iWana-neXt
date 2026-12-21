export class ExpedienteReadyForInstallationEvent {
  constructor(
    public readonly tenantId: string,
    public readonly schemaName: string,
    public readonly expedienteId: string,
    public readonly actorUserId: string,
  ) {}
}

/** Nombre del evento de la etapa 2 de ADR-027; lo comparten emisor, listener y reintentos. */
export const EXPEDIENTE_ACTIVATED_EVENT = 'crm.expediente.activated';

export class ExpedienteActivatedEvent {
  constructor(
    public readonly tenantId: string,
    public readonly schemaName: string,
    public readonly expedienteId: string,
    public readonly actorUserId: string,
  ) {}
}

export class ExpedienteDiscardedEvent {
  constructor(
    public readonly tenantId: string,
    public readonly schemaName: string,
    public readonly expedienteId: string,
    public readonly actorUserId: string,
    public readonly reason: string | null,
  ) {}
}
