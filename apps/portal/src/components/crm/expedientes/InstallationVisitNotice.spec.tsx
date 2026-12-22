import { render, screen } from '@testing-library/react';
import { ApiError } from '@/lib/api-client';
import { getSafeCrmErrorMessage } from './crm-error-message';
import { InstallationVisitNotice } from './InstallationVisitNotice';

describe('InstallationVisitNotice', () => {
  it('muestra el motivo tal cual llega, la indicación de agendar y no es una alerta', () => {
    render(
      <InstallationVisitNotice
        notice={{ reason: 'Visita cancelada.', occurredAt: '2026-12-22T15:00:00.000Z' }}
      />,
    );
    expect(screen.getByText('La instalación quedó pendiente')).toBeInTheDocument();
    const status = screen.getByRole('status');
    expect(status).toHaveTextContent('Visita cancelada.');
    expect(status).toHaveTextContent('Agenda de nuevo la instalación en Programación.');
    expect(screen.queryByRole('alert')).toBeNull();
  });
});

describe('getSafeCrmErrorMessage', () => {
  it('explica que falta la visita de instalación', () => {
    expect(
      getSafeCrmErrorMessage(
        new ApiError(409, 'EXPEDIENTE_INSTALLATION_VISIT_REQUIRED', 'x'),
        'fallback',
      ),
    ).toBe(
      'Para pasar a Instalación agendada, primero agenda la visita de instalación en Programación.',
    );
  });
});
