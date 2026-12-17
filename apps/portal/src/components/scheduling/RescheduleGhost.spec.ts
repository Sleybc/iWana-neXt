// Teclado del fantasma de «Reagendar visita» (spec 2026-12-17 §5; CA-RG-19, 21, 23).
import {
  GHOST_STEP_MINUTES,
  applyGhostKey,
  keyLimit,
  moveGhost,
  resizeGhost,
  shiftGhost,
  type Ghost,
} from './RescheduleGhost';

const ghost: Ghost = {
  eventId: 'e1',
  dayKey: '2026-12-17',
  assignedUserId: 'b',
  startMin: 9 * 60,
  durationMin: 60,
  submitted: false,
};
const range = { startMin: 8 * 60, endMin: 18 * 60 };
const rows = [
  { id: 'a', dispatchable: true },
  { id: 'b', dispatchable: true },
  { id: 'c', dispatchable: false },
];
const days = ['2026-12-16', '2026-12-17', '2026-12-18'];
const day = { view: 'day', range, rows, dayDates: days } as const;
const week = { ...day, view: 'week' } as const;

describe('fantasma de Reagendar', () => {
  it('Alt + flecha mueve 30 min y dice el límite del día de la empresa', () => {
    expect(moveGhost(ghost, GHOST_STEP_MINUTES, range).ghost?.startMin).toBe(9 * 60 + 30);
    expect(moveGhost({ ...ghost, startMin: 8 * 60 }, -30, range).limit).toBe(
      keyLimit.before(8 * 60),
    );
    expect(moveGhost({ ...ghost, startMin: 17 * 60 }, 30, range).limit).toBe(
      keyLimit.after(18 * 60),
    );
  });

  it('Alt + Mayús cambia la duración con mínimo de 30 min y sin pasar del cierre', () => {
    expect(resizeGhost(ghost, 30, range).ghost?.durationMin).toBe(90);
    expect(resizeGhost({ ...ghost, durationMin: 30 }, -30, range).limit).toBe(
      keyLimit.minDuration(30),
    );
    expect(resizeGhost({ ...ghost, startMin: 17 * 60 }, 30, range).limit).toBe(
      keyLimit.extendAfter(18 * 60),
    );
  });

  it('en Día ↑ ↓ cambian de responsable, con límites y sin elegir a quien no está disponible', () => {
    expect(shiftGhost(ghost, -1, 'day', rows, days).ghost?.assignedUserId).toBe('a');
    expect(shiftGhost({ ...ghost, assignedUserId: 'a' }, -1, 'day', rows, days).limit).toBe(
      keyLimit.firstResponsible,
    );
    expect(shiftGhost(ghost, 1, 'day', rows, days).limit).toBe(keyLimit.unavailableResponsible);
    expect(shiftGhost({ ...ghost, assignedUserId: 'c' }, 1, 'day', rows, days).limit).toBe(
      keyLimit.lastResponsible,
    );
  });

  it('en Semana ← → cambian de día y avisan en el primero y el último', () => {
    expect(shiftGhost(ghost, 1, 'week', rows, days).ghost?.dayKey).toBe('2026-12-18');
    expect(shiftGhost({ ...ghost, dayKey: '2026-12-16' }, -1, 'week', rows, days).limit).toBe(
      keyLimit.firstDay,
    );
    expect(shiftGhost({ ...ghost, dayKey: '2026-12-18' }, 1, 'week', rows, days).limit).toBe(
      keyLimit.lastDay,
    );
  });

  it('los ejes cambian con la vista y una tecla que no es de flecha no hace nada', () => {
    expect(applyGhostKey(ghost, 'ArrowRight', false, day)?.ghost?.startMin).toBe(9 * 60 + 30);
    expect(applyGhostKey(ghost, 'ArrowUp', false, day)?.ghost?.assignedUserId).toBe('a');
    expect(applyGhostKey(ghost, 'ArrowDown', false, week)?.ghost?.startMin).toBe(9 * 60 + 30);
    expect(applyGhostKey(ghost, 'ArrowRight', false, week)?.ghost?.dayKey).toBe('2026-12-18');
    expect(applyGhostKey(ghost, 'ArrowRight', true, day)?.ghost?.durationMin).toBe(90);
    expect(applyGhostKey(ghost, 'Enter', false, day)).toBeNull();
  });
});
