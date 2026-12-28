import { reloadPortalAt } from './tenant-resolution';

function unloadIsBlocked(): boolean {
  const event = new Event('beforeunload', { cancelable: true });
  window.dispatchEvent(event);
  return event.defaultPrevented;
}

function restore(persisted: boolean): void {
  window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted }));
}

// Los casos van en orden: la recarga forzada no se deshace dentro del documento.
describe('reloadPortalAt', () => {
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

    reloadPortalAt('/dashboard');

    expect(unloadIsBlocked()).toBe(false);
    expect(guard).not.toHaveBeenCalled();

    window.removeEventListener('beforeunload', guard);
  });

  it('oculta el documento y recarga solo si la caché de página lo restaura', () => {
    expect(document.documentElement.style.visibility).toBe('hidden');
    consoleError.mockClear();

    restore(false);
    expect(consoleError).not.toHaveBeenCalled();

    restore(true);
    expect(consoleError).toHaveBeenCalledTimes(1);
  });
});
