import { ForbiddenException, type ExecutionContext } from '@nestjs/common';
import { AccessPermissionKey } from '@iwana/shared';
import {
  readScopeKeys,
  requestAccessScopeFactory,
  resolveReadAccessScope,
  scopeIncludesAssigned,
  scopeIncludesOwn,
} from './read-scope-permissions.decorator';

const K = AccessPermissionKey;
const input = {
  all: K.OPERATIONS_TASKS_READ,
  assigned: K.OPERATIONS_TASKS_READ_ASSIGNED,
  own: K.OPERATIONS_TASKS_READ_OWN,
};
const granted = (...keys: AccessPermissionKey[]) => new Set<string>(keys);

describe('resolveReadAccessScope (ADR-120 D-1)', () => {
  it('«todos» gana aunque tenga también las reducidas', () => {
    expect(resolveReadAccessScope(granted(input.all, input.assigned, input.own), input)).toBe(
      'ALL',
    );
  });

  it('solo asignados: ASSIGNED; solo propios: OWN', () => {
    expect(resolveReadAccessScope(granted(input.assigned), input)).toBe('ASSIGNED');
    expect(resolveReadAccessScope(granted(input.own), input)).toBe('OWN');
  });

  it('asignados y propios sin «todos»: la unión ASSIGNED_OR_OWN', () => {
    const scope = resolveReadAccessScope(granted(input.assigned, input.own), input);
    expect(scope).toBe('ASSIGNED_OR_OWN');
    expect(scopeIncludesAssigned(scope!)).toBe(true);
    expect(scopeIncludesOwn(scope!)).toBe(true);
  });

  it('sin ninguna de las claves: null', () => {
    expect(resolveReadAccessScope(granted(K.CRM_SUBSCRIBERS_READ), input)).toBeNull();
  });

  it('una entrada sin «propios» ignora esa clave aunque la tenga concedida', () => {
    const noOwn = { all: input.all, assigned: input.assigned };
    expect(resolveReadAccessScope(granted(input.own), noOwn)).toBeNull();
    expect(resolveReadAccessScope(granted(input.assigned, input.own), noOwn)).toBe('ASSIGNED');
  });

  it('readScopeKeys omite las ausentes y respeta el orden [all, assigned, own]', () => {
    expect(readScopeKeys(input)).toEqual([input.all, input.assigned, input.own]);
    expect(readScopeKeys({ all: input.all, own: input.own })).toEqual([input.all, input.own]);
  });

  it('los helpers de alcance distinguen cada caso', () => {
    expect(scopeIncludesAssigned('ALL')).toBe(false);
    expect(scopeIncludesOwn('ASSIGNED')).toBe(false);
    expect(scopeIncludesAssigned('ASSIGNED')).toBe(true);
    expect(scopeIncludesOwn('OWN')).toBe(true);
  });
});

describe('requestAccessScopeFactory', () => {
  const contextWith = (request: object) =>
    ({ switchToHttp: () => ({ getRequest: () => request }) }) as unknown as ExecutionContext;

  it('entrega el alcance que dejó el guard', () => {
    expect(requestAccessScopeFactory(undefined, contextWith({ readAccessScope: 'ASSIGNED' }))).toBe(
      'ASSIGNED',
    );
  });

  it('responde 403 si el request no trae alcance: nunca asume «todos»', () => {
    expect(() => requestAccessScopeFactory(undefined, contextWith({}))).toThrow(ForbiddenException);
  });
});
