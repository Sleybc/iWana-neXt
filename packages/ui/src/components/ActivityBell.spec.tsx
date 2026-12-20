/** @jest-environment jsdom */
import { act, useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { Clock, Pencil } from 'lucide-react';
import { ActivityBell, type ActivityBellEvent, type ActivityBellProps } from './ActivityBell';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from './Dialog';
import { ShellHeader } from './ShellHeader';
import { ShellLayout } from './ShellLayout';
import { useLayerStack } from '../lib/layer-stack';
import { installViewport, mount, press, setNavState, type Mounted } from '../lib/sidebar-testing';

let view: Mounted;
let viewport: ReturnType<typeof installViewport>;
let blockNavigation: (event: Event) => void;

beforeEach(() => {
  viewport = installViewport(true);
  view = mount();
  // jsdom no navega: el clic en un enlace solo debe llegar a los oyentes.
  blockNavigation = (event) => event.preventDefault();
  document.addEventListener('click', blockNavigation);
});

afterEach(async () => {
  document.removeEventListener('click', blockNavigation);
  view.unmount();
  viewport.restore();
  jest.restoreAllMocks();
  await setNavState(null);
});

const event = (n: number, extra: Partial<ActivityBellEvent> = {}): ActivityBellEvent => ({
  id: `ev-${n}`,
  tone: 'primary',
  icon: <Pencil />,
  summary: `Actualización · suscriptor ${n}`,
  actor: 'Persona de ejemplo',
  dateTime: '2026-12-09T15:42',
  timeLabel: 'hace 12 minutos',
  ...extra,
});
const events = (count: number) =>
  Array.from({ length: count }, (_, i) =>
    event(i + 1, i === 0 ? { href: '/suscriptores/1', hrefLabel: 'ver suscriptor' } : {}),
  );

const base: ActivityBellProps = {
  events: events(5),
  status: 'ready',
  onRetry: () => undefined,
  viewAllHref: '/historial',
  viewAllDestination: 'Historial de actividad',
  emptyDescription: 'Cuando existan cambios en la empresa aparecerán aquí.',
};

const bell = (props: Partial<ActivityBellProps> = {}) => <ActivityBell {...base} {...props} />;
const trigger = () => document.querySelector<HTMLButtonElement>('button[aria-haspopup="dialog"]')!;
const popover = () =>
  document.querySelector<HTMLElement>('[role="dialog"][aria-label="Actividad reciente"]');
const click = (el: Element | null) => act(() => void (el as HTMLElement | null)?.click());
const pointerDown = (el: Element) =>
  act(() => void el.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true })));
const escape = () => press(document.body, 'Escape');
const open = () => click(trigger());

describe('ActivityBell · nombre del disparador', () => {
  it.each([
    ['ready', 5, 'Actividad reciente, 5 eventos recientes'],
    ['ready', 1, 'Actividad reciente, 1 evento reciente'],
    ['ready', 0, 'Actividad reciente, sin eventos'],
    ['loading', 0, 'Actividad reciente, cargando'],
    ['error', 0, 'Actividad reciente, no se pudo cargar'],
  ] as [ActivityBellProps['status'], number, string][])(
    '%s con %i eventos: «%s»',
    (status, count, name) => {
      view.render(bell({ status, events: events(count) }));
      expect(trigger().getAttribute('aria-label')).toBe(name);
    },
  );

  it('cuenta como máximo 5 aunque lleguen más y no dibuja punto ni número flotante', () => {
    view.render(bell({ events: events(8) }));
    expect(trigger().getAttribute('aria-label')).toBe('Actividad reciente, 5 eventos recientes');
    expect(trigger().children).toHaveLength(1);
    expect(trigger().textContent).toBe('');
  });

  it('el disparador es un botón de icono `ghost`, sin borde (§3.7, v2.53)', () => {
    view.render(bell());
    expect(trigger().className).toContain('hover:bg-iwana-neutral-100');
    expect(trigger().className).not.toMatch(/\bborder\b/);
    expect(trigger().className).toContain('size-10');
  });

  it('declara dialog, expanded y controls', () => {
    view.render(bell());
    expect(trigger().getAttribute('aria-haspopup')).toBe('dialog');
    expect(trigger().getAttribute('aria-expanded')).toBe('false');
    open();
    expect(trigger().getAttribute('aria-expanded')).toBe('true');
    expect(trigger().getAttribute('aria-controls')).toBe(popover()!.id);
  });
});

