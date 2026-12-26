import { render, screen } from '@testing-library/react';
import { SchedulingTimelineBoard } from './SchedulingTimelineBoard';

jest.mock('./agenda-zone', () => require('./agenda-zone.test-double').agendaZoneDouble());

describe('SchedulingTimelineBoard', () => {
  it('el día de cada responsable se lee en el formato de la agenda, no como AAAA-MM-DD', () => {
    render(
      <SchedulingTimelineBoard
        events={
          [
            {
              id: 'e1',
              assignedUserId: 't1',
              title: 'Visita',
              status: 'SCHEDULED',
              type: 'INSTALLATION',
              scheduledStartAt: '2026-06-05T13:00:00.000Z',
              scheduledEndAt: '2026-06-05T14:00:00.000Z',
            },
          ] as never
        }
        techniciansById={new Map()}
        selectedDayKey="2026-06-05"
        onSelectEvent={jest.fn()}
      />,
    );
    expect(screen.queryByText('2026-06-05')).not.toBeInTheDocument();
    expect(screen.getByText(/viernes/i)).toBeInTheDocument();
  });
});
