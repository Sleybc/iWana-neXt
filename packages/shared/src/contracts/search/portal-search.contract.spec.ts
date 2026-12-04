import {
  findPortalSearchForbiddenKeys,
  PORTAL_SEARCH_CONTRACT_VERSION,
  PORTAL_SEARCH_GROUP_TYPES,
  PortalSearchGroupSchema,
  PortalSearchRateLimitedSchema,
  PortalSearchRequestSchema,
  PortalSearchResponseSchema,
  PortalSearchResultSchema,
} from './portal-search.contract';

const itemId = '00000000-0000-4000-8000-000000000002';
/** Un ítem válido por cada tipo que B5 suma en v2. */
const v2Items = {
  ticket: {
    type: 'ticket',
    id: itemId,
    title: 'TK-20261130-001',
    category: 'PQR',
    status: 'OPEN',
    filedAt: '2026-11-30T15:00:00.000Z',
    matchedBy: 'ticket_number',
  },
  execution_order: {
    type: 'execution_order',
    id: itemId,
    title: 'OTE-20261130-001',
    orderType: 'INSTALLATION',
    status: 'ASSIGNED',
    scheduledAt: null,
    municipality: 'Municipio Sintético',
    matchedBy: 'order_number',
  },
  invoice: {
    type: 'invoice',
    id: itemId,
    title: 'FE-000001',
    status: 'EMITIDO',
    periodStart: '2026-11-01',
    periodEnd: '2026-11-30',
    dueDate: '2026-12-10',
    matchedBy: 'invoice_number',
  },
  equipment: {
    type: 'equipment',
    id: itemId,
    title: 'SN000001',
    brand: 'Marca Sintética',
    model: 'Modelo Sintético',
    status: 'AVAILABLE',
    warehouse: 'Bodega Sintética',
    matchedBy: 'serial',
  },
} as const;

const contractItem = {
  type: 'contract',
  id: itemId,
  title: 'Sede Sintética',
  privacy: 'none',
  subscriberId: '00000000-0000-4000-8000-000000000003',
  status: 'ACTIVE',
  planName: 'Plan Sintético',
  municipality: 'Municipio Sintético',
  matchedField: 'alias',
  matchedBy: null,
};
const opportunityItem = {
  type: 'opportunity',
  id: itemId,
  title: 'Prospecto Sintético',
  privacy: 'none',
  status: 'NUEVO_POTENCIAL',
  channel: 'WHATSAPP',
  municipality: 'Municipio Sintético',
  createdAt: '2026-11-30T15:00:00.000Z',
  matchedBy: 'document',
};
const userItem = {
  type: 'user',
  id: itemId,
  title: 'Operadora Sintética',
  role: 'SUPPORT',
  status: 'ACTIVE',
  matchedBy: null,
};

const subscriberItem = {
  type: 'subscriber',
  id: '00000000-0000-4000-8000-000000000001',
  title: 'Titular Sintético',
  privacy: 'none',
  status: 'ACTIVE',
  personType: 'NATURAL',
  municipality: 'Municipio Sintético',
  maskedDocument: '••••0001',
  matchedBy: 'document',
};

