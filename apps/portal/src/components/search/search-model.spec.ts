import { UserRole, AccessPermissionKey } from '@iwana/shared';
import { EXECUTION_ORDERS_READ_PERMISSIONS } from '@/components/access-control/permission-groups';
import {
  buildFailedSnapshot,
  buildRateLimitedSnapshot,
  buildSnapshot,
  foldText,
  mergeGroupRetry,
  normalizeSearchText,
  remoteTypesFor,
  sanitizeSearchInput,
  splitTitleMatch,
  toGlobalSearchItem,
  type GlobalSearchNavLink,
} from './search-model';
import {
  contractItem,
  equipmentItem,
  executionOrderItem,
  failedGroup,
  fixtureId,
  invoiceItem,
  okGroup,
  opportunityItem,
  searchResult,
  subscriberItem,
  ticketItem,
  userItem,
} from './search-test-fixtures';
import { buildSearchView, rateLimitMessage } from './search-view';

jest.mock('@/components/auth/AuthProvider', () => ({ useAuth: jest.fn() }));
jest.mock('@/components/access-control/permissions-context', () => ({
  usePermissions: jest.fn(),
}));

const links: GlobalSearchNavLink[] = [
  { href: '/dashboard', label: 'Inicio', area: null },
  { href: '/dashboard/crm/expedientes', label: 'Oportunidades', area: 'Ventas y atención' },
  { href: '/dashboard/crm/subscribers', label: 'Suscriptores', area: 'Ventas y atención' },
  { href: '/dashboard/users', label: 'Usuarios', area: 'Administración' },
];

const keysOf = (snapshot: ReturnType<typeof buildSnapshot>) =>
  snapshot.groups.map((group) => group.key);

