import { TicketPriority, TicketType } from '../../enums/assurance';
import {
  CreateSlaPolicySchema,
  SLA_POLICY_MAX_MINUTES,
  SLA_POLICY_TICKET_TYPES,
  UpdateSlaPolicySchema,
} from './sla-policy.contract';

const base = { firstResponseMinutes: 60, resolutionMinutes: 60 };
const stamp = '2026-12-27T10:00:00.000Z';

describe('contrato de tiempos de atención', () => {
  it('acepta tipo y prioridad enumerados, nulos u omitidos, y activa por defecto', () => {
    expect(CreateSlaPolicySchema.parse(base)).toEqual({ ...base, isActive: true });
    expect(
      CreateSlaPolicySchema.parse({ ...base, appliesToType: null, appliesToPriority: null }),
    ).toMatchObject({ appliesToType: null, appliesToPriority: null });
    for (const appliesToType of SLA_POLICY_TICKET_TYPES) {
      expect(
        CreateSlaPolicySchema.safeParse({
          ...base,
          appliesToType,
          appliesToPriority: TicketPriority.HIGH,
        }).success,
      ).toBe(true);
    }
  });

  it.each([
    ['PQR', { appliesToType: TicketType.PQR }],
    ['tipo libre', { appliesToType: 'OTRO' }],
    ['prioridad libre', { appliesToPriority: '' }],
    ['cero', { firstResponseMinutes: 0 }],
    ['decimal', { firstResponseMinutes: 1.5 }],
    ['más de un año', { resolutionMinutes: SLA_POLICY_MAX_MINUTES + 1 }],
    ['solución menor que la respuesta', { resolutionMinutes: 59 }],
    ['campo desconocido', { tenantId: 'x' }],
  ])('rechaza al crear: %s', (_case, patch) => {
    expect(CreateSlaPolicySchema.safeParse({ ...base, ...patch }).success).toBe(false);
  });

  it('acepta los límites de 1 minuto y un año', () => {
    expect(
      CreateSlaPolicySchema.safeParse({
        firstResponseMinutes: 1,
        resolutionMinutes: SLA_POLICY_MAX_MINUTES,
      }).success,
    ).toBe(true);
  });

  it('el cambio exige expectedUpdatedAt y al menos un campo, sin tipo ni prioridad', () => {
    expect(
      UpdateSlaPolicySchema.safeParse({ expectedUpdatedAt: stamp, isActive: false }).success,
    ).toBe(true);
    for (const body of [
      { isActive: false },
      { expectedUpdatedAt: stamp },
      { expectedUpdatedAt: stamp, appliesToType: null, isActive: true },
      { expectedUpdatedAt: stamp, resolutionMinutes: 0 },
    ]) {
      expect(UpdateSlaPolicySchema.safeParse(body).success).toBe(false);
    }
  });
});
