import type {
  PortalSearchGroup,
  PortalSearchGroupType,
  PortalSearchItem,
  PortalSearchResult,
} from '@iwana/shared';

/** Datos ficticios con la forma del contrato v2 de `POST /portal/search` (nunca datos reales). */
export function fixtureId(n: number): string {
  return `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
}

type ItemOf<T extends PortalSearchItem['type']> = Extract<PortalSearchItem, { type: T }>;

export function subscriberItem(
  overrides: Partial<ItemOf<'subscriber'>> = {},
): ItemOf<'subscriber'> {
  return {
    type: 'subscriber',
    id: fixtureId(1),
    title: 'Ana Gómez',
    privacy: 'none',
    status: 'ACTIVE',
    personType: 'NATURAL',
    municipality: 'Bogotá',
    maskedDocument: '•••0001',
    matchedBy: null,
    ...overrides,
  } as ItemOf<'subscriber'>;
}

export function opportunityItem(
  overrides: Partial<ItemOf<'opportunity'>> = {},
): ItemOf<'opportunity'> {
  return {
    type: 'opportunity',
    id: fixtureId(2),
    title: 'Carlos Pérez',
    privacy: 'none',
    status: 'EN_COTIZACION',
    channel: 'WHATSAPP',
    municipality: 'Medellín',
    createdAt: '2026-11-20T15:00:00.000Z',
    matchedBy: null,
    ...overrides,
  } as ItemOf<'opportunity'>;
}

export function ticketItem(overrides: Partial<ItemOf<'ticket'>> = {}): ItemOf<'ticket'> {
  return {
    type: 'ticket',
    id: fixtureId(3),
    title: 'TCK-000123',
    category: 'PQR',
    status: 'IN_PROGRESS',
    filedAt: '2026-11-21T15:00:00.000Z',
    matchedBy: 'ticket_number',
    ...overrides,
  } as ItemOf<'ticket'>;
}

export function contractItem(overrides: Partial<ItemOf<'contract'>> = {}): ItemOf<'contract'> {
  return {
    type: 'contract',
    id: fixtureId(4),
    title: 'casa_principal',
    privacy: 'none',
    subscriberId: fixtureId(1),
    status: 'ACTIVE',
    planName: 'Fibra 300',
    municipality: 'Bogotá',
    matchedField: null,
    matchedBy: null,
    ...overrides,
  } as ItemOf<'contract'>;
}

export function executionOrderItem(
  overrides: Partial<ItemOf<'execution_order'>> = {},
): ItemOf<'execution_order'> {
  return {
    type: 'execution_order',
    id: fixtureId(5),
    title: 'OT-000045',
    orderType: 'INSTALLATION',
    status: 'ASSIGNED',
    scheduledAt: '2026-11-25T14:00:00.000Z',
    municipality: 'Cali',
    matchedBy: 'order_number',
    ...overrides,
  } as ItemOf<'execution_order'>;
}

export function equipmentItem(overrides: Partial<ItemOf<'equipment'>> = {}): ItemOf<'equipment'> {
  return {
    type: 'equipment',
    id: fixtureId(6),
    title: 'SN-ABC-0001',
    brand: 'Huawei',
    model: 'HG8145',
    status: 'AVAILABLE',
    warehouse: 'Bodega central',
    matchedBy: 'serial',
    ...overrides,
  } as ItemOf<'equipment'>;
}

export function invoiceItem(overrides: Partial<ItemOf<'invoice'>> = {}): ItemOf<'invoice'> {
  return {
    type: 'invoice',
    id: fixtureId(7),
    title: 'FAC-0001',
    status: 'EMITIDO',
    periodStart: '2026-11-01',
    periodEnd: '2026-11-30',
    dueDate: '2026-12-10',
    matchedBy: 'invoice_number',
    ...overrides,
  } as ItemOf<'invoice'>;
}

export function userItem(overrides: Partial<ItemOf<'user'>> = {}): ItemOf<'user'> {
  return {
    type: 'user',
    id: fixtureId(8),
    title: 'Laura Ríos',
    role: 'ADMIN',
    status: 'ACTIVE',
    matchedBy: null,
    ...overrides,
  } as ItemOf<'user'>;
}

export function okGroup(
  type: PortalSearchGroupType,
  items: PortalSearchItem[],
  total = items.length,
): PortalSearchGroup {
  return { type, status: 'ok', total, items } as PortalSearchGroup;
}

export function failedGroup(
  type: PortalSearchGroupType,
  status: 'error' | 'timeout' = 'error',
): PortalSearchGroup {
  return { type, status, total: null, items: [] };
}

export function searchResult(
  q: string,
  groups: PortalSearchGroup[],
  overrides: Partial<PortalSearchResult> = {},
): PortalSearchResult {
  return { q, queryKind: 'text', exactMatch: null, groups, ...overrides };
}
