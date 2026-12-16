import type { ExpedienteRecord } from '@/lib/api-client';
import {
  getDirtySections,
  applyIdentificationDerivedDefaults,
  buildDraftValues,
  FIELD_LABELS,
  FIELD_PLACEHOLDERS,
  getIdentificationValidationMessage,
  getSectionCompletionFields,
  calculateSectionCompletion,
  canonicalizeExpedientePersonType,
  FIELD_PLACEHOLDERS as PLACEHOLDERS,
  getStratumPayloadValue,
} from './constants';

describe('sections constants', () => {
  it('canonicaliza aliases legacy de personType a valores PERSONA_*', () => {
    expect(canonicalizeExpedientePersonType('NATURAL')).toBe('PERSONA_NATURAL');
    expect(canonicalizeExpedientePersonType('JURIDICA')).toBe('PERSONA_JURIDICA');
    expect(canonicalizeExpedientePersonType('persona juridica')).toBe('PERSONA_JURIDICA');
    expect(canonicalizeExpedientePersonType('')).toBe('');
  });

  it('normaliza personType al construir draft values del expediente', () => {
    const draft = buildDraftValues({ personType: 'NATURAL' } as ExpedienteRecord);

    expect(draft.personType).toBe('PERSONA_NATURAL');
  });

  it('mantiene vacío el plan cuando el expediente no tiene plan persistido', () => {
    const draft = buildDraftValues({
      interestedPlanId: null,
      acquisitionChannel: 'OTRO',
    } as ExpedienteRecord);

    expect(draft.interestedPlanId).toBe('');
    expect(calculateSectionCompletion(['interestedPlanId', 'acquisitionChannel'], draft)).toBe(50);
  });

  it('deriva nombres y apellidos desde fullName cuando identificación está vacía', () => {
    const draft = buildDraftValues({
      fullName: 'Ana Maria Perez',
      personType: '',
    } as ExpedienteRecord);

    expect(draft.firstName).toBe('Ana Maria');
    expect(draft.lastName).toBe('Perez');
  });

  it('separa dos palabras como un nombre y un apellido', () => {
    const draft = buildDraftValues({
      fullName: 'Ana Perez',
      personType: 'PERSONA_NATURAL',
    } as ExpedienteRecord);

    expect(draft.firstName).toBe('Ana');
    expect(draft.lastName).toBe('Perez');
  });

  it('para tres palabras puede resolver un nombre y dos apellidos', () => {
    const draft = buildDraftValues({
      fullName: 'Juan Perez Gomez',
      personType: 'PERSONA_NATURAL',
    } as ExpedienteRecord);

    expect(draft.firstName).toBe('Juan');
    expect(draft.lastName).toBe('Perez Gomez');
  });

  it('separa cuatro palabras como dos nombres y dos apellidos', () => {
    const draft = buildDraftValues({
      fullName: 'Juan David Perez Gomez',
      personType: 'PERSONA_NATURAL',
    } as ExpedienteRecord);

    expect(draft.firstName).toBe('Juan David');
    expect(draft.lastName).toBe('Perez Gomez');
  });

  it('deriva razón social desde fullName para persona jurídica sin companyName persistido', () => {
    const draft = buildDraftValues({
      fullName: 'Empresa Demo SAS',
      personType: 'PERSONA_JURIDICA',
    } as ExpedienteRecord);

    expect(draft.companyName).toBe('Empresa Demo SAS');
  });

  it('no sobreescribe valores de identificación ya persistidos', () => {
    const draft = buildDraftValues({
      fullName: 'Empresa Demo SAS',
      personType: 'PERSONA_JURIDICA',
      companyName: 'Comercial Demo SAS',
    } as ExpedienteRecord);

    expect(draft.companyName).toBe('Comercial Demo SAS');
  });

  it('reutiliza la derivación cuando el usuario cambia el tipo de persona en el draft', () => {
    const naturalDraft = applyIdentificationDerivedDefaults({
      fullName: 'Carlos Andres Diaz',
      personType: 'PERSONA_NATURAL',
      firstName: '',
      lastName: '',
      companyName: '',
    });
    const legalDraft = applyIdentificationDerivedDefaults({
      fullName: 'Empresa Demo SAS',
      personType: 'PERSONA_JURIDICA',
      firstName: '',
      lastName: '',
      companyName: '',
    });

    expect(naturalDraft.firstName).toBe('Carlos Andres');
    expect(naturalDraft.lastName).toBe('Diaz');
    expect(legalDraft.companyName).toBe('Empresa Demo SAS');
  });

  it('no cuenta coordenadas dentro de la completitud de Dirección', () => {
    expect(getSectionCompletionFields('location', null)).toEqual([
      'department',
      'municipality',
      'address',
      'postalCode',
      'stratum',
      'neighborhood',
    ]);
  });

  it('el estrato es opcional para persona jurídica y requerido para natural', () => {
    expect(getSectionCompletionFields('location', 'PERSONA_JURIDICA')).not.toContain('stratum');
    expect(getSectionCompletionFields('location', 'JURIDICA')).not.toContain('stratum');
    expect(getSectionCompletionFields('location', 'PERSONA_NATURAL')).toContain('stratum');
  });

  it('un estrato 0 histórico no cuenta como completo y guardar Sin estrato es un cambio', () => {
    expect(calculateSectionCompletion(['stratum'], { stratum: '0' })).toBe(0);
    expect(calculateSectionCompletion(['stratum'], { stratum: '3' })).toBe(100);
    expect(PLACEHOLDERS.stratum).toBe('Estrato 1 a 6');

    const saved = buildDraftValues({ stratum: 0 } as ExpedienteRecord);
    expect(saved.stratum).toBe('0');
    expect(getDirtySections({ ...saved, stratum: '' }, saved).has('location')).toBe(true);
  });

  it('al guardar, jurídica envía null para Sin estrato y natural omite el vacío y el 0', () => {
    expect(getStratumPayloadValue('', 'PERSONA_JURIDICA')).toBeNull();
    expect(getStratumPayloadValue('0', 'PERSONA_JURIDICA')).toBeNull();
    expect(getStratumPayloadValue('4', 'PERSONA_JURIDICA')).toBe('4');
    expect(getStratumPayloadValue('', 'PERSONA_NATURAL')).toBeUndefined();
    expect(getStratumPayloadValue('0', 'PERSONA_NATURAL')).toBeUndefined();
    expect(getStratumPayloadValue('2', 'PERSONA_NATURAL')).toBe('2');
  });

  it('sí exige coordenadas dentro de la completitud de Viabilidad técnica', () => {
    expect(getSectionCompletionFields('technical_feasibility', null)).toEqual([
      'feasibility',
      'candidateTechnologies',
      'evaluationSource',
      'technicalConfidence',
      'latitude',
      'longitude',
    ]);
  });

  it('usa copy claro para cobertura y justificación técnica', () => {
    expect(FIELD_LABELS.coverageResult).toBe('Resultado de cobertura');
    expect(FIELD_LABELS.technicalObservations).toBe('Justificación técnica');
    expect(FIELD_PLACEHOLDERS.coverageResult).toBe(
      'Describe brevemente la cobertura disponible, si aplica.',
    );
    expect(FIELD_PLACEHOLDERS.technicalObservations).toBe(
      'Explica brevemente la razón de la decisión técnica.',
    );
  });

  it('valida contacto principal cuando la identificación es persona jurídica', () => {
    expect(
      getIdentificationValidationMessage({
        personType: 'PERSONA_JURIDICA',
        documentType: 'NIT',
        documentNumber: '900123456',
        companyName: 'Empresa Demo SAS',
        primaryContactName: '',
        primaryContactRole: 'Representante legal',
      }),
    ).toBe('Nombre del contacto principal es requerido.');
  });

  it('valida apellidos cuando la identificación es persona natural', () => {
    expect(
      getIdentificationValidationMessage({
        personType: 'PERSONA_NATURAL',
        documentType: 'CC',
        documentNumber: '1012345678',
        firstName: 'Laura',
        lastName: '   ',
      }),
    ).toBe('Apellidos es requerido.');
  });

  it('permite guardar identificación cuando los campos requeridos están completos', () => {
    expect(
      getIdentificationValidationMessage({
        personType: 'PERSONA_JURIDICA',
        documentType: 'NIT',
        documentNumber: '900123456',
        companyName: 'Empresa Demo SAS',
        primaryContactName: 'Laura Perez',
        primaryContactRole: 'Representante legal',
      }),
    ).toBeNull();
  });
});

describe('getDirtySections', () => {
  it('marca solo la sección cuyo campo difiere de lo guardado', () => {
    const saved = { phonePrimary: '3001112233', address: 'Calle 1' };
    expect([...getDirtySections(saved, saved)]).toEqual([]);
    expect([...getDirtySections({ ...saved, phonePrimary: '3009998877' }, saved)]).toEqual([
      'contact',
    ]);
  });

  it('trata vacío y ausente como el mismo valor', () => {
    expect([...getDirtySections({ altContactName: '' }, {})]).toEqual([]);
  });
});
