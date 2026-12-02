import { Module } from '@nestjs/common';
import { AuditModule } from '../../audit/audit.module';
import { PrivacyModule } from '../../privacy/privacy.module';
import { SubscriberAccessMonitorModule } from '../subscribers/access/subscriber-access-monitor.module';
import { ContractsPortalSearchProvider } from './contracts-portal-search.provider';
import { OpportunitiesPortalSearchProvider } from './opportunities-portal-search.provider';
import { SubscribersPortalSearchProvider } from './subscribers-portal-search.provider';

/** Proveedores de CRM para la búsqueda del portal; `SearchModule` los descubre (ADR-119 D3). */
@Module({
  // Auditoría y aviso de la búsqueda por identificador (ADR-120 SR-12, SR-13).
  imports: [PrivacyModule, AuditModule, SubscriberAccessMonitorModule],
  providers: [
    SubscribersPortalSearchProvider,
    ContractsPortalSearchProvider,
    OpportunitiesPortalSearchProvider,
  ],
})
export class CrmPortalSearchModule {}
