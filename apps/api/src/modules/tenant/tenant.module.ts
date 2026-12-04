import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Tenant } from '@iwana/db';
import { TENANT_PROVISIONING_QUEUE } from '@iwana/shared';
import { AccessControlModule } from '../access-control/access-control.module';
import { AuthModule } from '../auth/auth.module';
import { AuditModule } from '../audit/audit.module';
import { MediaModule } from '../media/media.module';
import { PlatformBrandingModule } from '../platform-branding/platform-branding.module';
import { SearchQueueModule } from '../search/search-queue.module';
import { TenantController } from './tenant.controller';
import { TenantProvisioningService } from './tenant-provisioning.service';
import { TenantMiddleware } from './tenant.middleware';
import { TenantService } from './tenant.service';
import { TenantUsageService } from './tenant-usage.service';
import { DashboardSummaryService } from './dashboard-summary.service';
import { CommercialNode } from './entities/commercial-node.entity';
import { CoverageZone } from './entities/coverage-zone.entity';
import { PlanCatalogItem } from './entities/plan-catalog-item.entity';
import { SettingsPriorityTenantReadAdapter } from './ports/settings-priority-tenant-read.adapter';
import { SettingsPriorityTenantReadPort } from './ports/settings-priority-tenant-read.port';
import { CommercialNodeReadAdapter } from './ports/commercial-node-read.adapter';
import { CommercialNodeReadPort } from './ports/commercial-node-read.port';
import { TenantLifecycleReadAdapter } from './ports/tenant-lifecycle-read.adapter';
import { TenantLifecycleReadPort } from './ports/tenant-lifecycle-read.port';

/**
 * Modulo de gestion de tenants.
 *
 * Boundary: operaciones de ciclo de vida de tenants en public.tenants.
 * Expone TenantService para ser consumido por otros modulos (AuthModule,
 * AuditModule) via imports — no acceso directo a repositorios ajenos.
 *
 * DashboardSummaryService: query facade para el panel empresarial del tenant.
 * Inyecta AuditQueryService (exportado por AuditModule) para contar eventos
 * de los últimos 7 días. Decisión arquitectónica Opción A — CTO 2026-03-17.
 *
 * HLD-MOD01-ARQUITECTURA-v1.0 Seccion 2 (@iwana/tenant)
 * HLD-MOD02-DASHBOARD-EMPRESA-v1.0 §3.3 (DashboardSummaryService)
 */
@Module({
  imports: [
    // JwtModule exportado por AuthModule para verificar claims de tenant en middleware
    AuthModule,

    // `PermissionsGuard` de `/tenants/me/*` (ADR-120 ola 7).
    AccessControlModule,

    // AuditModule exporta AuditService (escritura) y AuditQueryService (lectura dashboard)
    AuditModule,

    // Branding v2 consume MediaService para uploads y soft delete de assets.
    MediaModule,

    // ADR-114 v1.3 §9: quién ve el uso por empresa (fila única de configuración de plataforma).
    PlatformBrandingModule,

    // Cola de indexación de búsqueda global.
    SearchQueueModule,

    // Registra entidades del módulo tenant en el DataSource (requerido para autoLoadEntities y qr.manager)
    TypeOrmModule.forFeature([Tenant, CommercialNode, CoverageZone, PlanCatalogItem]),

    // Cola BullMQ de provisioning de schemas de tenant
    BullModule.registerQueue({
      name: TENANT_PROVISIONING_QUEUE,
    }),
  ],
  controllers: [TenantController],
  providers: [
    TenantService,
    TenantProvisioningService,
    TenantMiddleware,
    DashboardSummaryService,
    TenantUsageService,
    SettingsPriorityTenantReadAdapter,
    CommercialNodeReadAdapter,
    TenantLifecycleReadAdapter,
    { provide: SettingsPriorityTenantReadPort, useExisting: SettingsPriorityTenantReadAdapter },
    { provide: CommercialNodeReadPort, useExisting: CommercialNodeReadAdapter },
    { provide: TenantLifecycleReadPort, useExisting: TenantLifecycleReadAdapter },
  ],
  // Exportar TenantService para que AuthModule y otros modulos puedan
  // resolver tenants sin acceder al repositorio directamente (boundary)
  exports: [
    TenantService,
    TenantProvisioningService,
    TenantMiddleware,
    SettingsPriorityTenantReadPort,
    CommercialNodeReadPort,
    TenantLifecycleReadPort,
  ],
})
export class TenantModule {}
