import { ConflictException } from '@nestjs/common';
import { ExpedienteStatus, isManualStageChangeAllowed } from '@iwana/shared';

/** 409 si una persona pide un cambio de etapa desde una etapa cerrada. */
export function assertManualStageChangeAllowed(from: ExpedienteStatus, to: ExpedienteStatus): void {
  if (isManualStageChangeAllowed(from, to)) return;
  throw new ConflictException({
    code: 'EXPEDIENTE_STAGE_CLOSED',
    message:
      from === ExpedienteStatus.DESCARTADO
        ? 'La oportunidad está descartada. Reactívala para cambiar su etapa.'
        : 'La oportunidad ya es cliente activo. Su etapa solo puede pasar a Descartado.',
  });
}
