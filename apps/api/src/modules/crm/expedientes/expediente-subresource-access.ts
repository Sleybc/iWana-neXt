import { ForbiddenException, Injectable, ServiceUnavailableException } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { runInTenantSchema, TenantContext } from '@iwana/db';
import { AccessPermissionKey, AuditAction } from '@iwana/shared';
import { AuditService } from '../../audit/audit.service';
import type { JwtPayload } from '../../auth/interfaces/jwt-payload.interface';
import { ExpedienteService } from './expediente.service';

export type BlockedReadGrant = 'PRIVACY_READ' | 'CRM_BLOCKED_DATA_READ';

export interface SubresourceReadAccess {
  blocked: boolean;
  grantedBy?: BlockedReadGrant;
}

export function blockedReadAccess(permissions: ReadonlySet<AccessPermissionKey>): {
  canSeeBlocked: boolean;
  grantedBy?: BlockedReadGrant;
} {
  if (permissions.has(AccessPermissionKey.PRIVACY_READ)) {
    return { canSeeBlocked: true, grantedBy: 'PRIVACY_READ' };
  }
  if (permissions.has(AccessPermissionKey.CRM_BLOCKED_DATA_READ)) {
    return { canSeeBlocked: true, grantedBy: 'CRM_BLOCKED_DATA_READ' };
  }
  return { canSeeBlocked: false };
}

/** Control de datos bloqueados y auditoría de acceso de las subrutas de lectura del expediente. */
@Injectable()
export class ExpedienteSubresourceAccess {
  constructor(
    private readonly expedienteService: ExpedienteService,
    private readonly auditService: AuditService,
    @InjectDataSource() private readonly dataSource: DataSource,
  ) {}

  async assertRead(
    id: string,
    permissions: readonly AccessPermissionKey[] | undefined,
    routeKey: AccessPermissionKey,
  ): Promise<SubresourceReadAccess> {
    const blockedAccess = blockedReadAccess(new Set(permissions ?? []));
    // Sin permisos (plataforma) no hay lectura. Sin la clave de la ruta solo pasa quien ve titulares
    // bloqueados y solo sobre uno bloqueado (`@BlockedDataReadAlternative`, H3).
    const hasExpedienteRead = permissions?.includes(routeKey) === true;
    const expediente = await this.expedienteService.findPrivacyState(id);
    const marks = await this.expedienteService.getPrivacyMarksForExpediente(id);
    const blocked = expediente?.anonymizedAt == null && (marks ?? []).includes('DATOS_BLOQUEADOS');
    if (blocked && !blockedAccess.canSeeBlocked) {
      throw new ForbiddenException({
        code: 'PRIVACY_DATA_BLOCKED',
        message: 'Los datos de este titular están bloqueados para lectura.',
      });
    }
    if (!hasExpedienteRead && (!blocked || !blockedAccess.canSeeBlocked)) {
      throw new ForbiddenException({
        code: 'CRM_EXPEDIENTES_READ_REQUIRED',
        message: 'No tienes permiso para consultar este expediente.',
      });
    }
    return { blocked, ...(blockedAccess.grantedBy ? { grantedBy: blockedAccess.grantedBy } : {}) };
  }

  /** Deja constancia de la lectura de un titular bloqueado; sin asiento no se entrega. */
  async auditBlockedRead(
    id: string,
    user: JwtPayload,
    access: SubresourceReadAccess,
    blockedServed: number,
  ): Promise<void> {
    if (!access.blocked || !access.grantedBy) return;
    await this.logBlockedDataAccess({
      action: AuditAction.LIST_ACCESS,
      entityType: 'ExpedienteRecord',
      entityId: id,
      userId: user.sub,
      newValue: {
        role: user.role,
        privacyMark: 'DATOS_BLOQUEADOS',
        grantedBy: access.grantedBy,
        blockedServed,
      },
    });
  }

  async logBlockedDataAccess(entry: Parameters<AuditService['log']>[0]): Promise<void> {
    try {
      const { schemaName } = TenantContext.getOrThrow();
      await runInTenantSchema(this.dataSource, schemaName, (queryRunner) =>
        this.auditService.logWithin(entry, queryRunner.manager),
      );
    } catch {
      throw new ServiceUnavailableException({
        code: 'PRIVACY_AUDIT_UNAVAILABLE',
        message: 'No se pudo registrar el acceso a los datos protegidos.',
      });
    }
  }
}
