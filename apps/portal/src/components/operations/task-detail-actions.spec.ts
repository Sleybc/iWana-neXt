// CA-6: acciones de §6.1 por estado y permiso (spec 2027-01-01).
import { TaskExecutionMode, TaskStatus, TaskType } from '@iwana/shared';
import {
  getOpenWorkWarning,
  getTaskActions,
  type TaskAction,
  type TaskActionInput,
} from './task-detail-actions';

const NONE = {
  transition: false,
  transitionAssigned: false,
  manage: false,
  readUsers: false,
  requestVisit: false,
};

const PROFILES: Record<string, { can: TaskActionInput['can']; isOwn: boolean }> = {
  T: { can: { ...NONE, transition: true }, isOwn: false },
  'A propia': { can: { ...NONE, transitionAssigned: true }, isOwn: true },
  'A ajena': { can: { ...NONE, transitionAssigned: true }, isOwn: false },
  G: { can: { ...NONE, manage: true, readUsers: true }, isOwn: false },
  V: { can: { ...NONE, requestVisit: true }, isOwn: false },
  'sin permisos': { can: NONE, isOwn: true },
};

const BASE: TaskActionInput = {
  status: TaskStatus.OPEN,
  type: TaskType.FIELD_VISIT,
  executionMode: TaskExecutionMode.FIELD_SERVICE,
  isOwn: false,
  can: NONE,
  visit: 'none',
  order: 'none',
  canOpenOrder: true,
};

const name = (action: TaskAction) => (action.kind === 'transition' ? action.to : action.kind);

function summary(input: TaskActionInput): string {
  const { primary, menu, canCancel } = getTaskActions(input);
  return [
    primary ? name(primary) : '-',
    menu.map(name).join(',') || '-',
    canCancel ? 'cancel' : '-',
  ].join(' | ');
}

// primaria | «Más acciones» | cancelar
const EXPECTED: Record<TaskStatus, Record<string, string>> = {
  OPEN: {
    T: 'IN_PROGRESS | READY,PENDING_INTERNAL,PENDING_EXTERNAL,BLOCKED | cancel',
    'A propia': 'IN_PROGRESS | PENDING_INTERNAL,PENDING_EXTERNAL,BLOCKED | -',
    V: 'requestVisit | - | -',
  },
  READY: {
    T: 'IN_PROGRESS | SCHEDULED,BLOCKED | cancel',
    'A propia': 'IN_PROGRESS | BLOCKED | -',
    V: 'requestVisit | - | -',
  },
  SCHEDULED: {
    T: 'IN_PROGRESS | BLOCKED | cancel',
    'A propia': 'IN_PROGRESS | BLOCKED | -',
    V: '- | requestVisit | -',
  },
  IN_PROGRESS: {
    T: 'RESOLVED | PENDING_INTERNAL,PENDING_EXTERNAL,BLOCKED | cancel',
    'A propia': 'RESOLVED | PENDING_INTERNAL,PENDING_EXTERNAL,BLOCKED | -',
    V: '- | requestVisit | -',
  },
  PENDING_INTERNAL: {
    T: 'IN_PROGRESS | READY,BLOCKED | cancel',
    'A propia': 'IN_PROGRESS | BLOCKED | -',
    V: '- | requestVisit | -',
  },
  PENDING_EXTERNAL: {
    T: 'IN_PROGRESS | READY,BLOCKED | cancel',
    'A propia': 'IN_PROGRESS | BLOCKED | -',
    V: '- | requestVisit | -',
  },
  BLOCKED: {
    T: 'IN_PROGRESS | READY | cancel',
    'A propia': 'IN_PROGRESS | - | -',
    V: '- | requestVisit | -',
  },
  RESOLVED: {},
  CANCELLED: {},
};

const TERMINAL = new Set<TaskStatus>([TaskStatus.RESOLVED, TaskStatus.CANCELLED]);

