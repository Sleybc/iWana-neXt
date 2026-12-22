import { Injectable, Logger } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { OnEvent } from '@nestjs/event-emitter';
import { SubscribersService } from '../subscribers.service';
import { ContractAutoCreationPort } from '../../ports/contract-auto-creation.port';
import { ExpedienteDiscardedEvent } from '../../expedientes/events/expediente-pipeline.events';

@Injectable()
export class SubscriberCancellationListener {
  private readonly logger = new Logger(SubscriberCancellationListener.name);

  constructor(
    private readonly subscribersService: SubscribersService,
    private readonly moduleRef: ModuleRef,
  ) {}

  @OnEvent('crm.expediente.discarded', { suppressErrors: false })
  async handle(event: ExpedienteDiscardedEvent): Promise<void> {
    // Antes de cancelar al prospecto: si falla, el emisor registra el fallo del descarte y el
    // reintento repite ambos pasos. ContractsModule importa SubscribersModule; de ahí el ModuleRef.
    await this.moduleRef
      .get(ContractAutoCreationPort, { strict: false })
      .removeDraftForExpediente(event.expedienteId, event.actorUserId);

    const cancelled = await this.subscribersService.cancelProspectFromExpediente(
      event.expedienteId,
      event.reason,
      event.actorUserId,
    );

    if (!cancelled) {
      return;
    }

    this.logger.log(
      `Subscriber ${cancelled.id} cancelado automáticamente por descarte del expediente ${event.expedienteId}`,
    );
  }
}
