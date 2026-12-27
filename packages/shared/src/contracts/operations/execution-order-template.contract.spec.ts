import {
  CreateExecutionOrderTemplateSchema,
  CreateExecutionOrderTemplateVersionSchema,
  ListExecutionOrderTemplatesQuerySchema,
  PublishExecutionOrderTemplateSchema,
  PublishableExecutionOrderRequirementsSchema,
} from './execution-order-template.contract';

const photo = (over: Record<string, unknown> = {}) => ({
  key: 'foto',
  label: 'Foto',
  required: true,
  kind: 'EVIDENCE',
  evidenceType: 'PHOTO',
  ...over,
});

const publish = (requirements: unknown[], over: Record<string, unknown> = {}) =>
  PublishExecutionOrderTemplateSchema.safeParse({
    workType: 'SUPPORT',
    name: 'Soporte',
    requirements,
    basedOnVersionId: null,
    ...over,
  });

const many = (length: number) =>
  Array.from({ length }, (_, index) => photo({ key: `foto-${index}` }));

describe('contrato de plantillas de órdenes de trabajo', () => {
  it('admite actividad, foto, documento y firma con su clave reservada', () => {
    expect(
      publish([
        { key: 'a', label: 'A', required: true, kind: 'ACTIVITY', activityType: 'TESTING' },
        photo(),
        photo({ key: 'doc', evidenceType: 'DOCUMENT' }),
        photo({ key: 'CUSTOMER_SIGNATURE', evidenceType: 'SIGNATURE' }),
      ]).success,
    ).toBe(true);
  });

  it.each([
    ['material', { kind: 'MATERIAL', itemCategory: 'CPE' }],
    ['aceptación', { kind: 'COMPLIANCE', policyKey: 'p' }],
    ['servicio certificado', { kind: 'PROVISIONING' }],
    ['dato', { kind: 'FIELD', fieldType: 'TEXT' }],
    ['medición', { kind: 'MEASUREMENT', measurement: 'NUMBER' }],
  ])('la publicación rechaza el tipo no editable: %s', (_name, extra) => {
    const { evidenceType: _evidenceType, ...base } = photo();
    expect(publish([{ ...base, ...extra }]).success).toBe(false);
  });

  it.each([
    ['propiedad desconocida', [photo({ extra: 1 })]],
    ['actividad fuera de la lista', [{ ...photo(), kind: 'ACTIVITY', activityType: 'OTRA' }]],
    ['firma con otra clave', [photo({ evidenceType: 'SIGNATURE' })]],
    ['clave de firma en una foto', [photo({ key: 'CUSTOMER_SIGNATURE' })]],
    ['claves repetidas', [photo(), photo({ required: false })]],
    ['clave de más de 64', [photo({ key: 'k'.repeat(65) })]],
    ['etiqueta vacía', [photo({ label: '  ' })]],
    ['etiqueta de más de 200', [photo({ label: 'x'.repeat(201) })]],
    ['51 requisitos', many(51)],
  ])('rechaza %s', (_name, requirements) => {
    expect(publish(requirements).success).toBe(false);
  });

  it('acepta los límites y exige nombre y versión base', () => {
    expect(publish(many(50), { name: 'n'.repeat(200) }).success).toBe(true);
    expect(publish([photo({ key: 'k'.repeat(64), label: 'x'.repeat(200) })]).success).toBe(true);
    expect(publish([photo()], { name: '' }).success).toBe(false);
    expect(publish([photo()], { name: 'n'.repeat(201) }).success).toBe(false);
    expect(publish([photo()], { basedOnVersionId: undefined }).success).toBe(false);
    expect(publish([photo()], { basedOnVersionId: 'v1' }).success).toBe(false);
  });

  it('acepta como versión base el id de una versión sembrada (md5, sin versión RFC)', () => {
    const seeded = '5f2b9c1e-7a3d-c4e8-1b2f-9d0a6e4c8b17';
    expect(publish([photo()], { basedOnVersionId: seeded }).success).toBe(true);
  });

  it('la lista publicable exige un obligatorio y nunca un dato o medición obligatorio', () => {
    const field = { key: 'd', label: 'D', kind: 'FIELD', fieldType: 'TEXT' };
    const parse = (list: unknown[]) =>
      PublishableExecutionOrderRequirementsSchema.safeParse(list).success;
    expect(parse([])).toBe(false);
    expect(parse([photo({ required: false })])).toBe(false);
    expect(parse([photo(), { ...field, required: true }])).toBe(false);
    expect(parse([photo(), { ...field, required: false }])).toBe(true);
    expect(
      parse([{ key: 'm', label: 'M', required: true, kind: 'MATERIAL', itemCategory: 'CPE' }]),
    ).toBe(true);
  });

  it('las rutas anteriores aplican las mismas reglas', () => {
    expect(
      CreateExecutionOrderTemplateVersionSchema.safeParse({ label: 'v', requirements: [] }).success,
    ).toBe(false);
    expect(
      CreateExecutionOrderTemplateVersionSchema.safeParse({
        label: 'v',
        requirements: [photo()],
        effectiveFrom: '2026-12-27T00:00:00Z',
      }).success,
    ).toBe(true);
    // Los requisitos de la creación no se guardan, así que puede ir vacía.
    expect(
      CreateExecutionOrderTemplateSchema.safeParse({
        key: 'k',
        label: 'l',
        workType: 'SUPPORT',
        requirements: [],
      }).success,
    ).toBe(true);
    expect(
      CreateExecutionOrderTemplateSchema.safeParse({ key: 'k', label: 'l', workType: 'X' }).success,
    ).toBe(false);
    expect(ListExecutionOrderTemplatesQuerySchema.safeParse({ workType: 'X' }).success).toBe(false);
    expect(ListExecutionOrderTemplatesQuerySchema.safeParse({ status: 'X' }).success).toBe(false);
    expect(ListExecutionOrderTemplatesQuerySchema.safeParse({}).success).toBe(true);
  });
});
