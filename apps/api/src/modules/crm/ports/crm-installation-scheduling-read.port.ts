import { Injectable } from '@nestjs/common';
import type { EntityManager } from 'typeorm';

/**
 * Puerto de lectura CRM: ¿se puede dar fecha a una visita de instalación de esta oportunidad?
 * (spec MOD05 2026-12-29, §5.1). Corre en el schema del `manager` recibido y no abre conexiones.
 */
@Injectable()
export abstract class CrmInstallationSchedulingReadPort {
  /**
   * 404 si la oportunidad no existe en la empresa; 400 `INSTALLATION_REQUIREMENTS_NOT_MET`, con
   * `missingFields` y un `message` que se puede mostrar tal cual, si su etapa o sus datos no lo
   * permiten.
   */
  abstract assertCanScheduleInstallation(
    manager: EntityManager,
    tenantId: string,
    expedienteId: string,
  ): Promise<void>;
}
