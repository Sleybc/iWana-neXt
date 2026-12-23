import { CustomerSegment } from '@iwana/shared';
import { ExpedienteSectionCompletenessService } from '../expediente-section-completeness.service';
import { ExpedienteRecord } from '../entities/expediente-record.entity';
import { ConsentRecord } from '../entities/consent-record-v2.entity';
import { type ExpedienteSensitiveFieldPresence } from '../expediente-section-completeness.types';

describe('ExpedienteSectionCompletenessService', () => {
  const service = new ExpedienteSectionCompletenessService();

  it('expone los campos incompletos de una oportunidad nueva y bloquea instalación', () => {
    const result = service.calculateSummary({
      expediente: buildExpediente(),
      consents: [],
      quotes: [],
      coverageChecks: [],
    });

    expect(result.sections).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ key: 'identification', percentage: 20 }),
        expect.objectContaining({ key: 'address', percentage: 0 }),
        expect.objectContaining({ key: 'contact', percentage: 0 }),
        expect.objectContaining({ key: 'technicalFeasibility', percentage: 0 }),
        expect.objectContaining({ key: 'customerInterest', percentage: 50 }),
        expect.objectContaining({ key: 'legalCompliance', percentage: 0 }),
        expect.objectContaining({ key: 'documentSupport', percentage: 0 }),
      ]),
    );
    expect(result.missingRequirements).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ sectionKey: 'contact', fieldKey: 'phonePrimaryEncrypted' }),
        expect.objectContaining({ sectionKey: 'documentSupport', fieldKey: 'identity_document' }),
      ]),
    );
    expect(result.installationReadiness).toEqual(
      expect.objectContaining({ status: 'NOT_READY', canTransition: false }),
    );
  });

  it('usa la presencia proyectada para completar los datos protegidos', () => {
    const expediente = buildExpediente({
      personType: 'PERSONA_JURIDICA',
      documentType: 'NIT',
      acquisitionChannel: 'REFERIDO',
      interestedPlanId: 'plan-sintetico',
      feasibility: 'VIABLE',
      candidateTechnologies: ['FIBER'],
      evaluationSource: 'VISITA_TECNICA',
      technicalConfidence: 'HIGH',
      identityVerified: 'verified',
      legalComplianceStatus: 'COMPLIANT',
    });
    const result = service.calculateSummary({
      expediente,
      consents: [buildAuthorization()],
      quotes: [],
      coverageChecks: [],
      sensitiveFieldPresence: {
        documentNumber: true,
        phonePrimary: true,
        emailPrimary: true,
        altContactPhone: true,
        companyName: true,
        altContactName: true,
        paymentMethod: true,
        billingCycle: true,
        fiscalName: true,
        hasAddress: true,
        hasMunicipality: true,
        hasDepartment: true,
        hasPostalCode: true,
        hasStratum: true,
        hasNeighborhood: true,
        hasLatitude: true,
        hasLongitude: true,
        documentSupportUploaded: {
          chamber_of_commerce: true,
          rut: true,
          legal_representative_id: true,
        },
      },
    });

    expect(result.sections).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ key: 'identification', percentage: 100 }),
        expect.objectContaining({ key: 'address', percentage: 100 }),
        expect.objectContaining({ key: 'contact', percentage: 100 }),
        expect.objectContaining({ key: 'technicalFeasibility', percentage: 100 }),
        expect.objectContaining({ key: 'customerInterest', percentage: 100 }),
        expect.objectContaining({ key: 'legalCompliance', percentage: 100 }),
        expect.objectContaining({ key: 'documentSupport', percentage: 100 }),
      ]),
    );
    expect(result.installationReadiness).toEqual(
      expect.objectContaining({ status: 'READY_COMPLETE', canTransition: true }),
    );
  });

  it('respeta flags negativos aunque la entidad tenga valores y permite continuar con pendientes', () => {
    const result = service.calculateSummary({
      expediente: buildExpediente({
        companyName: 'Empresa sintética',
        documentType: 'NIT',
        documentNumberEncrypted: 'cipher-documento',
        phonePrimaryEncrypted: 'cipher-telefono',
        emailPrimaryEncrypted: 'cipher-correo',
        altContactName: 'Contacto sintético',
        altContactPhoneEncrypted: 'cipher-alterno',
        address: 'Dirección sintética',
        municipality: 'Municipio sintético',
        department: 'Departamento sintético',
        postalCode: '00000',
        stratum: 2,
        neighborhood: 'Sector sintético',
        latitude: 4.5,
        longitude: -74,
        personType: 'PERSONA_NATURAL',
        documentSupports: {
          identity_document: { versions: [{ status: 'APPROVED' }] },
          utility_bill: { versions: [{ status: 'APPROVED' }] },
        },
      }),
      consents: [],
      quotes: [],
      coverageChecks: [],
      sensitiveFieldPresence: {
        documentNumber: false,
        phonePrimary: false,
        emailPrimary: false,
        altContactPhone: false,
        companyName: false,
        altContactName: false,
        hasAddress: false,
        hasMunicipality: false,
        hasDepartment: false,
        hasPostalCode: false,
        hasStratum: false,
        hasNeighborhood: false,
        hasLatitude: false,
        hasLongitude: false,
        documentSupportUploaded: { identity_document: false, utility_bill: false },
      },
    });

    expect(result.sections).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ key: 'identification', percentage: 60 }),
        expect.objectContaining({ key: 'address', percentage: 0 }),
        expect.objectContaining({ key: 'contact', percentage: 0 }),
        expect.objectContaining({ key: 'documentSupport', percentage: 0 }),
      ]),
    );
    expect(result.installationReadiness).toEqual(
      expect.objectContaining({ status: 'NOT_READY', canTransition: false }),
    );
  });

  describe('reglas de la pestaña Gestión', () => {
    const sectionOf = (
      key: string,
      overrides: Partial<ExpedienteRecord>,
      consents: ConsentRecord[] = [],
    ) =>
      service
        .calculateSummary({
          expediente: buildExpediente(overrides),
          consents,
          quotes: [],
          coverageChecks: [],
        })
        .sections.find((section) => section.key === key);

    it.each([
      ['VERIFIED', false],
      ['verified', false],
      ['NOT_VERIFIED', true],
      [null, true],
    ])('identidad «%s»: queda pendiente = %s', (identityVerified, pending) => {
      const missing = sectionOf('identification', { identityVerified })?.missingFields ?? [];
      expect(missing.some((field) => field.fieldKey === 'identityVerified')).toBe(pending);
    });

    it('las coordenadas son un solo requisito y cuentan en Dirección, no en Viabilidad', () => {
      const address = sectionOf('address', {});
      const technical = sectionOf('technicalFeasibility', {});

      expect(address?.missingFields.filter((field) => field.fieldKey === 'coordinates')).toEqual([
        expect.objectContaining({ fieldKey: 'coordinates' }),
      ]);
      expect(technical?.totalFields).toBe(4);
      expect(technical?.missingFields.map((field) => field.fieldKey)).not.toContain('coordinates');
    });

    it('Autorizaciones pide solo la autorización de tratamiento registrada', () => {
      expect(sectionOf('legalCompliance', { legalComplianceStatus: 'AUTHORIZED' })).toEqual(
        expect.objectContaining({
          label: 'Autorizaciones',
          percentage: 0,
          totalFields: 1,
          missingFields: [expect.objectContaining({ fieldKey: 'dataTreatment' })],
        }),
      );
      expect(sectionOf('legalCompliance', {}, [buildAuthorization()])?.percentage).toBe(100);
      expect(
        sectionOf('legalCompliance', {}, [
          buildAuthorization({ revokedAt: new Date('2026-12-02T00:00:00Z') }),
        ])?.percentage,
      ).toBe(0);
    });
  });

  describe('estrato en la sección Dirección', () => {
    const addressSection = (
      personType: string,
      stratum: number | null,
      hasStratum?: boolean,
      customerSegment: CustomerSegment | null = null,
    ) => {
      const result = service.calculateSummary({
        expediente: buildExpediente({
          personType,
          customerSegment,
          stratum,
          address: 'Dirección sintética',
          municipality: 'Municipio sintético',
          department: 'Departamento sintético',
          postalCode: '00000',
          neighborhood: 'Sector sintético',
          latitude: 4.5,
          longitude: -74,
        }),
        consents: [],
        quotes: [],
        coverageChecks: [],
        ...(hasStratum === undefined
          ? {}
          : {
              sensitiveFieldPresence: {
                hasAddress: true,
                hasMunicipality: true,
                hasDepartment: true,
                hasPostalCode: true,
                hasStratum,
                hasNeighborhood: true,
                hasLatitude: true,
                hasLongitude: true,
              } as ExpedienteSensitiveFieldPresence,
            }),
      });
      return result.sections.find((section) => section.key === 'address');
    };

    it('persona jurídica sin estrato completa la sección', () => {
      expect(addressSection('PERSONA_JURIDICA', null)).toEqual(
        expect.objectContaining({ percentage: 100 }),
      );
      expect(addressSection('PERSONA_JURIDICA', null, false)).toEqual(
        expect.objectContaining({ percentage: 100 }),
      );
    });

    it('persona natural sin estrato deja la sección incompleta', () => {
      expect(addressSection('PERSONA_NATURAL', null)?.missingFields).toEqual(
        expect.arrayContaining([expect.objectContaining({ fieldKey: 'stratum' })]),
      );
      expect(addressSection('PERSONA_NATURAL', null, false)?.percentage).toBeLessThan(100);
    });

    // ADR-093: el estrato solo es faltante con uso residencial; «Comercial» = natural no residencial sin estrato.
    it('persona natural con segmento no residencial sin estrato completa la sección', () => {
      expect(addressSection('PERSONA_NATURAL', null, undefined, CustomerSegment.SOHO)).toEqual(
        expect.objectContaining({ percentage: 100 }),
      );
      expect(addressSection('PERSONA_NATURAL', null, false, CustomerSegment.SOHO)).toEqual(
        expect.objectContaining({ percentage: 100 }),
      );
    });

    it('persona natural residencial sin estrato lo marca faltante, también con las banderas del bootstrap', () => {
      for (const hasStratum of [undefined, false]) {
        expect(
          addressSection('PERSONA_NATURAL', null, hasStratum, CustomerSegment.RESIDENTIAL)
            ?.missingFields,
        ).toEqual(expect.arrayContaining([expect.objectContaining({ fieldKey: 'stratum' })]));
      }
    });

    it('un segmento no residencial con estrato válido también completa la sección', () => {
      expect(
        addressSection('PERSONA_NATURAL', 2, undefined, CustomerSegment.SOHO)?.percentage,
      ).toBe(100);
    });

    it('un estrato 0 histórico no cuenta como estrato válido en persona natural', () => {
      expect(addressSection('PERSONA_NATURAL', 0)?.percentage).toBeLessThan(100);
      expect(addressSection('PERSONA_NATURAL', 3)?.percentage).toBe(100);
    });
  });

  it('permite continuar cuando solo faltan los soportes documentales', () => {
    const result = service.calculateSummary({
      expediente: buildExpediente({
        fullName: 'Empresa sintética',
        personType: 'PERSONA_NATURAL',
        documentType: 'CC',
        documentNumberEncrypted: 'cipher-documento',
        address: 'Dirección sintética',
        municipality: 'Municipio sintético',
        department: 'Departamento sintético',
        postalCode: '00000',
        stratum: 2,
        neighborhood: 'Sector sintético',
        phonePrimaryEncrypted: 'cipher-telefono',
        emailPrimaryEncrypted: 'cipher-correo',
        altContactName: 'Contacto sintético',
        altContactPhoneEncrypted: 'cipher-alterno',
        feasibility: 'VIABLE',
        candidateTechnologies: ['FIBER'],
        evaluationSource: 'VISITA_TECNICA',
        technicalConfidence: 'HIGH',
        latitude: 4.5,
        longitude: -74,
        acquisitionChannel: 'REFERIDO',
        interestedPlanId: 'plan-sintetico',
        identityVerified: 'verified',
        legalComplianceStatus: 'COMPLIANT',
      }),
      consents: [buildAuthorization()],
      quotes: [],
      coverageChecks: [],
      sensitiveFieldPresence: {
        documentNumber: true,
        phonePrimary: true,
        emailPrimary: true,
        altContactPhone: true,
        companyName: true,
        altContactName: true,
        hasAddress: true,
        hasMunicipality: true,
        hasDepartment: true,
        hasPostalCode: true,
        hasStratum: true,
        hasNeighborhood: true,
        hasLatitude: true,
        hasLongitude: true,
        documentSupportUploaded: { identity_document: false, utility_bill: false },
      },
    });

    expect(result.overallPercentage).toBe(86);
    expect(result.installationReadiness).toEqual(
      expect.objectContaining({ status: 'READY_WITH_PENDING', canTransition: true }),
    );
  });
});

