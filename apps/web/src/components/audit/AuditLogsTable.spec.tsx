import '@testing-library/jest-dom';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { AuditLogsTable } from './AuditLogsTable';
import type { BaseAuditEntry } from './AuditLogsTable';

jest.mock('@iwana/ui', () => {
  const actual = jest.requireActual('@iwana/ui');
  return {
    ...actual,
    DatePicker: ({
      id,
      onChange,
      placeholder,
      size,
      buttonClassName,
    }: {
      id?: string;
      onChange: (date: Date | undefined) => void;
      placeholder?: string;
      size?: string;
      buttonClassName?: string;
    }) => (
      <button
        type="button"
        id={id}
        data-size={size}
        data-button-class={buttonClassName}
        onClick={() => onChange(new Date(2026, 0, 1))}
      >
        {placeholder}
      </button>
    ),
    Select: ({
      id,
      options,
      value,
      onChange,
      'aria-label': ariaLabel,
    }: {
      id?: string;
      options: Array<{ value: string; label: string }>;
      value: string;
      onChange: (e: { target: { value: string } }) => void;
      'aria-label'?: string;
    }) => (
      <select
        id={id}
        aria-label={ariaLabel}
        value={value}
        onChange={(e) => onChange({ target: { value: e.target.value } })}
      >
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
    ),
  };
});

const sampleEntry: BaseAuditEntry = {
  id: 'log-1',
  action: 'LOGIN',
  entityType: 'User',
  entityId: 'user-1',
  userId: 'user-1',
  actor: {
    id: 'user-1',
    type: 'platform',
    displayName: 'Ana Admin',
  },
  ipAddress: '203.0.113.10',
  userAgent: 'Mozilla/5.0 Chrome/120',
  requestId: 'req-1',
  oldValue: null,
  newValue: null,
  createdAt: '2026-08-11T12:00:00.000Z',
};

const baseProps = {
  entries: [sampleEntry],
  isLoading: false,
  hasNextPage: false,
  hasPrevPage: false,
  onNext: jest.fn(),
  onPrev: jest.fn(),
  viewMode: 'basic' as const,
  onViewModeChange: jest.fn(),
  pageIndex: 1,
  pageSize: 10,
  onPageSizeChange: jest.fn(),
};

describe('AuditLogsTable', () => {
  it('CA-AUD-01: chrome Lectura con alcance de descarga y sin rótulos técnicos', () => {
    render(<AuditLogsTable {...baseProps} />);

    expect(screen.getByRole('button', { name: 'Lectura', pressed: true })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Detalle' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Descargar CSV' })).toBeInTheDocument();

    expect(screen.queryByText('Técnico')).not.toBeInTheDocument();
    expect(screen.queryByText('Básico')).not.toBeInTheDocument();
    expect(screen.queryByText('CSV', { exact: true })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Descargar CSV' })).toHaveAccessibleDescription(
      'El CSV incluye los cambios del listado',
    );
    expect(screen.queryByText('Metadata técnica')).not.toBeInTheDocument();
    expect(screen.queryByText('Actor')).not.toBeInTheDocument();
  });

  it('CA-AUD-07: 0 tr[role=button]', () => {
    const { container } = render(<AuditLogsTable {...baseProps} />);
    expect(container.querySelectorAll('tr[role="button"]')).toHaveLength(0);
  });

  it('CA-AUD-10: IP y Timestamp UTC ausentes en Lectura colapsada', () => {
    render(<AuditLogsTable {...baseProps} />);

    expect(screen.queryByText(/IP:/)).not.toBeInTheDocument();
    expect(screen.queryByText('Timestamp UTC')).not.toBeInTheDocument();
    expect(screen.queryByText('203.0.113.10')).not.toBeInTheDocument();
  });

  it('CA-AUD-05: Descargar y error canónico de export', async () => {
    const onExportCsv = jest.fn().mockRejectedValue(new Error('fail'));
    render(<AuditLogsTable {...baseProps} onExportCsv={onExportCsv} />);

    fireEvent.click(screen.getByRole('button', { name: 'Descargar CSV' }));

    await waitFor(() => {
      expect(
        screen.getByText('No pudimos descargar el archivo. Reintenta en unos minutos.'),
      ).toBeInTheDocument();
    });
  });

  it('usa el vacío que le da la pantalla y lo calla si la lectura falló', () => {
    const emptyState = { title: 'No hay cambios en este grupo', hint: 'Elige «Total».' };
    const { rerender } = render(
      <AuditLogsTable {...baseProps} entries={[]} emptyState={emptyState} />,
    );
    expect(screen.getByText('No hay cambios en este grupo')).toBeInTheDocument();

    rerender(<AuditLogsTable {...baseProps} entries={[]} emptyState={emptyState} hasError />);
    expect(screen.queryByText('No hay cambios en este grupo')).not.toBeInTheDocument();
  });

  it('nombra la tabla y su región con el grupo que lista', () => {
    render(<AuditLogsTable {...baseProps} listName="Cambios: Accesos, Fallidos" />);
    expect(screen.getByRole('table', { name: 'Cambios: Accesos, Fallidos' })).toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'Cambios: Accesos, Fallidos' })).toBeInTheDocument();
  });

  it('audit-ux §7:277: los dos selectores de fecha usan size="lg" y ya no llevan min-h-11 literal', () => {
    render(<AuditLogsTable {...baseProps} />);

    for (const name of ['Fecha desde', 'Fecha hasta']) {
      const picker = screen.getByRole('button', { name });
      expect(picker).toHaveAttribute('data-size', 'lg');
      expect(picker).not.toHaveAttribute('data-button-class');
    }
  });
});