describe('ActivityBell · popover', () => {
  it('abre como dialog portalado, sin aria-modal, con el foco dentro y la estructura del contrato', () => {
    view.render(bell());
    expect(popover()).toBeNull();
    open();
    const dialog = popover()!;
    expect(view.container.contains(dialog)).toBe(false);
    expect(dialog.parentElement).toBe(document.body);
    expect(dialog.hasAttribute('aria-modal')).toBe(false);
    expect(document.activeElement).toBe(dialog);
    for (const token of [
      'w-96',
      'max-w-[calc(100vw-1rem)]',
      'p-0',
      'z-(--z-popover)',
      'rounded-2xl',
    ])
      expect(dialog.className).toContain(token);
    expect(dialog.querySelector('h2')?.textContent).toBe('Actividad reciente');
    expect(dialog.querySelector('p[role="status"]')?.textContent).toBe('5 eventos recientes');
    expect(dialog.querySelector('ul[aria-label="Últimos eventos"]')?.children).toHaveLength(5);
    expect(dialog.querySelector('button[aria-label="Cerrar actividad reciente"]')).not.toBeNull();
    const all = dialog.querySelector('a[href="/historial"]')!;
    expect(all.textContent).toBe('Ver todo, Historial de actividad');
    expect(all.className).toContain('w-full');
  });

  it('muestra solo 5 filas y la hora en <time dateTime>', () => {
    view.render(bell({ events: events(8) }));
    open();
    expect(popover()!.querySelectorAll('li')).toHaveLength(5);
    const time = popover()!.querySelector('time')!;
    expect(time.getAttribute('datetime')).toBe('2026-12-09T15:42');
    expect(popover()!.textContent).not.toMatch(/sin leer/i);
  });

  it('se coloca bajo el botón a 8 px y alineado a su borde derecho', () => {
    view.render(bell());
    jest.spyOn(HTMLButtonElement.prototype, 'getBoundingClientRect').mockReturnValue({
      top: 12,
      bottom: 52,
      left: 900,
      right: 940,
      width: 40,
      height: 40,
      x: 900,
      y: 12,
      toJSON: () => ({}),
    });
    open();
    const style = popover()!.style;
    expect(style.top).toBe('60px');
    expect(style.right).toBe(
      `${document.documentElement.clientWidth - 940 > 8 ? document.documentElement.clientWidth - 940 : 8}px`,
    );
    expect(style.maxHeight).toBe(`${window.innerHeight - 52 - 16}px`);
  });
});