describe('getTaskActions', () => {
  it.each(
    Object.values(TaskStatus).flatMap((status) =>
      Object.keys(PROFILES).map((profile) => [status, profile] as const),
    ),
  )('%s con %s', (status, profile) => {
    const gestion = !TERMINAL.has(status) && profile === 'G' ? '- | edit,reassign | -' : null;
    const expected = EXPECTED[status][profile] ?? gestion ?? '- | - | -';

    expect(summary({ ...BASE, ...PROFILES[profile]!, status })).toBe(expected);
  });

  const all = {
    ...BASE,
    can: {
      transition: true,
      transitionAssigned: false,
      manage: true,
      readUsers: false,
      requestVisit: true,
    },
  };

  it('reasignar exige además consultar usuarios', () => {
    expect(summary({ ...all, visit: 'open' })).toBe(
      'IN_PROGRESS | READY,PENDING_INTERNAL,PENDING_EXTERNAL,BLOCKED,edit | cancel',
    );
  });

  it('con orden abierta la primaria es abrirla y la transición baja al menú', () => {
    expect(summary({ ...all, status: TaskStatus.IN_PROGRESS, visit: 'open', order: 'open' })).toBe(
      'openOrder | PENDING_INTERNAL,PENDING_EXTERNAL,RESOLVED,BLOCKED,edit | cancel',
    );
  });

  it('en modo programado también ofrece pedir visita como primaria', () => {
    const actions = getTaskActions({ ...all, executionMode: TaskExecutionMode.SCHEDULED });
    expect(actions.primary).toEqual({ kind: 'requestVisit' });
  });

  it('sin permiso de transición y fuera de «En progreso», la orden abierta se sigue ofreciendo', () => {
    expect(summary({ ...BASE, status: TaskStatus.PENDING_EXTERNAL, order: 'open' })).toBe(
      'openOrder | - | -',
    );
  });

  it('una orden abierta sin enlace no quita la transición primaria', () => {
    expect(
      getTaskActions({
        ...all,
        status: TaskStatus.IN_PROGRESS,
        order: 'open',
        canOpenOrder: false,
      }).primary,
    ).toEqual({ kind: 'transition', to: TaskStatus.RESOLVED });
  });

  it.each([TaskStatus.OPEN, TaskStatus.READY])(
    'en %s la orden abierta gana a «Pedir visita», que baja al menú',
    (status) => {
      const actions = getTaskActions({ ...all, status, order: 'open' });
      expect(actions.primary).toEqual({ kind: 'openOrder' });
      expect(actions.menu.map(name)).toContain('requestVisit');
    },
  );

  it('al pedir visita como primaria, la transición baja al menú', () => {
    expect(summary(all)).toBe(
      'requestVisit | IN_PROGRESS,READY,PENDING_INTERNAL,PENDING_EXTERNAL,BLOCKED,edit | cancel',
    );
  });

  it('mientras se consulta no pinta primaria ni ofrece pedir visita', () => {
    const actions = getTaskActions({ ...all, visit: 'loading' });
    expect(actions.pending).toBe(true);
    expect(actions.primary).toBeNull();
    expect(actions.menu.map(name)).not.toContain('requestVisit');
    expect(actions.menu.map(name)).not.toContain(TaskStatus.IN_PROGRESS);
  });

  it.each([
    ['la consulta no respondió', { visit: 'unknown' as const }],
    ['el tipo no admite visita', { type: TaskType.COLLECTION }],
    ['no es programada ni de campo', { executionMode: TaskExecutionMode.IMMEDIATE }],
  ])('no ofrece pedir visita si %s', (_name, patch) => {
    const actions = getTaskActions({ ...all, ...patch });
    expect([actions.primary, ...actions.menu].map((a) => a && name(a))).not.toContain(
      'requestVisit',
    );
  });

  it.each([
    ['open', 'open', 'both'],
    ['open', 'unknown', 'visit'],
    ['loading', 'open', 'order'],
    ['none', 'none', null],
    ['unknown', 'none', 'unknown'],
    ['none', 'loading', 'unknown'],
  ] as const)('aviso con visita %s y orden %s', (visit, order, expected) => {
    expect(getOpenWorkWarning(TaskType.FIELD_VISIT, visit, order)).toBe(expected);
  });

  it('sin tipo de campo y sin nada abierto no hay aviso', () => {
    expect(getOpenWorkWarning(TaskType.BACKOFFICE, 'none', 'unknown')).toBeNull();
  });
});
