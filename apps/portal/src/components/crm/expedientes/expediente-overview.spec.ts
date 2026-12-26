import type { CrmInstallationFieldWork } from '@/components/scheduling/visit-request-origin-orchestration';
import type { CompletenessMissingRequirement, ExpedienteStatus } from '@/lib/api-client';
import {
  getDefaultTransitionTarget,
  getNextStep,
  getPendingRows,
  getProposedStage,
  type NextStepInput,
  type PendingInput,
  type VisitState,
} from './expediente-overview';
import type { AuthorizationItem, Authorizations } from './useExpedienteAuthorizations';

const missing = (
  sectionKey: string,
  sectionLabel: string,
  fieldKey: string,
  fieldLabel: string,
): CompletenessMissingRequirement => ({ sectionKey, sectionLabel, fieldKey, fieldLabel });

const PHONE = missing('contact', 'Contacto', 'phonePrimary', 'Teléfono primario');
const COPY = missing('documentSupport', 'Soportes documentales', 'idCopy', 'Copia del documento');

const authorization = (
  purpose: AuthorizationItem['purpose'],
  label: string,
  status: AuthorizationItem['status'],
): AuthorizationItem => ({ purpose, label, status, statusLabel: status });

const authorizations = (
  items: AuthorizationItem[] = [],
  state: Authorizations['state'] = 'ready',
): Authorizations => ({
  state,
  items,
  consents: [],
  subscriberAuthorizations: [],
  reload: jest.fn(),
});

const NOT_READY = {
  status: 'NOT_READY' as const,
  canTransition: false,
  title: 'No listo para instalación',
  message: 'Completa viabilidad técnica.',
};
const READY = {
  status: 'READY_COMPLETE' as const,
  canTransition: true,
  title: 'Listo para instalación',
  message: 'Puede avanzar.',
};

const PROSPECT = {
  id: 'sub-1',
  status: 'PROSPECT' as const,
  fullName: 'Persona de prueba',
  activationRequirements: { fiscalMissing: ['VAT_RESPONSIBILITY' as const], contactMissing: true },
};
const CLEAR_PROSPECT = {
  ...PROSPECT,
  activationRequirements: { fiscalMissing: [], contactMissing: false },
};
const ACTIVE = { id: 'sub-1', status: 'ACTIVE' as const, fullName: 'Persona de prueba' };

const fieldWork = (
  overrides: Partial<CrmInstallationFieldWork> = {},
): CrmInstallationFieldWork => ({
  kind: 'none',
  visitRequestId: null,
  scheduleEventId: null,
  activeEventStatus: null,
  scheduledStartAt: null,
  assignedUserId: null,
  href: null,
  ...overrides,
});
const visit = (
  overrides: Partial<CrmInstallationFieldWork> = {},
  technician: string | null = null,
): VisitState => ({ state: 'ready', fieldWork: fieldWork(overrides), technician });

const pending = (overrides: Partial<PendingInput> = {}): PendingInput => ({
  status: 'NUEVO_POTENCIAL',
  anonymized: false,
  suggestedStatus: null,
  blockingRequirements: [],
  missingRequirements: [],
  informationalRequirements: [],
  readiness: null,
  authorizations: authorizations(),
  dataConsentRevoked: false,
  subscriber: null,
  canOpenSubscriber: true,
  canReadSupports: true,
  ...overrides,
});

const step = (overrides: Partial<NextStepInput> = {}) => {
  const input: NextStepInput = {
    ...pending(),
    pendingRows: [],
    visit: visit(),
    canCoordinate: true,
    canTransition: true,
    canManage: true,
    canManageConsents: true,
    canOpenPendingVisits: true,
    ...overrides,
  };
  return getNextStep(input);
};

const ONE_ROW = getPendingRows(pending({ missingRequirements: [PHONE] }));
const COMPLETE = { kind: 'complete-data', label: 'Completar datos' };

