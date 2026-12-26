import { AuditAction } from '@iwana/shared';
import {
  declareAuditChanges,
  normalizeAuditFieldNames,
  requestChangedFields,
} from './audit-changed-fields';
import {
  AUDIT_CHANGED_FIELDS_KEY,
  splitChangedFields,
  storedNewValue,
} from './audit-changed-fields.storage';

const entry = { action: AuditAction.UPDATE, entityType: 'User', entityId: 'u1' };

describe('campos cambiados de un UPDATE', () => {
  it('toma solo los nombres de primer nivel del cuerpo', () => {
    expect(requestChangedFields({ name: 'x', address: { city: 'y' }, omitted: undefined })).toEqual(
      ['name', 'address'],
    );
  });

  it.each([undefined, null, {}, [], ['status'], 'status'])(
    'sin claves (%j) no afirma nada',
    (b) => {
      expect(requestChangedFields(b)).toBeUndefined();
    },
  );

  it('descarta claves raras y acota la cantidad sin perder las que clasifican', () => {
    const names = [
      'a b',
      'x@example.invalid',
      AUDIT_CHANGED_FIELDS_KEY,
      'x'.repeat(61),
      ...Array.from({ length: 5000 }, (_, i) => `campo${i}`),
      'status',
    ];
    const result = normalizeAuditFieldNames(names);

    expect(result).toHaveLength(50);
    expect(result[0]).toBe('status');
    expect(result.every((n) => /^campo\d+$|^status$/.test(n))).toBe(true);
  });

  it('la declaración quita lo reenviado sin cambiar y añade lo que el cuerpo no nombra', () => {
    const result = declareAuditChanges(
      {},
      { status: 'ACTIVE', name: 'a', updatedAt: 1 },
      { status: 'ACTIVE', name: 'b', updatedAt: 2 },
    );

    // `extra` no se comparó: se conserva como venga en el cuerpo.
    expect(requestChangedFields({ status: 'ACTIVE', extra: 1 }, result)).toEqual(['name', 'extra']);
  });

  it('declarado sin cambios deja la lista vacía, no ausente', () => {
    const result = declareAuditChanges({}, { isActive: true }, { isActive: true });

    expect(requestChangedFields({ isActive: true }, result)).toEqual([]);
  });

  it('con oldValue y newValue calcula la diferencia antes del saneado', () => {
    const stored = storedNewValue({
      ...entry,
      oldValue: { password: 'antes', email: 'a@example.invalid', role: 'NOC' },
      newValue: { password: 'despues', email: 'b@example.invalid', role: 'NOC' },
    });

    expect(stored).toEqual({ role: 'NOC', [AUDIT_CHANGED_FIELDS_KEY]: ['password', 'email'] });
  });

  it('lo declarado en la entrada manda sobre la diferencia', () => {
    const stored = storedNewValue({
      ...entry,
      changedFields: ['email'],
      oldValue: { hash: 'a' },
      newValue: { hash: 'b' },
    });

    expect(splitChangedFields(stored).changedFields).toEqual(['email']);
  });

  it('solo marca los UPDATE e ignora una clave reservada entrante', () => {
    const forged = { status: 'ACTIVE', [AUDIT_CHANGED_FIELDS_KEY]: [] };

    expect(storedNewValue({ ...entry, newValue: forged })).toEqual({ status: 'ACTIVE' });
    expect(
      storedNewValue({ ...entry, action: AuditAction.CREATE, changedFields: ['a'], newValue: {} }),
    ).toEqual({});
  });

  it('una fila anterior se lee con changedFields null', () => {
    expect(splitChangedFields({ status: 'ACTIVE' })).toEqual({
      newValue: { status: 'ACTIVE' },
      changedFields: null,
    });
    expect(splitChangedFields(null)).toEqual({ newValue: null, changedFields: null });
  });
});
