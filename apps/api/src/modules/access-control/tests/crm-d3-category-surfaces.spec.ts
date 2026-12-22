// otplib@13 trae ESM (@scure/base) que el runner CJS de Jest no carga; se importa vía AppModule.
jest.mock('otplib', () => ({
  TOTP: jest.fn(),
  NobleCryptoPlugin: jest.fn(),
  ScureBase32Plugin: jest.fn(),
}));

import { buildAccessSnapshot } from './access-snapshot';
import { CRM_FIELD_GROUPS } from '../../crm/crm-personal-projection';

/**
 * ADR-120 ola 5, D-3 (SR5-08, diferencia admitida 6): una prueba por categoría y superficie.
 * La proyección sale de las plantillas reales: NOC, SALES y AUDITOR pierden los campos del
 * titular que su plantilla no cubre y ADMIN, con todos los grupos, los conserva.
 */
describe('Superficies de CRM por categoría (ola 5, D-3)', () => {
  let surfaces: Awaited<ReturnType<typeof buildAccessSnapshot>>['crmSurfaces'];

  beforeAll(async () => {
    surfaces = (await buildAccessSnapshot([], [])).crmSurfaces;
  });

  const fields = (role: string, surface: string): string[] => {
    const value = (surfaces[role] as unknown as Record<string, string[] | null>)[surface];
    expect(value).not.toBeNull();
    return value as string[];
  };
  const has = (role: string, surface: string, field: string) =>
    fields(role, surface).includes(field);

  it('ADMIN conserva todos los grupos en el listado de expedientes y de contratos', () => {
    for (const field of [
      'data[].phonePrimary',
      'data[].emailPrimary',
      'data[].address',
      'data[].documentNumber',
      'data[].birthDate',
    ]) {
      expect(has('ADMIN', 'expedienteList', field)).toBe(true);
    }
    for (const field of ['data[].installationAddress', 'data[].fiscalDocument']) {
      expect(has('ADMIN', 'contractList', field)).toBe(true);
    }
    expect(surfaces['ADMIN']?.searchModes).toContain('contract:text:address');
    expect(has('ADMIN', 'portalSearchContract', 'municipality')).toBe(true);
    expect(has('ADMIN', 'portalSearchOpportunity', 'municipality')).toBe(true);
  });

  it('SUPPORT no cambia: conserva contacto, correo, dirección y datos personales en el listado', () => {
    for (const field of ['data[].phonePrimary', 'data[].emailPrimary', 'data[].address']) {
      expect(has('SUPPORT', 'expedienteList', field)).toBe(true);
    }
    expect(surfaces['SUPPORT']?.searchModes).toContain('contract:text:address');
  });

  it('NOC: el listado de expedientes pierde contacto, correo, dirección, documento y datos personales', () => {
    for (const field of [
      'data[].phonePrimary',
      'data[].primaryContactName',
      'data[].emailPrimary',
      'data[].address',
      'data[].municipality',
      'data[].latitude',
      'data[].birthDate',
      'data[].gender',
    ]) {
      expect(has('NOC', 'expedienteList', field)).toBe(false);
    }
    expect(
      fields('NOC', 'expedienteList').some((field) => /documentNumber(?!Restricted)/u.test(field)),
    ).toBe(false);
    expect(has('NOC', 'expedienteList', 'data[].fullName')).toBe(true);
  });

  it('NOC: la búsqueda de oportunidades no muestra el municipio', () => {
    expect(has('NOC', 'portalSearchOpportunity', 'municipality')).toBe(false);
  });

  it('SALES: el listado de expedientes pierde contacto, correo, dirección y documento, y conserva lo personal', () => {
    for (const field of [
      'data[].phonePrimary',
      'data[].emailPrimary',
      'data[].address',
      'data[].documentNumber',
      'data[].fiscalDocument',
    ]) {
      expect(has('SALES', 'expedienteList', field)).toBe(false);
    }
    expect(has('SALES', 'expedienteList', 'data[].birthDate')).toBe(true);
  });

  it('SALES: el listado de contratos pierde la dirección de instalación y el documento fiscal', () => {
    for (const field of [
      'data[].installationAddress',
      'data[].installationCity',
      'data[].fiscalAddress',
      'data[].fiscalDocument',
    ]) {
      expect(has('SALES', 'contractList', field)).toBe(false);
    }
  });

  it('SALES: la búsqueda no encuentra por dirección ni muestra municipios', () => {
    expect(surfaces['SALES']?.searchModes).not.toContain('contract:text:address');
    expect(surfaces['SALES']?.searchModes).toContain('contract:text:alias');
    expect(has('SALES', 'portalSearchContract', 'municipality')).toBe(false);
    expect(has('SALES', 'portalSearchOpportunity', 'municipality')).toBe(false);
  });

  it('AUDITOR: el listado de expedientes pierde contacto, correo, dirección y documento', () => {
    for (const field of [
      'data[].phonePrimary',
      'data[].emailPrimary',
      'data[].address',
      'data[].documentNumber~masked',
    ]) {
      expect(has('AUDITOR', 'expedienteList', field)).toBe(false);
    }
    expect(has('AUDITOR', 'expedienteList', 'data[].gender')).toBe(true);
  });

  it('AUDITOR: el listado de contratos pierde la dirección de instalación y el documento fiscal', () => {
    for (const field of ['data[].installationAddress', 'data[].fiscalDocument~masked']) {
      expect(has('AUDITOR', 'contractList', field)).toBe(false);
    }
  });

  it('AUDITOR: la búsqueda no encuentra por dirección ni muestra municipios', () => {
    expect(surfaces['AUDITOR']?.searchModes).not.toContain('contract:text:address');
    expect(has('AUDITOR', 'portalSearchContract', 'municipality')).toBe(false);
  });

  it('las fichas y subrecursos de SALES y AUDITOR no cambian (tienen las claves .read)', () => {
    for (const role of ['SALES', 'AUDITOR']) {
      expect(has(role, 'contractRecord', 'data.installationAddress')).toBe(true);
      expect(has(role, 'expedienteRecord', 'data.phonePrimary')).toBe(true);
      expect(has(role, 'expedienteRecord', 'data.address')).toBe(true);
    }
  });

  // SEC5-05: la regla S-13 enmascara el documento solo en el primer nivel de `data`; si una
  // respuesta lo llevara más abajo, hay que enmascararlo en profundidad antes de aceptar la superficie.
  it('el documento solo aparece en el primer nivel de data, en ficha, listados y subrecursos', () => {
    const documentField =
      /(^|\.|\])(documentNumber|fiscalDocument)(Encrypted|Hmac|Hash)?(~masked)?$/u;
    const firstLevel = /^data(\[\])?\.[A-Za-z]+(~masked)?$/u;
    const deeper: string[] = [];
    for (const [role, surface] of Object.entries(surfaces)) {
      for (const [name, value] of Object.entries(surface as unknown as Record<string, unknown>)) {
        if (!Array.isArray(value) || name === 'searchModes') continue;
        for (const field of value as string[]) {
          const last = field.replace(/~masked$/u, '');
          if (documentField.test(field) && !firstLevel.test(field) && !/^[A-Za-z]+$/u.test(last)) {
            deeper.push(`${role}.${name}: ${field}`);
          }
        }
      }
    }
    expect(deeper).toEqual([]);
  });

  // SEC5-03: un campo que una superficie devuelve y no tiene grupo pasa sin proyectar. Los de esta
  // lista se revisaron uno a uno (estructura, identificadores, estados y fechas sin dato del
  // titular); uno nuevo hace fallar la prueba hasta que se clasifique o se revise aquí.
  const REVIEWED_UNCLASSIFIED: readonly string[] = [
    // Fechas y marcas de actividad del expediente y de sus actores internos.
    'attributedAt',
    'lastActivityAt',
    'occurredAt',
    'name', // nombre del usuario interno (asesor, responsable), no del titular
    'role',
    'userId',
    // Estado de privacidad de la búsqueda del portal.
    'privacy',
    // Estructura, conteos y metadatos de soportes y de la búsqueda del portal (el proveedor aplica su propia regla).
    'key',
    'label',
    'note', // atajo: nota libre de la versión del soporte; la ruta ya exige supports.read
    'fileName', // atajo: nombre del archivo subido; subir a grupo si se detecta nombre del titular
    'overall',
    'requiredCount',
    'total',
    'type',
    'sectionLabel',
    'matchedBy',
    'matchedField',
    'planName',
    'title',
  ];

  // Cierre de oportunidad (ADR-027, enmienda 2026-12-21): revisados sin grupo y calificados por
  // ruta, para que un campo futuro con la misma hoja en otra superficie no pase por revisado.
  // Son la marca del permiso propio del usuario, nombres de campos fiscales faltantes, banderas
  // de estado, el fallo técnico de la etapa 2 y la fecha del retroceso por la visita (su motivo es
  // una plantilla fija y `reason` ya está revisado). `contactMissing` es «contacto pendiente», no el
  // contacto. Queda revisado sin grupo (no está en CRM_FIELD_GROUPS); su análogo `contactPending`
  // (mismo `hasRealContact`) es NONE en la proyección del suscriptor. No sigue a `hasLocation`
  // (ADDRESS), que es un dato del expediente.
  const REVIEWED_BY_PATH: readonly string[] = [
    'expedienteBootstrap.data.canCloseByException',
    'expedienteBootstrap.data.conversionFailure.attempts',
    'expedienteBootstrap.data.conversionFailure.causeInSubscriber',
    'expedienteBootstrap.data.conversionFailure.errorCode',
    'expedienteBootstrap.data.conversionFailure.eventName',
    'expedienteBootstrap.data.conversionFailure.lastFailedAt',
    'expedienteBootstrap.data.installationVisitNotice.occurredAt',
    'expedienteBootstrap.data.subscriberSummary.activationRequirements.contactMissing',
    'expedienteBootstrap.data.subscriberSummary.activationRequirements.fiscalMissing',
  ];

  it('ninguna superficie de CRM devuelve un campo sin clasificar ni revisado', () => {
    const unclassified = new Set<string>();
    const reviewedPaths = new Set<string>();
    for (const [name, value] of Object.entries(
      surfaces['ADMIN'] as unknown as Record<string, unknown>,
    )) {
      if (!Array.isArray(value) || name === 'searchModes') continue;
      for (const field of value as string[]) {
        const path = field.replace(/(~masked|=.*|\[\])$/u, '');
        const last = path.split(/[.\]]/u).pop() ?? field;
        if (CRM_FIELD_GROUPS.has(last)) continue;
        if (REVIEWED_BY_PATH.includes(`${name}.${path}`)) reviewedPaths.add(`${name}.${path}`);
        else unclassified.add(last);
      }
    }
    expect([...unclassified].sort()).toEqual([...REVIEWED_UNCLASSIFIED].sort());
    expect([...reviewedPaths].sort()).toEqual([...REVIEWED_BY_PATH].sort());
  });

  // SEC5-02 (aprobada, opción A): la ficha que carga `consents` aplica la regla de la IP del subrecurso.
  it('ADMIN, que revoca, ve la IP de los consentimientos en la ficha', () => {
    expect(has('ADMIN', 'expedienteRecord', 'data.consents[].ipAddress')).toBe(true);
  });

  it.each(['SUPPORT', 'SALES', 'AUDITOR'])(
    '%s no ve la IP de los consentimientos en la ficha y conserva el resto de la relación',
    (role) => {
      expect(has(role, 'expedienteRecord', 'data.consents[].ipAddress')).toBe(false);
      expect(has(role, 'expedienteRecord', 'data.consents[].consentType')).toBe(true);
    },
  );
});
