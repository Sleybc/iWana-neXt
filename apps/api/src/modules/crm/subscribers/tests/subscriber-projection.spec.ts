import {
  AccessPermissionKey,
  CustomerSegment,
  DocumentType,
  PersonType,
  SubscriberStatus,
  UserRole,
  VatTreatment,
} from '@iwana/shared';
import {
  ADMIN_FULL_ACCESS_PERMISSIONS,
  MOD00_ACCESS_V2_SYSTEM_ROLE_TEMPLATES,
} from '../../../access-control/access-control.constants';
import { Subscriber } from '../entities/subscriber.entity';
import {
  maskDocumentNumber,
  projectSubscriberForList,
  projectSubscriberNit,
} from '../subscriber-projection';
import type { SubscriberListItem } from '@iwana/shared';

/**
 * ADR-120 ola 1 B2: la proyección se decide por permisos, no por rol. Cada categoría se proyecta
 * con las claves de su plantilla estándar (la equivalencia de D7.2); el documento completo y la
 * vista de bloqueados se fijan aparte, como antes los argumentos del rol.
 */
function templateKeys(role: string): Set<string> {
  if (role === UserRole.ADMIN) return new Set(ADMIN_FULL_ACCESS_PERMISSIONS);
  const template = MOD00_ACCESS_V2_SYSTEM_ROLE_TEMPLATES.find(
    (candidate) => candidate.baseRoleConstraint === role,
  );
  return new Set(template?.permissionKeys ?? []);
}

function project(
  subscriber: Parameters<typeof projectSubscriberForList>[0],
  role: string,
  canSeeBlocked = false,
  canReadDocument = false,
): SubscriberListItem {
  const granted = templateKeys(role);
  granted.delete(AccessPermissionKey.CRM_SUBSCRIBERS_DOCUMENT_READ);
  if (canReadDocument) granted.add(AccessPermissionKey.CRM_SUBSCRIBERS_DOCUMENT_READ);
  return projectSubscriberForList(subscriber, { granted, canSeeBlocked });
}

const subscriber = {
  id: 'sub-1',
  tenantId: 'tenant-1',
  partyId: 'party-1',
  personType: PersonType.NATURAL,
  customerSegment: CustomerSegment.RESIDENTIAL,
  vatTreatment: VatTreatment.STANDARD,
  documentType: DocumentType.CC,
  documentNumber: '12345678',
  firstName: 'Ana',
  lastName: 'Prueba',
  stratum: 3,
  nit: '900111222-3',
  nitVerificationDigit: '3',
  businessName: 'Comercio de prueba',
  commercialName: 'Marca de prueba',
  email: 'ana@example.invalid',
  phone: '3001234567',
  emailEncrypted: 'encrypted-email',
  phoneEncrypted: 'encrypted-phone',
  altContactPhone: '3007654321',
  whatsapp: '3001112233',
  whatsappEncrypted: null,
  address: 'Calle privada 1',
  neighborhood: 'Barrio privado',
  city: 'Bogotá',
  department: 'Cundinamarca',
  latitude: 4.6,
  longitude: -74.1,
  birthDate: '1990-01-01',
  legalRepresentativeId: 'legal-1',
  manualOverrideReason: 'dato interno',
  externalId: 'external-1',
  createdBy: 'user-1',
  userId: 'user-1',
  status: SubscriberStatus.ACTIVE,
  createdAt: new Date('2026-10-12T12:00:00.000Z'),
  updatedAt: new Date('2026-10-12T12:00:00.000Z'),
} as unknown as Subscriber;