describe('search-model: filas del servidor', () => {
  it('Búsqueda CA-1: la fila del suscriptor trae estado, tipo de persona, municipio y documento enmascarado, nunca datos personales', () => {
    const snapshot = buildSnapshot(
      'ana',
      searchResult('ana', [
        okGroup('subscriber', [subscriberItem()]),
        okGroup('opportunity', [opportunityItem()]),
      ]),
      links,
    );

    const items = snapshot.groups.flatMap((group) => group.items);
    expect(items.map((item) => [item.title, item.detail, item.status])).toEqual([
      ['Ana Gómez', 'Persona natural · Bogotá · Doc. ···0001', 'Activo'],
      ['Carlos Pérez', expect.stringMatching(/^WhatsApp · Medellín · /), 'En cotización'],
    ]);
    expect(JSON.stringify(items)).not.toMatch(/10\.000\.001|3000000000|@example/);
  });

  it('Búsqueda CA-45: el documento sale siempre como «Doc. ···» con los últimos dígitos, sin revelar el largo', () => {
    const detailOf = (maskedDocument: string | null) =>
      toGlobalSearchItem(subscriberItem({ maskedDocument }))?.detail;

    expect(detailOf('•••0001')).toContain('Doc. ···0001');
    expect(detailOf('••••••••••1234')).toContain('Doc. ···1234');
    expect(detailOf(null)).toContain('Doc. no disponible');
    expect(detailOf('•••')).toContain('Doc. no disponible');
  });

  it('Búsqueda por identificador: sin municipio ni documento (llegan null) la fila omite ambas piezas en vez de sugerir que no existen', () => {
    const item = toGlobalSearchItem(
      subscriberItem({ municipality: null, maskedDocument: null, matchedBy: 'document' }),
    );

    expect(item?.title).toBe('Ana Gómez');
    expect(item?.detail).toBe('Persona natural');
    expect(item?.detail).not.toMatch(/Sin ubicación|no disponible/);
    expect(item?.route).toContain('/dashboard/crm/subscribers/');
  });

  it('Búsqueda por identificador (v3): el estado llega en null y la fila sale sin chip de estado', () => {
    const item = toGlobalSearchItem(
      subscriberItem({
        status: null,
        municipality: null,
        maskedDocument: null,
        matchedBy: 'document',
      }),
    );

    expect(item?.status).toBeNull();
  });

  it('Búsqueda CA-45: una fila de texto (matchedBy null) con municipio y documento en null conserva los respaldos', () => {
    // Titular sin servicio principal y documento corto: ambos nulos sin ser una fila por identificador.
    const item = toGlobalSearchItem(
      subscriberItem({ municipality: null, maskedDocument: null, matchedBy: null }),
    );

    expect(item?.detail).toBe('Persona natural · Sin ubicación · Doc. no disponible');
  });

  it('Búsqueda CA-45: un titular bloqueado o anonimizado sale sin municipio, ni siquiera el respaldo', () => {
    const blocked = toGlobalSearchItem(subscriberItem({ privacy: 'blocked', municipality: null }));
    const anonymized = toGlobalSearchItem(
      subscriberItem({ privacy: 'anonymized', title: null, municipality: null }),
    );

    expect(blocked?.detail).toBe('Persona natural · Doc. ···0001');
    expect(anonymized?.detail).toBe('Persona natural · Doc. ···0001');
    expect(anonymized?.title).toBe('Suscriptor anonimizado');
  });

  it('usa respaldos en español cuando faltan título, municipio o plan', () => {
    expect(toGlobalSearchItem(subscriberItem({ title: null }))?.title).toBe(
      'Suscriptor sin nombre',
    );
    expect(toGlobalSearchItem(subscriberItem({ municipality: null }))?.detail).toContain(
      'Sin ubicación',
    );
    expect(toGlobalSearchItem(opportunityItem({ title: null }))?.title).toBe(
      'Oportunidad sin nombre',
    );
    expect(toGlobalSearchItem(opportunityItem({ privacy: 'anonymized', title: null }))?.title).toBe(
      'Oportunidad anonimizada',
    );

    const contract = toGlobalSearchItem(contractItem({ title: null, planName: null }));
    expect(contract?.title).toBe('Contrato sin alias');
    expect(contract?.detail).toBe('Sin plan · Bogotá');
  });

  it('Búsqueda CA-14: estados, categorías, tipos de orden y canales salen con etiquetas en español', () => {
    const rows = [
      subscriberItem(),
      opportunityItem(),
      ticketItem(),
      contractItem(),
      executionOrderItem(),
      equipmentItem(),
      userItem(),
    ].map((item) => toGlobalSearchItem(item));

    expect(rows.map((row) => row?.status)).toEqual([
      'Activo',
      'En cotización',
      'En progreso',
      'Activo',
      'Asignada',
      'Disponible',
      'Activo',
    ]);
    expect(rows[2]?.detail).toMatch(/^PQR · /);
    expect(rows[4]?.detail).toMatch(/^Instalación · .* · Cali$/);
    expect(rows[5]?.detail).toBe('Huawei HG8145 · Bodega central');
    expect(rows[6]).toMatchObject({
      title: 'Laura Ríos',
      typeLabel: 'Usuario',
      detail: 'Administrador',
    });
    expect(JSON.stringify(rows)).not.toMatch(/[A-Z]+_[A-Z]+|\bADMIN\b|\bINSTALLATION\b/);
  });

  it('Búsqueda CA-14: las fechas llegan en formato de fecha y hora, no en ISO', () => {
    const [ticket, order, opportunity] = [
      toGlobalSearchItem(ticketItem()),
      toGlobalSearchItem(executionOrderItem({ scheduledAt: null })),
      toGlobalSearchItem(opportunityItem()),
    ];

    expect(ticket?.detail).not.toMatch(/\d{4}-\d{2}-\d{2}T/);
    expect(ticket?.detail).toMatch(/2026/);
    expect(opportunity?.detail).not.toMatch(/T\d{2}:\d{2}/);
    expect(order?.detail).toContain('Sin programar');
  });

  it('Búsqueda CA-26: cada tipo abre por id y la ruta no lleva el texto buscado ni datos personales', () => {
    const routes = [
      subscriberItem(),
      ticketItem(),
      contractItem(),
      opportunityItem(),
      executionOrderItem(),
      equipmentItem(),
      userItem(),
    ].map((item) => toGlobalSearchItem(item)?.route);

    expect(routes).toEqual([
      `/dashboard/crm/subscribers/${fixtureId(1)}`,
      `/dashboard/assurance/tickets/${fixtureId(3)}`,
      `/dashboard/crm/subscribers/${fixtureId(1)}/services/${fixtureId(4)}`,
      `/dashboard/crm/expedientes/${fixtureId(2)}`,
      `/dashboard/operations/execution-orders?executionOrderId=${fixtureId(5)}`,
      `/dashboard/inventory?abrir=${fixtureId(6)}`,
      `/dashboard/users?abrir=${fixtureId(8)}`,
    ]);
    for (const route of routes) {
      expect(route).not.toMatch(/[?&](q|search|term|text)=|@|ana|gómez/i);
    }
  });

  it('Búsqueda CA-30: factura no tiene destino por id y no se activa ni como mejor coincidencia', () => {
    expect(toGlobalSearchItem(invoiceItem())).toBeNull();

    const snapshot = buildSnapshot(
      'fac',
      searchResult(
        'fac',
        [okGroup('subscriber', [subscriberItem()]), okGroup('invoice', [invoiceItem()])],
        { exactMatch: { type: 'invoice', id: fixtureId(7), matchedBy: 'invoice_number' } },
      ),
      links,
    );

    expect(keysOf(snapshot)).toEqual(['subscriber']);
    expect(snapshot.exact).toBeNull();
    expect(snapshot.allFailed).toBe(false);
  });

  it('Búsqueda CA-30: el error de factura, sin destino por id, no se pinta ni cuenta como fallo total', () => {
    const snapshot = buildSnapshot(
      'fac',
      searchResult('fac', [okGroup('subscriber', [subscriberItem()]), failedGroup('invoice')]),
      links,
    );

    expect(keysOf(snapshot)).toEqual(['subscriber']);
    expect(snapshot.allFailed).toBe(false);
  });

  it('Búsqueda DEC-4: el usuario abre su ficha por id, sin correo ni nombre en la ruta, y el rol sale en español', () => {
    const row = toGlobalSearchItem(userItem({ title: 'Laura Ríos', role: 'ADMIN' as never }));

    expect(row).toMatchObject({
      id: `user:${fixtureId(8)}`,
      type: 'user',
      typeLabel: 'Usuario',
      title: 'Laura Ríos',
      detail: 'Administrador',
      status: 'Activo',
      matchChip: null,
      route: `/dashboard/users?abrir=${fixtureId(8)}`,
    });
    expect(row?.route).not.toMatch(/@|laura|ríos|rios|[?&](q|search|term|text)=/i);
    expect(JSON.stringify(row)).not.toMatch(/\bADMIN\b|\bACTIVE\b/);
  });

  it('Búsqueda ola 7 D-3: sin users.security.read el ítem no trae rol y el detalle queda vacío, sin «undefined»', () => {
    const { role: _role, ...sinRol } = userItem({ title: 'Laura Ríos' });
    const row = toGlobalSearchItem(sinRol);

    expect(row).toMatchObject({ type: 'user', title: 'Laura Ríos', detail: '', status: 'Activo' });
    expect(JSON.stringify(row)).not.toMatch(/undefined/);
  });

  it('Búsqueda DEC-4: sin nombre el usuario sale como «Usuario sin nombre», nunca con el correo', () => {
    for (const title of [null, '', '   ']) {
      const row = toGlobalSearchItem(userItem({ title }));
      expect(row?.title).toBe('Usuario sin nombre');
      expect(JSON.stringify(row)).not.toMatch(/@/);
    }
  });

  it('Búsqueda DEC-4: el estado y el rol de usuario salen en español para todos sus valores', () => {
    const rows = ['ACTIVE', 'PENDING_VERIFICATION', 'SUSPENDED', 'INACTIVE'].map((status) =>
      toGlobalSearchItem(userItem({ status: status as never, role: 'TECHNICIAN' as never })),
    );

    expect(rows.map((row) => row?.status)).toEqual([
      'Activo',
      'Pendiente de verificación',
      'Suspendido',
      'Inactivo',
    ]);
    expect(rows.every((row) => row?.detail === 'Técnico de campo')).toBe(true);
  });

  it('Búsqueda DEC-4: el grupo Usuarios se pinta con los del servidor y «Ir a» queda después si el texto no abre un módulo', () => {
    const snapshot = buildSnapshot(
      'suar',
      searchResult('suar', [
        okGroup('subscriber', [subscriberItem()]),
        okGroup('user', [userItem()]),
      ]),
      links,
    );

    expect(keysOf(snapshot)).toEqual(['subscriber', 'user', 'goto']);
    expect(snapshot.groups[1]).toMatchObject({ label: 'Usuarios', total: 1, state: 'ok' });
  });

  it('Búsqueda DEC-4: un identificador de usuario coincidente sube a «Mejor coincidencia» con su ruta por id', () => {
    const snapshot = buildSnapshot(
      'laura@empresa.com',
      searchResult('laura@empresa.com', [okGroup('user', [userItem({ matchedBy: 'email' })])], {
        exactMatch: { type: 'user', id: fixtureId(8), matchedBy: 'email' },
      }),
      links,
    );

    expect(keysOf(snapshot)).toEqual(['best']);
    expect(snapshot.exact?.route).toBe(`/dashboard/users?abrir=${fixtureId(8)}`);
    expect(snapshot.exact?.matchChip).toBeNull();
  });
});

