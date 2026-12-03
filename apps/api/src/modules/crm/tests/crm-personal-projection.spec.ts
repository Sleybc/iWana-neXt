import { getMetadataArgsStorage } from 'typeorm';
import { AccessPermissionKey } from '@iwana/shared';
import { Contract } from './../contracts/entities/contract.entity';
import { Quote } from './../quotes/entities/quote.entity';
import { ConsentRecord } from '../expedientes/entities/consent-record-v2.entity';
import { ContactAttempt } from '../expedientes/entities/contact-attempt.entity';
import { CoverageCheck } from '../expedientes/entities/coverage-check.entity';
import { ExpedienteRecord } from '../expedientes/entities/expediente-record.entity';
import { StatusChange } from '../expedientes/entities/status-change.entity';
import {
  CONSENT_FIELD_GROUPS,
  CONTACT_ATTEMPT_FIELD_GROUPS,
  COVERAGE_CHECK_FIELD_GROUPS,
  CRM_FIELD_GROUP_MAPS,
  CRM_FIELD_GROUPS,
  EXPEDIENTE_FIELD_GROUPS,
  STATUS_CHANGE_FIELD_GROUPS,
  crmGroupAllowed,
  crmProjectionAccess,
  projectCrmPersonalData,
  stripDeniedWriteFields,
  type CrmFieldGroup,
  type CrmSurfaceMode,
} from '../crm-personal-projection';

const K = AccessPermissionKey;

const columnsOf = (target: Function): string[] => [
  ...getMetadataArgsStorage()
    .columns.filter((column) => column.target === target)
    .map((column) => column.propertyName),
  ...getMetadataArgsStorage()
    .relations.filter((relation) => relation.target === target)
    .map((relation) => relation.propertyName),
];

const project = (
  value: unknown,
  permissions: readonly AccessPermissionKey[] | undefined,
  mode: CrmSurfaceMode,
  platform = false,
) =>
  projectCrmPersonalData(value, crmGroupAllowed(crmProjectionAccess(permissions, platform), mode));

