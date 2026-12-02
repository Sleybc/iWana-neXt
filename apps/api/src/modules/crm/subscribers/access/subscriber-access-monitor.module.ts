import { Module } from '@nestjs/common';
import { AuditModule } from '../../../audit/audit.module';
import { SubscriberAccessMonitor } from './subscriber-access-monitor.service';

/** Una sola instancia del aviso de SR-13 para la ficha, el listado y la búsqueda del portal. */
@Module({
  imports: [AuditModule],
  providers: [SubscriberAccessMonitor],
  exports: [SubscriberAccessMonitor],
})
export class SubscriberAccessMonitorModule {}
