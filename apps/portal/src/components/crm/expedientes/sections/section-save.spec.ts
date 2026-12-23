import {
  CANNOT_BE_EMPTIED_MESSAGE,
  COORDINATES_MESSAGE,
  buildSectionPayload,
  isSectionDirty,
  parseCoordinates,
  validateSection,
  type SaveContext,
} from './section-save';
import { STRATUM_COMMERCIAL_CONFLICT_MESSAGE, STRATUM_COMMERCIAL_VALUE } from './constants';

const context: SaveContext = {
  savedPersonType: 'PERSONA_NATURAL',
  savedCustomerSegment: 'RESIDENTIAL',
  canReadContact: true,
  canReadAddress: true,
  documentRestricted: false,
};

describe('validateSection', () => {
  it('CA-04: identificación se guarda solo con tipo de persona, nombre y documento', () => {
    const draft = {
      personType: 'PERSONA_NATURAL',
      firstName: 'Laura',
      documentNumber: '1000000001',
    };
    expect(validateSection('identification', draft, {}, context)).toEqual({});
  });

  it('pide el nombre y el tipo de persona, y la razón social en jurídica', () => {
    expect(validateSection('identification', {}, {}, context)).toEqual({
      firstName: 'Escribe los nombres o los apellidos.',
      personType: 'Selecciona una opción.',
    });
    expect(
      validateSection('identification', { personType: 'PERSONA_JURIDICA' }, {}, context),
    ).toEqual({ companyName: 'Escribe la razón social.' });
  });

  it('avisa cuando se borra un dato que la API conservaría', () => {
    const base = {
      phonePrimary: '3000000001',
      emailPrimary: 'a@example.test',
      altContactName: 'Persona de prueba',
    };
    expect(validateSection('contact', {}, base, context)).toEqual({
      phonePrimary: CANNOT_BE_EMPTIED_MESSAGE,
      emailPrimary: CANNOT_BE_EMPTIED_MESSAGE,
    });
    expect(
      validateSection('location', {}, { address: 'Calle 1', postalCode: '000000' }, context),
    ).toEqual({ address: CANNOT_BE_EMPTIED_MESSAGE });
  });

  it('un documento restringido vacío no se reclama', () => {
    expect(
      validateSection(
        'identification',
        { personType: 'PERSONA_NATURAL', firstName: 'Laura' },
        { documentNumber: '••••5678' },
        { ...context, documentRestricted: true },
      ),
    ).toEqual({});
  });

  it('valida el formato solo de lo que se cambió, en el orden del formulario', () => {
    const base = { phonePrimary: '123', emailPrimary: 'x' };
    expect(validateSection('contact', base, base, context)).toEqual({});
    const errors = validateSection(
      'contact',
      { phonePrimary: '12', emailPrimary: 'sin-arroba', altContactPhone: '1' },
      base,
      context,
    );
    expect(Object.keys(errors)).toEqual(['phonePrimary', 'emailPrimary', 'altContactPhone']);
  });

  it('Comercial con cliente residencial guardado no se puede guardar', () => {
    const draft = { stratum: STRATUM_COMMERCIAL_VALUE };
    expect(validateSection('location', draft, {}, context)).toEqual({
      stratum: STRATUM_COMMERCIAL_CONFLICT_MESSAGE,
    });
    expect(
      validateSection('location', draft, {}, { ...context, savedCustomerSegment: 'SOHO' }),
    ).toEqual({});
  });

  it('rechaza coordenadas incompletas o fuera de rango', () => {
    expect(validateSection('location', { latitude: '4.5' }, {}, context)).toEqual({
      coordinates: COORDINATES_MESSAGE,
    });
    expect(parseCoordinates('91', '0')).toBeNull();
    expect(parseCoordinates('4.5', '-74.4')).toEqual([4.5, -74.4]);
    expect(parseCoordinates(0, 0)).toEqual([0, 0]);
  });

  it('CA-06: «Viable» sin sustento marca cada campo que falta', () => {
    expect(
      validateSection('technical_feasibility', { feasibility: 'VIABLE' }, {}, context),
    ).toEqual({
      candidateTechnologies: 'Marca al menos una opción.',
      availableTechnology: 'Selecciona una opción.',
      technicalConfidence: 'Selecciona una opción.',
      evaluationSource: 'Selecciona una opción.',
    });
    expect(
      validateSection('technical_feasibility', { feasibility: 'NOT_VIABLE' }, {}, context),
    ).toEqual({
      evaluationSource: 'Selecciona una opción.',
      technicalObservations: 'Escribe la justificación.',
    });
  });

  it('la opción recomendada debe estar entre las marcadas', () => {
    expect(
      validateSection(
        'technical_feasibility',
        { candidateTechnologies: 'FIBER', availableTechnology: 'RADIO' },
        {},
        context,
      ),
    ).toEqual({ availableTechnology: 'Elige una de las opciones marcadas.' });
  });
});

