import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ApiError, wfmApi } from '@/lib/api-client';
import {
  AGENDA_ZONE_ERROR_MESSAGE,
  AGENDA_ZONE_INVALID_MESSAGE,
  AgendaZoneGate,
  AgendaZoneLabel,
  useAgendaTimeZone,
} from './agenda-zone';

jest.mock('@/lib/api-client', () => {
  class ApiError extends Error {
    constructor(
      readonly status: number,
      readonly code: string,
      message: string,
    ) {
      super(message);
    }
  }
  return { ApiError, wfmApi: { agendaSettings: jest.fn() } };
});

const agendaSettings = wfmApi.agendaSettings as jest.Mock;

function Probe() {
  return (
    <>
      <p>zona: {useAgendaTimeZone()}</p>
      <AgendaZoneLabel day="2026-12-16" />
    </>
  );
}

const renderGate = () =>
  render(
    <AgendaZoneGate title="Agenda">
      <Probe />
    </AgendaZoneGate>,
  );

describe('AgendaZoneGate', () => {
  beforeEach(() => agendaSettings.mockReset());

  it('mientras carga no pinta nada que dependa de la hora', () => {
    agendaSettings.mockReturnValue(new Promise(() => undefined));
    renderGate();
    expect(screen.queryByText(/zona:/)).not.toBeInTheDocument();
  });

  it('con la zona lista pinta el contenido y el rótulo con la ciudad', async () => {
    agendaSettings.mockResolvedValue({ timezone: 'America/Bogota' });
    renderGate();
    expect(await screen.findByText('zona: America/Bogota')).toBeInTheDocument();
    expect(screen.getByText('Hora de Bogotá')).toHaveAttribute(
      'title',
      'Zona horaria de la empresa: UTC−5',
    );
  });

  it('una zona fuera del catálogo muestra el último segmento con espacios', async () => {
    agendaSettings.mockResolvedValue({ timezone: 'America/Argentina/Buenos_Aires' });
    renderGate();
    expect(await screen.findByText('Hora de Buenos Aires')).toBeInTheDocument();
  });

  it('si la carga falla muestra el error con «Reintentar», sin contenido', async () => {
    agendaSettings.mockRejectedValue(new Error('red'));
    renderGate();
    expect(await screen.findByText(AGENDA_ZONE_ERROR_MESSAGE)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Reintentar' })).toBeInTheDocument();
    expect(screen.queryByText(/zona:/)).not.toBeInTheDocument();
  });

  it('una zona inválida también es un error, no se cae a la del navegador', async () => {
    agendaSettings.mockResolvedValue({ timezone: 'No/Existe' });
    renderGate();
    expect(await screen.findByText(AGENDA_ZONE_INVALID_MESSAGE)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Reintentar' })).toBeInTheDocument();
    expect(screen.queryByText(/zona:/)).not.toBeInTheDocument();
  });

  it('TENANT_TIMEZONE_INVALID del servidor muestra su aviso y conserva «Reintentar»', async () => {
    agendaSettings.mockRejectedValue(
      new ApiError(500, 'TENANT_TIMEZONE_INVALID', 'La zona horaria de la empresa no es válida.'),
    );
    renderGate();
    expect(await screen.findByText(AGENDA_ZONE_INVALID_MESSAGE)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Reintentar' })).toBeInTheDocument();
  });

  it('una respuesta sin zona es un error', async () => {
    agendaSettings.mockResolvedValue({});
    renderGate();
    expect(await screen.findByText(AGENDA_ZONE_INVALID_MESSAGE)).toBeInTheDocument();
  });

  it('«Reintentar» vuelve a pedir la zona y pinta el contenido', async () => {
    agendaSettings
      .mockRejectedValueOnce(new Error('red'))
      .mockResolvedValueOnce({ timezone: 'America/Bogota' });
    renderGate();
    await userEvent.click(await screen.findByRole('button', { name: 'Reintentar' }));
    await waitFor(() => expect(screen.getByText('zona: America/Bogota')).toBeInTheDocument());
    expect(agendaSettings).toHaveBeenCalledTimes(2);
  });
});
