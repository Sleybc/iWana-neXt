import { InjectQueue } from '@nestjs/bullmq';
import { Injectable, Logger, Optional, ServiceUnavailableException } from '@nestjs/common';
import { Queue } from 'bullmq';
import {
  ASSURANCE_FIELD_SERVICE_QUEUE,
  type FieldServiceRequest,
  BUSINESS_JOB_REMOVE_ON_FAIL,
} from '@iwana/shared';
import { AssuranceFieldServicePort } from './assurance-field-service.port';

@Injectable()
export class AssuranceFieldServiceAdapter extends AssuranceFieldServicePort {
  private readonly logger = new Logger(AssuranceFieldServiceAdapter.name);

  constructor(
    @Optional()
    @InjectQueue(ASSURANCE_FIELD_SERVICE_QUEUE)
    private readonly queue?: Queue<FieldServiceRequest>,
  ) {
    super();
  }

  async requestFieldService(req: FieldServiceRequest): Promise<void> {
    // HLD-MOD10 regla 5: sin cola se rechaza; la transacción del ticket revierte estado y vínculo.
    if (!this.queue) {
      this.logger.error(
        `[${ASSURANCE_FIELD_SERVICE_QUEUE}] queue unavailable, field service request rejected. ticketId=${req.ticketId} tenant=${req.tenantId}`,
      );
      throw new ServiceUnavailableException(
        'No fue posible enviar la solicitud de visita. Intenta de nuevo en unos minutos.',
      );
    }

    await this.queue.add('request-field-service', req, {
      jobId: `assurance-field-service-${req.tenantId}-${req.ticketId}`,
      removeOnComplete: true,
      // B(b) familia N: fallidos 14 días (antes, para siempre).
      removeOnFail: BUSINESS_JOB_REMOVE_ON_FAIL,
    });
  }
}
