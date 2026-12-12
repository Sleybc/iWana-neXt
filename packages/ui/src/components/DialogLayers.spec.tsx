/** @jest-environment jsdom */
import { act, useRef, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from './Dialog';
import { ConfirmDialog } from './ConfirmDialog';
import { OperationalSidePeek } from './OperationalSidePeek';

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
const escape = () =>
  act(
    () =>
      void document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })),
  );
const render = (node: React.ReactNode) => act(() => root.render(node));
const dialogs = () => document.querySelectorAll('[role="dialog"], [role="alertdialog"]');
const veil = () => document.querySelector<HTMLElement>('[data-portal-veil]');
const mouseDown = (el: Element | null) =>
  act(() => void el?.dispatchEvent(new MouseEvent('mousedown', { bubbles: true })));

beforeEach(() => {
  frames = new Map();
  let frameId = 0;
  jest.spyOn(window, 'requestAnimationFrame').mockImplementation((callback) => {
    frames.set(++frameId, callback);
    return frameId;
  });
  jest.spyOn(window, 'cancelAnimationFrame').mockImplementation((id) => void frames.delete(id));
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  jest.restoreAllMocks();
});

function Stacked() {
  const [outer, setOuter] = useState(true);
  const [inner, setInner] = useState(true);
  return (
    <>
      <Dialog open={outer} onOpenChange={setOuter}>
        <DialogContent size="md">
          <DialogHeader>
            <DialogTitle>Externo</DialogTitle>
          </DialogHeader>
        </DialogContent>
      </Dialog>
      <Dialog open={inner} onOpenChange={setInner}>
        <DialogContent size="sm">
          <DialogHeader>
            <DialogTitle>Interno</DialogTitle>
          </DialogHeader>
        </DialogContent>
      </Dialog>
    </>
  );
}

describe('registro de capas (§3.16 requisitos 1-3)', () => {
  it('Escape cierra solo la capa superior', () => {
    render(<Stacked />);
    expect(dialogs()).toHaveLength(2);
    escape();
    expect(dialogs()).toHaveLength(1);
    expect(dialogs()[0]?.textContent).toContain('Externo');
    escape();
    expect(dialogs()).toHaveLength(0);
  });

  it('el candado de scroll sigue puesto hasta cerrar la última capa', () => {
    render(<Stacked />);
    expect(document.body.classList.contains('overflow-hidden')).toBe(true);
    expect(document.documentElement.style.scrollbarGutter).toBe('stable');
    escape();
    expect(document.body.classList.contains('overflow-hidden')).toBe(true);
    escape();
    expect(document.body.classList.contains('overflow-hidden')).toBe(false);
    expect(document.documentElement.style.scrollbarGutter).toBe('');
  });

  it('un diálogo sobre un side peek: Escape cierra el diálogo y el peek sigue con el scroll bloqueado', () => {
    const onPeek = jest.fn();
    render(
      <>
        <OperationalSidePeek open onOpenChange={onPeek} title="Ficha">
          <p>Contenido</p>
        </OperationalSidePeek>
        <Dialog defaultOpen>
          <DialogContent size="sm">
            <DialogTitle>Confirmar</DialogTitle>
          </DialogContent>
        </Dialog>
      </>,
    );
    escape();
    expect(dialogs()).toHaveLength(1);
    expect(onPeek).not.toHaveBeenCalled();
    expect(document.body.classList.contains('overflow-hidden')).toBe(true);
    escape();
    expect(onPeek).toHaveBeenCalledWith(false);
  });
});