describe('Proyección de datos personales de CRM (ADR-120 ola 5, D-3)', () => {
  describe('cierre de SR-08: todo campo tiene grupo', () => {
    const cases: Array<[string, Function, Readonly<Record<string, CrmFieldGroup>>]> = [
      ['ExpedienteRecord', ExpedienteRecord, EXPEDIENTE_FIELD_GROUPS],
      ['ContactAttempt', ContactAttempt, CONTACT_ATTEMPT_FIELD_GROUPS],
      ['ConsentRecord', ConsentRecord, CONSENT_FIELD_GROUPS],
      ['CoverageCheck', CoverageCheck, COVERAGE_CHECK_FIELD_GROUPS],
      ['StatusChange', StatusChange, STATUS_CHANGE_FIELD_GROUPS],
    ];
    it.each(cases)('cada columna y relación de %s está clasificada', (_name, entity, groups) => {
      const missing = columnsOf(entity).filter((property) => !(property in groups));
      expect(missing).toEqual([]);
    });

    it('cada columna de Contract está clasificada (ficha del suscriptor o campos extra)', () => {
      const missing = columnsOf(Contract).filter((property) => !CRM_FIELD_GROUPS.has(property));
      expect(missing).toEqual([]);
    });

    it('un nombre repetido en varias tablas lleva siempre el mismo grupo', () => {
      const seen = new Map<string, CrmFieldGroup>();
      const conflicts: string[] = [];
      for (const map of CRM_FIELD_GROUP_MAPS) {
        for (const [name, group] of Object.entries(map)) {
          const previous = seen.get(name);
          if (previous && previous !== group) conflicts.push(`${name}: ${previous} / ${group}`);
          seen.set(name, group);
        }
      }
      expect(conflicts).toEqual([]);
    });

    it('las cotizaciones no incrustan datos del suscriptor', () => {
      const personal = new Set(
        [...CRM_FIELD_GROUPS].filter(([, group]) => group !== 'NONE').map(([name]) => name),
      );
      expect(columnsOf(Quote).filter((property) => personal.has(property))).toEqual([]);
    });
  });

  describe('proyección en profundidad', () => {
    const body = {
      data: [
        {
          id: 'e1',
          fullName: 'Nombre ficticio',
          phonePrimary: '0000000',
          emailPrimary: 'a@example.invalid',
          address: 'Calle 0',
          documentNumber: '0000',
          birthDate: '2000-01-01',
          nested: { contactAttempts: [{ notes: 'nota', id: 'c1' }], deep: { address: 'Calle 1' } },
        },
      ],
      meta: { total: 1 },
    };

    it('sin ningún permiso solo queda lo que no es del titular, a cualquier profundidad (SR-09)', () => {
      const out = project(body, [], 'record') as typeof body;
      const row = out.data[0] as Record<string, unknown>;
      expect(row['id']).toBe('e1');
      for (const field of [
        'fullName',
        'phonePrimary',
        'emailPrimary',
        'address',
        'documentNumber',
        'birthDate',
      ]) {
        expect(row[field]).toBeNull();
      }
      const nested = row['nested'] as {
        contactAttempts: Array<Record<string, unknown>>;
        deep: Record<string, unknown>;
      };
      expect(nested.contactAttempts[0]).toEqual({ notes: null, id: 'c1' });
      expect(nested.deep['address']).toBeNull();
      expect(out.meta.total).toBe(1);
    });

    it('con un permiso de lectura de ficha solo salen los grupos que concede', () => {
      const out = project(body, [K.CRM_SUBSCRIBERS_ADDRESS_READ], 'record') as typeof body;
      const row = out.data[0] as Record<string, unknown>;
      expect(row['address']).toBe('Calle 0');
      expect(row['phonePrimary']).toBeNull();
      expect(row['fullName']).toBe('Nombre ficticio');
    });

    it('el listado usa las claves .list y no las .read', () => {
      const readOnly = project(body, [K.CRM_SUBSCRIBERS_ADDRESS_READ], 'list') as typeof body;
      expect((readOnly.data[0] as Record<string, unknown>)['address']).toBeNull();
      const listed = project(body, [K.CRM_SUBSCRIBERS_ADDRESS_LIST], 'list') as typeof body;
      expect((listed.data[0] as Record<string, unknown>)['address']).toBe('Calle 0');
    });

    it('el correo del listado sale con contact.email.list o con contact.list', () => {
      for (const key of [K.CRM_SUBSCRIBERS_CONTACT_EMAIL_LIST, K.CRM_SUBSCRIBERS_CONTACT_LIST]) {
        const out = project(body, [key], 'list') as typeof body;
        expect((out.data[0] as Record<string, unknown>)['emailPrimary']).toBe('a@example.invalid');
      }
    });

    it('las listas negadas quedan vacías y las escrituras (cuerpo de respuesta suelto) se proyectan igual', () => {
      const write = { data: { id: 'e1', phonePrimary: '0000000', items: [{ address: 'x' }] } };
      const out = project(write, [], 'record') as { data: Record<string, unknown> };
      expect(out.data['phonePrimary']).toBeNull();
      expect(out.data['id']).toBe('e1');
      expect((out.data['items'] as Array<Record<string, unknown>>)[0]?.['address']).toBeNull();
    });

    // SEC5-03: la cronología resumida copia `notes` en `reason` del intento de contacto.
    it('el motivo de una actividad de intento de contacto sale solo con personal.read', () => {
      const timeline = {
        data: {
          activities: [
            { type: 'CONTACT_ATTEMPT', reason: 'nota libre' },
            { type: 'STATUS_CHANGED', reason: 'motivo de sistema' },
          ],
        },
      };
      const denied = project(timeline, [K.CRM_EXPEDIENTES_READ], 'record') as typeof timeline;
      expect(denied.data.activities.map((item) => item.reason)).toEqual([
        null,
        'motivo de sistema',
      ]);
      const allowed = project(
        timeline,
        [K.CRM_SUBSCRIBERS_PERSONAL_READ],
        'record',
      ) as typeof timeline;
      expect(allowed.data.activities[0]?.reason).toBe('nota libre');
    });

    // SEC5-02: la IP de la autorización, también en la ficha que carga `consents`.
    it('la IP de los consentimientos de la ficha sale solo con consents.revoke o de la plataforma', () => {
      const ficha = { data: { id: 'e1', consents: [{ id: 'c1', ipAddress: '203.0.113.9' }] } };
      const read = [K.CRM_EXPEDIENTES_READ, K.CRM_SUBSCRIBERS_PERSONAL_READ];
      const ip = (value: unknown) => (value as typeof ficha).data.consents[0]?.ipAddress;
      expect(ip(project(ficha, read, 'record'))).toBeNull();
      expect(ip(project(ficha, [...read, K.CRM_EXPEDIENTES_CONSENTS_REVOKE], 'record'))).toBe(
        '203.0.113.9',
      );
      expect(ip(project(ficha, undefined, 'record', true))).toBe('203.0.113.9');
    });

    it('las escrituras ignoran los campos de un grupo que no se puede leer (SEC5-04)', () => {
      const access = crmGroupAllowed(
        crmProjectionAccess([K.CRM_EXPEDIENTES_MANAGE], false),
        'record',
      );
      const body = {
        data: { firstName: 'a', altContactName: null, latitude: null, documentNumber: '1' },
      };
      stripDeniedWriteFields(body, access);
      expect(body).toEqual({ data: { firstName: 'a', documentNumber: '1' } });
    });

    it('la plataforma conserva todos los grupos', () => {
      const out = project(body, undefined, 'record', true) as typeof body;
      expect((out.data[0] as Record<string, unknown>)['phonePrimary']).toBe('0000000');
    });

    it('el reloj interno del contrato nunca sale: se serializa con toJSON antes de proyectar', () => {
      const contract = Object.assign(new Contract(), {
        id: 'k1',
        alias: 'a',
        terminatedAt: new Date(0),
        fiscalDocumentHmac: 'h',
      });
      const out = project({ data: contract }, [K.CRM_CONTRACTS_READ], 'record') as {
        data: Record<string, unknown>;
      };
      expect(out.data['id']).toBe('k1');
      expect(out.data).not.toHaveProperty('terminatedAt');
      expect(out.data['fiscalDocumentHmac']).toBe('h');
    });
  });
});