describe('search-model: datos ocultos por permiso (ADR-120 D-3)', () => {
  const RESTRICTED = { addressRestricted: true, canOpenExpediente: true };

  it.each([
    ['oportunidad', opportunityItem({ municipality: null })],
    ['contrato', contractItem({ municipality: null })],
  ])('%s sin address.list dice «Restringido por tu rol», no «Sin ubicación»', (_name, item) => {
    const detail = toGlobalSearchItem(item, RESTRICTED)?.detail ?? '';
    expect(detail).toContain('Restringido por tu rol');
    expect(detail).not.toContain('Sin ubicación');
  });

  it('con address.list y sin municipio conserva «Sin ubicación»', () => {
    expect(toGlobalSearchItem(opportunityItem({ municipality: null }))?.detail).toContain(
      'Sin ubicación',
    );
  });

  it('sin crm.expedientes.read la oportunidad lleva al listado y no a la ficha', () => {
    const item = opportunityItem();
    expect(
      toGlobalSearchItem(item, { addressRestricted: false, canOpenExpediente: false })?.route,
    ).toBe('/dashboard/crm/expedientes');
    expect(toGlobalSearchItem(item)?.route).toBe(`/dashboard/crm/expedientes/${item.id}`);
  });
});

describe('search-model: chips de coincidencia', () => {
  it('Búsqueda CA-22: suscriptor y oportunidad dicen qué identificador coincidió', () => {
    const chipOf = (item: Parameters<typeof toGlobalSearchItem>[0]) =>
      toGlobalSearchItem(item)?.matchChip;

    expect(chipOf(subscriberItem({ matchedBy: 'phone' }))).toBe('Coincide el teléfono');
    expect(chipOf(subscriberItem({ matchedBy: 'document' }))).toBe('Coincide el documento');
    expect(chipOf(subscriberItem({ matchedBy: 'document', personType: 'JURIDICA' as never }))).toBe(
      'Coincide el NIT',
    );
    expect(chipOf(subscriberItem({ matchedBy: 'email' }))).toBe('Coincide el correo');
    expect(chipOf(opportunityItem({ matchedBy: 'phone' }))).toBe('Coincide el teléfono');
    expect(chipOf(subscriberItem())).toBeNull();
  });

  it('el contrato dice «Coincide la dirección» solo con matchedField address, y ticket, equipo y orden no llevan chip', () => {
    const chipOf = (item: Parameters<typeof toGlobalSearchItem>[0]) =>
      toGlobalSearchItem(item)?.matchChip;

    expect(chipOf(contractItem({ matchedField: 'address' }))).toBe('Coincide la dirección');
    expect(chipOf(contractItem({ matchedField: 'alias' }))).toBeNull();
    expect(chipOf(contractItem({ matchedField: null }))).toBeNull();
    expect(chipOf(ticketItem())).toBeNull();
    expect(chipOf(equipmentItem())).toBeNull();
    expect(chipOf(executionOrderItem())).toBeNull();
  });
});

