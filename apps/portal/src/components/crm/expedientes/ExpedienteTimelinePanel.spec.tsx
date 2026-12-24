import { render, screen, within } from '@testing-library/react';
import type { ComponentProps } from 'react';
import type { ExpedienteTimelineEvent } from '@/lib/api-client';
import { ExpedienteTimelinePanel } from './ExpedienteTimelinePanel';

type Props = ComponentProps<typeof ExpedienteTimelinePanel>;

const actor = { userId: 'u1', name: 'Usuario de prueba', role: 'SALES' };
const at = '2026-08-08T20:00:00.000Z';

const events: ExpedienteTimelineEvent[] = [
  {
    kind: 'contact',
    id: 'c1',
    attemptedAt: at,
    channel: 'TELEFONO',
    result: 'NO_CONTESTA',
    durationMinutes: 0,
    notes: 'Nota de prueba',
    actor,
  },
  {
    kind: 'responsibility',
    id: 'r1',
    changedAt: at,
    previousResponsible: { ...actor, name: 'Asesor anterior' },
    newResponsible: { ...actor, name: 'Asesora nueva' },
    actor,
    notes: null,
  },
  {
    kind: 'attribution',
    id: 'a1',
    attributedAt: at,
    revokedAt: at,
    revokedReason: 'x',
    actorName: 'Persona origen',
    actorRole: 'SALES',
    acquisitionChannel: 'WEB',
    attributedBy: actor,
  },
  {
    kind: 'attribution_revoked',
    id: 'a1',
    revokedAt: at,
    reason: 'Error de registro.',
    actorName: 'Persona origen',
    acquisitionChannel: 'WEB',
    revokedBy: actor,
  },
  {
    kind: 'pipeline',
    id: 'p1',
    changedAt: at,
    fromStatus: 'NUEVO_POTENCIAL',
    toStatus: 'PRECALIFICADO',
    reason: null,
    actor,
  },
  {
    kind: 'system',
    id: 's1',
    occurredAt: at,
    type: 'SECTION_UPDATED',
    sectionLabel: 'Dirección',
    sectionLabels: ['Dirección', 'Contacto', 'Identificación'],
    reason: 'Sección actualizada',
    actor,
  },
  {
    kind: 'consent',
    id: 'k1',
    occurredAt: at,
    type: 'REVOKED',
    consentType: 'DATA_TREATMENT',
    status: 'REVOKED',
    actor,
  },
  {
    kind: 'visit',
    id: 'v1',
    occurredAt: at,
    type: 'CANCELLED',
    scheduledStartAt: at,
    causeLabel: 'Cliente no disponible',
    actor,
  },
];

function createProps(overrides: Partial<Props> = {}): Props {
  return {
    events,
    total: events.length,
    page: 1,
    totalPages: 1,
    filter: 'all',
    loading: false,
    error: null,
    zone: { status: 'ready', timeZone: 'America/Bogota' },
    onFilterChange: jest.fn(),
    onPageChange: jest.fn(),
    onRetry: jest.fn(),
    ...overrides,
  };
}

