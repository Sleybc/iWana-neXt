import { Injectable } from '@nestjs/common';

/**
 * Reintento de la etapa 2 de ADR-027 (enmienda del 2026-12-21) cuando cambian los datos o el
 * estado del suscriptor. Lo implementa `ExpedienteActivationRetryService`; `SubscribersService` lo
 * resuelve en ejecución porque `ExpedientesModule` importa `SubscribersModule`. Nunca lanza.
 */
@Injectable()
export abstract class ExpedienteActivationRetryPort {
  abstract retryPendingActivation(expedienteId: string, actorUserId: string): Promise<void>;
}
