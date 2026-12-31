import {
  ConfirmMyUnitSchema,
  CreateMobileUnitSchema,
  EndMobileUnitAbsenceSchema,
  MOBILE_UNIT_NOTE_MAX_LENGTH,
  MobileUnitReasonSchema,
  OpenMobileUnitAbsenceSchema,
  OpenMobileUnitHandoverSchema,
  ReportMyUnitDifferenceSchema,
  UpdateMobileUnitSchema,
} from './mobile-units';

const LEAD = '11111111-1111-4111-8111-111111111111';
const OTHER = '22222222-2222-4222-8222-222222222222';

describe('contratos de unidades móviles', () => {
  it('sin auxiliares, la lista queda vacía', () => {
    expect(CreateMobileUnitSchema.parse({ name: ' Unidad ', leadUserId: LEAD })).toEqual({
      name: 'Unidad',
      leadUserId: LEAD,
      assistantUserIds: [],
    });
  });

  it.each([
    ['el responsable también como auxiliar', [LEAD]],
    ['un auxiliar repetido', [OTHER, OTHER]],
  ])('rechaza %s', (_name, assistantUserIds) => {
    expect(
      CreateMobileUnitSchema.safeParse({ name: 'Unidad', leadUserId: LEAD, assistantUserIds })
        .success,
    ).toBe(false);
  });

  it('la edición exige un cambio y no admite estado ni responsable', () => {
    expect(UpdateMobileUnitSchema.safeParse({}).success).toBe(false);
    expect(UpdateMobileUnitSchema.safeParse({ name: 'X', status: 'INACTIVE' }).success).toBe(false);
    expect(UpdateMobileUnitSchema.safeParse({ vehicleAssetId: null }).success).toBe(true);
  });

  it('la diferencia exige una nota escrita y con tope', () => {
    const accepts = (body: unknown) => ReportMyUnitDifferenceSchema.safeParse(body).success;
    expect(ReportMyUnitDifferenceSchema.parse({ note: ' Falta un conector ' })).toEqual({
      note: 'Falta un conector',
    });
    expect(accepts({})).toBe(false);
    expect(accepts({ note: '   ' })).toBe(false);
    expect(accepts({ note: 'x'.repeat(MOBILE_UNIT_NOTE_MAX_LENGTH) })).toBe(true);
    expect(accepts({ note: 'x'.repeat(MOBILE_UNIT_NOTE_MAX_LENGTH + 1) })).toBe(false);
    expect(accepts({ note: 'Falta uno', userId: OTHER })).toBe(false);
  });

  it('«Fuera temporalmente» no admite ningún texto ni la fecha de inicio', () => {
    const body = { userId: OTHER, expectedReturnOn: '2026-12-31' };
    const accepts = (value: unknown) => OpenMobileUnitAbsenceSchema.safeParse(value).success;
    expect(accepts(body)).toBe(true);
    expect(accepts({ ...body, reason: 'Texto' })).toBe(false);
    expect(accepts({ ...body, startedAt: '2026-12-01' })).toBe(false);
    expect(accepts({ ...body, expectedReturnOn: '2026-02-30' })).toBe(false);
  });

  it('confirmar y pedir un cierre se pueden enviar sin cuerpo', () => {
    expect(ConfirmMyUnitSchema.parse(undefined)).toEqual({});
    expect(EndMobileUnitAbsenceSchema.parse(undefined)).toEqual({});
    expect(EndMobileUnitAbsenceSchema.safeParse({ reason: ' ' }).success).toBe(false);
    expect(MobileUnitReasonSchema.safeParse({}).success).toBe(false);
  });

  it('el conteo de un relevo no admite negativos, tres decimales ni lo esperado', () => {
    const accepts = (line: object) =>
      OpenMobileUnitHandoverSchema.safeParse({
        leadUserId: LEAD,
        contentsVersion: 'v',
        stock: [{ itemId: OTHER, lotId: null, condition: 'NEW', countedQuantity: 1.29, ...line }],
      }).success;
    expect(accepts({})).toBe(true);
    expect(accepts({ countedQuantity: 0 })).toBe(true);
    expect(accepts({ countedQuantity: -1 })).toBe(false);
    expect(accepts({ countedQuantity: 1.005 })).toBe(false);
    expect(accepts({ expectedQuantity: 1 })).toBe(false);
  });
});