describe('ExpedienteTimelinePanel', () => {
  it('dice cada tipo de evento en español, con autor y sin valores internos', () => {
    const { container } = render(<ExpedienteTimelinePanel {...createProps()} />);
    const lines = within(container)
      .getAllByRole('listitem')
      .map((item) => item.textContent);

    expect(lines).toEqual([
      'LlamadaNo contestaUsuario de pruebaNota de prueba3:00 p. m.',
      'Asesora nueva es responsable. Antes: Asesor anterior · Usuario de prueba3:00 p. m.',
      'Persona origen quedó como origen · Formulario web · Usuario de prueba3:00 p. m.',
      'Se quitó a Persona origen como origen · Usuario de pruebaError de registro.3:00 p. m.',
      'Cambió la etapa de Nuevo a Precalificado · Usuario de prueba3:00 p. m.',
      'Actualizó Dirección, Contacto e Identificación · Usuario de prueba3:00 p. m.',
      'Revocó la autorización de Tratamiento de datos · Usuario de prueba3:00 p. m.',
      'Se canceló la visita de instalación · Usuario de pruebaCliente no disponible3:00 p. m.',
    ]);
    expect(container.textContent).not.toMatch(/[A-Z]{2,}_|NO_CONTESTA| 0 min/);
    expect(screen.getByRole('heading', { level: 3, name: /8 de agosto/ })).toBeInTheDocument();
  });

  it('mantiene los filtros visibles cuando el filtro no tiene resultados', () => {
    render(
      <ExpedienteTimelinePanel {...createProps({ events: [], total: 0, filter: 'contact' })} />,
    );
    const toolbar = screen.getByRole('toolbar', { name: 'Filtros del historial' });
    expect(
      within(toolbar)
        .getAllByRole('button')
        .map((button) => button.textContent),
    ).toEqual(['Todo', 'Contactos', 'Etapas y visitas', 'Asignaciones', 'Datos']);
    expect(screen.getByRole('button', { name: 'Contactos' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    expect(screen.getByText('Sin resultados para este filtro')).toBeInTheDocument();
  });

  it('pagina de 8 en 8 con el conteo de la spec y sin selector de tamaño', () => {
    render(<ExpedienteTimelinePanel {...createProps({ total: 23, totalPages: 3 })} />);
    expect(screen.getByText('Mostrando 1–8 de 23 eventos')).toBeInTheDocument();
    expect(screen.queryByLabelText('Filas por página')).toBeNull();
    expect(screen.getByRole('button', { name: 'Página 1' })).toHaveAttribute(
      'aria-current',
      'page',
    );
  });

  it('sin la hora de la empresa no pinta horas y ofrece reintentar', () => {
    const retry = jest.fn();
    render(
      <ExpedienteTimelinePanel
        {...createProps({
          zone: { status: 'error', message: 'Sin hora.', retry, isRetrying: false },
        })}
      />,
    );
    expect(screen.queryByRole('listitem')).toBeNull();
    screen.getByRole('button', { name: 'Reintentar' }).click();
    expect(retry).toHaveBeenCalled();
  });

  it.each([
    ['DATA_TREATMENT', 'ACCEPTED', 'Registró la autorización de Tratamiento de datos: aceptada'],
    ['DATA_TREATMENT', 'RECHAZADO', 'Registró la autorización de Tratamiento de datos: rechazada'],
    ['COMMERCIAL_CONTACT', 'PENDING', 'Registró la autorización de Contacto comercial: pendiente'],
    ['DATA_TREATMENT', null, 'Se registró una respuesta sobre Tratamiento de datos'],
    ['OPERATIONAL_CONTACT', 'REJECTED', 'Registró la preferencia de contacto operativo: rechazada'],
    ['CONTACTO_OPERATIVO', null, 'Se registró una respuesta sobre Contacto operativo'],
  ])('respuesta %s en estado %s: dice el estado real', (consentType, status, text) => {
    render(
      <ExpedienteTimelinePanel
        {...createProps({
          events: [
            {
              kind: 'consent',
              id: 'k2',
              occurredAt: at,
              type: 'REGISTERED',
              consentType,
              status,
              actor,
            },
          ],
          total: 1,
        })}
      />,
    );
    expect(screen.getByRole('listitem').textContent).toContain(`${text} · Usuario de prueba`);
  });

  it('sin permiso para leer el motivo, la línea del origen quitado no deja huecos', () => {
    render(
      <ExpedienteTimelinePanel
        {...createProps({
          events: [
            {
              kind: 'attribution_revoked',
              id: 'a2',
              revokedAt: at,
              reason: null,
              actorName: 'Persona origen',
              acquisitionChannel: 'WEB',
              revokedBy: actor,
            },
          ],
          total: 1,
        })}
      />,
    );
    const item = screen.getByRole('listitem');
    expect(item.textContent).toBe(
      'Se quitó a Persona origen como origen · Usuario de prueba3:00 p. m.',
    );
    expect(item.querySelectorAll('p')).toHaveLength(1);
  });
});
