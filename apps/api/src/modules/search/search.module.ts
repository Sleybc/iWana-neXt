import { Module } from '@nestjs/common';
import { DiscoveryModule } from '@nestjs/core';
import { AccessControlModule } from '../access-control/access-control.module';
import { AuditModule } from '../audit/audit.module';
import { TenantModule } from '../tenant/tenant.module';
import { UsersModule } from '../users/users.module';
import { SearchController } from './search.controller';
import { SearchIndexerService } from './search-indexer.service';
import { SearchNavigationCatalogService } from './search-navigation-catalog.service';
import { SearchService } from './search.service';
import { PortalSearchController } from './portal/portal-search.controller';
import { PortalSearchProviderRegistry } from './portal/portal-search-provider.registry';
import { PortalSearchRateLimiter } from './portal/portal-search-rate-limiter.service';
import { PortalSearchService } from './portal/portal-search.service';
import { SearchTypesenseClient } from './typesense/typesense.client';

@Module({
  // DiscoveryModule: los proveedores de búsqueda del portal viven en sus módulos (ADR-119 D3).
  imports: [TenantModule, UsersModule, DiscoveryModule, AccessControlModule, AuditModule],
  controllers: [SearchController, PortalSearchController],
  providers: [
    SearchNavigationCatalogService,
    SearchTypesenseClient,
    SearchIndexerService,
    SearchService,
    PortalSearchProviderRegistry,
    PortalSearchRateLimiter,
    PortalSearchService,
  ],
  exports: [SearchIndexerService, SearchService],
})
export class SearchModule {}
