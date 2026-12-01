import { Module } from '@nestjs/common';
import { PrivacyModule } from '../../privacy/privacy.module';
import { ContractsPortalSearchProvider } from './contracts-portal-search.provider';
import { OpportunitiesPortalSearchProvider } from './opportunities-portal-search.provider';
import { SubscribersPortalSearchProvider } from './subscribers-portal-search.provider';

/** Proveedores de CRM para la búsqueda del portal; `SearchModule` los descubre (ADR-119 D3). */
@Module({
  imports: [PrivacyModule],
  providers: [
    SubscribersPortalSearchProvider,
    ContractsPortalSearchProvider,
    OpportunitiesPortalSearchProvider,
  ],
})
export class CrmPortalSearchModule {}
