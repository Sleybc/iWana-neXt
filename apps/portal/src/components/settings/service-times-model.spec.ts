import { TicketPriority as P, TicketType as T, type SlaPolicy } from '@iwana/shared';
import {
  draftMinutes,
  durationError,
  formatDuration,
  formatGapMessage,
  formatScope,
  toDurationDraft,
  uncoveredPriorities,
} from './service-times-model';

const rule = (appliesToType: T | null, appliesToPriority: P | null) =>
  ({ appliesToType, appliesToPriority }) as SlaPolicy;

describe('tiempos de atención: minutos y horas', () => {
  it.each([
    [1, '1 minuto', { value: '1', unit: 'minutes' }],
    [45, '45 minutos', { value: '45', unit: 'minutes' }],
    [60, '1 hora', { value: '1', unit: 'hours' }],
    [90, '90 minutos', { value: '90', unit: 'minutes' }],
    [4_320, '72 horas', { value: '72', unit: 'hours' }],
    [525_600, '8.760 horas', { value: '8760', unit: 'hours' }],
  ])('%i minutos se ven y se editan igual, sin redondear', (minutes, text, draft) => {
    expect(formatDuration(minutes)).toBe(text);
    expect(toDurationDraft(minutes)).toEqual(draft);
    expect(draftMinutes(toDurationDraft(minutes))).toBe(minutes);
  });

  it('acepta horas con decimales que dan minutos exactos', () => {
    expect(draftMinutes({ value: '1.5', unit: 'hours' })).toBe(90);
    expect(draftMinutes({ value: '1.15', unit: 'hours' })).toBe(69);
    expect(draftMinutes({ value: '', unit: 'hours' })).toBeNaN();
  });

  it.each([
    [Number.NaN, 'Escribe un número mayor que cero.'],
    [0, 'Escribe un número mayor que cero.'],
    [525_601, 'El plazo no puede pasar de un año (8.760 horas).'],
    [1.5, 'Escribe un número entero de minutos.'],
    [1, undefined],
    [525_600, undefined],
  ])('valida %p', (minutes, message) => {
    expect(durationError(minutes)).toBe(message);
  });
});

describe('tiempos de atención: a quién aplica y qué queda sin plazo', () => {
  it('nombra cada alcance sin enumerados', () => {
    expect(formatScope(rule(T.QUESTION, P.HIGH))).toBe('Consulta, prioridad alta');
    expect(formatScope(rule(T.QUESTION, null))).toBe('Consulta, cualquier prioridad');
    expect(formatScope(rule(null, P.CRITICAL))).toBe('Prioridad crítica');
    expect(formatScope(rule(null, null))).toBe('Todos los demás casos');
  });

  it('una regla general cubre todo', () => {
    expect(uncoveredPriorities([rule(null, null)])).toEqual([]);
  });

  it('avisa las prioridades sin regla, de la más grave a la menor', () => {
    const gaps = uncoveredPriorities([rule(null, P.CRITICAL), rule(null, P.HIGH)]);

    expect(gaps).toEqual([P.URGENT, P.NORMAL, P.LOW]);
    expect(formatGapMessage(gaps)).toBe(
      'Sin regla propia: prioridad urgente, normal y baja. Agrega una regla para «Todos los demás casos».',
    );
  });

  it('una regla solo por tipo no cubre los demás tipos', () => {
    expect(uncoveredPriorities([rule(T.QUESTION, null)])).toHaveLength(5);
  });

  it('las reglas por tipo cubren si no falta ninguno; la PQR no cuenta', () => {
    const all = Object.values(T).filter((type) => type !== T.PQR);

    expect(uncoveredPriorities(all.map((type) => rule(type, null)))).toEqual([]);
    expect(uncoveredPriorities(all.slice(1).map((type) => rule(type, null)))).toHaveLength(5);
  });
});