describe('«Siguiente paso» antes de «Listo para instalación»', () => {
  const toReady = { status: 'EN_COTIZACION', suggestedStatus: 'LISTO_PARA_INSTALACION' } as const;
  const noTreatment = authorizations([
    authorization('DATA_TREATMENT', 'Tratamiento de datos', 'missing'),
  ]);

  it('sin cumplir: el título de la preparación y «Completar datos»', () => {
    expect(step({ ...toReady, readiness: NOT_READY })).toEqual({
      lines: [NOT_READY.title],
      primary: COMPLETE,
    });
  });

  it.each([
    [true, 'Registrar autorización'],
    [false, 'Ver autorizaciones'],
  ])('sin autorización de tratamiento (gestiona=%s): «%s»', (canManageConsents, label) => {
    expect(
      step({ ...toReady, readiness: READY, authorizations: noTreatment, canManageConsents }),
    ).toEqual({
      lines: [
        'Registra la autorización de tratamiento de datos para pasar a Listo para instalación.',
      ],
      primary: { kind: 'authorizations', label },
    });
  });

  it('con propuesta «Listo»: cumple, el título de la preparación y «Pasar a»', () => {
    expect(step({ ...toReady, readiness: READY })).toEqual({
      lines: ['Ya cumple para pasar a Listo para instalación.', READY.title],
      primary: {
        kind: 'transition',
        label: 'Pasar a Listo para instalación',
        target: 'LISTO_PARA_INSTALACION',
      },
    });
  });

  it('con otra propuesta no añade el título de la preparación', () => {
    expect(
      step({ status: 'NUEVO_POTENCIAL', suggestedStatus: 'PRECALIFICADO', readiness: READY })
        ?.lines,
    ).toEqual(['Ya cumple para pasar a Precalificado.']);
  });

  it.each([
    ['NUEVO_POTENCIAL', 'Completa la identificación, el contacto y la dirección del cliente.'],
    ['PRECALIFICADO', 'Completa la dirección para validar la cobertura.'],
    ['VALIDANDO_COBERTURA', 'Revisa la viabilidad técnica y elige el plan de interés.'],
    ['EN_COTIZACION', 'Completa los datos pendientes para pasar a instalación.'],
  ] as const)('sin propuesta en %s: «%s»', (status, line) => {
    expect(step({ status, pendingRows: ONE_ROW })).toEqual({ lines: [line], primary: COMPLETE });
  });

  it('sin propuesta ni pendientes no ofrece acción', () => {
    expect(step()).toEqual({ lines: ['Cambia la etapa cuando corresponda.'] });
  });

  it('sin crm.expedientes.manage la acción se llama «Ver datos»', () => {
    expect(step({ pendingRows: ONE_ROW, canManage: false })?.primary).toEqual({
      kind: 'complete-data',
      label: 'Ver datos',
    });
  });

  it('sin permiso de transición no ofrece avanzar y lo explica', () => {
    const result = step({ ...toReady, readiness: READY, canTransition: false });
    expect(result?.primary).toBeUndefined();
    expect(result?.lines.at(-1)).toBe('Tu perfil no permite cambiar la etapa de la oportunidad.');
  });

  it.each(['INSTALACION_AGENDADA', 'CLIENTE_ACTIVO', 'DESCARTADO', 'NUEVO_POTENCIAL'] as const)(
    'ignora la sugerencia %s en «Nuevo»',
    (suggested) => {
      expect(getProposedStage('NUEVO_POTENCIAL', suggested)).toBeNull();
    },
  );
});