describe('search-model: grupos y «Mejor coincidencia»', () => {
  it('Búsqueda CA-18: la coincidencia exacta visible sale en su grupo propio, activa, y no se repite en el suyo', () => {
    const snapshot = buildSnapshot(
      '10000001',
      searchResult(
        '10000001',
        [okGroup('subscriber', [subscriberItem({ matchedBy: 'document' })])],
        { exactMatch: { type: 'subscriber', id: fixtureId(1), matchedBy: 'document' } },
      ),
      links,
    );

    expect(keysOf(snapshot)).toEqual(['best']);
    expect(snapshot.groups[0]).toMatchObject({ label: 'Mejor coincidencia', total: 1 });
    expect(snapshot.exact?.id).toBe(`subscriber:${fixtureId(1)}`);
    expect(snapshot.exact?.matchChip).toBe('Coincide el documento');
  });

  it('Búsqueda CA-29: el orden es el de la spec, con 5 filas por grupo, y la mejor coincidencia no cambia el «Hay N más»', () => {
    const many = Array.from({ length: 8 }, (_, index) =>
      ticketItem({ id: fixtureId(100 + index), title: `TCK-${index}` }),
    );
    const snapshot = buildSnapshot(
      'ana',
      searchResult(
        'ana',
        [
          okGroup('subscriber', [
            subscriberItem({ id: fixtureId(11) }),
            subscriberItem({ id: fixtureId(12) }),
          ]),
          okGroup('ticket', many, 12),
          okGroup('contract', [contractItem()]),
          okGroup('opportunity', [opportunityItem()]),
          okGroup('execution_order', [executionOrderItem()]),
          okGroup('equipment', [equipmentItem()]),
        ],
        { exactMatch: { type: 'subscriber', id: fixtureId(11), matchedBy: 'phone' } },
      ),
      links,
    );

    expect(keysOf(snapshot)).toEqual([
      'best',
      'subscriber',
      'ticket',
      'contract',
      'opportunity',
      'execution_order',
      'equipment',
    ]);
    expect(snapshot.groups[1]?.items.map((item) => item.id)).toEqual([
      `subscriber:${fixtureId(12)}`,
    ]);
    expect(snapshot.groups[2]).toMatchObject({ total: 12 });
    expect(snapshot.groups[2]?.items).toHaveLength(5);
    expect(
      buildSearchView({ text: 'ana', searchable: true, snapshot, links }).sections[2],
    ).toMatchObject({
      counter: '5 de 12',
      extra: 7,
    });
  });

  it('Búsqueda CA-47: el total y el «Hay N más» salen del servidor, que ya cuenta solo lo visible', () => {
    const snapshot = buildSnapshot(
      '3000000000',
      searchResult(
        '3000000000',
        [okGroup('subscriber', [subscriberItem({ matchedBy: 'phone' })], 1)],
        { exactMatch: { type: 'subscriber', id: fixtureId(1), matchedBy: 'phone' } },
      ),
      links,
    );

    expect(snapshot.exact).not.toBeNull();
    expect(snapshot.groups.every((group) => group.total <= 1)).toBe(true);
    expect(
      buildSearchView({ text: '3000000000', searchable: true, snapshot, links }).sections.every(
        (section) => section.extra === 0,
      ),
    ).toBe(true);
  });

  it('Búsqueda CA-22: sin coincidencia exacta (teléfono compartido) no hay «Mejor coincidencia» y todas las filas dicen «Coincide el teléfono»', () => {
    const snapshot = buildSnapshot(
      '3000000000',
      searchResult('3000000000', [
        okGroup('subscriber', [
          subscriberItem({ id: fixtureId(11), matchedBy: 'phone' }),
          subscriberItem({ id: fixtureId(12), matchedBy: 'phone' }),
        ]),
      ]),
      links,
    );

    expect(snapshot.exact).toBeNull();
    expect(keysOf(snapshot)).toEqual(['subscriber']);
    expect(snapshot.groups[0]?.items.map((item) => item.matchChip)).toEqual([
      'Coincide el teléfono',
      'Coincide el teléfono',
    ]);
  });

  it('Búsqueda CA-21: tres homónimos se distinguen por tipo de persona, municipio y documento, y ninguno es la mejor coincidencia', () => {
    const snapshot = buildSnapshot(
      'carlos perez',
      searchResult('carlos perez', [
        okGroup('subscriber', [
          subscriberItem({ id: fixtureId(11), title: 'Carlos Pérez', maskedDocument: '•••1111' }),
          subscriberItem({
            id: fixtureId(12),
            title: 'Carlos Pérez',
            maskedDocument: '•••2222',
            status: 'SUSPENDED' as never,
            municipality: 'Cali',
          }),
          subscriberItem({
            id: fixtureId(13),
            title: 'Carlos Pérez',
            maskedDocument: '•••3333',
            privacy: 'blocked',
            municipality: null,
          }),
        ]),
      ]),
      links,
    );

    expect(snapshot.exact).toBeNull();
    const rows = snapshot.groups[0]?.items.map((item) => `${item.status} | ${item.detail}`);
    expect(new Set(rows).size).toBe(3);
    expect(rows).toEqual([
      'Activo | Persona natural · Bogotá · Doc. ···1111',
      'Suspendido | Persona natural · Cali · Doc. ···2222',
      'Activo | Persona natural · Doc. ···3333',
    ]);
    expect(JSON.stringify(rows)).not.toMatch(/Alta|servicios|desde \d{4}/i);
  });

  it('Búsqueda CA-5: un grupo en error o en timeout se marca como error y, si fallan todos, la captura lo dice', () => {
    const partial = buildSnapshot(
      'ana',
      searchResult('ana', [failedGroup('subscriber', 'timeout'), okGroup('opportunity', [])]),
      links,
    );
    expect(partial.allFailed).toBe(false);
    expect(partial.groups).toEqual([
      { key: 'subscriber', label: 'Suscriptores', total: 0, state: 'error', items: [] },
    ]);

    const all = buildSnapshot(
      'ana',
      searchResult('ana', [failedGroup('subscriber'), failedGroup('ticket', 'timeout')]),
      links,
    );
    expect(all.allFailed).toBe(true);
  });

  it('Búsqueda CA-5: una consulta que falla entera es error total y nunca «sin resultados»', () => {
    const snapshot = buildFailedSnapshot('ana', links);

    expect(snapshot.allFailed).toBe(true);
    expect(snapshot.searchedRemote).toBe(true);
    expect(buildSearchView({ text: 'ana', searchable: true, snapshot, links }).notice).toBe(
      'error',
    );
  });

  it('«Ir a» sube al primer lugar solo si el texto abre una etiqueta del menú o de un área', () => {
    const remote = searchResult('usu', [okGroup('subscriber', [subscriberItem()])]);

    expect(keysOf(buildSnapshot('usu', remote, links))).toEqual(['goto', 'subscriber']);
    expect(keysOf(buildSnapshot('dmin', remote, links))).toEqual(['subscriber', 'goto']);
    expect(
      buildSnapshot('ventas', remote, links).groups[0]?.items.map((item) => item.title),
    ).toEqual(['Oportunidades', 'Suscriptores']);
  });

  it('sin respuesta del servidor (rol sin búsqueda) solo queda «Ir a» y no cuenta como búsqueda', () => {
    const snapshot = buildSnapshot('usu', null, links);

    expect(snapshot.searchedRemote).toBe(false);
    expect(keysOf(snapshot)).toEqual(['goto']);
  });
});

