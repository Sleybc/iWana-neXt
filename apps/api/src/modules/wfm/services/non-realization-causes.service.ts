import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, EntityManager, IsNull } from 'typeorm';
import { NonRealizationCause, runInTenantSchema, TenantContext } from '@iwana/db';
import { NonRealizationCauseCategory } from '@iwana/shared';

/**
 * Semillas base de causas de no realización (ADR-077 D1).
 * La migración 103 crea la tabla; este servicio las siembra al listar por primera vez.
 */
export const DEFAULT_NON_REALIZATION_CAUSES: Array<{
  code: string;
  label: string;
  category: NonRealizationCauseCategory;
  requiresEvidence: boolean;
  pausesSla: boolean;
  closesWork: boolean;
}> = [
  {
    code: 'CLIENTE_AUSENTE',
    label: 'Cliente ausente',
    category: NonRealizationCauseCategory.CUSTOMER,
    requiresEvidence: true,
    pausesSla: true,
    closesWork: false,
  },
  {
    code: 'DIRECCION_INCORRECTA',
    label: 'Dirección incorrecta o no encontrada',
    category: NonRealizationCauseCategory.CUSTOMER,
    requiresEvidence: true,
    pausesSla: true,
    closesWork: false,
  },
  {
    code: 'ACCESO_DENEGADO',
    label: 'Acceso denegado al sitio',
    category: NonRealizationCauseCategory.CUSTOMER,
    requiresEvidence: true,
    pausesSla: true,
    closesWork: false,
  },
  {
    code: 'RECHAZO_CLIENTE',
    label: 'Cliente rechazó o pidió aplazar',
    category: NonRealizationCauseCategory.CUSTOMER,
    requiresEvidence: false,
    pausesSla: true,
    closesWork: false,
  },
  {
    code: 'FUERZA_MAYOR_CLIMA',
    label: 'Condiciones climáticas adversas',
    category: NonRealizationCauseCategory.FORCE_MAJEURE,
    requiresEvidence: false,
    pausesSla: true,
    closesWork: false,
  },
  {
    code: 'FUERZA_MAYOR_ORDEN_PUBLICO',
    label: 'Orden público o vía cerrada',
    category: NonRealizationCauseCategory.FORCE_MAJEURE,
    requiresEvidence: false,
    pausesSla: true,
    closesWork: false,
  },
  {
    code: 'FALLA_TECNICA',
    label: 'Falla técnica del equipo',
    category: NonRealizationCauseCategory.OPERATIONAL,
    requiresEvidence: false,
    pausesSla: false,
    closesWork: false,
  },
  {
    code: 'TECNICO_NO_DISPONIBLE',
    label: 'Técnico no disponible',
    category: NonRealizationCauseCategory.OPERATIONAL,
    requiresEvidence: false,
    pausesSla: false,
    closesWork: false,
  },
  {
    code: 'FALTA_MATERIAL',
    label: 'Falta de material o equipo',
    category: NonRealizationCauseCategory.OPERATIONAL,
    requiresEvidence: false,
    pausesSla: false,
    closesWork: false,
  },
  {
    code: 'YA_NO_APLICA',
    label: 'El caso se resolvió por otra vía o el cliente desistió',
    category: NonRealizationCauseCategory.OPERATIONAL,
    requiresEvidence: false,
    pausesSla: false,
    closesWork: true,
  },
];

@Injectable()
export class NonRealizationCausesService {
  constructor(@InjectDataSource() private readonly dataSource: DataSource) {}

  /** Lista las causas activas del tenant; la primera lectura siembra las causas base. */
  async listActive(): Promise<NonRealizationCause[]> {
    const { tenantId, schemaName } = TenantContext.getOrThrow();

    return runInTenantSchema(this.dataSource, schemaName, async (qr) => {
      await this.seedDefaultsIfEmpty(qr.manager, tenantId);
      return qr.manager.find(NonRealizationCause, {
        where: { tenantId, isActive: true, deletedAt: IsNull() },
        order: { code: 'ASC' as const },
      });
    });
  }

  /**
   * Siembra las causas base si el tenant no tiene ninguna, activa o no. Dos lecturas simultáneas no
   * chocan: la segunda espera a la primera en el índice único y omite lo ya insertado.
   */
  private async seedDefaultsIfEmpty(manager: EntityManager, tenantId: string): Promise<void> {
    const existingCount = await manager.count(NonRealizationCause, {
      where: { tenantId, deletedAt: IsNull() },
    });
    if (existingCount > 0) return;

    await manager
      .createQueryBuilder()
      .insert()
      .into(NonRealizationCause)
      .values(DEFAULT_NON_REALIZATION_CAUSES.map((cause) => ({ ...cause, tenantId })))
      .orIgnore()
      .execute();
  }

  /** Obtiene una causa por su id. */
  async getById(id: string): Promise<NonRealizationCause> {
    const { tenantId, schemaName } = TenantContext.getOrThrow();

    return runInTenantSchema(this.dataSource, schemaName, async (qr) => {
      const cause = await qr.manager.findOne(NonRealizationCause, {
        where: { id, tenantId, deletedAt: IsNull() },
      });

      if (!cause) {
        throw new NotFoundException(`Causa de no realización ${id} no encontrada`);
      }

      return cause;
    });
  }
}