describe('«Siguiente paso» desde «Listo para instalación»', () => {
  const ready = { status: 'LISTO_PARA_INSTALACION', readiness: READY } as const;
  const scheduled = { status: 'INSTALACION_AGENDADA' } as const;
  const AGENDA = '/dashboard/scheduling/agenda';
  const withDate = {
    scheduledStartAt: '2026-08-10T14:30:00.000Z',
    timeZone: 'America/Bogota',
    href: '/agenda/visita-1',
  };
  const another = { kind: 'another-visit', label: 'Coordinar otra visita' };

  it('se puede coordinar: «Agendar ahora» y «Enviar a pendientes»', () => {
    expect(step(ready)).toEqual({
      lines: ['Coordina la visita de instalación.', READY.title],
      primary: { kind: 'schedule-now', label: 'Agendar ahora' },
      secondary: { kind: 'send-to-pending', label: 'Enviar a pendientes' },
    });
  });

  it('no se puede coordinar: pide completar datos', () => {
    expect(step({ ...ready, canCoordinate: false })).toEqual({
      lines: ['Completa los datos antes de coordinar la visita.'],
      primary: COMPLETE,
    });
  });

  it('solicitud sin fecha en «Listo»', () => {
    expect(step({ ...ready, visit: visit({ kind: 'pending_inbox', href: '/p/1' }) })).toEqual({
      lines: ['La solicitud de instalación está en pendientes.'],
      primary: { kind: 'link', label: 'Abrir en pendientes', href: '/p/1' },
      secondary: another,
    });
  });

  it('solicitud sin fecha en «Agendada» no ofrece otra visita', () => {
    expect(step({ ...scheduled, visit: visit({ kind: 'pending_inbox', href: '/p/1' }) })).toEqual({
      lines: ['La visita aún no tiene fecha. La solicitud está en pendientes.'],
      primary: { kind: 'link', label: 'Abrir en pendientes', href: '/p/1' },
    });
  });

  it('sin acceso a pendientes de visita queda solo el texto', () => {
    expect(
      step({
        ...scheduled,
        visit: visit({ kind: 'pending_inbox', href: '/p/1' }),
        canOpenPendingVisits: false,
      })?.primary,
    ).toBeUndefined();
  });

  it.each(['LISTO_PARA_INSTALACION', 'INSTALACION_AGENDADA'] as const)(
    'visita con fecha en %s: fecha en la zona de la empresa, técnico y «Ver visita»',
    (status) => {
      expect(
        step({
          status,
          visit: visit({ kind: 'scheduled', ...withDate }, 'Técnico de prueba'),
        }),
      ).toEqual({
        lines: [
          'Visita agendada para el 10 de agosto de 2026 a las 9:30 a. m.',
          'Técnico: Técnico de prueba',
        ],
        primary: { kind: 'link', label: 'Ver visita', href: '/agenda/visita-1' },
        secondary: another,
      });
    },
  );

  it('sin nombre de técnico no lo menciona', () => {
    expect(
      step({ ...scheduled, visit: visit({ kind: 'scheduled', ...withDate }) })?.lines,
    ).toHaveLength(1);
  });

  it('visita en progreso no ofrece otra', () => {
    const result = step({ ...scheduled, visit: visit({ kind: 'in_progress', ...withDate }) });
    expect(result?.lines[0]).toBe(
      'Visita en progreso, programada para el 10 de agosto de 2026 a las 9:30 a. m.',
    );
    expect(result?.secondary).toBeUndefined();
  });

  it.each([
    ['sin fecha', { scheduledStartAt: null, timeZone: 'America/Bogota' }],
    ['sin zona de la empresa', { scheduledStartAt: withDate.scheduledStartAt }],
  ])('visita %s: no muestra una hora y lleva a la agenda', (_label, data) => {
    expect(step({ ...scheduled, visit: visit({ kind: 'scheduled', ...data }) })).toEqual({
      lines: ['Hay una visita de instalación registrada, sin fecha para mostrar.'],
      primary: { kind: 'link', label: 'Ver visita', href: AGENDA },
    });
  });

  it('«Agendada» sin visita vigente lleva a Programación', () => {
    expect(step(scheduled)).toEqual({
      lines: ['No encontramos una visita de instalación vigente. Revísala en Programación.'],
      primary: { kind: 'link', label: 'Ir a Programación', href: AGENDA },
    });
  });

  it('sin agenda: «Listo» ofrece coordinar y «Agendada» solo informa', () => {
    expect(step({ ...ready, visit: { state: 'forbidden' } })?.primary).toEqual({
      kind: 'schedule-now',
      label: 'Agendar ahora',
    });
    expect(step({ ...scheduled, visit: { state: 'forbidden' } })).toEqual({
      lines: ['La instalación está agendada. Tu perfil no permite ver la agenda.'],
    });
  });

  it.each([ready, scheduled])(
    'si falla la consulta ofrece reintentar, no coordinar ($status)',
    (stage) => {
      expect(step({ ...stage, visit: { state: 'error' } })).toEqual({
        lines: ['No pudimos consultar la visita.'],
        primary: { kind: 'retry-visit', label: 'Reintentar' },
      });
    },
  );

  it('mientras consulta no ofrece acciones', () => {
    expect(step({ ...ready, visit: { state: 'loading' }, subscriber: PROSPECT })).toEqual({
      lines: ['Consultando la visita de instalación…'],
      loading: true,
    });
  });

  it.each([
    [
      CLEAR_PROSPECT,
      'No le falta ningún dato al suscriptor. Se activa solo cuando termina la instalación.',
    ],
    [
      PROSPECT,
      'El suscriptor se activa solo cuando termina la instalación. Completa lo marcado en Pendientes.',
    ],
  ])('con suscriptor en prospecto añade su línea', (subscriber, line) => {
    expect(step({ ...ready, subscriber })?.lines.at(-1)).toBe(line);
  });
});