describe('search-model: reintento de un grupo y límite de uso', () => {
  it('Búsqueda CA-24: reintentar un grupo lo reemplaza y deja los demás intactos', () => {
    const base = searchResult('ana', [
      okGroup('subscriber', [subscriberItem()]),
      failedGroup('ticket', 'timeout'),
    ]);
    const retried = searchResult('ana', [okGroup('ticket', [ticketItem()])]);

    const merged = mergeGroupRetry(base, retried, 'ticket');

    expect(merged.groups.map((group) => [group.type, group.status])).toEqual([
      ['subscriber', 'ok'],
      ['ticket', 'ok'],
    ]);
  });

  it('un grupo reintentado que trae registros deja de ser único: sin «Mejor coincidencia»; vacío o con error la conserva', () => {
    const exactMatch = { type: 'subscriber', id: fixtureId(1), matchedBy: 'phone' } as const;
    const base = searchResult(
      '3000000000',
      [okGroup('subscriber', [subscriberItem()]), failedGroup('ticket')],
      { exactMatch },
    );

    expect(
      mergeGroupRetry(
        base,
        searchResult('3000000000', [okGroup('ticket', [ticketItem()])]),
        'ticket',
      ).exactMatch,
    ).toBeNull();
    expect(
      mergeGroupRetry(base, searchResult('3000000000', [okGroup('ticket', [])]), 'ticket')
        .exactMatch,
    ).toEqual(exactMatch);
    expect(
      mergeGroupRetry(base, searchResult('3000000000', [failedGroup('ticket')]), 'ticket')
        .exactMatch,
    ).toEqual(exactMatch);
    expect(mergeGroupRetry(base, searchResult('3000000000', []), 'ticket').groups).toHaveLength(1);
  });

  it('Búsqueda CA-46: el límite conserva los resultados previos sin teclado ni mejor coincidencia y deja «Ir a» al día', () => {
    const previous = buildSnapshot(
      'ana',
      searchResult('ana', [okGroup('subscriber', [subscriberItem()]), failedGroup('ticket')]),
      links,
    );

    const snapshot = buildRateLimitedSnapshot('usu', previous, links, {
      window: 'minute',
      seconds: 42,
    });

    expect(snapshot.exact).toBeNull();
    expect(snapshot.rateLimit).toEqual({ window: 'minute', seconds: 42 });
    expect(snapshot.groups.map((group) => [group.key, group.stale ?? false])).toEqual([
      ['goto', false],
      ['subscriber', true],
    ]);
    expect(buildSearchView({ text: 'usu', searchable: true, snapshot, links }).notice).toBe(
      'rate-limit',
    );
  });

  it('Búsqueda CA-46: el mensaje dice la ventana y la espera, en segundos o en minutos', () => {
    expect(rateLimitMessage({ window: 'minute', seconds: 42 })).toBe(
      'Hiciste muchas búsquedas seguidas. Podrás volver a buscar en 42 segundos.',
    );
    expect(rateLimitMessage({ window: 'minute', seconds: 1 })).toContain('en 1 segundo.');
    expect(rateLimitMessage({ window: 'hour', seconds: 1800 })).toBe(
      'Llegaste al límite de búsquedas por documento, teléfono o correo. Podrás volver a buscar en 30 minutos. Mientras tanto, «Ir a» sigue disponible.',
    );
    expect(rateLimitMessage({ window: 'hour', seconds: 61 })).toContain('en 2 minutos.');
  });
});

