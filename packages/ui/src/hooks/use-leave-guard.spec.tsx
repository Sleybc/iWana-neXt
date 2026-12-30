/** @jest-environment jsdom */
import { act, StrictMode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { guardLeave, useLeaveGuard } from './use-leave-guard';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;
let frames: Map<number, FrameRequestCallback>;

const runFrames = () =>
  act(() => {
    const pending = Array.from(frames.values());
    frames.clear();
    pending.forEach((callback) => callback(0));
  });

const alertDialog = () => document.querySelector<HTMLElement>('[role="alertdialog"]');
const button = (name: string) =>
  Array.from(document.querySelectorAll<HTMLButtonElement>('button')).find(
    (el) => el.textContent === name,
  ) as HTMLButtonElement;
const link = () => container.querySelector('a') as HTMLAnchorElement;
const isSentinel = () =>
  (window.history.state as Record<string, unknown> | null)?.__iwanaLeaveGuard === true;

/** Espera el `popstate` que provoca un recorrido de historial (jsdom lo dispara en otra tarea). */
async function traverse(run: () => void) {
  const done = new Promise<void>((resolve) =>
    window.addEventListener('popstate', () => resolve(), { once: true }),
  );
  run();
  await act(async () => {
    await done;
  });
  runFrames();
}

function TwoForms({ a, b }: { a: boolean; b: boolean }) {
  const first = useLeaveGuard(a);
  const second = useLeaveGuard(b);
  return (
    <>
      {first.dialog}
      {second.dialog}
    </>
  );
}

/**
 * Deja correr los recorridos de historial pendientes, lleguen uno o varios. jsdom encadena dos
 * temporizadores por recorrido: con uno solo de 30 ms, una pausa del proceso lo vencía antes que al
 * segundo y el `popstate` se colaba en el caso siguiente.
 */
async function settle() {
  await act(async () => {
    for (let step = 0; step < 6; step += 1) {
      await new Promise<void>((resolve) => setTimeout(resolve, 5));
    }
  });
  runFrames();
}

function Harness({
  dirty,
  onNavigate,
  href = '/destino',
}: {
  dirty: boolean;
  onNavigate: (to: string) => void;
  href?: string;
}) {
  const { guarded, dialog } = useLeaveGuard(dirty);
  return (
    <>
      <a
        href={href}
        onClick={(event) => {
          event.preventDefault();
          onNavigate(new URL(event.currentTarget.href).pathname);
        }}
      >
        Ir al destino
      </a>
      <button type="button" onClick={() => guarded(() => onNavigate('cancelar'))}>
        Cancelar
      </button>
      {dialog}
    </>
  );
}

function render(
  dirty: boolean,
  onNavigate: jest.Mock<(to: string) => void> = jest.fn<(to: string) => void>(),
  href?: string,
) {
  act(() =>
    root.render(<Harness dirty={dirty} onNavigate={onNavigate} {...(href ? { href } : {})} />),
  );
  runFrames();
  return onNavigate;
}

beforeEach(() => {
  frames = new Map();
  let frameId = 0;
  jest.spyOn(window, 'requestAnimationFrame').mockImplementation((callback) => {
    frames.set(++frameId, callback);
    return frameId;
  });
  jest.spyOn(window, 'cancelAnimationFrame').mockImplementation((id) => void frames.delete(id));
  window.history.pushState({}, '', '/inicio');
  window.history.pushState({}, '', '/ficha');
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});

afterEach(async () => {
  jest.useRealTimers();
  act(() => root.unmount());
  // El desmontaje retira la centinela: se deja llegar su `popstate` antes del caso siguiente.
  await settle();
  container.remove();
  jest.restoreAllMocks();
});

describe('useLeaveGuard (§3.41.6)', () => {
  it('CA-4: sin dirty no hay diálogo, ni centinela, ni aviso nativo, ni intercepción', () => {
    const before = window.history.length;
    const onNavigate = render(false);
    expect(alertDialog()).toBeNull();
    expect(window.history.length).toBe(before);
    expect(isSentinel()).toBe(false);
    const unload = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(unload);
    expect(unload.defaultPrevented).toBe(false);
    act(() => link().click());
    expect(onNavigate).toHaveBeenCalledWith('/destino');
    expect(alertDialog()).toBeNull();
  });

  it('CA-1: con dirty, cerrar la pestaña dispara beforeunload', () => {
    render(true);
    const unload = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(unload);
    expect(unload.defaultPrevented).toBe(true);
  });

  it('CA-2: con dirty, un clic en un enlace interno abre el diálogo y no navega', () => {
    const onNavigate = render(true);
    act(() => link().click());
    runFrames();
    expect(onNavigate).not.toHaveBeenCalled();
    const dialog = alertDialog();
    expect(dialog?.textContent).toContain('¿Salir sin guardar?');
    expect(dialog?.textContent).toContain('Los cambios de este formulario se perderán.');
    expect(document.activeElement).toBe(button('Seguir editando'));
  });

  it('CA-3: «Seguir editando» devuelve el foco al enlace y «Salir sin guardar» navega una vez', () => {
    const onNavigate = render(true);
    link().focus();
    act(() => link().click());
    runFrames();
    act(() => button('Seguir editando').click());
    runFrames();
    expect(alertDialog()).toBeNull();
    expect(onNavigate).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(link());

    act(() => link().click());
    runFrames();
    return (async () => {
      await traverseConfirm(() => button('Salir sin guardar').click());
      expect(onNavigate).toHaveBeenCalledTimes(1);
      expect(onNavigate).toHaveBeenCalledWith('/destino');
    })();
  });

  it('no intercepta enlaces con modificador, descarga, otra pestaña, otro origen ni la misma página', () => {
    const onNavigate = render(true, jest.fn<(to: string) => void>(), 'https://otro.example/x');
    act(() => link().click());
    expect(onNavigate).toHaveBeenCalledTimes(1);
    expect(alertDialog()).toBeNull();

    render(true, onNavigate, '/ficha');
    act(() => link().click());
    expect(alertDialog()).toBeNull();

    render(true, onNavigate, '/destino');
    act(() => {
      link().dispatchEvent(
        new MouseEvent('click', { bubbles: true, cancelable: true, button: 0, ctrlKey: true }),
      );
    });
    expect(alertDialog()).toBeNull();
  });

  it('con dirty se pone una sola centinela de la misma URL y sin dirty se retira', async () => {
    const before = window.history.length;
    render(true);
    expect(window.history.length).toBe(before + 1);
    expect(isSentinel()).toBe(true);
    expect(window.location.pathname).toBe('/ficha');

    await traverse(() => render(false));
    expect(isSentinel()).toBe(false);
    expect(window.location.pathname).toBe('/ficha');
  });

  it('CA-5: «atrás» pasa por la guardia, y «Seguir editando» seguido de otro «atrás» la repite sin duplicar entradas', async () => {
    render(true);
    const length = window.history.length;

    await traverse(() => window.history.back());
    expect(alertDialog()).not.toBeNull();
    expect(window.location.pathname).toBe('/ficha');
    expect(isSentinel()).toBe(true);
    expect(window.history.length).toBe(length);

    act(() => button('Seguir editando').click());
    runFrames();
    expect(alertDialog()).toBeNull();

    await traverse(() => window.history.back());
    expect(alertDialog()).not.toBeNull();
    expect(window.location.pathname).toBe('/ficha');
    expect(window.history.length).toBe(length);
  });

  it('CA-5: confirmar «atrás» vuelve a la página anterior, no a una copia de la actual', async () => {
    render(true);
    await traverse(() => window.history.back());
    await traverseConfirm(() => button('Salir sin guardar').click());
    expect(window.location.pathname).toBe('/inicio');
  });

  it('confirmar un enlace retira la centinela antes de salir: «atrás» desde el destino cae en la página', async () => {
    const onNavigate = jest.fn<(to: string) => void>((to) => window.history.pushState({}, '', to));
    render(true, onNavigate);
    const length = window.history.length;
    act(() => link().click());
    runFrames();
    await traverseConfirm(() => button('Salir sin guardar').click());
    expect(window.location.pathname).toBe('/destino');
    expect(window.history.length).toBe(length);

    await traverse(() => window.history.back());
    expect(window.location.pathname).toBe('/ficha');
    expect(isSentinel()).toBe(false);
  });

  it('si los cambios desaparecen con el diálogo abierto (se guardó o se cerró la pantalla), el diálogo se va', async () => {
    render(true);
    act(() => button('Cancelar').click());
    runFrames();
    expect(alertDialog()).not.toBeNull();
    await traverse(() => render(false));
    expect(alertDialog()).toBeNull();
  });

  it('guarded(go): sin dirty ejecuta go; con dirty pregunta y, al confirmar, ejecuta go una vez', async () => {
    const onNavigate = render(false);
    act(() => button('Cancelar').click());
    expect(onNavigate).toHaveBeenCalledWith('cancelar');

    onNavigate.mockClear();
    render(true, onNavigate);
    act(() => button('Cancelar').click());
    runFrames();
    expect(onNavigate).not.toHaveBeenCalled();
    expect(alertDialog()).not.toBeNull();
    await traverseConfirm(() => button('Salir sin guardar').click());
    expect(onNavigate).toHaveBeenCalledTimes(1);
    expect(onNavigate).toHaveBeenCalledWith('cancelar');
  });

  it('guardLeave pasa por la guardia activa y, sin cambios o sin guardia, sale al instante', async () => {
    const proceed = jest.fn();
    expect(guardLeave(proceed)).toBe(false);
    expect(proceed).toHaveBeenCalledTimes(1);

    render(false);
    expect(guardLeave(proceed)).toBe(false);
    expect(proceed).toHaveBeenCalledTimes(2);

    render(true);
    proceed.mockClear();
    let intercepted = false;
    act(() => {
      intercepted = guardLeave(proceed);
    });
    expect(intercepted).toBe(true);
    runFrames();
    expect(proceed).not.toHaveBeenCalled();
    await traverseConfirm(() => button('Salir sin guardar').click());
    expect(proceed).toHaveBeenCalledTimes(1);
  });

  it('en StrictMode el montaje doble no abre el diálogo ni deja la centinela repetida', async () => {
    const before = window.history.length;
    act(() =>
      root.render(
        <StrictMode>
          <Harness dirty onNavigate={jest.fn()} />
        </StrictMode>,
      ),
    );
    // El retiro del montaje simulado produce un `popstate` propio: no debe tomarse por «atrás».
    // Es un recorrido de historial de otra tarea; se deja correr antes de comprobar.
    await act(async () => {
      await new Promise<void>((resolve) => setTimeout(resolve, 30));
    });
    runFrames();
    expect(alertDialog()).toBeNull();
    expect(isSentinel()).toBe(true);
    expect(window.history.length).toBeLessThanOrEqual(before + 2);
  });

  it('al desmontar con cambios retira la centinela y no deja escuchas', async () => {
    render(true);
    expect(isSentinel()).toBe(true);
    await traverse(() => act(() => root.unmount()));
    expect(isSentinel()).toBe(false);
    root = createRoot(container);
    const unload = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(unload);
    expect(unload.defaultPrevented).toBe(false);
  });

  it('dirty que vuelve antes del popstate propio no pregunta y deja una sola centinela', async () => {
    const before = window.history.length;
    render(true);
    render(false);
    render(true);
    await settle();
    expect(alertDialog()).toBeNull();
    expect(isSentinel()).toBe(true);
    expect(window.history.length).toBe(before + 1);

    // Un «atrás» real sí pregunta, y confirmarlo cae en la página anterior.
    await traverse(() => window.history.back());
    expect(alertDialog()).not.toBeNull();
    await traverseConfirm(() => button('Salir sin guardar').click());
    expect(window.location.pathname).toBe('/inicio');
  });

  it('varias alternancias seguidas acaban con una centinela y sin diálogo', async () => {
    const before = window.history.length;
    for (const dirty of [true, false, true, false, true, false, true]) render(dirty);
    await settle();
    expect(alertDialog()).toBeNull();
    expect(isSentinel()).toBe(true);
    expect(window.history.length).toBe(before + 1);
  });

  it('dirty que queda en false antes del popstate no repone la centinela', async () => {
    render(true);
    render(false);
    render(true);
    render(false);
    await settle();
    expect(alertDialog()).toBeNull();
    expect(isSentinel()).toBe(false);
    expect(window.location.pathname).toBe('/ficha');
  });

  it('desmontar con la retirada en vuelo no repone nada ni deja la marca colgada', async () => {
    render(true);
    render(false);
    render(true);
    act(() => root.unmount());
    await settle();
    expect(isSentinel()).toBe(false);

    root = createRoot(container);
    render(true);
    expect(isSentinel()).toBe(true);
    await traverse(() => window.history.back());
    expect(alertDialog()).not.toBeNull();
  });

  it('si el popstate propio no llega, la marca caduca y la centinela se repone', async () => {
    jest.useFakeTimers();
    render(true);
    const go = jest.spyOn(window.history, 'go').mockImplementation(() => undefined);
    render(false);
    window.history.replaceState({}, '', '/ficha');
    render(true);
    expect(isSentinel()).toBe(false);
    act(() => jest.advanceTimersByTime(1000));
    expect(isSentinel()).toBe(true);
    go.mockRestore();
  });

  it('dos formularios con cambios: al guardar uno, el «atrás» del otro sigue preguntando', async () => {
    const forms = (a: boolean) => {
      act(() => root.render(<TwoForms a={a} b />));
      runFrames();
    };
    forms(true);
    forms(false);
    await settle();

    await traverse(() => window.history.back());
    expect(alertDialog()).not.toBeNull();
    expect(window.location.pathname).toBe('/ficha');
    await traverseConfirm(() => button('Salir sin guardar').click());
    expect(window.location.pathname).toBe('/inicio');
  });

  it('«Salir sin guardar» con un popstate lento ejecuta la salida cuando llega, una sola vez', async () => {
    const onNavigate = render(true);
    act(() => button('Cancelar').click());
    runFrames();
    jest.useFakeTimers();
    const go = window.history.go.bind(window.history);
    const spy = jest.spyOn(window.history, 'go').mockImplementation(() => undefined);
    act(() => button('Salir sin guardar').click());
    act(() => jest.advanceTimersByTime(1500));
    expect(onNavigate).not.toHaveBeenCalled();

    jest.useRealTimers();
    spy.mockRestore();
    await traverse(() => go(-1));
    await settle();
    expect(onNavigate).toHaveBeenCalledTimes(1);
  });
});

/** Confirmar retira la centinela con un recorrido de historial; se espera su `popstate`. */
async function traverseConfirm(confirm: () => void) {
  await traverse(() => act(confirm));
}