describe('«Siguiente paso» con un prospecto sin activationRequirements', () => {
  const { activationRequirements: _omitted, ...subscriber } = PROSPECT;

  it.each(['LISTO_PARA_INSTALACION', 'INSTALACION_AGENDADA'] as const)(
    'en %s no afirma que no le falte ningún dato',
    (status) => {
      const lines = step({ status, subscriber })?.lines.join(' ') ?? '';
      expect(lines).not.toContain('No le falta ningún dato al suscriptor');
      expect(lines).toContain('Completa lo marcado en Pendientes.');
    },
  );
});

describe('«Siguiente paso» en las etapas cerradas', () => {
  it('«Cliente activo» con prospecto no tiene tarjeta', () => {
    expect(step({ status: 'CLIENTE_ACTIVO', subscriber: PROSPECT })).toBeNull();
  });

  it('«Cliente activo» con suscriptor lleva a su ficha solo con acceso', () => {
    expect(step({ status: 'CLIENTE_ACTIVO', subscriber: ACTIVE })).toEqual({
      lines: ['La operación posterior se gestiona desde Suscriptores.'],
      primary: {
        kind: 'link',
        label: 'Ir al suscriptor',
        href: '/dashboard/crm/subscribers/sub-1',
      },
    });
    expect(
      step({ status: 'CLIENTE_ACTIVO', subscriber: ACTIVE, canOpenSubscriber: false })?.primary,
    ).toBeUndefined();
  });

  it('«Cliente activo» sin suscriptor informado', () => {
    expect(step({ status: 'CLIENTE_ACTIVO' })).toEqual({
      lines: ['La oportunidad quedó como cliente activo.'],
    });
  });

  it('«Descartado» ofrece reactivar solo con permiso de transición', () => {
    expect(step({ status: 'DESCARTADO' })).toEqual({
      lines: ['La oportunidad está descartada. Reactívala para retomar el trabajo.'],
      primary: { kind: 'reactivate', label: 'Reactivar oportunidad' },
    });
    expect(step({ status: 'DESCARTADO', canTransition: false })?.primary).toBeUndefined();
  });

  it('anonimizada no ofrece acciones', () => {
    expect(step({ anonymized: true })?.primary).toBeUndefined();
  });
});