describe('Dialog estructurado (§3.16)', () => {
  const structured = (props: { size?: 'sm' | 'md' | 'lg'; busy?: boolean; role?: string } = {}) => (
    <Dialog key={Math.random()} defaultOpen>
      <DialogContent
        size={props.size ?? 'md'}
        {...(props.busy ? { busy: true } : {})}
        {...(props.role ? { role: props.role } : {})}
      >
        <DialogHeader>
          <DialogTitle>Título</DialogTitle>
          <DialogDescription>Descripción</DialogDescription>
        </DialogHeader>
        <DialogBody>
          <input aria-label="Nombre" />
        </DialogBody>
        <DialogFooter>
          <button type="button">Guardar</button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );

  it('nombre accesible por título y descripción, y botón × «Cerrar»', () => {
    render(structured());
    const dialog = dialogs()[0] as HTMLElement;
    expect(dialog.getAttribute('aria-modal')).toBe('true');
    expect(document.getElementById(dialog.getAttribute('aria-labelledby') ?? '')?.textContent).toBe(
      'Título',
    );
    expect(
      document.getElementById(dialog.getAttribute('aria-describedby') ?? '')?.textContent,
    ).toBe('Descripción');
    const close = dialog.querySelector<HTMLButtonElement>('button[aria-label="Cerrar"]');
    expect(close).not.toBeNull();
    act(() => close?.click());
    expect(dialogs()).toHaveLength(0);
  });

  it('el foco inicial va al primer campo editable, no al ×', () => {
    render(structured());
    runFrames();
    expect(document.activeElement?.getAttribute('aria-label')).toBe('Nombre');
  });

  it('sin campos, el foco inicial es el × de la cabecera', () => {
    render(
      <Dialog defaultOpen>
        <DialogContent size="lg">
          <DialogHeader>
            <DialogTitle>Lectura</DialogTitle>
          </DialogHeader>
          <DialogBody>Texto</DialogBody>
        </DialogContent>
      </Dialog>,
    );
    runFrames();
    expect(document.activeElement?.getAttribute('aria-label')).toBe('Cerrar');
  });

  it('md y lg son hoja inferior bajo 640 px (asa, radio superior); sm sigue centrado', () => {
    render(structured({ size: 'md' }));
    let dialog = dialogs()[0] as HTMLElement;
    expect(dialog.className).toContain('max-sm:rounded-t-2xl');
    expect(dialog.className).toContain('max-sm:self-end');
    expect(dialog.querySelector('.h-1.w-10[aria-hidden="true"]')).not.toBeNull();
    render(structured({ size: 'sm' }));
    dialog = dialogs()[0] as HTMLElement;
    expect(dialog.className).not.toContain('max-sm:rounded-t-2xl');
    expect(dialog.querySelector('.h-1.w-10')).toBeNull();
  });

  it('busy: Escape, velo y × no cierran; el cuerpo queda inert y la superficie aria-busy', () => {
    render(structured({ busy: true }));
    const dialog = dialogs()[0] as HTMLElement;
    escape();
    mouseDown(veil());
    expect(dialogs()).toHaveLength(1);
    expect(dialog.getAttribute('aria-busy')).toBe('true');
    expect(dialog.querySelector<HTMLButtonElement>('button[aria-label="Cerrar"]')?.disabled).toBe(
      true,
    );
    expect(dialog.querySelector('input')?.closest('[inert]')).not.toBeNull();
  });

  it('el velo cierra un diálogo sin campos tocados y deja de cerrar tras editar uno', () => {
    render(structured());
    mouseDown(veil());
    expect(dialogs()).toHaveLength(0);

    render(structured({ size: 'sm' }));
    const input = document.querySelector<HTMLInputElement>('input') as HTMLInputElement;
    act(() => void input.dispatchEvent(new Event('input', { bubbles: true })));
    mouseDown(veil());
    expect(dialogs()).toHaveLength(1);
    escape(); // Escape sí cierra siempre, también con campos tocados
    expect(dialogs()).toHaveLength(0);
  });

  it('un alertdialog no se cierra con el velo', () => {
    render(structured({ role: 'alertdialog' }));
    mouseDown(veil());
    expect(dialogs()).toHaveLength(1);
    expect(dialogs()[0]?.getAttribute('role')).toBe('alertdialog');
  });

  it('el cuerpo que desplaza y no tiene controles enfocables es una región enfocable', () => {
    const scroll = jest.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockReturnValue(400);
    jest.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(100);
    render(
      <Dialog defaultOpen>
        <DialogContent size="lg">
          <DialogHeader>
            <DialogTitle>Lectura</DialogTitle>
          </DialogHeader>
          <DialogBody>Texto largo</DialogBody>
        </DialogContent>
      </Dialog>,
    );
    const body = Array.from(document.querySelectorAll<HTMLElement>('.overflow-y-auto'))[0];
    expect(body?.getAttribute('role')).toBe('region');
    expect(body?.tabIndex).toBe(0);
    expect(body?.getAttribute('aria-labelledby')).toBe(
      dialogs()[0]?.getAttribute('aria-labelledby'),
    );
    scroll.mockRestore();
  });

  it('sin size conserva el modo heredado y sin × en la cabecera', () => {
    render(
      <Dialog defaultOpen>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Heredado</DialogTitle>
          </DialogHeader>
        </DialogContent>
      </Dialog>,
    );
    expect(dialogs()[0]?.className).toContain('p-6');
    expect(dialogs()[0]?.querySelector('button[aria-label="Cerrar"]')).toBeNull();
  });
});

