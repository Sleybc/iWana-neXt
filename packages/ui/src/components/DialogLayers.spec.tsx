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
import { Select } from './Select';
import { DatePicker } from './DatePicker';
import { Switch } from './Switch';
import { SegmentedControl } from './SegmentedControl';
import { MultiSelect } from './MultiSelect';
import { useMarkTouched } from '../index';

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

  describe('el cuerpo desplazable mide lo que Tab alcanza (WCAG 2.1.1)', () => {
    beforeEach(() => {
      jest.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockReturnValue(400);
      jest.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(100);
    });

    const reading = (children: React.ReactNode, busy = false) => (
      <Dialog defaultOpen>
        <DialogContent size="lg" busy={busy}>
          <DialogHeader>
            <DialogTitle>Lectura</DialogTitle>
          </DialogHeader>
          <DialogBody>{children}</DialogBody>
        </DialogContent>
      </Dialog>
    );
    const body = () => document.querySelector('[role="dialog"] .overflow-y-auto') as HTMLElement;

    it('vuelve a medir cuando un hijo cambia su contenido por su cuenta', async () => {
      let load: (node: React.ReactNode) => void = () => undefined;
      function Async() {
        const [node, setNode] = useState<React.ReactNode>(<button>Cargando</button>);
        load = setNode;
        return <>{node}</>;
      }
      render(reading(<Async />));
      expect(body().hasAttribute('tabindex')).toBe(false);
      await act(async () => load(<p>Texto largo</p>));
      expect(body().getAttribute('tabindex')).toBe('0');
    });

    it('no cuenta controles `hidden` ni `inert`', () => {
      render(
        reading(
          <>
            <button hidden>Oculto</button>
            <div ref={(node) => node?.setAttribute('inert', '')}>
              <button>Inerte</button>
            </div>
          </>,
        ),
      );
      expect(body().getAttribute('tabindex')).toBe('0');
    });

    it('no cuenta los de un `<fieldset disabled>`', () => {
      render(
        reading(
          <fieldset disabled>
            <input aria-label="Nombre" />
          </fieldset>,
        ),
      );
      expect(body().getAttribute('tabindex')).toBe('0');
    });

    it('un fieldset habilitado no añade parada de Tab', () => {
      render(
        reading(
          <fieldset>
            <input aria-label="Nombre" />
          </fieldset>,
        ),
      );
      expect(body().hasAttribute('tabindex')).toBe(false);
    });

    it('con `busy` el cuerpo inerte no cambia su `tabindex` y vuelve a medir al terminar', async () => {
      const content = <input aria-label="Nombre" />;
      function Harness({ busy }: { busy: boolean }) {
        return reading(content, busy);
      }
      render(<Harness busy={false} />);
      const seen: string[] = [];
      const watcher = new MutationObserver((records) =>
        records.forEach((record) => seen.push(record.attributeName ?? '')),
      );
      watcher.observe(body(), { attributes: true, attributeFilter: ['tabindex', 'role'] });
      await act(async () => root.render(<Harness busy />));
      expect(body().hasAttribute('inert')).toBe(true);
      expect(body().hasAttribute('tabindex')).toBe(false);
      await act(async () => root.render(<Harness busy={false} />));
      expect(seen).toEqual([]);
      watcher.disconnect();
      expect(body().hasAttribute('tabindex')).toBe(false);
    });
  });

  // Modo heredado retirado (ola 6a): sin `size` el diálogo es `sm` estructurado, con ×.
  it('sin size es sm estructurado: sin relleno propio y con × en la cabecera', () => {
    render(
      <Dialog defaultOpen>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Sin tamaño</DialogTitle>
          </DialogHeader>
        </DialogContent>
      </Dialog>,
    );
    expect(dialogs()[0]?.className).toContain('p-0');
    expect(dialogs()[0]?.className).not.toContain('p-6');
    expect(dialogs()[0]?.querySelector('button[aria-label="Cerrar"]')).not.toBeNull();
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

describe('OperationalSidePeek: velo y campos tocados (§3.16, requisito 5)', () => {
  const peek = (onOpenChange: (open: boolean) => void) => (
    <OperationalSidePeek open onOpenChange={onOpenChange} title="Ficha">
      <input aria-label="Nombre" />
    </OperationalSidePeek>
  );

  it('el velo sin campos tocados cierra', async () => {
    const onOpenChange = jest.fn();
    render(peek(onOpenChange));
    mouseDown(veil());
    await act(async () => {});
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it('el velo con campos tocados queda inerte y Escape sí cierra', async () => {
    const onOpenChange = jest.fn();
    render(peek(onOpenChange));
    const input = document.querySelector<HTMLInputElement>('input') as HTMLInputElement;
    act(() => void input.dispatchEvent(new Event('input', { bubbles: true })));
    mouseDown(veil());
    await act(async () => {});
    expect(onOpenChange).not.toHaveBeenCalled();
    escape();
    await act(async () => {});
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it('reabrir limpia la marca de campos tocados', async () => {
    const onOpenChange = jest.fn();
    render(peek(onOpenChange));
    const input = document.querySelector<HTMLInputElement>('input') as HTMLInputElement;
    act(() => void input.dispatchEvent(new Event('input', { bubbles: true })));
    render(
      <OperationalSidePeek open={false} onOpenChange={onOpenChange} title="Ficha">
        <input aria-label="Nombre" />
      </OperationalSidePeek>,
    );
    render(peek(onOpenChange));
    mouseDown(veil());
    await act(async () => {});
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });
});

/** Nombre por `aria-labelledby` (la × se referencia a sí misma: aporta su `aria-label`). */
const nameOf = (el: Element): string =>
  (el.getAttribute('aria-labelledby') ?? '')
    .split(' ')
    .filter(Boolean)
    .map((id) => {
      const node = document.getElementById(id);
      return node === el ? node.getAttribute('aria-label') : node?.textContent;
    })
    .join(' ') ||
  el.getAttribute('aria-label') ||
  '';

describe('La × de `DialogHeader` y de `OperationalSidePeek`: «Cerrar {título}» (§3.16, v2.35 E1)', () => {
  const dialog = (closeLabel?: string) => (
    <Dialog defaultOpen>
      <DialogContent size="md">
        <DialogHeader {...(closeLabel ? { closeLabel } : {})}>
          <DialogTitle>Más filtros</DialogTitle>
        </DialogHeader>
        <DialogFooter>
          <button type="button">Cerrar</button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
  const closeX = () => document.querySelector<HTMLButtonElement>('button[aria-label^="Cerrar"]')!;

  it('el Dialog nombra la × con el título y no repite el nombre del pie «Cerrar»', () => {
    render(dialog());
    expect(nameOf(closeX())).toBe('Cerrar Más filtros');
    expect(nameOf(document.querySelectorAll('button')[1] as Element)).not.toBe(
      'Cerrar Más filtros',
    );
  });

  it('closeLabel sustituye el nombre y retira aria-labelledby', () => {
    render(dialog('Cerrar filtros'));
    const close = closeX();
    expect(close.getAttribute('aria-label')).toBe('Cerrar filtros');
    expect(close.hasAttribute('aria-labelledby')).toBe(false);
  });

  it('el side peek nombra la × con su título y admite closeLabel', () => {
    render(
      <OperationalSidePeek open onOpenChange={jest.fn()} title="Detalle del contrato">
        <p>Cuerpo</p>
      </OperationalSidePeek>,
    );
    expect(nameOf(closeX())).toBe('Cerrar Detalle del contrato');
    render(
      <OperationalSidePeek
        open
        onOpenChange={jest.fn()}
        title="Detalle del contrato"
        closeLabel="Cerrar detalle"
      >
        <p>Cuerpo</p>
      </OperationalSidePeek>,
    );
    expect(closeX().getAttribute('aria-label')).toBe('Cerrar detalle');
    expect(closeX().hasAttribute('aria-labelledby')).toBe(false);
  });
});

/** Controles reales del DS que no despachan `input`/`change` DOM: cada uno marca por `useMarkTouched`. */
function SelectField() {
  const [value, setValue] = useState('a');
  return (
    <Select
      label="Método"
      value={value}
      onChange={(event) => setValue(event.target.value)}
      options={[
        { value: 'a', label: 'Uno' },
        { value: 'b', label: 'Dos' },
      ]}
    />
  );
}
function DateField() {
  const [value, setValue] = useState<Date | undefined>(new Date(2026, 0, 15));
  return <DatePicker label="Fecha" value={value} onChange={setValue} />;
}
function SwitchField() {
  const [checked, setChecked] = useState(false);
  return <Switch aria-label="Activo" checked={checked} onCheckedChange={setChecked} />;
}
function SegmentedField() {
  const [value, setValue] = useState('a');
  return (
    <SegmentedControl
      aria-label="Vista"
      value={value}
      onValueChange={setValue}
      options={[
        { value: 'a', label: 'Uno' },
        { value: 'b', label: 'Dos' },
      ]}
    />
  );
}
function MultiField() {
  const [value, setValue] = useState<string[]>([]);
  return (
    <MultiSelect
      label="Varios"
      value={value}
      onChange={setValue}
      options={[{ value: 'a', label: 'Uno' }]}
    />
  );
}

const click = (el: Element | null | undefined) => act(() => void (el as HTMLElement).click());
const q = <T extends Element>(selector: string) => document.querySelector<T>(selector);

const touchControls: Array<[string, () => React.ReactNode, () => void]> = [
  [
    'Select',
    () => <SelectField />,
    () => {
      click(q('[role="combobox"]'));
      click(q('[role="option"]:not([aria-selected="true"])'));
    },
  ],
  [
    'DatePicker',
    () => <DateField />,
    () => {
      click(q('button[aria-haspopup="dialog"]'));
      click(q('[role="grid"] button:not([disabled]):not([aria-selected="true"])'));
    },
  ],
  ['Switch', () => <SwitchField />, () => click(q('[role="switch"]'))],
  [
    'SegmentedControl',
    () => <SegmentedField />,
    () => click(q('[role="radio"][aria-checked="false"]')),
  ],
  [
    'MultiSelect',
    () => <MultiField />,
    () => {
      click(q('[aria-haspopup]'));
      click(q('[role="option"]'));
    },
  ],
];

describe('controles sin evento DOM marcan la capa como tocada (§3.16, requisito 5)', () => {
  describe.each(touchControls)('%s', (_name, field, change) => {
    it('Dialog: cambiar solo este control y pulsar el velo no cierra', () => {
      render(
        <Dialog defaultOpen>
          <DialogContent size="md">
            <DialogHeader>
              <DialogTitle>Título</DialogTitle>
            </DialogHeader>
            <DialogBody>{field()}</DialogBody>
          </DialogContent>
        </Dialog>,
      );
      change();
      mouseDown(veil());
      // El popover del control también es role=dialog: se cuenta solo la capa modal.
      expect(document.querySelectorAll('[aria-modal="true"]')).toHaveLength(1);
    });

    it('OperationalSidePeek: cambiar solo este control y pulsar el velo no cierra', async () => {
      const onOpenChange = jest.fn();
      render(
        <OperationalSidePeek open onOpenChange={onOpenChange} title="Ficha">
          {field()}
        </OperationalSidePeek>,
      );
      change();
      mouseDown(veil());
      await act(async () => {});
      expect(onOpenChange).not.toHaveBeenCalled();
    });
  });
});

/** Botón de la app (sin `input`/`change`) que marca la capa por el hook exportado del paquete. */
function TouchingButton() {
  const markTouched = useMarkTouched();
  return (
    <button type="button" onClick={markTouched}>
      Elegir
    </button>
  );
}

describe('`useMarkTouched` exportado por el paquete (v2.36, §3.16 req. 5)', () => {
  const dialogWithButton = () => (
    <Dialog defaultOpen>
      <DialogContent size="md">
        <DialogHeader>
          <DialogTitle>Título</DialogTitle>
        </DialogHeader>
        <DialogBody>
          <TouchingButton />
        </DialogBody>
      </DialogContent>
    </Dialog>
  );

  it('control: sin llamar al hook el velo cierra el diálogo', () => {
    render(dialogWithButton());
    mouseDown(veil());
    expect(document.querySelectorAll('[aria-modal="true"]')).toHaveLength(0);
  });

  it('Dialog: un control de la app que lo llama deja el velo inerte', () => {
    render(dialogWithButton());
    click(buttonNamed('Elegir'));
    mouseDown(veil());
    expect(document.querySelectorAll('[aria-modal="true"]')).toHaveLength(1);
  });

  it('fuera de una capa no hace nada ni lanza', () => {
    render(<TouchingButton />);
    expect(() => click(buttonNamed('Elegir'))).not.toThrow();
  });
});

function buttonNamed(name: string) {
  return Array.from(document.querySelectorAll('button')).find((b) => b.textContent === name);
}