describe('«Pendientes»', () => {
  const texts = (input: Partial<PendingInput>) =>
    getPendingRows(pending(input)).map((row) => `${row.level}|${row.text}`);

  it('agrupa por sección, no repite un dato y omite lo que resuelve la visita', () => {
    const second = missing('contact', 'Contacto', 'emailPrimary', 'Correo principal');
    expect(
      texts({
        missingRequirements: [
          PHONE,
          second,
          missing('operational', 'Operación', 'ticketId', 'Ticket'),
        ],
        blockingRequirements: [PHONE],
      }),
    ).toEqual([
      'blocks|Contacto: falta teléfono primario',
      'complete|Contacto: falta correo principal',
    ]);
  });

  it('con propuesta, lo no bloqueante es recomendado; los soportes siempre', () => {
    expect(
      texts({
        status: 'EN_COTIZACION',
        suggestedStatus: 'LISTO_PARA_INSTALACION',
        readiness: READY,
        missingRequirements: [PHONE, COPY],
      }),
    ).toEqual([
      'recommended|Contacto: falta teléfono primario',
      'recommended|Soportes documentales: falta copia del documento',
    ]);
  });

  it.each([
    ['con propuesta «Listo»', 'EN_COTIZACION', 'LISTO_PARA_INSTALACION'],
    ['en «Listo»', 'LISTO_PARA_INSTALACION', null],
  ] as const)('sin poder avanzar %s todo bloquea salvo soportes', (_label, status, suggested) => {
    expect(
      texts({
        status,
        suggestedStatus: suggested,
        readiness: NOT_READY,
        missingRequirements: [PHONE, COPY],
      }).map((row) => row.split('|')[0]),
    ).toEqual(['blocks', 'recommended']);
  });

  it('ordena dentro del rótulo como las secciones y conserva las siglas', () => {
    expect(
      texts({
        missingRequirements: [
          missing('technicalFeasibility', 'Viabilidad técnica', 'coverage', 'Resultado'),
          missing('identification', 'Identificación', 'nit', 'NIT'),
          missing('address', 'Dirección', 'address', 'Dirección principal'),
        ],
      }),
    ).toEqual([
      'complete|Identificación: falta NIT',
      'complete|Dirección: falta dirección principal',
      'complete|Viabilidad técnica: falta resultado',
    ]);
  });

  it.each([
    ['identification', 'identification'],
    ['address', 'location'],
    ['contact', 'contact'],
    ['technicalFeasibility', 'technical_feasibility'],
    ['customerInterest', 'commercial_interest'],
    ['legalCompliance', 'authorizations'],
    ['documentSupport', 'document_support'],
  ])('%s abre la sección %s', (key, section) => {
    const [row] = getPendingRows(pending({ missingRequirements: [missing(key, 'S', 'f', 'F')] }));
    expect(row?.target).toEqual({ kind: 'section', section, name: 'S' });
  });

  it('no repite la autorización de tratamiento que ya tiene su fila', () => {
    const rows = getPendingRows(
      pending({
        missingRequirements: [
          missing('legalCompliance', 'Autorizaciones', 'dataTreatment', 'Autorización de datos'),
        ],
        authorizations: authorizations([
          authorization('DATA_TREATMENT', 'Tratamiento de datos', 'missing'),
        ]),
      }),
    );
    expect(rows.map((row) => row.key)).toEqual(['authorization:DATA_TREATMENT']);
  });

  it('cada fila de datos conserva las claves que agrupa', () => {
    const [row] = getPendingRows(pending({ missingRequirements: [PHONE] }));
    expect(row?.fields).toEqual(['phonePrimary']);
  });

  it('sin permiso de soportes la fila queda sin destino', () => {
    const [row] = getPendingRows(pending({ missingRequirements: [COPY], canReadSupports: false }));
    expect(row?.target).toEqual({ kind: 'none' });
  });

  const items = (status: AuthorizationItem['status']) =>
    authorizations([
      authorization('DATA_TREATMENT', 'Tratamiento de datos', status),
      authorization('CONTRACTUAL', 'Tratamiento contractual', status),
      authorization('COMMERCIAL_CONTACT', 'Contacto comercial', status),
    ]);

  it.each([
    ['NUEVO_POTENCIAL', 'blocks'],
    ['LISTO_PARA_INSTALACION', 'activation'],
  ] as const)('en %s la autorización de tratamiento ausente es %s', (status, level) => {
    expect(texts({ status, authorizations: items('missing') })).toEqual(
      expect.arrayContaining([
        `${level}|Autorizaciones: falta tratamiento de datos`,
        'complete|Autorizaciones: falta tratamiento contractual',
        'recommended|Autorizaciones: falta contacto comercial',
      ]),
    );
  });

  it('revocada lo dice y lleva al panel; vigente no genera fila', () => {
    const [row] = getPendingRows(pending({ authorizations: items('revoked') }));
    expect(row).toMatchObject({
      text: 'Autorizaciones: se revocó tratamiento de datos',
      target: { kind: 'authorizations', name: 'tratamiento de datos' },
    });
    expect(texts({ authorizations: items('valid') })).toEqual([]);
  });

  it('sin poder consultarlas no inventa filas de autorización', () => {
    expect(texts({ authorizations: authorizations([], 'restricted') })).toEqual([]);
  });

  it('datos del suscriptor: cada uno con su pestaña en «Listo»', () => {
    const rows = getPendingRows(
      pending({ status: 'LISTO_PARA_INSTALACION', subscriber: PROSPECT }),
    );
    expect(rows.map((row) => [row.level, row.text, row.target])).toEqual([
      [
        'activation',
        'Responsabilidad de IVA — ficha del suscriptor, pestaña Tributario',
        { kind: 'subscriber', href: '/dashboard/crm/subscribers/sub-1?tab=tributario' },
      ],
      [
        'activation',
        'Teléfono o correo de contacto — ficha del suscriptor, pestaña Datos',
        { kind: 'subscriber', href: '/dashboard/crm/subscribers/sub-1?tab=datos' },
      ],
    ]);
  });

  it('sin acceso a Suscriptores las filas quedan sin enlace', () => {
    const rows = getPendingRows(
      pending({
        status: 'LISTO_PARA_INSTALACION',
        subscriber: PROSPECT,
        canOpenSubscriber: false,
      }),
    );
    expect(rows.map((row) => row.target.kind)).toEqual(['none', 'none']);
  });

  it('prospecto sin detalle pide revisarlo', () => {
    const { activationRequirements: _omitted, ...subscriber } = PROSPECT;
    expect(texts({ status: 'LISTO_PARA_INSTALACION', subscriber })).toEqual([
      'complete|Suscriptor: revisa en su ficha si falta algo',
    ]);
  });

  it('en «Cliente activo» el suscriptor vive en el aviso, no aquí', () => {
    expect(texts({ status: 'CLIENTE_ACTIVO', subscriber: PROSPECT })).toEqual([]);
  });

  it.each([{ status: 'DESCARTADO' as ExpedienteStatus }, { anonymized: true }])(
    'sin filas con %j',
    (input) => {
      expect(texts({ ...input, missingRequirements: [PHONE] })).toEqual([]);
    },
  );
});

describe('preselección del diálogo', () => {
  it.each([
    ['NUEVO_POTENCIAL', 'PRECALIFICADO'],
    ['EN_COTIZACION', 'LISTO_PARA_INSTALACION'],
    ['LISTO_PARA_INSTALACION', 'INSTALACION_AGENDADA'],
    ['INSTALACION_AGENDADA', ''],
    ['CLIENTE_ACTIVO', ''],
    ['DESCARTADO', ''],
  ] as const)('desde %s preselecciona «%s»', (status, target) => {
    expect(getDefaultTransitionTarget(status)).toBe(target);
  });
});