describe('foco de retorno (§3.16, requisito 4)', () => {
  type Kind = 'dialog' | 'confirm' | 'peek';

  function Harness({
    kind,
    showTrigger = true,
    withFallback = false,
  }: {
    kind: Kind;
    showTrigger?: boolean;
    withFallback?: boolean;
  }) {
    const [open, setOpen] = useState(false);
    const fallback = useRef<HTMLButtonElement>(null);
    const fallbackRef = withFallback ? fallback : undefined;
    return (
      <>
        <input aria-label="Otro" />
        <button ref={fallback} type="button">
          Respaldo
        </button>
        {showTrigger ? (
          <button type="button" onClick={() => setOpen(true)}>
            Abrir
          </button>
        ) : null}
        {kind === 'dialog' ? (
          <Dialog open={open} onOpenChange={setOpen}>
            <DialogContent
              size="sm"
              {...(fallbackRef ? { returnFocusFallbackRef: fallbackRef } : {})}
            >
              <DialogHeader>
                <DialogTitle>Capa</DialogTitle>
              </DialogHeader>
            </DialogContent>
          </Dialog>
        ) : null}
        {kind === 'confirm' ? (
          <ConfirmDialog
            open={open}
            onOpenChange={setOpen}
            title="¿Seguro?"
            description="Consecuencia"
            confirmLabel="Sí"
            onConfirm={() => setOpen(false)}
            {...(fallbackRef ? { returnFocusFallbackRef: fallbackRef } : {})}
          />
        ) : null}
        {kind === 'peek' ? (
          <OperationalSidePeek
            open={open}
            onOpenChange={setOpen}
            title="Ficha"
            {...(fallbackRef ? { returnFocusFallbackRef: fallbackRef } : {})}
          >
            <p>Contenido</p>
          </OperationalSidePeek>
        ) : null}
      </>
    );
  }

  const byText = (text: string) =>
    Array.from(document.querySelectorAll<HTMLButtonElement>('button')).find(
      (el) => el.textContent === text,
    ) as HTMLButtonElement;

  it.each<Kind>(['dialog', 'confirm', 'peek'])(
    '%s: vuelve al control pulsado aunque el clic no lo enfocó y el foco estuviera en otro sitio',
    (kind) => {
      render(<Harness kind={kind} />);
      const other = document.querySelector<HTMLInputElement>('input[aria-label="Otro"]');
      act(() => other?.focus());
      // `.click()` por script no enfoca el botón (Safari, táctil): el foco sigue en «Otro».
      act(() => byText('Abrir').click());
      expect(dialogs()).toHaveLength(1);
      runFrames();
      escape();
      expect(dialogs()).toHaveLength(0);
      expect(document.activeElement).toBe(byText('Abrir'));
    },
  );

  it('si el disparador ya no existe, va al destino de respaldo que declara la pantalla', () => {
    render(<Harness kind="dialog" withFallback />);
    act(() => byText('Abrir').click());
    render(<Harness kind="dialog" withFallback showTrigger={false} />);
    escape();
    expect(document.activeElement).toBe(byText('Respaldo'));
  });

  it('sin disparador, menú ni respaldo el foco va al <main> con tabindex -1, nunca a body', () => {
    const main = document.createElement('main');
    document.body.append(main);
    render(<Harness kind="dialog" />);
    act(() => byText('Abrir').click());
    render(<Harness kind="dialog" showTrigger={false} />);
    escape();
    expect(main.getAttribute('tabindex')).toBe('-1');
    expect(document.activeElement).toBe(main);
    main.remove();
  });

  it('si la pantalla movió el foco a propósito entre el clic y la apertura, ese elemento es el destino', () => {
    function FocusThenOpen({ autoFocusInside = false }: { autoFocusInside?: boolean }) {
      const [open, setOpen] = useState(false);
      return (
        <>
          <input id="buscador" aria-label="Buscador" />
          <button
            type="button"
            onClick={() => {
              document.getElementById('buscador')?.focus();
              setOpen(true);
            }}
          >
            Abrir
          </button>
          <Dialog open={open} onOpenChange={setOpen}>
            <DialogContent size="sm">
              <DialogHeader>
                <DialogTitle>Capa</DialogTitle>
              </DialogHeader>
              {autoFocusInside ? <input aria-label="Dentro" autoFocus /> : null}
            </DialogContent>
          </Dialog>
        </>
      );
    }
    render(<FocusThenOpen />);
    act(() => byText('Abrir').click());
    escape();
    expect(document.activeElement?.getAttribute('aria-label')).toBe('Buscador');

    // Un foco que cae dentro de la capa recién abierta (autofocus) no es destino de retorno:
    // se vuelve al control pulsado.
    render(<FocusThenOpen key="b" autoFocusInside />);
    act(() => byText('Abrir').click());
    escape();
    expect(document.activeElement).toBe(byText('Abrir'));
  });

  it('capas anidadas que se desmontan juntas: el último recurso (<main>) no pisa el foco ya devuelto al disparador', () => {
    const main = document.createElement('main');
    document.body.append(main);
    function Nested() {
      const [shown, setShown] = useState(false);
      const [confirming, setConfirming] = useState(false);
      return (
        <>
          <button type="button" onClick={() => setShown(true)}>
            Abrir
          </button>
          {shown ? (
            <Dialog open onOpenChange={() => setConfirming(true)}>
              <DialogContent>
                <DialogTitle>Cuenta creada</DialogTitle>
                <button type="button" onClick={() => setConfirming(true)}>
                  Cerrar
                </button>
              </DialogContent>
              <ConfirmDialog
                open={confirming}
                onOpenChange={setConfirming}
                title="¿Cerrar?"
                description="Consecuencia"
                confirmLabel="Cerrar definitivamente"
                onConfirm={() => setShown(false)}
              />
            </Dialog>
          ) : null}
        </>
      );
    }
    render(<Nested />);
    act(() => byText('Abrir').click());
    act(() => byText('Cerrar').click());
    act(() => byText('Cerrar definitivamente').click());
    expect(dialogs()).toHaveLength(0);
    expect(document.activeElement).toBe(byText('Abrir'));
    main.remove();
  });

  it('respeta el tabindex que ya tenga el <main>', () => {
    const main = document.createElement('main');
    main.setAttribute('tabindex', '0');
    document.body.append(main);
    render(<Harness kind="dialog" />);
    act(() => byText('Abrir').click());
    render(<Harness kind="dialog" showTrigger={false} />);
    escape();
    expect(main.getAttribute('tabindex')).toBe('0');
    expect(document.activeElement).toBe(main);
    main.remove();
  });

  it('un ítem de menú que se cierra devuelve el foco al botón que abrió el menú', () => {
    const menuButton = document.createElement('button');
    menuButton.setAttribute('aria-haspopup', 'menu');
    menuButton.setAttribute('aria-expanded', 'true');
    menuButton.textContent = 'Acciones';
    const menu = document.createElement('div');
    menu.setAttribute('role', 'menu');
    const item = document.createElement('button');
    item.setAttribute('role', 'menuitem');
    menu.append(item);
    document.body.append(menuButton, menu);

    function FromMenu() {
      const [open, setOpen] = useState(false);
      item.onclick = () => {
        // El menú se cierra y el ítem sale del DOM antes de que la capa se cierre.
        menu.remove();
        setOpen(true);
      };
      return (
        <Dialog open={open} onOpenChange={setOpen}>
          <DialogContent size="sm">
            <DialogHeader>
              <DialogTitle>Capa</DialogTitle>
            </DialogHeader>
          </DialogContent>
        </Dialog>
      );
    }
    render(<FromMenu />);
    act(() => item.click());
    expect(dialogs()).toHaveLength(1);
    escape();
    expect(document.activeElement).toBe(menuButton);
    menuButton.remove();
  });
});
