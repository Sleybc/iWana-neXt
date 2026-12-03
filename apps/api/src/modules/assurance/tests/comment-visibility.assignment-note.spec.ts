import { AccessPermissionKey } from '@iwana/shared';
import { redactAssignmentNotes } from '../services/comment-visibility';

const TECH_A = 'tech-a';
const TECH_B = 'tech-b';
const MANAGE = new Set<string>([AccessPermissionKey.ASSURANCE_TICKETS_MANAGE]);
const NO_MANAGE = new Set<string>([AccessPermissionKey.ASSURANCE_TICKETS_READ]);

describe('redactAssignmentNotes (asignación visible: nota interna, visible también para el nuevo responsable)', () => {
  const events = [
    {
      id: 'e1',
      eventType: 'ASSIGNED',
      payload: { previousAssignedUserId: null, assignedUserId: TECH_A, note: 'Para A' },
    },
    {
      id: 'e2',
      eventType: 'REASSIGNED',
      payload: { previousAssignedUserId: TECH_A, assignedUserId: TECH_B, note: 'Para B' },
    },
    { id: 'e3', eventType: 'STATUS_CHANGED', payload: { from: 'OPEN', to: 'IN_PROGRESS' } },
    { id: 'e4', eventType: 'COMMENT_ADDED', payload: null },
    { id: 'e5', eventType: 'PRIORITY_CHANGED', payload: { note: 'no es de asignación' } },
  ];
  const noteOf = (result: typeof events, id: string) =>
    result.find((event) => event.id === id)?.payload?.note;

  it('con assurance.tickets.manage se ven todas las notas', () => {
    expect(redactAssignmentNotes(events, { sub: 'otro' }, MANAGE)).toEqual(events);
  });

  it('sin manage, el responsable de un evento ve solo la nota de ese evento', () => {
    const asA = redactAssignmentNotes(events, { sub: TECH_A }, NO_MANAGE);
    expect(noteOf(asA, 'e1')).toBe('Para A');
    expect(noteOf(asA, 'e2')).toBeUndefined();

    const asB = redactAssignmentNotes(events, { sub: TECH_B }, NO_MANAGE);
    expect(noteOf(asB, 'e1')).toBeUndefined();
    expect(noteOf(asB, 'e2')).toBe('Para B');
  });

  it('sin manage, quien es ajeno a las asignaciones no recibe ninguna nota y conserva el resto del evento', () => {
    const result = redactAssignmentNotes(events, { sub: 'ajeno' }, NO_MANAGE);
    expect(result[0]).toEqual({
      id: 'e1',
      eventType: 'ASSIGNED',
      payload: { previousAssignedUserId: null, assignedUserId: TECH_A },
    });
    expect(noteOf(result, 'e2')).toBeUndefined();
    expect(result[2]).toBe(events[2]);
    expect(result[3]).toBe(events[3]);
    expect(result[4]).toBe(events[4]);
    expect(events[0]?.payload).toHaveProperty('note');
  });

  it('el permiso de lectura no da la nota: solo ser el responsable del evento', () => {
    expect(noteOf(redactAssignmentNotes(events, { sub: TECH_A }, NO_MANAGE), 'e1')).toBe('Para A');
    expect(noteOf(redactAssignmentNotes(events, { sub: 'otro' }, NO_MANAGE), 'e1')).toBeUndefined();
  });

  it('sin identificador de usuario no se entrega ninguna nota', () => {
    const result = redactAssignmentNotes(events, { sub: '' }, NO_MANAGE);
    expect(noteOf(result, 'e1')).toBeUndefined();
  });
});
