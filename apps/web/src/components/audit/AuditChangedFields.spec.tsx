import '@testing-library/jest-dom';
import { fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { AuditRowBasic, type AuditBasicEntry } from './AuditRowBasic';

const entry = (overrides: Partial<AuditBasicEntry>): AuditBasicEntry => ({
  id: 'a-1',
  action: 'UPDATE',
  entityType: 'Tenant',
  entityId: 't-1',
  userId: null,
  actor: null,
  ipAddress: null,
  userAgent: null,
  requestId: null,
  oldValue: null,
  newValue: null,
  createdAt: '2026-11-21T12:00:00.000Z',
  ...overrides,
});

function Row({ value }: { value: AuditBasicEntry }) {
  const [expanded, setExpanded] = useState(false);
  return (
    <table>
      <tbody>
        <AuditRowBasic entry={value} expanded={expanded} onToggle={() => setExpanded(!expanded)} />
      </tbody>
    </table>
  );
}

/** Pinta la fila, abre el detalle y devuelve todo el texto visible. */
function renderOpen(overrides: Partial<AuditBasicEntry>): string {
  const { container } = render(<Row value={entry(overrides)} />);
  fireEvent.click(screen.getByRole('button', { name: 'Ver detalle' }));
  return container.textContent ?? '';
}

describe('Historial: campos cambiados que entrega el servidor', () => {
  it('renombrar una empresa es de importancia media y solo muestra el nombre, sin «antes»', () => {
    const text = renderOpen({
      newValue: { name: 'Empresa Demo', status: 'ACTIVE' },
      changedFields: ['name'],
    });

    expect(screen.getByText('Medio')).toBeInTheDocument();
    expect(screen.queryByText('Crítico')).not.toBeInTheDocument();
    expect(text).toContain('Nombre: Empresa Demo');
    expect(text).toContain('Cambios (1 campo modificado)');
    expect(text).not.toContain('Estado');
    expect(text).not.toContain('→');
  });

  it('suspender es crítico y, con valor anterior, muestra antes y después', () => {
    const text = renderOpen({
      oldValue: { name: 'Empresa Demo', status: 'ACTIVE' },
      newValue: { name: 'Empresa Demo', status: 'SUSPENDED' },
      changedFields: ['status'],
    });

    expect(screen.getByText('Crítico')).toBeInTheDocument();
    expect(text).toContain('Estado: Activa → Suspendida');
    expect(text).not.toMatch(/ACTIVE|SUSPENDED/);
    expect(text).toContain('Cambios (1 campo modificado)');
  });

  it('sin lista (`null`) compara los valores como antes', () => {
    const text = renderOpen({
      newValue: { name: 'Empresa Demo', status: 'ACTIVE' },
      changedFields: null,
    });

    expect(screen.getByText('Crítico')).toBeInTheDocument();
    expect(text).toContain('Cambios (2 campos modificados)');
    expect(text).toContain('—→');
  });

  it('con la lista vacía es informativa y dice que no hubo cambios', () => {
    const text = renderOpen({
      newValue: { name: 'Empresa Demo', status: 'ACTIVE' },
      changedFields: [],
    });

    expect(screen.queryByText('Crítico')).not.toBeInTheDocument();
    expect(screen.queryByText('Medio')).not.toBeInTheDocument();
    expect(screen.getAllByText('Sin cambios detectados')).toHaveLength(2);
    expect(text).not.toContain('Empresa Demo →');
    expect(text).toContain('Cambios (0 campos modificados)');
  });

  it('un campo cuyo valor no llega se nombra y dice que no se guarda', () => {
    const text = renderOpen({ newValue: {}, changedFields: ['email', 'password'] });

    expect(screen.getByText('Crítico')).toBeInTheDocument();
    expect(text).toContain('Contraseña: Valor no registrado+1 más');
    expect(text).toContain('CorreoValor no registrado');
    expect(text).not.toContain('→');
  });

  it('un nombre sin etiqueta no sale crudo en Lectura', () => {
    const text = renderOpen({
      newValue: { internalFlagX: true },
      changedFields: ['internalFlagX'],
    });

    expect(text).toContain('Otro dato: Sí');
    expect(text).not.toMatch(/internal ?flag/i);
  });

  it.each(['mfaRequired', 'mfa_required_all'])('%s es crítico y tiene etiqueta', (field) => {
    const text = renderOpen({
      oldValue: { [field]: false },
      newValue: { [field]: true },
      changedFields: [field],
    });

    expect(screen.getByText('Crítico')).toBeInTheDocument();
    expect(text).toContain('Exige verificación en dos pasos: No → Sí');
  });

  it('rol, estado de usuario, documento y país salen en español', () => {
    const text = renderOpen({
      entityType: 'User',
      oldValue: { role: 'NOC', status: 'PENDING_VERIFICATION', documentType: 'CC' },
      newValue: { role: 'SUPPORT', status: 'ACTIVE', documentType: 'CE', countryCode: 'CO' },
      changedFields: ['role', 'status', 'documentType', 'countryCode'],
    });

    expect(text).toContain('Operador NOC');
    expect(text).toContain('Pendiente de verificación');
    expect(text).toContain('Cédula de Extranjería (CE)');
    expect(text).toContain('Colombia');
    expect(text).not.toMatch(/SUPPORT|ACTIVE|PENDING/);
  });

  it('un código sin etiqueta no sale en Lectura; un nombre en mayúsculas sí', () => {
    const text = renderOpen({
      oldValue: { installationRule: 'NONE', name: 'ETB' },
      newValue: { installationRule: 'FIBER_DROP_THRESHOLD', name: 'UNE' },
      changedFields: ['installationRule', 'name'],
    });

    expect(text).toContain('Otro valor→Otro valor');
    expect(text).toContain('ETB → UNE');
    expect(text).not.toContain('FIBER_DROP_THRESHOLD');
  });

  it.each([
    ['permissions', 'Permisos del perfil', '12 permisos'],
    ['accessProfiles', 'Perfiles de acceso', '12 perfiles'],
  ])('%s es crítico y en Lectura solo dice cuántos hay', (field, label, count) => {
    const values = Array.from({ length: 12 }, (_, index) => `wfm.schedule.key${index}`);
    const text = renderOpen({
      entityType: 'access_profile',
      oldValue: { [field]: values.slice(0, 1) },
      newValue: { [field]: values },
      changedFields: [field],
    });

    expect(screen.getByText('Crítico')).toBeInTheDocument();
    expect(text).toContain(label);
    expect(text).toContain(count);
    expect(text).not.toContain('wfm.schedule');
  });

  it('un objeto o una lista no salen como JSON en Lectura', () => {
    const text = renderOpen({
      oldValue: { features: { billing: false }, extras: ['a'] },
      newValue: { features: { billing: true }, extras: ['a', 'b'] },
      changedFields: ['features', 'extras'],
    });

    expect(text).toContain('Varios datos');
    expect(text).toContain('1 elemento→2 elementos');
    expect(text).not.toMatch(/billing|\{|"/);
  });

  it('sin valor registrado lo dice', () => {
    const text = renderOpen({ newValue: {}, changedFields: ['permissions'] });

    expect(text).toContain('Permisos del perfilValor no registrado');
  });
});
