import {
  broadcastSessionIdentity,
  reloadConsoleAt,
  subscribeSessionIdentity,
} from './session-sync';

// jsdom no trae BroadcastChannel: doble mínimo, registrado antes del primer uso del módulo.
class ChannelDouble extends EventTarget {
  static instances: ChannelDouble[] = [];
  readonly postMessage = jest.fn();

  constructor(readonly name: string) {
    super();
    ChannelDouble.instances.push(this);
  }
}

function unloadIsBlocked(): boolean {
  const event = new Event('beforeunload', { cancelable: true });
  window.dispatchEvent(event);
  return event.defaultPrevented;
}

function restore(persisted: boolean): void {
  window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted }));
}

describe('aviso de sesión entre pestañas', () => {
  beforeAll(() => Object.assign(globalThis, { BroadcastChannel: ChannelDouble }));
  afterAll(() => Reflect.deleteProperty(globalThis, 'BroadcastChannel'));

  it('usa un canal propio, envía solo el id o null y deja de escuchar', () => {
    const listener = jest.fn();
    const unsubscribe = subscribeSessionIdentity(listener);
    broadcastSessionIdentity('persona-1');
    broadcastSessionIdentity(null);

    const channel = ChannelDouble.instances[0]!;
    expect(ChannelDouble.instances).toHaveLength(1);
    expect(channel.name).toBe('iwana-console-auth');
    expect(channel.postMessage.mock.calls).toEqual([['persona-1'], [null]]);

    channel.dispatchEvent(new MessageEvent('message', { data: 'persona-2' }));
    unsubscribe();
    channel.dispatchEvent(new MessageEvent('message', { data: 'persona-3' }));
    expect(listener.mock.calls).toEqual([['persona-2']]);
  });
});

// Los casos van en orden: la recarga forzada no se deshace dentro del documento.
describe('reloadConsoleAt', () => {
  // jsdom no navega: cada `replace` o `reload` avisa por console.error y sigue.
  let consoleError: jest.SpyInstance;
  beforeEach(() => {
    consoleError = jest.spyOn(console, 'error').mockImplementation(() => undefined);
  });
  afterEach(() => consoleError.mockRestore());

  it('sin recarga forzada, restaurar desde la caché de página no recarga', () => {
    restore(true);

    expect(consoleError).not.toHaveBeenCalled();
    expect(document.documentElement.style.visibility).toBe('');
  });

  it('una recarga normal pregunta; la forzada no deja preguntar a ninguna guardia', () => {
    const guard = jest.fn((event: Event) => event.preventDefault());
    window.addEventListener('beforeunload', guard);

    expect(unloadIsBlocked()).toBe(true);
    guard.mockClear();

    reloadConsoleAt('/dashboard');

    expect(unloadIsBlocked()).toBe(false);
    expect(guard).not.toHaveBeenCalled();
    window.removeEventListener('beforeunload', guard);
  });

  it('oculta el documento y recarga solo si la caché de página lo restaura', () => {
    expect(document.documentElement.style.visibility).toBe('hidden');

    restore(false);
    expect(consoleError).not.toHaveBeenCalled();

    restore(true);
    expect(consoleError).toHaveBeenCalledTimes(1);
  });
});