describe('Contrato de búsqueda del portal v4 (ADR-119, ADR-120)', () => {
  it('declara la versión congelada', () => {
    expect(PORTAL_SEARCH_CONTRACT_VERSION).toBe('4');
  });

  // v3 (ADR-120 RF-ACC-33): la fila por identificador trae solo id y nombre visible.
  it('acepta la fila de suscriptor por identificador con estado, municipio y documento en null', () => {
    const lookupRow = {
      ...subscriberItem,
      status: null,
      municipality: null,
      maskedDocument: null,
      matchedBy: 'phone',
    };
    const group = { type: 'subscriber', status: 'ok', total: 1, items: [lookupRow] };
    expect(PortalSearchGroupSchema.safeParse(group).success).toBe(true);
    expect(findPortalSearchForbiddenKeys(group)).toEqual([]);
  });

  describe.each(Object.entries(v2Items))('ítem %s (v2)', (type, valid) => {
    const group = (item: object) => ({ type, status: 'ok', total: 1, items: [item] });

    it('acepta el ítem de la lista cerrada', () => {
      expect(PortalSearchGroupSchema.safeParse(group(valid)).success).toBe(true);
    });

    it.each(['email', 'phone', 'documentNumber', 'address'])(
      'rechaza %s y lo detecta en profundidad (D6)',
      (key) => {
        const withForbidden = group({ ...valid, [key]: 'dato' });
        expect(PortalSearchGroupSchema.safeParse(withForbidden).success).toBe(false);
        expect(findPortalSearchForbiddenKeys(withForbidden)).toEqual([`$.items[0].${key}`]);
      },
    );

    it.each(['subject', 'amount', 'total', 'holderName', 'technician'])(
      'rechaza %s, fuera de la lista cerrada (§2.1)',
      (key) => {
        expect(PortalSearchGroupSchema.safeParse(group({ ...valid, [key]: 'x' })).success).toBe(
          false,
        );
      },
    );
  });

  describe.each([
    ['contract', contractItem],
    ['opportunity', opportunityItem],
    ['user', userItem],
  ])('ítem %s (v1 que sigue vigente en v2)', (type, valid) => {
    const group = (item: object) => ({ type, status: 'ok', total: 1, items: [item] });

    it('acepta el ítem de la lista cerrada', () => {
      expect(PortalSearchGroupSchema.safeParse(group(valid)).success).toBe(true);
    });

    it.each(['email', 'phone', 'documentNumber', 'address', 'extra'])('rechaza %s', (key) => {
      expect(PortalSearchGroupSchema.safeParse(group({ ...valid, [key]: 'dato' })).success).toBe(
        false,
      );
    });
  });

  it('v4: el ítem de usuario sin role es válido (sin users.security.read)', () => {
    const { role: _role, ...withoutRole } = userItem;
    const result = PortalSearchGroupSchema.safeParse({
      type: 'user',
      status: 'ok',
      total: 1,
      items: [withoutRole],
    });
    expect(result.success).toBe(true);
  });

  describe('vocabularios cerrados y campos de contrato (B7)', () => {
    const contractGroup = (patch: object) => ({
      type: 'contract',
      status: 'ok',
      total: 1,
      items: [{ ...contractItem, ...patch }],
    });
    const accepts = (group: object) => PortalSearchGroupSchema.safeParse(group).success;

    it('el contrato lleva subscriberId (uuid) y matchedField (alias, address o null)', () => {
      expect(accepts(contractGroup({ matchedField: 'address' }))).toBe(true);
      expect(accepts(contractGroup({ matchedField: null }))).toBe(true);
      expect(accepts(contractGroup({ matchedField: 'phone' }))).toBe(false);
      expect(accepts(contractGroup({ subscriberId: 'no-es-uuid' }))).toBe(false);
      const { subscriberId: _omitted, ...withoutSubscriber } = contractItem;
      expect(
        accepts({ type: 'contract', status: 'ok', total: 1, items: [withoutSubscriber] }),
      ).toBe(false);
    });

    it('estado del contrato, canal de la oportunidad y estado de la factura son enums', () => {
      expect(accepts(contractGroup({ status: 'ACTIVE' }))).toBe(true);
      expect(accepts(contractGroup({ status: 'INVENTADO' }))).toBe(false);
      const opportunity = (patch: object) => ({
        type: 'opportunity',
        status: 'ok',
        total: 1,
        items: [{ ...opportunityItem, ...patch }],
      });
      expect(accepts(opportunity({ channel: 'OTRO' }))).toBe(true);
      expect(accepts(opportunity({ channel: 'CANAL_NUEVO' }))).toBe(false);
      const invoice = (patch: object) => ({
        type: 'invoice',
        status: 'ok',
        total: 1,
        items: [{ ...v2Items.invoice, ...patch }],
      });
      expect(accepts(invoice({ status: 'IMPORTADO' }))).toBe(true);
      expect(accepts(invoice({ status: 'PAGADA' }))).toBe(false);
    });
  });

  describe('petición con groups (H2)', () => {
    it('acepta grupos conocidos sin repetir y rechaza vacío, repetidos o desconocidos', () => {
      const parse = (groups: unknown) => PortalSearchRequestSchema.safeParse({ q: 'juan', groups });
      expect(parse(['ticket', 'invoice']).success).toBe(true);
      expect(PortalSearchRequestSchema.parse({ q: 'juan' }).groups).toBeUndefined();
      expect(parse([]).success).toBe(false);
      expect(parse(['ticket', 'ticket']).success).toBe(false);
      expect(parse(['facturas']).success).toBe(false);
    });
  });

  describe('exactMatch dentro de su grupo (H10) y orden de grupos (H15)', () => {
    const result = (exactMatch: unknown) => ({
      q: '10000001',
      queryKind: 'document',
      exactMatch,
      groups: [{ type: 'subscriber', status: 'ok', total: 1, items: [subscriberItem] }],
    });

    it('rechaza un exactMatch que no está entre los ítems de su grupo', () => {
      const own = { type: 'subscriber', id: subscriberItem.id, matchedBy: 'document' };
      expect(PortalSearchResultSchema.safeParse(result(own)).success).toBe(true);
      expect(PortalSearchResultSchema.safeParse(result(null)).success).toBe(true);
      expect(PortalSearchResultSchema.safeParse(result({ ...own, id: itemId })).success).toBe(
        false,
      );
      expect(PortalSearchResultSchema.safeParse(result({ ...own, type: 'ticket' })).success).toBe(
        false,
      );
    });

    it('el orden canónico es el de la spec §6.1', () => {
      expect(PORTAL_SEARCH_GROUP_TYPES).toEqual([
        'subscriber',
        'ticket',
        'contract',
        'invoice',
        'opportunity',
        'execution_order',
        'equipment',
        'ip_assignment',
        'user',
      ]);
    });
  });

  it('un grupo de tickets no acepta ítems de otro tipo', () => {
    expect(
      PortalSearchGroupSchema.safeParse({
        type: 'ticket',
        status: 'ok',
        total: 1,
        items: [v2Items.invoice],
      }).success,
    ).toBe(false);
  });

  it('acepta { q, limit } con limit ≤ 10 y rechaza campos extra', () => {
    expect(PortalSearchRequestSchema.parse({ q: '  juan  ' })).toEqual({ q: 'juan', limit: 5 });
    expect(PortalSearchRequestSchema.safeParse({ q: 'juan', limit: 11 }).success).toBe(false);
    expect(PortalSearchRequestSchema.safeParse({ q: '   ' }).success).toBe(false);
    expect(PortalSearchRequestSchema.safeParse({ q: 'juan', search: 'x' }).success).toBe(false);
  });

  it('acepta una respuesta con grupos ok, error y timeout', () => {
    const response = {
      data: {
        q: '10000001',
        queryKind: 'document',
        exactMatch: { type: 'subscriber', id: subscriberItem.id, matchedBy: 'document' },
        groups: [
          { type: 'subscriber', status: 'ok', total: 1, items: [subscriberItem] },
          { type: 'contract', status: 'timeout', total: null, items: [] },
          { type: 'user', status: 'error', total: null, items: [] },
        ],
      },
    };
    expect(PortalSearchResponseSchema.parse(response)).toEqual(response);
  });

  it.each(['email', 'phone', 'documentNumber', 'address'])(
    'rechaza un ítem con %s (lista cerrada D6)',
    (key) => {
      const group = {
        type: 'subscriber',
        status: 'ok',
        total: 1,
        items: [{ ...subscriberItem, [key]: 'dato' }],
      };
      expect(PortalSearchGroupSchema.safeParse(group).success).toBe(false);
      expect(findPortalSearchForbiddenKeys(group)).toEqual([`$.items[0].${key}`]);
    },
  );

  it('rechaza un documento sin enmascarar', () => {
    const group = {
      type: 'subscriber',
      status: 'ok',
      total: 1,
      items: [{ ...subscriberItem, maskedDocument: '10000001' }],
    };
    expect(PortalSearchGroupSchema.safeParse(group).success).toBe(false);
  });

  it('un grupo en timeout no trae ítems y uno ok no tiene total menor que lo servido', () => {
    expect(
      PortalSearchGroupSchema.safeParse({
        type: 'subscriber',
        status: 'timeout',
        total: null,
        items: [subscriberItem],
      }).success,
    ).toBe(false);
    expect(
      PortalSearchGroupSchema.safeParse({
        type: 'subscriber',
        status: 'ok',
        total: 0,
        items: [subscriberItem],
      }).success,
    ).toBe(false);
    expect(
      PortalSearchGroupSchema.safeParse({
        type: 'contract',
        status: 'ok',
        total: 1,
        items: [subscriberItem],
      }).success,
    ).toBe(false);
  });

  it('el 429 lleva ventana y segundos, sin campos extra', () => {
    const body = {
      code: 'PORTAL_SEARCH_RATE_LIMITED',
      message: 'Hiciste muchas búsquedas seguidas.',
      window: 'hour',
      retryAfterSeconds: 120,
    };
    expect(PortalSearchRateLimitedSchema.parse(body)).toEqual(body);
    expect(PortalSearchRateLimitedSchema.safeParse({ ...body, q: '10000001' }).success).toBe(false);
  });
});
