import { Module } from '@nestjs/common';
import { AccessControlModule } from '../access-control/access-control.module';
import { AuditModule } from './audit.module';
import { AuditController } from './audit.controller';
import { PlatformAuditController } from './platform-audit.controller';

/**
 * Superficie HTTP de auditoría (consulta del audit log).
 *
 * Vive aparte de `AuditModule` para romper el ciclo con `AccessControlModule`
 * (ADR-120 ola 7): `AccessControlModule` importa `AuditModule` para escribir auditoría y
 * los controladores usan `PermissionsGuard`, que exporta `AccessControlModule`.
 */
@Module({
  imports: [AuditModule, AccessControlModule],
  controllers: [AuditController, PlatformAuditController],
})
export class AuditHttpModule {}