describe('projectSubscriberForList', () => {
  // Solo las categorías con `crm.subscribers.list`: las demás no llegan al listado (403).
  const allowed: Partial<Record<UserRole, string[]>> = {
    [UserRole.ADMIN]: [
      'documentNumber',
      'nit',
      'nitVerificationDigit',
      'phone',
      'altContactPhone',
      'whatsapp',
      'email',
      'address',
      'neighborhood',
      'city',
      'department',
    ],
    [UserRole.NOC]: [],
    [UserRole.SALES]: [],
    [UserRole.SUPPORT]: [
      'documentNumber',
      'nit',
      'nitVerificationDigit',
      'phone',
      'altContactPhone',
      'whatsapp',
      'address',
      'neighborhood',
      'city',
      'department',
    ],
    [UserRole.ACCOUNTANT]: ['documentNumber', 'nit', 'nitVerificationDigit'],
  };

  it.each(Object.entries(allowed))('aplica la lista permitida para %s', (role, expected) => {
    const projected = project(subscriber, role);
    expect(projected.hasLiveContracts).toBe(false);

    for (const field of [
      'documentNumber',
      'nit',
      'nitVerificationDigit',
      'phone',
      'altContactPhone',
      'whatsapp',
      'email',
      'address',
      'neighborhood',
      'city',
      'department',
      'latitude',
      'longitude',
    ]) {
      if (expected.includes(field)) {
        expect(projected).toHaveProperty(field);
      } else {
        expect(projected).not.toHaveProperty(field);
      }
    }

    expect(projected).toMatchObject({
      id: 'sub-1',
      tenantId: 'tenant-1',
      partyId: 'party-1',
      userId: 'user-1',
      privacyRestricted: false,
      anonymizedAt: null,
      anonymizedRequestId: null,
      firstName: 'Ana',
      lastName: 'Prueba',
      businessName: 'Comercio de prueba',
      commercialName: 'Marca de prueba',
      vatTreatment: VatTreatment.STANDARD,
      createdAt: '2026-10-12T12:00:00.000Z',
      contactPending: false,
    });
    expect(projected).toHaveProperty('expedienteId', null);
    expect(projected).toHaveProperty('convertedAt', null);
    expect(projected).toHaveProperty('activatedAt', null);
    expect(projected).toHaveProperty('updatedAt', '2026-10-12T12:00:00.000Z');
    expect(projected).not.toHaveProperty('birthDate');
    expect(projected).not.toHaveProperty('legalRepresentativeId');
    expect(projected).not.toHaveProperty('manualOverrideReason');
    expect(projected).not.toHaveProperty('externalId');
    expect(projected).not.toHaveProperty('createdBy');
  });

  it('redacta cada campo fuera de la lista blanca para titulares bloqueados', () => {
    const projected = project(
      {
        ...subscriber,
        anonymizedAt: null,
        anonymizedRequestId: null,
        privacyMarks: ['DATOS_BLOQUEADOS'],
      },
      UserRole.ADMIN,
    );
    const allowedFields = new Set([
      'id',
      'tenantId',
      'partyId',
      'userId',
      'personType',
      'customerSegment',
      'documentType',
      'status',
      'vatTreatment',
      'taxRegime',
      'expedienteId',
      'convertedAt',
      'activatedAt',
      'createdAt',
      'updatedAt',
      'privacyMarks',
      'privacyRestricted',
      'hasLiveContracts',
      'anonymizedAt',
      'anonymizedRequestId',
      'contactPending',
      'otherLiveServicesCount',
      // Indicador booleano sin PII (permiso del número de documento, 2026-11-10).
      'documentNumberRestricted',
    ]);

    expect(projected.privacyRestricted).toBe(true);
    expect(projected.contactPending).toBe(false);
    expect(projected.rutResponsibilities).toEqual([]);
    for (const [field, value] of Object.entries(projected)) {
      if (field === 'rutResponsibilities') continue;
      if (!allowedFields.has(field) && field !== 'contactPending') {
        expect(value).toBeNull();
      }
    }
    expect(projected).toMatchObject({
      id: 'sub-1',
      tenantId: 'tenant-1',
      partyId: 'party-1',
      status: SubscriberStatus.ACTIVE,
      firstName: null,
      documentNumber: null,
      email: null,
      address: null,
      latitude: null,
    });
  });

  it('redacta PII al anonimizar aunque el usuario pueda ver partes bloqueadas', () => {
    const anonymizedAt = new Date('2026-10-14T00:00:00.000Z');
    const primaryService: NonNullable<SubscriberListItem['primaryService']> = {
      contractId: '00000000-0000-4000-8000-000000000102',
      planName: 'Plan permitido',
      status: 'ACTIVE',
      city: 'CITY-SENTINEL',
      alias: 'ALIAS-SENTINEL',
    };
    const projected = project(
      {
        ...subscriber,
        documentNumber: 'DOCUMENT-SENTINEL',
        firstName: 'FIRSTNAME-SENTINEL',
        lastName: 'LASTNAME-SENTINEL',
        businessName: 'BUSINESS-SENTINEL',
        commercialName: 'COMMERCIAL-SENTINEL',
        nit: 'NIT-SENTINEL',
        nitVerificationDigit: 'DIGIT-SENTINEL',
        email: 'EMAIL-SENTINEL',
        phone: 'PHONE-SENTINEL',
        altContactPhone: 'ALT-PHONE-SENTINEL',
        whatsapp: 'WHATSAPP-SENTINEL',
        address: 'ADDRESS-SENTINEL',
        neighborhood: 'NEIGHBORHOOD-SENTINEL',
        city: 'CITY-PII-SENTINEL',
        department: 'DEPARTMENT-SENTINEL',
        latitude: 11.111,
        longitude: -22.222,
        stratum: 5,
        primaryService,
        anonymizedAt,
        anonymizedRequestId: 'request-1',
        privacyMarks: ['DATOS_BLOQUEADOS'],
      },
      UserRole.ADMIN,
      true,
    );

    expect(projected).toMatchObject({
      privacyRestricted: false,
      anonymizedAt: anonymizedAt.toISOString(),
      anonymizedRequestId: 'request-1',
      firstName: null,
      lastName: null,
      businessName: null,
      commercialName: null,
      stratum: null,
      documentNumber: null,
      nit: null,
      nitVerificationDigit: null,
      email: null,
      phone: null,
      altContactPhone: null,
      whatsapp: null,
      address: null,
      neighborhood: null,
      city: null,
      department: null,
      latitude: null,
      longitude: null,
      contactPending: false,
      primaryService: {
        ...primaryService,
        city: null,
        alias: null,
      },
    });
    expect(JSON.stringify(projected)).not.toContain('SENTINEL');
  });

  it('conserva estado y plan del servicio, pero redacta ciudad y alias si está restringido o anonimizado', () => {
    const primaryService: NonNullable<SubscriberListItem['primaryService']> = {
      contractId: '00000000-0000-4000-8000-000000000101',
      planName: 'Plan sintético',
      status: 'ACTIVE',
      city: 'Ciudad sintética',
      alias: 'Alias sintético',
    };
    const restricted = project(
      {
        ...subscriber,
        primaryService,
        otherLiveServicesCount: 2,
        anonymizedAt: null,
        privacyMarks: ['DATOS_BLOQUEADOS'],
      },
      UserRole.ADMIN,
    );
    const anonymized = project(
      {
        ...subscriber,
        primaryService,
        otherLiveServicesCount: 2,
        anonymizedAt: new Date('2026-10-14T00:00:00.000Z'),
      },
      UserRole.ADMIN,
      true,
    );

    for (const projected of [restricted, anonymized]) {
      expect(projected.primaryService).toEqual({
        ...primaryService,
        city: null,
        alias: null,
      });
      expect(projected.otherLiveServicesCount).toBe(2);
    }
  });

  it.each([
    UserRole.TECHNICIAN,
    UserRole.AUDITOR,
    UserRole.HR,
    UserRole.CONTRACTOR,
    'UNKNOWN_ROLE',
  ])(
    'SR-09: sin crm.subscribers.list (%s) la proyección es la mínima, sin identidad ni grupos',
    (role) => {
      const projected = project(subscriber, role);

      expect(projected).toHaveProperty('firstName', null);
      expect(projected).toHaveProperty('stratum', null);
      expect(projected.rutResponsibilities).toEqual([]);
      expect(projected).not.toHaveProperty('documentNumber');
      expect(projected).not.toHaveProperty('email');
      expect(projected).toMatchObject({ id: 'sub-1', status: SubscriberStatus.ACTIVE });
    },
  );

  it('declara contacto pendiente solo cuando faltan ambos canales cifrados', () => {
    const noContact = project(
      { ...subscriber, emailEncrypted: null, phoneEncrypted: null },
      UserRole.SALES,
    );
    const phoneOnly = project({ ...subscriber, emailEncrypted: null }, UserRole.SALES);

    expect(noContact.contactPending).toBe(true);
    expect(phoneOnly.contactPending).toBe(false);
  });

  // ADR-120 ola 1 (B3): la categoría no cuenta. Un perfil propio con claves sueltas proyecta
  // exactamente lo que sus claves dan, sea cual sea la categoría del usuario.
  describe('perfil propio: la proyección sigue las claves y no la categoría', () => {
    const projectWith = (keys: AccessPermissionKey[]): SubscriberListItem =>
      projectSubscriberForList(subscriber, { granted: new Set(keys), canSeeBlocked: false });
    const LIST = AccessPermissionKey.CRM_SUBSCRIBERS_LIST;

    it('con solo list no muestra contacto, dirección ni documento', () => {
      const projected = projectWith([LIST]);
      for (const field of ['phone', 'altContactPhone', 'whatsapp', 'email', 'address', 'city']) {
        expect(projected).not.toHaveProperty(field);
      }
      expect(projected).not.toHaveProperty('documentNumber');
    });

    it('contact.list da los teléfonos y no el correo; contact.email.list agrega el correo', () => {
      const phones = projectWith([LIST, AccessPermissionKey.CRM_SUBSCRIBERS_CONTACT_LIST]);
      expect(phones).toHaveProperty('phone');
      expect(phones).toHaveProperty('whatsapp');
      expect(phones).not.toHaveProperty('email');
      const withEmail = projectWith([LIST, AccessPermissionKey.CRM_SUBSCRIBERS_CONTACT_EMAIL_LIST]);
      expect(withEmail).toHaveProperty('email');
      expect(withEmail).not.toHaveProperty('phone');
    });

    it('address.list da la dirección sin coordenadas; document.list sin document.read lo enmascara', () => {
      const address = projectWith([LIST, AccessPermissionKey.CRM_SUBSCRIBERS_ADDRESS_LIST]);
      expect(address).toHaveProperty('address');
      expect(address).not.toHaveProperty('latitude');
      const masked = projectWith([LIST, AccessPermissionKey.CRM_SUBSCRIBERS_DOCUMENT_LIST]);
      expect(masked.documentNumber).toBe('••••5678');
      const full = projectWith([
        LIST,
        AccessPermissionKey.CRM_SUBSCRIBERS_DOCUMENT_LIST,
        AccessPermissionKey.CRM_SUBSCRIBERS_DOCUMENT_READ,
      ]);
      expect(full.documentNumber).toBe('12345678');
    });
  });

  describe('número de documento según crm.subscribers.document.read', () => {
    it.each([UserRole.ADMIN, UserRole.SUPPORT, UserRole.ACCOUNTANT])(
      'sin el permiso, %s recibe el documento enmascarado y el indicador en true',
      (role) => {
        const projected = project(subscriber, role, false, false);
        expect(projected.documentNumber).toBe('••••5678');
        expect(projected.documentNumberRestricted).toBe(true);
        expect(JSON.stringify(projected)).not.toContain('12345678');
      },
    );

    it('con el permiso recibe el documento completo y el indicador en false', () => {
      const projected = project(subscriber, UserRole.SUPPORT, false, true);
      expect(projected.documentNumber).toBe('12345678');
      expect(projected.documentNumberRestricted).toBe(false);
    });

    it('por defecto enmascara: quien no declara el permiso no ve el número', () => {
      expect(project(subscriber, UserRole.ADMIN).documentNumber).toBe('••••5678');
    });

    it('el rol sin el campo en el mapa sigue sin recibirlo, tenga o no el permiso', () => {
      const projected = project(subscriber, UserRole.SALES, false, true);
      expect(projected).not.toHaveProperty('documentNumber');
      expect(projected.documentNumberRestricted).toBe(false);
    });

    it('bloqueado sin acceso lo deja en null aunque tenga el permiso del documento', () => {
      const blocked = project(
        { ...subscriber, privacyMarks: ['DATOS_BLOQUEADOS'] } as Subscriber,
        UserRole.ADMIN,
        false,
        true,
      );
      expect(blocked.documentNumber).toBeNull();
      expect(blocked.documentNumberRestricted).toBe(false);
    });
  });
});

