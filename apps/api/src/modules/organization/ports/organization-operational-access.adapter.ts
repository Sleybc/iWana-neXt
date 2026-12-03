import { Injectable } from '@nestjs/common';
import {
  OrganizationSite,
  OrganizationSiteAssignment,
  OrganizationSiteResponsibilityEntity,
} from '@iwana/db';
import {
  AccessPermissionKey,
  bogotaCivilDate,
  OrganizationSiteAssignmentType,
  OrganizationSiteResponsibility,
} from '@iwana/shared';
import { EntityManager } from 'typeorm';
import { IPermissionInSiteReadPort } from '../../access-control/ports/permission-in-site-read.port';
import {
  OrganizationOperationalAccessInput,
  OrganizationOperationalAccessPort,
} from './organization-operational-access.port';

/**
 * Organización aporta el hecho de la sede (activa, con el usuario como supervisor o responsable
 * de operaciones de campo vigente); el permiso lo decide access-control (ADR-120 H-7).
 */
@Injectable()
export class OrganizationOperationalAccessAdapter extends OrganizationOperationalAccessPort {
  constructor(private readonly permissionInSite: IPermissionInSiteReadPort) {
    super();
  }

  async canSuperviseExecutionOrder(
    manager: EntityManager,
    input: OrganizationOperationalAccessInput,
  ): Promise<boolean> {
    const today = bogotaCivilDate();
    const site = await manager
      .createQueryBuilder(OrganizationSite, 'site')
      .leftJoin(
        OrganizationSiteAssignment,
        'siteAssignment',
        `siteAssignment.site_id = site.id
         AND siteAssignment.tenant_id = :tenantId
         AND siteAssignment.user_id = :userId
         AND siteAssignment.assignment_type = :supervisorAssignment
         AND siteAssignment.is_active = true
         AND siteAssignment.valid_from <= :today
         AND (siteAssignment.valid_to IS NULL OR siteAssignment.valid_to >= :today)`,
      )
      .leftJoin(
        OrganizationSiteResponsibilityEntity,
        'siteResponsibility',
        `siteResponsibility.site_id = site.id
         AND siteResponsibility.tenant_id = :tenantId
         AND siteResponsibility.user_id = :userId
         AND siteResponsibility.responsibility = :fieldOperationsResponsibility
         AND siteResponsibility.valid_from <= :today
         AND (siteResponsibility.valid_to IS NULL OR siteResponsibility.valid_to >= :today)`,
      )
      .where('site.id = :siteId')
      .andWhere('site.tenant_id = :tenantId')
      .andWhere('site.is_active = true')
      .andWhere('site.deleted_at IS NULL')
      .andWhere('(siteAssignment.id IS NOT NULL OR siteResponsibility.id IS NOT NULL)')
      .setParameters({
        tenantId: input.tenantId,
        userId: input.userId,
        siteId: input.organizationSiteId,
        today,
        supervisorAssignment: OrganizationSiteAssignmentType.SUPERVISOR,
        fieldOperationsResponsibility: OrganizationSiteResponsibility.FIELD_OPERATIONS,
      })
      .select('site.id', 'id')
      .getRawOne<{ id: string }>();

    if (!site) return false;

    return this.permissionInSite.holdsInSite(manager, {
      tenantId: input.tenantId,
      userId: input.userId,
      siteId: input.organizationSiteId,
      permission: AccessPermissionKey.OPERATIONS_EXECUTION_ORDERS_SUPERVISE,
    });
  }
}
