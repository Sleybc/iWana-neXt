import type { SubscriberListItem } from '@iwana/shared';
import type { ExpedienteRecord } from '@/lib/api-client';
import {
  buildSnapshot,
  foldText,
  normalizeSearchText,
  remoteTypesFor,
  sanitizeSearchInput,
  splitTitleMatch,
  type GlobalSearchNavLink,
} from './search-model';
import { buildSearchView } from './search-view';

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

function subscriber(overrides: Record<string, unknown> = {}): SubscriberListItem {
  return {
    id: 'sub-1',
    status: 'ACTIVE',
    personType: 'NATURAL',
    firstName: 'Ana',
    lastName: 'Gómez',
    businessName: null,
    commercialName: null,
    anonymizedAt: null,
    privacyRestricted: false,
    city: 'Bogotá',
    documentNumber: '10.000.001',
    phone: '3000000000',
    email: 'ana.prueba@example.test',
    ...overrides,
  } as unknown as SubscriberListItem;
}

function expediente(overrides: Record<string, unknown> = {}): ExpedienteRecord {
  return {
    id: 'exp-1',
    fullName: 'Carlos Pérez',
    status: 'EN_COTIZACION',
    municipality: 'Medellín',
    anonymizedAt: null,
    privacyRestricted: false,
    documentNumber: '10.000.001',
    emailPrimary: 'carlos.prueba@example.test',
    ...overrides,
  } as unknown as ExpedienteRecord;
}

describe('search-model', () => {
  it('Búsqueda CA-1: el subtítulo y el chip solo traen estado y ciudad, nunca documento, teléfono ni correo', () => {
    const snapshot = buildSnapshot(
      'ana',
      {
        query: 'ana',
        subscribers: { status: 'ok', data: [subscriber()], total: 1 },
        expedientes: { status: 'ok', data: [expediente()], total: 1 },
      },
      links,
    );

    const items = snapshot.groups.flatMap((group) => group.items);
    expect(items.map((item) => [item.title, item.detail, item.status])).toEqual([
      ['Ana Gómez', 'Bogotá', 'Activo'],
      ['Carlos Pérez', 'Medellín', 'En cotización'],
    ]);
    expect(JSON.stringify(items)).not.toMatch(/10\.000\.001|3000000000|@example/);
  });

  it('Búsqueda CA-1: sin nombre no usa el correo ni el documento como título', () => {
    const snapshot = buildSnapshot(
      'ana',
      {
        query: 'ana',
        subscribers: {
          status: 'ok',
          data: [subscriber({ firstName: null, lastName: null })],
          total: 1,
        },
      },
      links,
    );

    expect(snapshot.groups[0]?.items[0]?.title).toBe('Suscriptor sin nombre');
  });

  it('un titular bloqueado o anonimizado sale sin municipio y el anonimizado con título propio', () => {
    const snapshot = buildSnapshot(
      'ana',
      {
        query: 'ana',
        subscribers: {
          status: 'ok',
          data: [
            subscriber({ id: 'sub-b', privacyRestricted: true }),
            subscriber({ id: 'sub-a', anonymizedAt: '2026-01-01T00:00:00Z' }),
          ],
          total: 2,
        },
      },
      links,
    );

    const [blocked, anonymized] = snapshot.groups[0]?.items ?? [];
    expect(blocked?.detail).toBe('');
    expect(anonymized?.detail).toBe('');
    expect(anonymized?.title).toBe('Suscriptor anonimizado');
  });

  it('Búsqueda CA-4: los listados remotos salen del menú que el rol ve', () => {
    expect(remoteTypesFor(links)).toEqual(['subscribers', 'expedientes']);
    expect(
      remoteTypesFor(links.filter((link) => link.href === '/dashboard/crm/expedientes')),
    ).toEqual(['expedientes']);
    expect(remoteTypesFor(links.filter((link) => link.href === '/dashboard/users'))).toEqual([]);
  });

  it('«Ir a» sube al primer lugar solo si el texto abre una etiqueta del menú o de un área', () => {
    const remote = {
      query: 'usu',
      subscribers: { status: 'ok' as const, data: [subscriber()], total: 1 },
    };

    expect(buildSnapshot('usu', remote, links).groups.map((group) => group.key)).toEqual([
      'goto',
      'subscribers',
    ]);
    expect(buildSnapshot('dmin', remote, links).groups.map((group) => group.key)).toEqual([
      'subscribers',
      'goto',
    ]);
    expect(
      buildSnapshot('ventas', remote, links).groups[0]?.items.map((item) => item.title),
    ).toEqual(['Oportunidades', 'Suscriptores']);
  });

  it('un grupo con error se marca y, si fallan todos, la captura lo dice', () => {
    const partial = buildSnapshot(
      'ana',
      {
        query: 'ana',
        subscribers: { status: 'error' },
        expedientes: { status: 'ok', data: [], total: 0 },
      },
      links,
    );
    expect(partial.allFailed).toBe(false);
    expect(partial.groups).toEqual([
      { key: 'subscribers', label: 'Suscriptores', total: 0, state: 'error', items: [] },
    ]);

    const all = buildSnapshot(
      'ana',
      { query: 'ana', subscribers: { status: 'error' }, expedientes: { status: 'error' } },
      links,
    );
    expect(all.allFailed).toBe(true);
  });

  it('el total real se conserva cuando supera lo mostrado y el grupo se recorta a 5 filas', () => {
    const snapshot = buildSnapshot(
      'ana',
      {
        query: 'ana',
        subscribers: {
          status: 'ok',
          data: Array.from({ length: 8 }, (_, index) => subscriber({ id: `sub-${index}` })),
          total: 12,
        },
      },
      links,
    );

    expect(snapshot.groups[0]).toMatchObject({ total: 12 });
    expect(snapshot.groups[0]?.items).toHaveLength(5);
    expect(
      buildSearchView({ text: 'ana', searchable: true, snapshot, links }).sections[0],
    ).toMatchObject({ counter: '5 de 12', extra: 7 });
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

  it('el estado vacío agrupa los módulos por área como el menú', () => {
    const view = buildSearchView({ text: '', searchable: false, snapshot: null, links });

    expect(view.notice).toBe('help');
    expect(view.sections.map((section) => section.name)).toEqual([
      'Ir a',
      'Ir a, Ventas y atención',
      'Ir a, Administración',
    ]);
    expect(view.helpText).toBe('Busca suscriptores y oportunidades, o ve directo a un módulo.');
  });
});