describe('projectSubscriberNit (S-13)', () => {
  // Persona natural con RUT: el NIT es la cédula.
  const natural = { personType: PersonType.NATURAL, nit: '12345678', nitVerificationDigit: '9' };

  it('sin el permiso enmascara el NIT y el dígito de persona natural', () => {
    expect(projectSubscriberNit(natural, false)).toEqual({
      nit: '••••5678',
      nitVerificationDigit: '•',
    });
  });

  it('con el permiso entrega el NIT y el dígito completos', () => {
    expect(projectSubscriberNit(natural, true)).toEqual({
      nit: '12345678',
      nitVerificationDigit: '9',
    });
  });

  it('el NIT de persona jurídica viaja completo aun sin el permiso', () => {
    expect(
      projectSubscriberNit(
        { personType: PersonType.JURIDICA, nit: '900111222', nitVerificationDigit: '3' },
        false,
      ),
    ).toEqual({ nit: '900111222', nitVerificationDigit: '3' });
  });

  it('el listado aplica la misma regla al NIT de persona natural', () => {
    const projected = project({ ...subscriber, ...natural } as Subscriber, UserRole.ACCOUNTANT);
    expect(projected).toMatchObject({ nit: '••••5678', nitVerificationDigit: '•' });
    expect(JSON.stringify(projected)).not.toContain('12345678');
  });
});

describe('maskDocumentNumber', () => {
  it.each([
    ['12345678', '••••5678'],
    ['1020304050', '••••••4050'],
    ['AB-12345', '••••2345'],
    ['12345', '•2345'],
    ['1234', '••••'],
    ['12', '••'],
  ])('enmascara %s como %s', (input, expected) => {
    expect(maskDocumentNumber(input)).toBe(expected);
  });

  it.each([null, undefined, ''])('deja %p sin cambios', (input) => {
    expect(maskDocumentNumber(input)).toBe(input);
  });
});