function buildAuthorization(overrides: Partial<ConsentRecord> = {}): ConsentRecord {
  return {
    consentType: 'TRATAMIENTO_DATOS',
    status: 'ACEPTADO',
    legacyAccepted: true,
    obtainedAt: new Date('2026-12-01T00:00:00Z'),
    revokedAt: null,
    updatedAt: new Date('2026-12-01T00:00:00Z'),
    ...overrides,
  } as ConsentRecord;
}

function buildExpediente(overrides: Partial<ExpedienteRecord> = {}): ExpedienteRecord {
  return {
    id: 'exp-test',
    fullName: 'Oportunidad sintética',
    personType: null,
    documentType: null,
    documentNumberEncrypted: null,
    companyName: null,
    address: null,
    municipality: null,
    department: null,
    postalCode: null,
    stratum: null,
    neighborhood: null,
    latitude: null,
    longitude: null,
    phonePrimaryEncrypted: null,
    emailPrimaryEncrypted: null,
    altContactName: null,
    altContactPhoneEncrypted: null,
    feasibility: null,
    candidateTechnologies: null,
    evaluationSource: null,
    technicalConfidence: null,
    acquisitionChannel: 'WEB',
    source: '',
    interestedPlanId: null,
    identityVerified: null,
    legalComplianceStatus: null,
    documentSupports: null,
    ...overrides,
  } as ExpedienteRecord;
}
