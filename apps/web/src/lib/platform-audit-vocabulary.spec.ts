import {
  describeAuditFieldLabel,
  describePlatformActivityLine,
  describePlatformFeedSummary,
  shouldOmitAuditFieldInReading,
} from './platform-audit-vocabulary';

describe('describePlatformActivityLine', () => {
  it.each([
    ['AuditExport', 'exportación del historial', 'la exportación del historial'],
    ['TicketSlaPolicy', 'regla de tiempos de atención', 'una regla de tiempos de atención'],
    [
      'ExecutionOrderTemplates',
      'plantilla de orden de trabajo',
      'una plantilla de orden de trabajo',
    ],
  ])('nombra %s en la línea corta y en la frase', (entityType, label, phrase) => {
    expect(describePlatformFeedSummary('UPDATE', entityType)).toContain(`· ${label}`);
    expect(
      describePlatformActivityLine({
        action: 'UPDATE',
        entityType,
        actor: { displayName: 'Ana Ruiz' },
      }),
    ).toBe(`Ana Ruiz actualizó ${phrase}`);
  });

  it('defecto 1: la lectura auditada del uso por empresa no cae en la frase genérica', () => {
    const line = describePlatformActivityLine({
      action: 'LIST_ACCESS',
      entityType: 'TenantUsage',
      actor: { displayName: 'Ana Ruiz' },
    });
    expect(line).toBe('Ana Ruiz consultó el uso por empresa');
    expect(line).not.toContain('registró un cambio');
    expect(line).not.toContain('un registro');
  });

  it('nombra la consulta de la búsqueda global en la frase y en la línea corta', () => {
    const line = describePlatformActivityLine({
      action: 'LIST_ACCESS',
      entityType: 'PlatformGlobalSearch',
      actor: { displayName: 'Ana Ruiz' },
    });
    expect(line).toBe('Ana Ruiz consultó la búsqueda global');
    expect(describePlatformFeedSummary('LIST_ACCESS', 'PlatformGlobalSearch')).toBe(
      'Consulta · búsqueda global',
    );
  });

  it('arma una frase con verbo y sin enum', () => {
    expect(
      describePlatformActivityLine({
        action: 'UPDATE',
        entityType: 'tenant',
        actor: { displayName: 'María Admin' },
      }),
    ).toBe('María Admin actualizó una empresa');
  });

  it('usa el nombre de la empresa cuando viene en el cambio', () => {
    expect(
      describePlatformActivityLine({
        action: 'CREATE',
        entityType: 'tenant',
        actor: { displayName: 'María Admin' },
        newValue: { name: 'Fibernet Colombia' },
      }),
    ).toBe('María Admin registró Fibernet Colombia');
  });

  it('omite la entidad en inicio y cierre de sesión', () => {
    expect(
      describePlatformActivityLine({
        action: 'LOGIN',
        entityType: 'user',
        actor: { displayName: 'María Admin' },
      }),
    ).toBe('María Admin inició sesión');
  });

  it('no expone id ni correo como sujeto', () => {
    const line = describePlatformActivityLine({
      action: 'UPDATE',
      entityType: 'user',
      actor: { displayName: 'María Admin' },
      newValue: { name: 'ops@empresa.demo', id: 'user-99' },
    });

    expect(line).toBe('María Admin actualizó un usuario interno');
    expect(line).not.toMatch(/user-99|@/);
  });

  it('nombra la verificación en dos pasos sin MFA', () => {
    const line = describePlatformActivityLine({
      action: 'MFA_ENABLED',
      entityType: 'user',
      actor: { displayName: 'María Admin' },
    });

    expect(line).toBe('María Admin activó la verificación en dos pasos');
    expect(line).not.toMatch(/MFA|mfa/);
  });

  it('describe un acceso fallido sin enum', () => {
    expect(
      describePlatformActivityLine({
        action: 'LOGIN_FAILED',
        entityType: 'user',
        actor: { displayName: 'María Admin' },
      }),
    ).toBe('María Admin no pudo iniciar sesión');
  });

  it('pone en marcha una empresa con su nombre', () => {
    expect(
      describePlatformActivityLine({
        action: 'TENANT_PROVISIONED',
        entityType: 'tenant',
        actor: { displayName: 'María Admin' },
        newValue: { name: 'Fibernet Colombia' },
      }),
    ).toBe('María Admin puso en marcha Fibernet Colombia');
  });
});

describe('describeAuditFieldLabel (CA-AUD-02)', () => {
  it('no pinta slug como Slug en Lectura', () => {
    expect(describeAuditFieldLabel('slug', { mode: 'reading' })).toBeNull();
    expect(shouldOmitAuditFieldInReading('slug')).toBe(true);
  });

  it('omite schemaName en Lectura', () => {
    expect(describeAuditFieldLabel('schemaName', { mode: 'reading' })).toBeNull();
  });

  it('usa label de producto para mfaEnabled', () => {
    expect(describeAuditFieldLabel('mfaEnabled')).toBe('Verificación en dos pasos');
  });

  it('mapea campos humanos de identidad', () => {
    expect(describeAuditFieldLabel('firstName')).toBe('Nombre');
    expect(describeAuditFieldLabel('lastName')).toBe('Apellido');
    expect(describeAuditFieldLabel('email')).toBe('Correo');
    expect(describeAuditFieldLabel('isActive')).toBe('Activo');
    expect(describeAuditFieldLabel('password')).toBe('Contraseña');
    expect(describeAuditFieldLabel('role')).toBe('Categoría base');
  });

  it('un nombre sin etiqueta solo sale tal cual en Detalle', () => {
    expect(describeAuditFieldLabel('internalFlagX', { mode: 'reading' })).toBe('Otro dato');
    expect(describeAuditFieldLabel('internalFlagX', { mode: 'detail' })).toBe('Internal Flag X');
    expect(describeAuditFieldLabel('mfaRequired', { mode: 'reading' })).toBe(
      'Exige verificación en dos pasos',
    );
  });

  it('en Detalle muestra identificador interno para slug', () => {
    expect(describeAuditFieldLabel('slug', { mode: 'detail' })).toBe('Identificador interno');
  });
});