describe('ActivityBell · foco', () => {
  it('Tab y Shift+Tab rotan entre «×», los enlaces de las filas y «Ver todo»', () => {
    view.render(bell());
    open();
    const items = Array.from(popover()!.querySelectorAll<HTMLElement>('button, a[href]'));
    expect(items.map((el) => el.getAttribute('aria-label') ?? el.textContent)).toEqual([
      'Cerrar actividad reciente',
      'Actualización · suscriptor 1, ver suscriptor',
      'Ver todo, Historial de actividad',
    ]);
    const first = items[0]!;
    const last = items[items.length - 1]!;
    last.focus();
    press(last, 'Tab');
    expect(document.activeElement).toBe(first);
    press(first, 'Tab', { shiftKey: true });
    expect(document.activeElement).toBe(last);
    // Shift+Tab desde el propio popover (foco inicial) también salta al último.
    popover()!.focus();
    press(popover(), 'Tab', { shiftKey: true });
    expect(document.activeElement).toBe(last);
  });

  it('Tab entre dos elementos intermedios lo deja al navegador', () => {
    view.render(bell());
    open();
    const middle = popover()!.querySelector<HTMLElement>('ul a')!;
    middle.focus();
    const prevented = !middle.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true }),
    );
    expect(prevented).toBe(false);
  });

  it('Escape cierra y devuelve el foco a la campana', () => {
    view.render(bell());
    open();
    escape();
    expect(popover()).toBeNull();
    expect(document.activeElement).toBe(trigger());
  });

  it('«×» cierra y devuelve el foco a la campana', () => {
    view.render(bell());
    open();
    click(popover()!.querySelector('button[aria-label="Cerrar actividad reciente"]'));
    expect(popover()).toBeNull();
    expect(document.activeElement).toBe(trigger());
  });

  it('clic fuera cierra sin mover el foco', () => {
    view.render(
      <>
        {bell()}
        <input aria-label="Otro campo" />
      </>,
    );
    open();
    const other = document.querySelector<HTMLInputElement>('input')!;
    other.focus();
    pointerDown(other);
    expect(popover()).toBeNull();
    expect(document.activeElement).toBe(other);
  });

  it('«Ver todo» y los enlaces de las filas cierran sin devolver el foco', () => {
    view.render(bell());
    open();
    click(popover()!.querySelector('a[href="/historial"]'));
    expect(popover()).toBeNull();
    expect(document.activeElement).not.toBe(trigger());
    open();
    click(popover()!.querySelector('ul a'));
    expect(popover()).toBeNull();
    expect(document.activeElement).not.toBe(trigger());
  });

  it('un clic dentro del popover (cabecera) no lo cierra', () => {
    view.render(bell());
    open();
    pointerDown(popover()!.querySelector('h2')!);
    expect(popover()).not.toBeNull();
  });

  it('volver a pulsar la campana la cierra', () => {
    view.render(bell());
    open();
    pointerDown(trigger());
    click(trigger());
    expect(popover()).toBeNull();
  });
});

describe('ActivityBell · estados', () => {
  it('cargando: 3 esqueletos ocultos, cuerpo aria-busy y «Cargando…» en la cabecera', () => {
    view.render(bell({ status: 'loading', events: [] }));
    open();
    const skeletons = popover()!.querySelectorAll('li[aria-hidden="true"]');
    expect(skeletons).toHaveLength(3);
    expect(popover()!.querySelector('[aria-busy="true"]')).not.toBeNull();
    expect(popover()!.querySelector('p[role="status"]')?.textContent).toBe('Cargando…');
    expect(popover()!.querySelector('ul[aria-label="Últimos eventos"]')).toBeNull();
    expect(popover()!.querySelector('a[href="/historial"]')).not.toBeNull();
  });

  it('vacío: textos por app y «Ver todo» siempre presente', () => {
    view.render(
      bell({
        events: [],
        emptyDescription: 'Cuando el equipo de la plataforma haga cambios, aparecerán aquí.',
      }),
    );
    open();
    expect(popover()!.textContent).toContain('Sin actividad reciente');
    expect(popover()!.textContent).toContain(
      'Cuando el equipo de la plataforma haga cambios, aparecerán aquí.',
    );
    expect(popover()!.querySelector('p[role="status"]')?.textContent).toBe('Sin eventos');
    expect(popover()!.querySelector('a[href="/historial"]')).not.toBeNull();
  });

  it('error: bloque con «Reintentar» que llama onRetry', () => {
    const onRetry = jest.fn();
    view.render(bell({ status: 'error', events: [], onRetry }));
    open();
    const alert = popover()!.querySelector('[role="alert"]')!;
    expect(alert.textContent).toContain('No pudimos cargar la actividad');
    click(
      Array.from(alert.querySelectorAll('button')).find((b) => b.textContent === 'Reintentar')!,
    );
    expect(onRetry).toHaveBeenCalledTimes(1);
    expect(popover()).not.toBeNull();
  });

  it('una fila sin ruta segura no dibuja enlace', () => {
    view.render(
      bell({
        events: [event(1, { href: 'javascript:alert(1)' }), event(2, { href: '//otro.test/x' })],
      }),
    );
    open();
    expect(popover()!.querySelectorAll('ul a')).toHaveLength(0);
  });
});

