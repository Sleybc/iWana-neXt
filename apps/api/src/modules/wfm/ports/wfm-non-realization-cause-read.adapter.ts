import { Injectable } from '@nestjs/common';
import { EntityManager, IsNull } from 'typeorm';
import { NonRealizationCause } from '@iwana/db';
import type { NonRealizationCauseReadPort } from '../../tasks/ports/non-realization-cause-read.port';

/** Usa el manager del cierre: la lectura comparte su transacción y su `search_path`. */
@Injectable()
export class WfmNonRealizationCauseReadAdapter implements NonRealizationCauseReadPort {
  async findActiveWithManager(
    manager: EntityManager,
    tenantId: string,
    causeId: string,
  ): Promise<{ requiresEvidence: boolean } | null> {
    const cause = await manager.findOne(NonRealizationCause, {
      where: { id: causeId, tenantId, isActive: true, deletedAt: IsNull() },
    });
    return cause ? { requiresEvidence: cause.requiresEvidence } : null;
  }
}
