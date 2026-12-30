import { CustomerSegment, ExpedienteStatus } from '@iwana/shared';
import {
  CompletenessCalculator,
  type CompletenessResult,
} from '../completeness-calculator.service';
import { ConsentRecord } from '../entities/consent-record-v2.entity';
import { ExpedienteRecord } from '../entities/expediente-record.entity';
import { ExpedienteSectionCompletenessService } from '../expediente-section-completeness.service';
import { type ExpedienteSensitiveFieldPresence } from '../expediente-section-completeness.types';
import { PipelineRecommendationService } from '../pipeline-recommendation.service';
import { StatusTransitionService } from '../status-transition.service';

const mockRunInTenantSchema = jest.fn();

jest.mock('@iwana/db', () => {
  const actual = jest.requireActual('@iwana/db') as Record<string, unknown>;
  return {
    ...actual,
    runInTenantSchema: (...args: unknown[]) => mockRunInTenantSchema(...args),
    TenantContext: {
      getOrThrow: () => ({ tenantId: 'ten-1', schemaName: 'tenant_test', tenantSlug: 'test' }),
    },
  };
});

/** Spec MOD05 2026-12-29: requisitos para pasar a «Listo para instalación». */
describe('Requisitos para pasar a Listo para instalación', () => {
  const sections = new ExpedienteSectionCompletenessService();
  const authorization = {
    consentType: 'TRATAMIENTO_DATOS',
    status: 'ACEPTADO',
    obtainedAt: new Date('2026-12-01T00:00:00Z'),
    revokedAt: null,
  } as ConsentRecord;
  /** Exactamente el §2; todo lo demás vacío. */
  const required = {
    personType: 'PERSONA_NATURAL',
    fullName: 'Oportunidad sintética',
    documentType: 'CC',
    documentNumberEncrypted: 'cipher-documento',
    phonePrimaryEncrypted: 'cipher-telefono',
    address: 'Dirección sintética',
    municipality: 'Municipio sintético',
    stratum: 2,
    interestedPlanId: 'plan-sintetico',
    feasibility: 'VIABLE',
  };
  const build = (overrides: Record<string, unknown> = {}) =>
    ({
      id: 'exp-1',
      status: ExpedienteStatus.EN_COTIZACION,
      ...required,
      ...overrides,
    }) as unknown as ExpedienteRecord;
  const summarize = (
    expediente: ExpedienteRecord,
    consents: ConsentRecord[] = [authorization],
    sensitiveFieldPresence?: ExpedienteSensitiveFieldPresence,
  ) =>
    sections.calculateSummary({
      expediente,
      consents,
      quotes: [],
      coverageChecks: [],
      sensitiveFieldPresence,
    });
  const readiness = (overrides: Record<string, unknown> = {}, consents?: ConsentRecord[]) =>
    summarize(build(overrides), consents).installationReadiness;
  const blocked = (overrides: Record<string, unknown> = {}, consents?: ConsentRecord[]) =>
    readiness(overrides, consents).blockingRequirements.map((item) => item.fieldKey);

  it('CA-1: con solo el §2 cumplido permite el paso aunque el avance sea menor que 75 %', () => {
    const summary = summarize(build());

    expect(summary.overallPercentage).toBeLessThan(75);
    expect(summary.installationReadiness).toMatchObject({
      status: 'READY_WITH_PENDING',
      canTransition: true,
      blockingRequirements: [],
    });
  });

  it.each([
    ['personType', { personType: null }, 'identification', 'personType'],
    ['nombre', { fullName: ' ' }, 'identification', 'fullName'],
    ['tipo de documento', { documentType: null }, 'identification', 'documentType'],
    ['documento', { documentNumberEncrypted: null }, 'identification', 'documentNumberEncrypted'],
    ['contacto', { phonePrimaryEncrypted: null }, 'contact', 'phoneOrEmail'],
    ['dirección', { address: null }, 'address', 'address'],
    ['municipio', { municipality: '' }, 'address', 'municipality'],
    ['estrato', { stratum: null }, 'address', 'stratum'],
    ['plan', { interestedPlanId: null }, 'customerInterest', 'interestedPlanId'],
    ['viabilidad', { feasibility: null }, 'technicalFeasibility', 'feasibility'],
  ])('CA-2: sin %s bloquea y nombra solo ese requisito', (_name, data, sectionKey, fieldKey) => {
    expect(readiness(data)).toMatchObject({
      status: 'NOT_READY',
      canTransition: false,
      blockingRequirements: [{ sectionKey, fieldKey }],
    });
  });

  it('CA-2: sin autorización vigente bloquea y nombra solo la autorización', () => {
    expect(blocked({}, [])).toEqual(['dataTreatment']);
  });

  it('el correo sirve como contacto y la razón social como nombre', () => {
    expect(
      blocked({
        phonePrimaryEncrypted: null,
        emailPrimaryEncrypted: 'cipher-correo',
        fullName: null,
        companyName: 'Empresa sintética',
      }),
    ).toEqual([]);
  });

  it('CA-3: «No viable» bloquea con su texto propio', () => {
    expect(readiness({ feasibility: 'NOT_VIABLE' })).toMatchObject({
      canTransition: false,
      message:
        'La viabilidad técnica es «No viable». Corrige la evaluación o descarta la oportunidad.',
      blockingRequirements: [
        {
          sectionKey: 'technicalFeasibility',
          fieldKey: 'feasibilityNotViable',
          fieldLabel: 'La viabilidad técnica es «No viable»',
        },
      ],
    });
  });

  it('CA-3: «No viable» con más faltantes los nombra aparte', () => {
    expect(
      readiness({ feasibility: 'NOT_VIABLE', address: null, interestedPlanId: null }).message,
    ).toBe(
      'La viabilidad técnica es «No viable». Corrige la evaluación o descarta la oportunidad. Además falta: Dirección principal, Plan de interés.',
    );
  });

  it('sin «No viable» el mensaje lista lo que falta', () => {
    expect(readiness({ address: null }).message).toBe(
      'Para pasar a Listo para instalación falta: Dirección principal.',
    );
  });

  it.each([
    ['persona jurídica', { personType: 'PERSONA_JURIDICA' }],
    ['uso no residencial', { customerSegment: CustomerSegment.SOHO }],
  ])('un estrato guardado fuera de 1 a 6 bloquea en %s, por los dos caminos', (_name, data) => {
    for (const stratum of [0, 7]) {
      const fromEntity = readiness({ ...data, stratum });
      const fromFlags = summarize(build({ ...data, stratum: undefined }), [authorization], {
        documentNumber: true,
        phonePrimary: true,
        emailPrimary: false,
        altContactPhone: false,
        hasAddress: true,
        hasMunicipality: true,
        hasStratum: false,
        hasInvalidStratum: true,
      }).installationReadiness;

      expect(fromEntity.blockingRequirements).toEqual([
        {
          sectionKey: 'address',
          sectionLabel: 'Dirección',
          fieldKey: 'stratum',
          fieldLabel: 'Estrato',
        },
      ]);
      expect(fromEntity.message).toBe('Para pasar a Listo para instalación falta: Estrato.');
      expect(fromFlags).toEqual(fromEntity);
    }
  });

  it('CA-4: «Validación técnica requerida» permite el paso y avisa', () => {
    expect(readiness({ feasibility: 'VALIDATION_REQUIRED' })).toMatchObject({
      status: 'READY_WITH_PENDING',
      canTransition: true,
      message: expect.stringContaining('La viabilidad está por validar en sitio'),
    });
  });

  it.each([
    ['persona jurídica', { personType: 'PERSONA_JURIDICA' }, []],
    ['uso no residencial', { customerSegment: CustomerSegment.SOHO }, []],
    ['uso residencial', { customerSegment: CustomerSegment.RESIDENTIAL }, ['stratum']],
  ])('CA-5: %s sin estrato', (_name, data, expected) => {
    expect(blocked({ ...data, stratum: null })).toEqual(expected);
  });

  it('ningún título ni mensaje menciona porcentajes', () => {
    for (const data of [{}, { address: null }, { feasibility: 'VALIDATION_REQUIRED' }]) {
      const { title, message } = readiness(data);
      expect(`${title} ${message}`).not.toContain('%');
    }
  });

  it('CA-6: en toda combinación se propone el paso si y solo si el servidor lo permite, y la proyección del bootstrap decide igual', async () => {
    let current = build();
    let summary = summarize(current);
    const completeness = () =>
      ({
        sectionCompleteness: summary.sections,
        installationReadiness: summary.installationReadiness,
        missingRequirements: summary.missingRequirements,
      }) as CompletenessResult;
    const calculator = {
      calculate: async () => completeness(),
    } as unknown as CompletenessCalculator;
    mockRunInTenantSchema.mockImplementation(async (_ds, _schema, callback) =>
      callback({ manager: { findOne: async () => current } }),
    );
    const recommendation = new PipelineRecommendationService({} as never, calculator);
    const validator = new StatusTransitionService({} as never, calculator, {} as never);

    const toggles = [
      'personType',
      'fullName',
      'documentType',
      'documentNumberEncrypted',
      'phonePrimaryEncrypted',
      'address',
      'municipality',
      'stratum',
      'interestedPlanId',
    ];
    const feasibilities = [null, 'VIABLE', 'VALIDATION_REQUIRED', 'NOT_VIABLE'];
    const mismatches: string[] = [];
    let allowed = 0;

    for (let mask = 0; mask < 2 ** (toggles.length + 1); mask += 1) {
      const emptied = Object.fromEntries(
        toggles.filter((_, bit) => mask & (1 << bit)).map((key) => [key, null]),
      );
      const consents = mask & (1 << toggles.length) ? [] : [authorization];
      for (const feasibility of feasibilities) {
        current = build({ ...emptied, feasibility });
        summary = summarize(current, consents);
        const suggested = await recommendation.getRecommendationFromContext(
          current,
          completeness(),
        );
        const validation = await validator.validateTransition(
          'exp-1',
          ExpedienteStatus.LISTO_PARA_INSTALACION,
        );
        const projected = summarize(
          build({
            ...emptied,
            feasibility,
            documentNumberEncrypted: undefined,
            phonePrimaryEncrypted: undefined,
            address: undefined,
            municipality: undefined,
            stratum: undefined,
          }),
          consents,
          {
            documentNumber: !('documentNumberEncrypted' in emptied),
            phonePrimary: !('phonePrimaryEncrypted' in emptied),
            emailPrimary: false,
            altContactPhone: false,
            hasAddress: !('address' in emptied),
            hasMunicipality: !('municipality' in emptied),
            hasStratum: !('stratum' in emptied),
            hasInvalidStratum: false,
          },
        );

        const proposes = suggested.suggestedStatus === ExpedienteStatus.LISTO_PARA_INSTALACION;
        const sameInBootstrap =
          JSON.stringify(projected.installationReadiness) ===
          JSON.stringify(summary.installationReadiness);
        if (proposes !== validation.valid || !sameInBootstrap) {
          mismatches.push(`${mask}:${feasibility}`);
        }
        if (validation.valid) allowed += 1;
      }
    }

    expect(mismatches).toEqual([]);
    // Con estrato o sin él según el tipo de persona, hay combinaciones que sí pasan.
    expect(allowed).toBeGreaterThan(0);
  }, 30_000);
});
