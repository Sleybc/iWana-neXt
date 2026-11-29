import 'reflect-metadata';
import { validate } from 'class-validator';
import { plainToInstance } from 'class-transformer';
import { WfmWorkType, WorkOrderSourceContext } from '@iwana/shared';

import {
  CreateScheduleEventSchema,
  CreateWorkOrderEmbeddedSchema,
} from './create-schedule-event.dto';
import { CreateVisitRequestDto, CreateVisitRequestSchema } from './create-visit-request.dto';
import { ListVisitRequestsQuerySchema } from './list-visit-requests-query.dto';
import { DispatchExecutionOrderSchema } from '../../tasks/dto/execution-orders.dto';

/**
 * `MIGRATION` es un origen que solo escribe la importación (migración 222): ninguna entrada
 * de cliente puede declararlo.
 */
describe('MIGRATION no es un origen válido en entradas de cliente', () => {
  it('crear solicitud de visita (Zod) lo rechaza y acepta MANUAL', () => {
    const base = { workType: WfmWorkType.INSTALLATION, title: 'Visita' };
    expect(
      CreateVisitRequestSchema.safeParse({
        ...base,
        originContext: WorkOrderSourceContext.MIGRATION,
      }).success,
    ).toBe(false);
    expect(
      CreateVisitRequestSchema.safeParse({ ...base, originContext: WorkOrderSourceContext.MANUAL })
        .success,
    ).toBe(true);
  });

  it('crear solicitud de visita (class-validator) lo rechaza', async () => {
    const dto = plainToInstance(CreateVisitRequestDto, {
      originContext: WorkOrderSourceContext.MIGRATION,
    });
    const errors = await validate(dto, { skipMissingProperties: true });
    expect(errors.some((e) => e.property === 'originContext')).toBe(true);
  });

  it('OT embebida del evento de agenda lo rechaza y acepta MANUAL', () => {
    const base = { summary: 'Resumen' };
    expect(
      CreateWorkOrderEmbeddedSchema.safeParse({
        ...base,
        sourceContext: WorkOrderSourceContext.MIGRATION,
      }).success,
    ).toBe(false);
    expect(
      CreateWorkOrderEmbeddedSchema.safeParse({
        ...base,
        sourceContext: WorkOrderSourceContext.MANUAL,
      }).success,
    ).toBe(true);
    expect(typeof CreateScheduleEventSchema.safeParse).toBe('function');
  });

  it('despacho de orden de ejecución lo rechaza con ORIGIN_WITHOUT_PATH', () => {
    const result = DispatchExecutionOrderSchema.safeParse({
      originContext: WorkOrderSourceContext.MIGRATION,
      originRefId: 'x',
      workType: WfmWorkType.INSTALLATION,
      organizationSiteId: '11111111-1111-4111-8111-111111111111',
      customerDisplayLabel: 'Cliente',
      workSummary: 'Trabajo',
    });
    expect(result.success).toBe(false);
  });

  it('el filtro de listado de solo lectura sigue aceptándolo', () => {
    expect(
      ListVisitRequestsQuerySchema.safeParse({ originContext: WorkOrderSourceContext.MIGRATION })
        .success,
    ).toBe(true);
  });
});