describe('search-model: menú, texto y ayuda', () => {
  it('Búsqueda CA-4: los tipos que se ofrecen salen del menú que el rol ve', () => {
    // Contratos exige `crm.contracts.read` (ola 5 D-5) y Usuarios `users.read` (ola 7 D-8): sin
    // permisos conocidos no se ofrecen.
    expect(remoteTypesFor(links, 'ADMIN')).toEqual(['subscriber', 'opportunity']);
    expect(remoteTypesFor(links, 'ADMIN', () => true)).toEqual([
      'subscriber',
      'contract',
      'opportunity',
      'user',
    ]);
    expect(
      remoteTypesFor(
        links.filter((link) => link.href === '/dashboard/crm/expedientes'),
        'ADMIN',
      ),
    ).toEqual(['opportunity']);
  });

  describe('techo de rol por grupo', () => {
    const SUBSCRIBERS = '/dashboard/crm/subscribers';
    const OPPORTUNITIES = '/dashboard/crm/expedientes';
    const TICKETS = '/dashboard/assurance';
    const OPERATIONS = '/dashboard/operations';
    const INVENTORY = '/dashboard/inventory';
    const USERS = '/dashboard/users';
    const menuOf = (...hrefs: string[]): GlobalSearchNavLink[] =>
      hrefs.map((href) => ({ href, label: href, area: null }));

    // Menú que cada rol ve con sus permisos por defecto y el grupo que el servidor le sirve: lo que se
    // ofrece es la intersección de ambos, en el orden de la spec §6.1.
    const cases: Array<{
      role: string;
      menu: GlobalSearchNavLink[];
      types: string[];
      help: string;
      /** `false`: la plantilla no lee órdenes de ejecución (ola 4: la búsqueda sigue al permiso). */
      orders?: boolean;
    }> = [
      {
        role: 'ADMIN',
        menu: menuOf(SUBSCRIBERS, OPPORTUNITIES, TICKETS, OPERATIONS, INVENTORY, USERS),
        types: [
          'subscriber',
          'ticket',
          'contract',
          'opportunity',
          'execution_order',
          'equipment',
          'user',
        ],
        help: 'Busca suscriptores, tickets, oportunidades, órdenes de trabajo, equipos y usuarios, o ve directo a un módulo.',
      },
      {
        role: 'NOC',
        menu: menuOf(SUBSCRIBERS, OPPORTUNITIES, TICKETS, OPERATIONS, INVENTORY),
        types: ['subscriber', 'ticket', 'opportunity', 'execution_order', 'equipment'],
        help: 'Busca suscriptores, tickets, oportunidades, órdenes de trabajo y equipos, o ve directo a un módulo.',
      },
      {
        role: 'SUPPORT',
        menu: menuOf(SUBSCRIBERS, OPPORTUNITIES, TICKETS, OPERATIONS, INVENTORY),
        types: ['subscriber', 'ticket', 'contract', 'opportunity', 'execution_order', 'equipment'],
        help: 'Busca suscriptores, tickets, oportunidades, órdenes de trabajo y equipos, o ve directo a un módulo.',
      },
      {
        // Ventas ve Operaciones por sus tareas, pero sin lectura de órdenes no busca órdenes de trabajo.
        role: 'SALES',
        orders: false,
        menu: menuOf(SUBSCRIBERS, OPPORTUNITIES, OPERATIONS),
        types: ['subscriber', 'contract', 'opportunity'],
        help: 'Busca suscriptores y oportunidades, o ve directo a un módulo.',
      },
      {
        // El técnico no ve Suscriptores (el listado lo rechaza): busca tickets y órdenes. Con
        // `inventory.stock.read` (ADR-120 ola 3) ve Inventario y busca equipos.
        role: 'TECHNICIAN',
        menu: menuOf(TICKETS, OPERATIONS, INVENTORY),
        types: ['ticket', 'execution_order', 'equipment'],
        help: 'Busca tickets, órdenes de trabajo y equipos, o ve directo a un módulo.',
      },
      {
        // Contabilidad ve Suscriptores y busca suscriptores, no contratos.
        role: 'ACCOUNTANT',
        menu: menuOf(SUBSCRIBERS),
        types: ['subscriber'],
        help: 'Busca suscriptores, o ve directo a un módulo.',
      },
      {
        // Auditoría no ve Suscriptores pero tiene `crm.contracts.read`: la ayuda nombra los contratos.
        // También ve Inventario por `inventory.stock.read` y busca equipos.
        role: 'AUDITOR',
        menu: menuOf(OPPORTUNITIES, TICKETS, INVENTORY),
        types: ['ticket', 'contract', 'opportunity', 'equipment'],
        help: 'Busca tickets, contratos, oportunidades y equipos, o ve directo a un módulo.',
      },
      {
        role: 'CONTRACTOR',
        menu: menuOf(TICKETS, OPERATIONS),
        types: ['ticket', 'execution_order'],
        help: 'Busca tickets y órdenes de trabajo, o ve directo a un módulo.',
      },
      {
        // Talento humano ya no tiene `users.read` en su plantilla (ola 7 D7.2): sin módulos ni tipos,
        // solo «Ir a».
        role: 'HR',
        menu: menuOf(),
        types: [],
        help: 'Ve directo a un módulo.',
      },
      {
        // Un técnico con un módulo que el servidor no busca para su rol: nada que buscar.
        role: 'TECHNICIAN',
        menu: menuOf(USERS),
        types: [],
        help: 'Ve directo a un módulo.',
      },
    ];

    it.each(cases)(
      'Búsqueda: $role con $menu.length módulos ofrece $types.length grupos y su ayuda los nombra',
      ({ role, menu, types, help, orders }) => {
        // `crm.contracts.read` lo traen las plantillas que hoy buscan contratos (ola 5 D-5) y
        // `users.read` la que busca usuarios (ola 7 D-8).
        const hasPermission = (key: AccessPermissionKey) =>
          key === AccessPermissionKey.CRM_CONTRACTS_READ
            ? types.includes('contract')
            : key === AccessPermissionKey.USERS_READ
              ? types.includes('user')
              : orders !== false && EXECUTION_ORDERS_READ_PERMISSIONS.includes(key);
        expect(remoteTypesFor(menu, role, hasPermission)).toEqual(types);
        expect(
          buildSearchView({
            text: '',
            searchable: false,
            snapshot: null,
            links: menu,
            role,
            hasPermission,
          }).helpText,
        ).toBe(help);
      },
    );

    it('Búsqueda: con todos los módulos a la vista, Usuarios sale de `users.read` y no del rol', () => {
      const everything = menuOf(SUBSCRIBERS, OPPORTUNITIES, TICKETS, OPERATIONS, INVENTORY, USERS);
      const searchable = [
        'subscriber',
        'ticket',
        'contract',
        'opportunity',
        'execution_order',
        'equipment',
        'user',
      ] as const;

      for (const role of Object.values(UserRole)) {
        const offered = remoteTypesFor(everything, role);
        // ADR-120 D6: Suscriptores y equipos salen del permiso (el ítem del menú): los ofrece todo rol.
        expect(offered).toEqual(expect.arrayContaining(['subscriber', 'equipment']));
        // Ola 4 D-9: tickets y órdenes de trabajo también salen del permiso, no del rol.
        expect(offered).toEqual(expect.arrayContaining(['ticket', 'execution_order']));
        // Ola 5 D-5: las oportunidades salen del permiso del menú; los contratos, de `crm.contracts.read`.
        expect(offered).toContain('opportunity');
        expect(offered).not.toContain('contract');
        // Ola 7 D-8: Usuarios ya no tiene techo de rol; sin permisos conocidos no se ofrece.
        expect(offered).not.toContain('user');
        // Con `users.read` se ofrece para cualquier rol, también uno distinto de ADMIN.
        expect(
          remoteTypesFor(everything, role, (key) => key === AccessPermissionKey.USERS_READ),
        ).toContain('user');
        expect(remoteTypesFor(everything, role, () => false)).not.toContain('user');
      }
    });

    it('Búsqueda: los contratos se deciden por `crm.contracts.read`, sin rol ni ítem del menú', () => {
      const only =
        (...keys: AccessPermissionKey[]) =>
        (key: AccessPermissionKey) =>
          keys.includes(key);

      expect(
        remoteTypesFor(
          menuOf(INVENTORY),
          'AUDITOR',
          only(AccessPermissionKey.CRM_CONTRACTS_READ, AccessPermissionKey.INVENTORY_STOCK_READ),
        ),
      ).toEqual(['contract', 'equipment']);
      expect(remoteTypesFor(menuOf(SUBSCRIBERS, OPPORTUNITIES), 'SALES', only())).toEqual([
        'subscriber',
        'opportunity',
      ]);
      expect(remoteTypesFor(menuOf(SUBSCRIBERS, OPPORTUNITIES), 'SALES')).not.toContain('contract');
    });

    it('Búsqueda: los equipos dependen solo del ítem Inventario del menú, para cualquier rol', () => {
      for (const role of Object.values(UserRole)) {
        expect(remoteTypesFor(menuOf(INVENTORY), role)).toEqual(['equipment']);
        expect(remoteTypesFor(menuOf(TICKETS), role)).not.toContain('equipment');
      }
    });

    it('Búsqueda: un rol que el techo anterior excluía (técnico) busca suscriptores si el menú los trae por permiso', () => {
      const menu = menuOf(SUBSCRIBERS, TICKETS);

      expect(remoteTypesFor(menu, 'TECHNICIAN')).toEqual(['subscriber', 'ticket']);
      expect(remoteTypesFor(menuOf(TICKETS), 'TECHNICIAN')).toEqual(['ticket']);
    });

    it('Búsqueda: las órdenes de trabajo exigen la lectura de órdenes aunque el menú muestre Operaciones', () => {
      const menu = menuOf(OPERATIONS);
      const only =
        (...keys: AccessPermissionKey[]) =>
        (key: AccessPermissionKey) =>
          keys.includes(key);

      expect(remoteTypesFor(menu, 'SALES', only())).toEqual([]);
      for (const key of EXECUTION_ORDERS_READ_PERMISSIONS) {
        expect(remoteTypesFor(menu, 'TECHNICIAN', only(key))).toEqual(['execution_order']);
      }
    });

    it('Búsqueda: sin rol conocido solo se ofrecen los grupos por permiso, y el menú de «Ir a» no cambia', () => {
      const menu = menuOf(TICKETS, USERS);

      for (const role of ['', null, undefined]) {
        // Tickets sigue al permiso (su ítem de menú); Usuarios conserva el techo de rol.
        expect(remoteTypesFor(menu, role)).toEqual(['ticket']);
        // Suscriptores no depende del rol: lo trae el permiso del menú.
        expect(remoteTypesFor(menuOf(SUBSCRIBERS), role)).toEqual(['subscriber']);
        const view = buildSearchView({
          text: '',
          searchable: false,
          snapshot: null,
          links: menu,
          role,
        });
        expect(view.helpText).toBe('Busca tickets, o ve directo a un módulo.');
        expect(view.options.map((option) => option.key)).toEqual([
          `module:${TICKETS}`,
          `module:${USERS}`,
        ]);
      }
    });
  });

  it('Búsqueda CA-44: sanea caracteres de control, recorta y limita a 80', () => {
    expect(sanitizeSearchInput('a\u0000b\u0007c\n')).toBe('abc');
    expect(sanitizeSearchInput('x'.repeat(100))).toHaveLength(80);
    expect(normalizeSearchText('  ana  ')).toBe('ana');
  });

  it('compara sin tildes ni mayúsculas', () => {
    expect(foldText('MARÍA Gómez')).toBe('maria gomez');
    expect(splitTitleMatch('Mesa de ayuda', 'AYUDA')).toEqual([
      { text: 'Mesa de ', isMatch: false },
      { text: 'ayuda', isMatch: true },
    ]);
    expect(splitTitleMatch('Mesa de ayuda', 'zzz')).toEqual([
      { text: 'Mesa de ayuda', isMatch: false },
    ]);
  });

  it('el estado vacío agrupa los módulos por área como el menú y la ayuda nombra solo lo que el rol busca', () => {
    const view = buildSearchView({
      text: '',
      searchable: false,
      snapshot: null,
      links,
      role: 'ADMIN',
      hasPermission: (key) => key === AccessPermissionKey.USERS_READ,
    });

    expect(view.notice).toBe('help');
    expect(view.sections.map((section) => section.name)).toEqual([
      'Ir a',
      'Ir a, Ventas y atención',
      'Ir a, Administración',
    ]);
    expect(view.helpText).toBe(
      'Busca suscriptores, oportunidades y usuarios, o ve directo a un módulo.',
    );
  });

  it('la ayuda enumera con comas y «y» cuando el rol busca varios tipos', () => {
    const wide: GlobalSearchNavLink[] = [
      { href: '/dashboard/crm/subscribers', label: 'Suscriptores', area: 'Ventas y atención' },
      { href: '/dashboard/assurance', label: 'Mesa de ayuda', area: 'Ventas y atención' },
      { href: '/dashboard/operations', label: 'Operaciones', area: 'Campo' },
      { href: '/dashboard/inventory', label: 'Inventario', area: 'Campo' },
    ];

    expect(
      buildSearchView({ text: '', searchable: false, snapshot: null, links: wide, role: 'ADMIN' })
        .helpText,
    ).toBe('Busca suscriptores, tickets, órdenes de trabajo y equipos, o ve directo a un módulo.');
  });
});
