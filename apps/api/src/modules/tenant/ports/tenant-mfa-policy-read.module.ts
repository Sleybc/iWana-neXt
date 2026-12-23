import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Tenant } from '@iwana/db';
import { TenantMfaPolicyReadAdapter } from './tenant-mfa-policy-read.adapter';
import { TenantMfaPolicyReadPort } from './tenant-mfa-policy-read.port';

/**
 * Módulo aparte porque `TenantModule` importa `AuthModule`: importarlo desde `auth` cerraría
 * un ciclo. Solo expone el puerto de la política MFA de empresa.
 */
@Module({
  imports: [TypeOrmModule.forFeature([Tenant])],
  providers: [
    TenantMfaPolicyReadAdapter,
    { provide: TenantMfaPolicyReadPort, useExisting: TenantMfaPolicyReadAdapter },
  ],
  exports: [TenantMfaPolicyReadPort],
})
export class TenantMfaPolicyReadModule {}