describe('validateSection al cambiar el tipo de persona', () => {
  it('no valida los campos del tipo que queda oculto', () => {
    const base = { personType: 'PERSONA_NATURAL', firstName: 'Laura', lastName: 'Prueba' };
    expect(
      validateSection(
        'identification',
        { personType: 'PERSONA_JURIDICA', companyName: 'Empresa de prueba', firstName: '' },
        base,
        context,
      ),
    ).toEqual({});
  });
});

describe('buildSectionPayload', () => {
  const stratumPayload = (
    stratum: string,
    savedPersonType: string,
    savedCustomerSegment: string | null,
  ) =>
    buildSectionPayload(
      'location',
      { stratum },
      { stratum: 'anterior' },
      {
        ...context,
        savedPersonType,
        savedCustomerSegment,
      },
    );

  it('envía stratum según el uso ya guardado', () => {
    expect(stratumPayload('', 'PERSONA_JURIDICA', null)).toHaveProperty('stratum', null);
    expect(stratumPayload('', 'PERSONA_NATURAL', 'SOHO')).toHaveProperty('stratum', null);
    expect(stratumPayload('4', 'PERSONA_NATURAL', 'SOHO')).toHaveProperty('stratum', '4');
    expect(stratumPayload('4', 'PERSONA_NATURAL', 'RESIDENTIAL')).toHaveProperty('stratum', '4');
    expect(stratumPayload('', 'PERSONA_NATURAL', 'RESIDENTIAL')).not.toHaveProperty('stratum');
  });

  it('CA-09: las coordenadas viajan con Dirección y solo con el permiso de dirección', () => {
    const draft = { latitude: '4.5', longitude: '-74.4' };
    expect(buildSectionPayload('location', draft, {}, context)).toMatchObject(draft);
    const hidden = buildSectionPayload(
      'location',
      draft,
      {},
      {
        ...context,
        canReadAddress: false,
      },
    );
    expect(hidden).not.toHaveProperty('latitude');
    expect(hidden).not.toHaveProperty('longitude');
    expect(buildSectionPayload('technical_feasibility', draft, {}, context)).not.toHaveProperty(
      'latitude',
    );
  });

  it('el contacto alterno vaciado viaja como nulo solo con el permiso de contacto', () => {
    const base = { altContactName: 'Persona de prueba', altContactPhone: '3000000002' };
    expect(buildSectionPayload('contact', {}, base, context)).toEqual({
      altContactName: null,
      altContactPhone: null,
    });
    expect(buildSectionPayload('contact', {}, base, { ...context, canReadContact: false })).toEqual(
      {},
    );
  });

  it('envía solo lo que cambió en esta edición', () => {
    const base = { phonePrimary: '3000000001', emailPrimary: 'a@example.test' };
    expect(
      buildSectionPayload('contact', { ...base, emailPrimary: 'b@example.test' }, base, context),
    ).toEqual({ emailPrimary: 'b@example.test' });
    expect(buildSectionPayload('technical_feasibility', base, base, context)).toEqual({});
    const identification = {
      personType: 'PERSONA_NATURAL',
      firstName: 'Laura',
      documentType: 'CC',
    };
    expect(
      buildSectionPayload(
        'identification',
        { ...identification, documentNumber: '1000000001' },
        identification,
        context,
      ),
    ).toEqual({ personType: 'PERSONA_NATURAL', documentNumber: '1000000001' });
  });

  it('envía los nombres deducidos que todavía no están guardados', () => {
    const base = { personType: 'PERSONA_NATURAL', firstName: 'Laura', lastName: 'Prueba' };
    expect(
      buildSectionPayload('identification', base, base, context, {
        personType: 'PERSONA_NATURAL',
      }),
    ).toEqual(base);
  });

  it('latitud y longitud van en pareja, y el municipio con su departamento', () => {
    const base = { latitude: '4.5', longitude: '-74.4', department: 'Cundinamarca' };
    expect(buildSectionPayload('location', { ...base, latitude: '4.6' }, base, context)).toEqual({
      latitude: '4.6',
      longitude: '-74.4',
    });
    expect(
      buildSectionPayload('location', { ...base, municipality: 'El Colegio' }, base, context),
    ).toEqual({ municipality: 'El Colegio', department: 'Cundinamarca' });
  });

  it('el canal y el detalle de la fuente van juntos: uno solo pisaría al otro', () => {
    const base = { acquisitionChannel: 'WEB', sourceDetail: 'Feria de prueba' };
    expect(
      buildSectionPayload(
        'commercial_interest',
        { ...base, acquisitionChannel: 'REFERRAL' },
        base,
        context,
      ),
    ).toEqual({ acquisitionChannel: 'REFERRAL', sourceDetail: 'Feria de prueba' });
    expect(buildSectionPayload('commercial_interest', base, base, context)).toEqual({});
  });

  it('vaciar el código postal lo envía como nulo solo si se puede leer la dirección', () => {
    const base = { postalCode: '252601' };
    expect(buildSectionPayload('location', { postalCode: '' }, base, context)).toEqual({
      postalCode: null,
    });
    expect(
      buildSectionPayload('location', { postalCode: '' }, base, {
        ...context,
        canReadAddress: false,
      }),
    ).toEqual({});
  });

  it.each([
    { documentRestricted: true, sends: false },
    { documentRestricted: false, sends: true },
  ])(
    'documento restringido=$documentRestricted: se envía el documento $sends',
    ({ documentRestricted, sends }) => {
      const payload = buildSectionPayload(
        'identification',
        { personType: 'PERSONA_NATURAL', documentNumber: '12345678', firstName: 'Laura' },
        {},
        { ...context, documentRestricted },
      );
      expect(payload).toMatchObject({ firstName: 'Laura' });
      expect('documentNumber' in payload).toBe(sends);
    },
  );

  it('la identidad se envía solo si se cambió', () => {
    const draft = { personType: 'PERSONA_NATURAL', identityVerified: 'VERIFIED' };
    expect(buildSectionPayload('identification', draft, draft, context)).not.toHaveProperty(
      'identityVerified',
    );
    expect(buildSectionPayload('identification', draft, {}, context)).toHaveProperty(
      'identityVerified',
      'VERIFIED',
    );
  });
});

describe('isSectionDirty', () => {
  it('compara solo los campos de la sección y trata vacío y ausente igual', () => {
    const saved = { phonePrimary: '3000000001', latitude: '' };
    expect(isSectionDirty('contact', saved, saved)).toBe(false);
    expect(isSectionDirty('contact', { ...saved, phonePrimary: '3000000002' }, saved)).toBe(true);
    expect(isSectionDirty('location', { ...saved, latitude: '4' }, saved)).toBe(true);
    expect(isSectionDirty('identification', { altContactName: '' }, {})).toBe(false);
  });
});
