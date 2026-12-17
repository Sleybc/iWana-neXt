import { Injectable } from '@nestjs/common';

/**
 * Token de lectura del conteo de contratos activos por plan. Owner: CommercialModule (lo define);
 * lo implementa un módulo fino de CRM (`crm/contracts`) sin que Comercial importe CRM.
 * El tenant sale siempre de `TenantContext`; ningún método lo recibe.
 */
@Injectable()
export abstract class PlanActiveContractsCountReadPort {
  /**
   * Contratos `ACTIVE` sin borrar de la empresa del contexto, por plan, en una sola consulta
   * agrupada. Devuelve una entrada por cada id pedido (0 si no tiene). Lanza si la lectura falla;
   * quien la consume decide cómo degradar.
   */
  abstract countActiveByPlanIds(planIds: readonly string[]): Promise<ReadonlyMap<string, number>>;
}
