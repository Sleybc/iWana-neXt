import { UserRole } from '@iwana/shared';
import type { AccessProfileView } from '@/lib/api-client';
import {
  resolveCompanyRolesAccess,
  resolveImportCompanyRoles,
  resolveImportOperationalResource,
  resolveImportStatus,
} from './users-import-rules';

const profile = (p: Partial<AccessProfileView>): AccessProfileView =>
  ({
    id: 'p1',
    name: 'Técnico',
    baseRoleConstraint: UserRole.TECHNICIAN,
    isActive: true,
    ...p,
  }) as AccessProfileView;

describe('resolveImportStatus', () => {
  it.each([
    ['Inactivo', { status: 'INACTIVE' }],
    ['INACTIVE', { status: 'INACTIVE' }],
    ['Pendiente de verificación', {}],
    ['', {}],
  ])('%s', (value, expected) => {
    expect(resolveImportStatus(value)).toEqual(expected);
  });

  it('«Activo» se crea pendiente con aviso', () => {
    expect(resolveImportStatus('Activo')).toEqual({
      notice: 'Se crea pendiente: la persona debe crear su contraseña para activarse.',
    });
  });

  it('«Suspendido» es error', () => {
    expect(resolveImportStatus('Suspendido')).toEqual({
      error: 'Estado no importable: "Suspendido"',
    });
  });
});

describe('resolveImportOperationalResource', () => {
  it.each([
    ['Sí', { value: true }],
    ['si', { value: true }],
    ['true', { value: true }],
    ['1', { value: true }],
    ['No', { value: false }],
    ['false', { value: false }],
    ['0', { value: false }],
    ['', {}],
  ])('%s', (value, expected) => {
    expect(resolveImportOperationalResource(value)).toEqual(expected);
  });

  it('otro valor es error', () => {
    expect(resolveImportOperationalResource('Tal vez')).toEqual({
      error: 'Disponible para despacho: use Sí o No',
    });
  });
});

describe('resolveImportCompanyRoles', () => {
  const profiles = [
    profile({ id: 'p1', name: 'Técnico' }),
    profile({ id: 'p2', name: 'Bodega', baseRoleConstraint: UserRole.ADMIN }),
    profile({ id: 'p3', name: 'Viejo', isActive: false }),
    profile({ id: 'p4', name: 'Doble' }),
    profile({ id: 'p5', name: 'doble' }),
  ];

  it('traduce por nombre sin tildes ni mayúsculas y quita repetidos', () => {
    expect(
      resolveImportCompanyRoles(' tecnico ; Técnico ;', UserRole.TECHNICIAN, profiles),
    ).toEqual({
      profileIds: ['p1'],
      warnings: [],
    });
  });

  it('avisa los que no existen, están inactivos o son ambiguos', () => {
    expect(resolveImportCompanyRoles('Nada; Viejo; Doble', UserRole.TECHNICIAN, profiles)).toEqual({
      profileIds: [],
      warnings: [
        '«Nada» no existe en esta empresa',
        '«Viejo» no existe en esta empresa',
        '«Doble» coincide con más de un rol de empresa',
      ],
    });
  });

  it('un rol de empresa con otra categoría se asigna igual a cualquier categoría interna', () => {
    expect(resolveImportCompanyRoles('Bodega', UserRole.TECHNICIAN, profiles)).toEqual({
      profileIds: ['p2'],
      warnings: [],
    });
  });

  it('un rol del sistema se reconoce por su nombre interno y por el que muestra el portal', () => {
    const sistema = profile({
      id: 'sys-tec',
      name: 'Acceso estándar Técnico',
      isSystem: true,
      baseRoleConstraint: UserRole.TECHNICIAN,
    });

    expect(resolveImportCompanyRoles('Técnico de campo', UserRole.TECHNICIAN, [sistema])).toEqual({
      profileIds: ['sys-tec'],
      warnings: [],
    });
    expect(
      resolveImportCompanyRoles('Acceso estándar Técnico', UserRole.TECHNICIAN, [sistema]),
    ).toEqual({ profileIds: ['sys-tec'], warnings: [] });
  });

  it('un nombre visible que coincide con otro rol propio es ambiguo', () => {
    const sistema = profile({
      id: 'sys-tec',
      name: 'Acceso estándar Técnico',
      isSystem: true,
      baseRoleConstraint: UserRole.TECHNICIAN,
    });
    const propio = profile({ id: 'own', name: 'Técnico de campo' });

    expect(
      resolveImportCompanyRoles('Técnico de campo', UserRole.TECHNICIAN, [sistema, propio]),
    ).toEqual({
      profileIds: [],
      warnings: ['«Técnico de campo» coincide con más de un rol de empresa'],
    });
  });

  it('un rol sin categoría base también se asigna a una categoría interna', () => {
    expect(
      resolveImportCompanyRoles('Libre; Técnico', UserRole.TECHNICIAN, [
        ...profiles,
        profile({ id: 'p6', name: 'Libre', baseRoleConstraint: null }),
      ]),
    ).toEqual({
      profileIds: ['p6', 'p1'],
      warnings: [],
    });
  });

  it('avisa y no asigna un rol de empresa a una categoría externa', () => {
    expect(resolveImportCompanyRoles('Técnico', UserRole.SUBSCRIBER, profiles)).toEqual({
      profileIds: [],
      warnings: ['«Técnico» no se puede asignar a Suscriptor'],
    });
  });

  it('vacío no asigna nada', () => {
    expect(resolveImportCompanyRoles('', UserRole.TECHNICIAN, profiles)).toEqual({
      profileIds: [],
      warnings: [],
    });
  });
});

describe('resolveCompanyRolesAccess', () => {
  const base = {
    permissionsStatus: 'ready',
    canRead: true,
    canAssign: true,
    profilesStatus: 'ready',
  } as const;

  it('con permisos y roles cargados asigna', () => {
    expect(resolveCompanyRolesAccess(base)).toBe('assign');
  });

  it('mientras cargan los permisos o los roles, espera', () => {
    expect(
      resolveCompanyRolesAccess({ ...base, permissionsStatus: 'loading', canRead: false }),
    ).toBe('loading');
    expect(resolveCompanyRolesAccess({ ...base, profilesStatus: 'loading' })).toBe('loading');
  });

  it('si fallan los permisos o los roles, no están disponibles', () => {
    expect(
      resolveCompanyRolesAccess({ ...base, permissionsStatus: 'degraded', canRead: false }),
    ).toBe('unavailable');
    expect(resolveCompanyRolesAccess({ ...base, profilesStatus: 'error' })).toBe('unavailable');
  });

  it('sin permiso, el permiso manda aunque los roles no hayan cargado', () => {
    expect(resolveCompanyRolesAccess({ ...base, canRead: false, profilesStatus: 'loading' })).toBe(
      'no-read',
    );
    expect(resolveCompanyRolesAccess({ ...base, canAssign: false, profilesStatus: 'error' })).toBe(
      'no-assign',
    );
  });
});