describe('ActivityBell · abierto controlado (el shell la cierra al abrir la búsqueda)', () => {
  function Controlled({ onChange }: { onChange: (open: boolean) => void }) {
    const [isOpen, setOpen] = useState(false);
    return (
      <>
        {bell({
          open: isOpen,
          onOpenChange: (next) => {
            onChange(next);
            setOpen(next);
          },
        })}
        <button type="button" onClick={() => setOpen(false)}>
          Buscar
        </button>
      </>
    );
  }

  it('avisa al abrir y cerrar; cerrarla desde fuera no mueve el foco', () => {
    const onChange = jest.fn();
    view.render(<Controlled onChange={onChange} />);
    open();
    expect(onChange).toHaveBeenLastCalledWith(true);
    const search = document.querySelector<HTMLButtonElement>('button:not([aria-haspopup])')!;
    search.focus();
    click(search);
    expect(popover()).toBeNull();
    expect(document.activeElement).toBe(search);
    open();
    escape();
    expect(onChange).toHaveBeenLastCalledWith(false);
    expect(document.activeElement).toBe(trigger());
  });
});

describe('ActivityBell · capas (layer-stack)', () => {
  function Frame({ children }: { children?: React.ReactNode }) {
    return (
      <ShellLayout
        sidebar={<aside id="sidebar" aria-label="Navegación principal" />}
        header={
          <ShellHeader menuOpen={false} onMenuOpenChange={() => undefined} actions={bell()} />
        }
      >
        {children ?? <p>Contenido</p>}
      </ShellLayout>
    );
  }

  function Probe({ onEscape }: { onEscape: () => void }) {
    const [on, setOn] = useState(true);
    useLayerStack(on, () => {
      onEscape();
      setOn(false);
    });
    return null;
  }

  it('dentro del header, con otra capa encima, Escape cierra solo la superior y luego la campana con su foco', () => {
    const onEscape = jest.fn();
    view.render(<Frame />);
    open();
    expect(popover()).not.toBeNull();
    // Otra capa se abre después y queda encima.
    view.render(
      <>
        <Frame />
        <Probe onEscape={onEscape} />
      </>,
    );
    escape();
    expect(onEscape).toHaveBeenCalledTimes(1);
    expect(popover()).not.toBeNull();
    escape();
    expect(popover()).toBeNull();
    expect(document.activeElement).toBe(trigger());
  });

  it('con un Dialog real encima, el primer Escape cierra el Dialog y el segundo la campana', () => {
    let openDialog = () => undefined as void;
    function WithDialog() {
      const [dialog, setDialog] = useState(false);
      openDialog = () => setDialog(true);
      return (
        <>
          <Frame />
          <Dialog open={dialog} onOpenChange={setDialog}>
            <DialogContent>
              <DialogTitle>Diálogo</DialogTitle>
              <DialogDescription>Descripción</DialogDescription>
            </DialogContent>
          </Dialog>
        </>
      );
    }
    view.render(<WithDialog />);
    open();
    act(() => openDialog());
    expect(document.querySelector('[aria-modal="true"]')).not.toBeNull();
    expect(popover()).not.toBeNull();
    escape();
    expect(document.querySelector('[aria-modal="true"]')).toBeNull();
    expect(popover()).not.toBeNull();
    escape();
    expect(popover()).toBeNull();
    expect(document.activeElement).toBe(trigger());
  });
});

describe('ActivityBell · iconos del mapa de la app', () => {
  it('pinta el icono que pasa la app, decorativo, dentro de la pastilla', () => {
    view.render(
      bell({ events: [event(1, { icon: <Clock data-testid="icono" />, tone: 'neutral' })] }),
    );
    open();
    const pill = popover()!.querySelector('li > span[aria-hidden="true"]')!;
    expect(pill.querySelector('[data-testid="icono"]')).not.toBeNull();
    expect(pill.className).toContain('size-8');
  });
});
