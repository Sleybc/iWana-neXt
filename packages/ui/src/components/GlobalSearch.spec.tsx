/** @jest-environment jsdom */
import { act, useRef, useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { FileSignature, LayoutDashboard, Users } from 'lucide-react';
import { ActivityBell } from './ActivityBell';
import { Badge } from './Badge';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from './Dialog';
import {
  GlobalSearch,
  useGlobalSearchShortcut,
  type GlobalSearchHandle,
  type GlobalSearchProps,
} from './GlobalSearch';
import {
  describeGlobalSearchView,
  isInternalSearchHref,
  sanitizeGlobalSearchInput,
  type GlobalSearchGroup,
  type GlobalSearchRow,
  type GlobalSearchView,
} from './GlobalSearchModel';
import { ShellHeader } from './ShellHeader';
import { installViewport, mount, press, setNavState, type Mounted } from '../lib/sidebar-testing';

let view: Mounted;
let viewport: ReturnType<typeof installViewport>;

beforeEach(() => {
  viewport = installViewport(true);
  view = mount();
});

afterEach(async () => {
  view.unmount();
  viewport.restore();
  jest.useRealTimers();
  jest.restoreAllMocks();
  await setNavState(null);
});

// --- Fixtures sin PII ------------------------------------------------------------------------
const copy = {
  label: 'Buscar en el portal',
  help: 'Busca por nombre, documento, teléfono, número de caso, serial o factura.',
  emptyHint: 'Revisa la ortografía o prueba con el apellido o la razón social.',
};

const row = (id: string, title: string, extra: Partial<GlobalSearchRow> = {}): GlobalSearchRow => ({
  id,
  href: `/crm/suscriptores/${id}`,
  icon: <Users />,
  title,
  typeLabel: 'Suscriptor',
  status: <Badge variant="success">Activo</Badge>,
  detail: ['Persona natural', 'Doc. ···0001'],
  ...extra,
});

const subscribers = (count: number, total?: number): GlobalSearchGroup => ({
  key: 'subscriber',
  kind: 'records',
  label: 'Suscriptores',
  total: total ?? count,
  rows: Array.from({ length: count }, (_, i) => row(`s${i + 1}`, `Persona de ejemplo ${i + 1}`)),
});

const contracts: GlobalSearchGroup = {
  key: 'contract',
  kind: 'records',
  label: 'Contratos',
  rows: [row('c1', 'Contrato de ejemplo', { icon: <FileSignature />, typeLabel: 'Contrato' })],
};

const gotoGroup: GlobalSearchGroup = {
  key: 'goto',
  kind: 'goto',
  label: 'Ir a',
  rows: [
    {
      id: 'g1',
      href: '/dashboard',
      icon: <LayoutDashboard />,
      title: 'Inicio',
      typeLabel: 'Módulo',
      detail: ['Página principal'],
    },
  ],
};

const ready = (groups: GlobalSearchGroup[], extra: Partial<GlobalSearchView> = {}) =>
  ({ status: 'ready', query: 'ejemplo', groups, ...extra }) as GlobalSearchView;
const idle: GlobalSearchView = { status: 'idle', query: '', groups: [gotoGroup] };

function Harness({
  initial = 'ejemplo',
  onValue,
  handleRef,
  ...props
}: Partial<GlobalSearchProps> & {
  initial?: string;
  onValue?: (v: string) => void;
  handleRef?: React.Ref<GlobalSearchHandle>;
}) {
  const [value, setValue] = useState(initial);
  return (
    <GlobalSearch
      ref={handleRef ?? null}
      value={value}
      onValueChange={(next) => {
        setValue(next);
        onValue?.(next);
      }}
      view={idle}
      copy={copy}
      onRetry={() => undefined}
      {...props}
    />
  );
}

// --- Utilidades de DOM -----------------------------------------------------------------------
const field = () =>
  view.container.querySelector<HTMLInputElement>('input[role="combobox"]') as HTMLInputElement;
const sheetEl = () =>
  document.body.querySelector<HTMLElement>('[role="dialog"][aria-modal="true"]');
const sheetField = () => sheetEl()?.querySelector<HTMLInputElement>('input[role="combobox"]');
const buscar = () =>
  document.body.querySelector<HTMLButtonElement>(
    'button[aria-label="Buscar"]',
  ) as HTMLButtonElement;
const click = (el: Element | null) => act(() => void (el as HTMLElement | null)?.click());
const openPanel = () => act(() => field().focus());
const options = (root: ParentNode = document.body) =>
  Array.from(root.querySelectorAll<HTMLElement>('[role="option"]'));
const activeOption = () => options().find((o) => o.getAttribute('aria-selected') === 'true');
const names = () => options().map((o) => o.textContent);
const keys = (target: Element | null | undefined, ...list: string[]) =>
  list.forEach((key) => press(target as Element, key));
const lives = () => Array.from(document.body.querySelectorAll('p[role="status"]'));
const advance = (ms: number) => act(() => void jest.advanceTimersByTime(ms));

/** Clic con modificadores sobre una fila; devuelve si algún manejador de la app canceló la navegación nativa. */
function clickRow(target: Element | undefined, init: MouseEventInit = {}) {
  let prevented = false;
  // jsdom no navega: este oyente de `document` corre después del de React y anota `defaultPrevented`.
  const observe = (event: Event) => {
    prevented = event.defaultPrevented;
    event.preventDefault();
  };
  document.addEventListener('click', observe);
  act(() => {
    target?.dispatchEvent(
      new MouseEvent('click', { bubbles: true, cancelable: true, button: 0, ...init }),
    );
  });
  document.removeEventListener('click', observe);
  return prevented;
}

function typeInto(input: HTMLInputElement, text: string) {
  act(() => {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
    setter?.call(input, text);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

describe('GlobalSearch · combobox (APG)', () => {
  it('campo: roles y atributos de entrada del contrato; sin opción activa no hay activedescendant', () => {
    view.render(<Harness view={ready([subscribers(2)])} />);
    openPanel();
    const input = field();
    expect(input.getAttribute('aria-label')).toBe('Buscar en el portal');
    expect(input.placeholder).toBe('Buscar en el portal');
    expect(input.getAttribute('aria-expanded')).toBe('true');
    expect(input.getAttribute('aria-autocomplete')).toBe('list');
    expect(input.getAttribute('autocomplete')).toBe('off');
    expect(input.getAttribute('spellcheck')).toBe('false');
    expect(input.getAttribute('autocapitalize')).toBe('off');
    expect(input.getAttribute('enterkeyhint')).toBe('search');
    expect(input.maxLength).toBe(80);
    expect(input.hasAttribute('aria-activedescendant')).toBe(false);
    const listbox = view.container.querySelectorAll('[role="listbox"]');
    expect(listbox).toHaveLength(1);
    expect(input.getAttribute('aria-controls')).toBe(listbox[0]?.id);
    expect(input.getAttribute('aria-describedby')).toBe(
      view.container.querySelector('p[id$="-help"]')?.id,
    );
    expect(view.container.querySelector('p[id$="-help"]')?.textContent).toBe(
      '↑ ↓ para moverte · Enter para abrir · Esc para cerrar',
    );
  });

  it('cerrado: aria-expanded=false sin aria-controls ni listbox', () => {
    view.render(<Harness view={ready([subscribers(2)])} />);
    expect(field().getAttribute('aria-expanded')).toBe('false');
    expect(field().hasAttribute('aria-controls')).toBe(false);
    expect(view.container.querySelector('[role="listbox"]')).toBeNull();
  });

  it('opciones: enlaces role=option con id, sin botones ni enlaces dentro, y el tipo en el nombre', () => {
    view.render(<Harness view={ready([subscribers(2)])} />);
    openPanel();
    const [first] = options();
    expect(first?.tagName).toBe('A');
    expect(first?.getAttribute('href')).toBe('/crm/suscriptores/s1');
    expect(first?.id).toBeTruthy();
    expect(first?.getAttribute('tabindex')).toBe('-1');
    expect(first?.querySelector('a, button')).toBeNull();
    const text = first?.textContent ?? '';
    expect(text.startsWith('Persona de ejemplo 1, Suscriptor, Activo, ')).toBe(true);
    expect(text).toContain('Persona natural');
    expect(text).toContain('Doc. ···0001');
  });

  it('grupos: role=group nombrado por su encabezado con el conteo «5 de 12» y «Hay 7 más»', () => {
    view.render(<Harness view={ready([subscribers(5, 12), contracts])} />);
    openPanel();
    const groups = Array.from(view.container.querySelectorAll('[role="group"]'));
    expect(groups).toHaveLength(2);
    const heading = (g: Element) =>
      document.getElementById(g.getAttribute('aria-labelledby') ?? '')?.textContent;
    expect(heading(groups[0]!)).toBe('Suscriptores, 5 de 12');
    expect(heading(groups[1]!)).toBe('Contratos');
    const more = groups[0]!.querySelector('p[role="presentation"]');
    expect(more?.textContent).toBe('Hay 7 más. Afina la búsqueda para verlos.');
    expect(options()).toHaveLength(6);
  });

  it('tope: 5 filas por grupo y 3 en «Ir a»; los grupos vacíos no se pintan', () => {
    const many: GlobalSearchGroup = {
      ...gotoGroup,
      rows: Array.from({ length: 5 }, (_, i) => ({
        ...gotoGroup.rows[0]!,
        id: `g${i}`,
        title: `M${i}`,
      })),
    };
    view.render(<Harness view={ready([subscribers(8), { ...contracts, rows: [] }, many])} />);
    openPanel();
    expect(options()).toHaveLength(5 + 3);
    expect(view.container.querySelectorAll('[role="group"]')).toHaveLength(2);
  });

  it.each([
    ['vacío inicial', { status: 'idle', query: '' }, ''],
    ['corto', { status: 'short', query: 'an' }, 'an'],
  ] as [string, Partial<GlobalSearchView>, string][])(
    '«Ir a» en %s muestra todas las secciones del menú; con texto el tope es 3',
    (_name, partial, initial) => {
      const menu: GlobalSearchGroup = {
        ...gotoGroup,
        rows: Array.from({ length: 6 }, (_, i) => ({
          ...gotoGroup.rows[0]!,
          id: `m${i}`,
          title: `Sección ${i}`,
        })),
      };
      view.render(
        <Harness initial={initial} view={{ ...partial, groups: [menu] } as GlobalSearchView} />,
      );
      openPanel();
      expect(options()).toHaveLength(6);
      view.render(<Harness view={ready([subscribers(1), menu])} />);
      expect(options()).toHaveLength(1 + 3);
    },
  );

  it('kbd-hint «Ctrl K» aria-hidden con el campo vacío; con texto aparece «Borrar búsqueda»', () => {
    view.render(<Harness initial="" />);
    const kbd = view.container.querySelector('kbd');
    expect(kbd?.textContent).toBe('Ctrl K');
    expect(kbd?.getAttribute('aria-hidden')).toBe('true');
    expect(view.container.querySelector('button[aria-label="Borrar búsqueda"]')).toBeNull();
    typeInto(field(), 'ana');
    expect(view.container.querySelector('kbd')).toBeNull();
    const onValue = jest.fn();
    view.render(<Harness initial="ana" onValue={onValue} />);
    click(view.container.querySelector('button[aria-label="Borrar búsqueda"]'));
    expect(onValue).toHaveBeenCalledWith('');
    expect(document.activeElement).toBe(field());
  });

  it('el texto se sanea: sin caracteres de control y con tope de 80', () => {
    expect(sanitizeGlobalSearchInput('a\u0000b\tc')).toBe('abc');
    expect(sanitizeGlobalSearchInput('x'.repeat(120))).toHaveLength(80);
  });
});

describe('GlobalSearch · teclado', () => {
  const three = () => view.render(<Harness view={ready([subscribers(3)])} />);

  it('↓ recorre con vuelta, ↑ desde la primera deja ninguna y desde ninguna va a la última', () => {
    three();
    openPanel();
    expect(activeOption()).toBeUndefined();
    keys(field(), 'ArrowDown');
    expect(activeOption()?.textContent).toContain('ejemplo 1');
    expect(field().getAttribute('aria-activedescendant')).toBe(activeOption()?.id);
    keys(field(), 'ArrowDown', 'ArrowDown');
    expect(activeOption()?.textContent).toContain('ejemplo 3');
    keys(field(), 'ArrowDown');
    expect(activeOption()?.textContent).toContain('ejemplo 1');
    keys(field(), 'ArrowUp');
    expect(activeOption()).toBeUndefined();
    expect(field().hasAttribute('aria-activedescendant')).toBe(false);
    keys(field(), 'ArrowUp');
    expect(activeOption()?.textContent).toContain('ejemplo 3');
    // El foco del DOM nunca sale del campo.
    expect(document.activeElement).toBe(field());
  });

  it('salta las opciones aria-disabled (resultados previos bajo un límite de uso)', () => {
    const stale = { ...subscribers(2), stale: true };
    view.render(
      <Harness
        view={ready([stale, gotoGroup], {
          rateLimit: { window: 'minute', seconds: 20 },
        })}
      />,
    );
    openPanel();
    expect(options().filter((o) => o.getAttribute('aria-disabled') === 'true')).toHaveLength(2);
    keys(field(), 'ArrowDown');
    expect(activeOption()?.textContent).toContain('Inicio');
    keys(field(), 'ArrowDown');
    expect(activeOption()?.textContent).toContain('Inicio');
  });

  it('con el panel cerrado ↓ lo abre; Alt+↓ abre sin cambiar la opción activa', () => {
    three();
    keys(field(), 'ArrowDown');
    expect(field().getAttribute('aria-expanded')).toBe('true');
    expect(activeOption()).toBeDefined();
    act(() => field().blur());
    view.render(<Harness view={ready([subscribers(3)])} />);
    keys(field(), 'Escape');
    expect(field().getAttribute('aria-expanded')).toBe('false');
    press(field(), 'ArrowDown', { altKey: true });
    expect(field().getAttribute('aria-expanded')).toBe('true');
  });

  it('Enter abre la opción activa con el router de la app y cierra y limpia el texto', () => {
    const onOpenRow = jest.fn();
    const onValue = jest.fn();
    view.render(<Harness view={ready([subscribers(3)])} onOpenRow={onOpenRow} onValue={onValue} />);
    openPanel();
    keys(field(), 'ArrowDown', 'ArrowDown');
    keys(field(), 'Enter');
    expect(onOpenRow).toHaveBeenCalledWith(expect.objectContaining({ id: 's2' }));
    expect(onValue).toHaveBeenLastCalledWith('');
    expect(field().getAttribute('aria-expanded')).toBe('false');
  });

  it('§3.38 «Opción»: clic normal navega con el router y cierra; Ctrl/⌘/Mayús/Alt+clic y clic central no cierran ni navegan en la pestaña actual', () => {
    const onOpenRow = jest.fn();
    const onValue = jest.fn();
    view.render(<Harness view={ready([subscribers(3)])} onOpenRow={onOpenRow} onValue={onValue} />);
    openPanel();

    for (const init of [
      { ctrlKey: true },
      { metaKey: true },
      { shiftKey: true },
      { altKey: true },
      { button: 1 },
    ]) {
      expect(clickRow(options()[0], init)).toBe(false);
    }
    expect(onOpenRow).not.toHaveBeenCalled();
    expect(onValue).not.toHaveBeenCalled();
    expect(field().getAttribute('aria-expanded')).toBe('true');

    expect(clickRow(options()[1])).toBe(true);
    expect(onOpenRow).toHaveBeenCalledTimes(1);
    expect(onOpenRow).toHaveBeenCalledWith(expect.objectContaining({ id: 's2' }));
    expect(onValue).toHaveBeenLastCalledWith('');
    expect(field().getAttribute('aria-expanded')).toBe('false');
  });

  it('clic normal sin router de la app: deja navegar al enlace, cierra y limpia', () => {
    const onValue = jest.fn();
    view.render(<Harness view={ready([subscribers(2)])} onValue={onValue} />);
    openPanel();
    expect(clickRow(options()[0], { ctrlKey: true })).toBe(false);
    expect(clickRow(options()[0])).toBe(false);
    expect(onValue).toHaveBeenLastCalledWith('');
    expect(field().getAttribute('aria-expanded')).toBe('false');
  });

  it('Ctrl/⌘+Enter abre la activa en pestaña nueva sin cerrar la búsqueda', () => {
    const open = jest.spyOn(window, 'open').mockImplementation(() => null);
    const onOpenRow = jest.fn();
    view.render(<Harness view={ready([subscribers(3)])} onOpenRow={onOpenRow} />);
    openPanel();
    keys(field(), 'ArrowDown');
    press(field(), 'Enter', { ctrlKey: true });
    expect(open).toHaveBeenCalledWith('/crm/suscriptores/s1', '_blank', 'noopener');
    expect(onOpenRow).not.toHaveBeenCalled();
    expect(field().getAttribute('aria-expanded')).toBe('true');
  });

  it('Enter sin opción activa no hace nada y dice «Elige un resultado con las flechas.»', () => {
    jest.useFakeTimers();
    const onOpenRow = jest.fn();
    view.render(<Harness view={ready([subscribers(3)])} onOpenRow={onOpenRow} />);
    openPanel();
    keys(field(), 'Enter');
    expect(onOpenRow).not.toHaveBeenCalled();
    expect(lives()).toHaveLength(1);
    expect(lives()[0]?.textContent).toBe('Elige un resultado con las flechas.');
    expect(view.container.textContent).toContain('Elige un resultado con las flechas.');
  });

  it('Enter con la consulta pendiente la adelanta y, con «Mejor coincidencia» al llegar, abre ese registro', () => {
    const onFlush = jest.fn();
    const onOpenRow = jest.fn();
    const loading: GlobalSearchView = { status: 'loading', query: '', groups: [] };
    view.render(<Harness view={loading} onFlush={onFlush} onOpenRow={onOpenRow} />);
    openPanel();
    keys(field(), 'Enter');
    expect(onFlush).toHaveBeenCalledTimes(1);
    expect(onOpenRow).not.toHaveBeenCalled();
    const best: GlobalSearchGroup = {
      key: 'best',
      kind: 'best',
      label: 'Mejor coincidencia',
      rows: [row('s9', 'Persona exacta', { matchLabel: 'Coincide el documento' })],
    };
    view.render(<Harness view={ready([best])} onFlush={onFlush} onOpenRow={onOpenRow} />);
    expect(onOpenRow).toHaveBeenCalledWith(expect.objectContaining({ id: 's9' }));
  });

  it('Esc en dos tiempos: cierra la lista conservando el texto; con la lista cerrada borra', () => {
    const onValue = jest.fn();
    view.render(<Harness view={ready([subscribers(2)])} onValue={onValue} />);
    openPanel();
    keys(field(), 'Escape');
    expect(field().getAttribute('aria-expanded')).toBe('false');
    expect(field().value).toBe('ejemplo');
    keys(field(), 'Escape');
    expect(onValue).toHaveBeenLastCalledWith('');
  });

  it('Inicio y Fin no se secuestran', () => {
    view.render(<Harness view={ready([subscribers(2)])} />);
    openPanel();
    const home = new KeyboardEvent('keydown', { key: 'Home', bubbles: true, cancelable: true });
    act(() => void field().dispatchEvent(home));
    expect(home.defaultPrevented).toBe(false);
  });

  it('clic fuera y al salir el foco del contenedor cierran el panel', () => {
    view.render(
      <>
        <Harness view={ready([subscribers(2)])} />
        <button type="button">Otro</button>
      </>,
    );
    openPanel();
    act(() => void document.body.dispatchEvent(new MouseEvent('mousedown', { bubbles: true })));
    expect(field().getAttribute('aria-expanded')).toBe('false');
    openPanel();
    act(() => view.container.querySelector<HTMLButtonElement>('button:not([aria-label])')?.focus());
    expect(field().getAttribute('aria-expanded')).toBe('false');
  });
});

describe('GlobalSearch · los doce estados y su región viva', () => {
  const settle = () => advance(60);
  const liveText = () => {
    expect(lives()).toHaveLength(1);
    return lives()[0]?.textContent;
  };
  const mountWith = (
    v: GlobalSearchView,
    extra: Partial<GlobalSearchProps> & { initial?: string } = {},
  ) => {
    jest.useFakeTimers();
    view.render(<Harness view={v} {...extra} />);
    openPanel();
    settle();
  };

  it('1 vacío inicial: la ayuda y «Ir a» con ninguna opción activa; región viva vacía', () => {
    mountWith(idle, { initial: '' });
    expect(view.container.textContent).toContain(copy.help);
    expect(names().join()).toContain('Inicio');
    expect(activeOption()).toBeUndefined();
    expect(liveText()).toBe('');
  });

  it('2 corto: «Escribe al menos 3 caracteres.» y «Ir a» sigue', () => {
    mountWith({ status: 'short', query: 'an', groups: [gotoGroup] }, { initial: 'an' });
    expect(view.container.textContent).toContain('Escribe al menos 3 caracteres.');
    expect(options()).toHaveLength(1);
    expect(liveText()).toBe('Escribe al menos 3 caracteres.');
  });

  it('3 cargando con previos: se conservan, barra arriba y aria-busy; «Buscando» solo a los 300 ms', () => {
    mountWith({ status: 'loading', query: 'ejemplo', groups: [subscribers(2)] });
    expect(view.container.querySelector('[role="listbox"]')?.getAttribute('aria-busy')).toBe(
      'true',
    );
    expect(view.container.querySelector('.h-0\\.5')).not.toBeNull();
    expect(options()).toHaveLength(2);
    expect(activeOption()).toBeUndefined();
    expect(liveText()).toBe('');
    advance(250);
    expect(liveText()).toBe('Buscando');
  });

  it('3 cargando sin previos: tras 300 ms, tres filas de esqueleto aria-hidden y sin spinner', () => {
    mountWith({ status: 'loading', query: '', groups: [] });
    expect(view.container.querySelector('[aria-hidden="true"] > .min-h-11')).toBeNull();
    advance(250);
    expect(view.container.querySelectorAll('[aria-hidden="true"] > .min-h-11')).toHaveLength(3);
    expect(view.container.querySelector('[role="progressbar"]')).toBeNull();
  });

  it('4 resultados: «N resultados en M grupos»; sin coincidencia exacta ninguna opción activa', () => {
    mountWith(ready([subscribers(3), contracts]));
    expect(activeOption()).toBeUndefined();
    expect(liveText()).toBe('4 resultados en 2 grupos');
  });

  it('5 mejor coincidencia: primero, ya activa (activedescendant puesto), «1 resultado»', () => {
    const best: GlobalSearchGroup = {
      key: 'best',
      kind: 'best',
      label: 'Mejor coincidencia',
      rows: [row('s9', 'Persona exacta', { matchLabel: 'Coincide el documento' })],
    };
    mountWith(ready([best, subscribers(0)]));
    expect(activeOption()?.textContent).toContain('Persona exacta');
    expect(field().getAttribute('aria-activedescendant')).toBe(activeOption()?.id);
    expect(activeOption()?.textContent).toContain('Coincide el documento');
    expect(liveText()).toBe('1 resultado');
  });

  it('6 muchos: «5 de 12» y «Hay 7 más»; la región viva como en «resultados»', () => {
    mountWith(ready([subscribers(5, 12)]));
    expect(view.container.textContent).toContain('5 de 12');
    expect(view.container.textContent).toContain('Hay 7 más. Afina la búsqueda para verlos.');
    expect(liveText()).toBe('5 resultados en 1 grupo');
  });

  it.each([
    ['con @', 'ana@ejemplo', 'Los correos se buscan completos, por ejemplo nombre@ejemplo.com.'],
    ['solo dígitos', '123456', 'Los documentos y teléfonos se buscan con el número completo.'],
    ['con letras', 'zzzz', copy.emptyHint],
  ])('7 sin resultados %s: «No encontramos…» y su sugerencia; «Ir a» sigue', (_n, text, hint) => {
    mountWith(ready([gotoGroup], { query: text }), { initial: text });
    expect(view.container.textContent).toContain(`No encontramos resultados para “${text}”.`);
    expect(view.container.textContent).toContain(hint);
    expect(options()).toHaveLength(1);
    expect(liveText()).toBe('Sin resultados');
  });

  it('8 error de un grupo: opción «Reintentar» (no enlace) en su lugar; Enter la activa; los demás intactos', () => {
    const onRetry = jest.fn();
    const failedGroup: GlobalSearchGroup = { ...contracts, failed: true, rows: [] };
    mountWith(ready([subscribers(2), failedGroup]), { onRetry });
    const retry = options().find((o) => o.textContent?.includes('No pudimos buscar en Contratos.'));
    expect(retry?.tagName).toBe('DIV');
    expect(retry?.textContent).toContain('Reintentar');
    expect(options()).toHaveLength(3);
    keys(field(), 'ArrowUp');
    expect(activeOption()).toBe(retry);
    keys(field(), 'Enter');
    expect(onRetry).toHaveBeenCalledWith('contract');
  });

  it('9 error total: Alert error sin role y «Reintentar» fuera del listbox; nunca «No encontramos»', () => {
    const onRetry = jest.fn();
    mountWith({ status: 'failed', query: 'ejemplo', groups: [] }, { onRetry });
    const alert = view.container.querySelector('[class*="border-l-error"]');
    expect(alert).not.toBeNull();
    expect(alert?.hasAttribute('role')).toBe(false);
    expect(view.container.textContent).toContain('No pudimos completar la búsqueda.');
    expect(view.container.textContent).toContain('Revisa tu conexión e inténtalo de nuevo.');
    expect(view.container.textContent).not.toContain('No encontramos');
    const button = Array.from(view.container.querySelectorAll('button')).find(
      (b) => b.textContent === 'Reintentar',
    );
    expect(button?.closest('[role="listbox"]')).toBeNull();
    click(button ?? null);
    expect(onRetry).toHaveBeenCalledWith(null);
    expect(liveText()).toBe('No pudimos completar la búsqueda.');
  });

  it.each([
    [
      '10 límite por minuto',
      { window: 'minute', seconds: 1 } as const,
      'Hiciste muchas búsquedas seguidas.',
      'Podrás volver a buscar en 1 segundo.',
    ],
    [
      '10 límite por minuto (plural)',
      { window: 'minute', seconds: 20 } as const,
      'Hiciste muchas búsquedas seguidas.',
      'Podrás volver a buscar en 20 segundos.',
    ],
    [
      '11 límite por hora, hacia arriba (61 s → 2 minutos)',
      { window: 'hour', seconds: 61 } as const,
      'Llegaste al límite de búsquedas por documento, teléfono o correo.',
      'Podrás volver a buscar en 2 minutos. Mientras tanto, «Ir a» sigue disponible.',
    ],
    [
      '11 límite por hora, un minuto exacto (60 s → 1 minuto)',
      { window: 'hour', seconds: 60 } as const,
      'Llegaste al límite de búsquedas por documento, teléfono o correo.',
      'Podrás volver a buscar en 1 minuto. Mientras tanto, «Ir a» sigue disponible.',
    ],
    [
      '11 límite por hora, menos de un minuto (1,2 s → 1 minuto)',
      { window: 'hour', seconds: 1.2 } as const,
      'Llegaste al límite de búsquedas por documento, teléfono o correo.',
      'Podrás volver a buscar en 1 minuto. Mientras tanto, «Ir a» sigue disponible.',
    ],
    [
      '11 límite por hora',
      { window: 'hour', seconds: 600 } as const,
      'Llegaste al límite de búsquedas por documento, teléfono o correo.',
      'Podrás volver a buscar en 10 minutos. Mientras tanto, «Ir a» sigue disponible.',
    ],
  ])(
    '%s: Alert warning sin role, previos sin operar, «Ir a» operable y sin reintento',
    (_n, rateLimit, title, description) => {
      const onRetry = jest.fn();
      mountWith(ready([{ ...subscribers(2), stale: true }, gotoGroup], { rateLimit }), { onRetry });
      const alert = view.container.querySelector('[class*="border-l-warning"]');
      expect(alert?.hasAttribute('role')).toBe(false);
      expect(alert?.textContent).toContain(title);
      expect(alert?.textContent).toContain(description);
      expect(view.container.textContent).not.toContain('No encontramos');
      expect(options().filter((o) => o.getAttribute('aria-disabled') === 'true')).toHaveLength(2);
      expect(liveText()).toBe(`${title} ${description}`);
      expect(onRetry).not.toHaveBeenCalled();
      // El campo sigue editable.
      expect(field().disabled).toBe(false);
    },
  );

  it('12 sesión caducada: no pinta nada propio y cierra el panel', () => {
    const onOpenChange = jest.fn();
    jest.useFakeTimers();
    view.render(<Harness view={ready([subscribers(2)])} onOpenChange={onOpenChange} />);
    openPanel();
    view.render(
      <Harness
        view={{ status: 'session-expired', query: 'ejemplo', groups: [] }}
        onOpenChange={onOpenChange}
      />,
    );
    expect(onOpenChange).toHaveBeenLastCalledWith(false);
    expect(describeGlobalSearchView({ status: 'session-expired', query: '', groups: [] })).toBe('');
  });

  it('la región viva no se escribe por tecla: espera 60 ms tras asentarse', () => {
    mountWith(ready([subscribers(2)]));
    view.render(<Harness view={ready([subscribers(3)])} />);
    expect(liveText()).toBe('2 resultados en 1 grupo');
    settle();
    expect(liveText()).toBe('3 resultados en 1 grupo');
  });
});

describe('GlobalSearch · panel y hoja', () => {
  const rows = ready([subscribers(3, 9), gotoGroup]);

  it('desde lg: panel anclado con la superficie de overlay, sin hoja', () => {
    view.render(<Harness view={rows} />);
    openPanel();
    const panel = view.container.querySelector('[role="listbox"]')?.parentElement?.parentElement;
    expect(panel?.className).toContain('absolute inset-x-0 top-full');
    expect(panel?.className).toContain('rounded-2xl');
    expect(panel?.className).toContain('shadow-iwana-overlay');
    expect(panel?.className).not.toMatch(/rounded-\[|shadow-\[/);
    expect(sheetEl()).toBeNull();
  });

  it('bajo lg: el botón «Buscar» abre la hoja con el mismo contenido y sin pie de teclado', () => {
    viewport.set(true);
    view.render(<Harness view={rows} />);
    openPanel();
    const panelNames = names();
    const panelGroups = view.container.querySelectorAll('[role="group"]').length;
    act(() => field().blur());
    viewport.set(false);
    view.render(<Harness view={rows} />);
    // `ghost icon` sin borde (§3.7, v2.53).
    expect(buscar().className).toContain('hover:bg-iwana-neutral-100');
    expect(buscar().className).not.toMatch(/\bborder\b/);
    expect(buscar().getAttribute('aria-haspopup')).toBe('dialog');
    expect(buscar().getAttribute('aria-expanded')).toBe('false');
    click(buscar());
    expect(sheetEl()).not.toBeNull();
    expect(buscar().getAttribute('aria-expanded')).toBe('true');
    expect(buscar().getAttribute('aria-controls')).toBe(sheetEl()?.id);
    expect(names()).toEqual(panelNames);
    expect(sheetEl()?.querySelectorAll('[role="group"]')).toHaveLength(panelGroups);
    expect(sheetEl()?.textContent).not.toContain('para moverte');
    expect(sheetEl()?.querySelectorAll('[role="listbox"]')).toHaveLength(1);
    expect(sheetField()?.getAttribute('aria-expanded')).toBe('true');
    // El campo del panel queda cerrado: un solo árbol de resultados.
    expect(view.container.querySelector('[role="listbox"]')).toBeNull();
  });

  it('región viva: una por contexto, nunca las dos a la vez', () => {
    viewport.set(false);
    view.render(<Harness view={rows} />);
    expect(lives()).toHaveLength(1);
    expect(view.container.contains(lives()[0] ?? null)).toBe(true);
    click(buscar());
    expect(lives()).toHaveLength(1);
    expect(sheetEl()?.contains(lives()[0] ?? null)).toBe(true);
  });

  it('en la hoja: Esc la cierra y devuelve el foco al botón «Buscar»', () => {
    viewport.set(false);
    const onSheetOpenChange = jest.fn();
    view.render(<Harness view={rows} onSheetOpenChange={onSheetOpenChange} />);
    click(buscar());
    expect(onSheetOpenChange).toHaveBeenLastCalledWith(true);
    keys(sheetField(), 'Escape');
    expect(sheetEl()).toBeNull();
    expect(onSheetOpenChange).toHaveBeenLastCalledWith(false);
    expect(document.activeElement).toBe(buscar());
  });

  it('se cierra sola al abrir un resultado y al llegar a 1024 px', () => {
    viewport.set(false);
    const onOpenRow = jest.fn();
    view.render(<Harness view={rows} onOpenRow={onOpenRow} />);
    click(buscar());
    click(options(sheetEl() as HTMLElement)[0] ?? null);
    expect(onOpenRow).toHaveBeenCalledTimes(1);
    expect(sheetEl()).toBeNull();
    click(buscar());
    expect(sheetEl()).not.toBeNull();
    viewport.set(true);
    expect(sheetEl()).toBeNull();
  });

  it('dos capas: con la hoja y un Dialog encima, Escape cierra solo el Dialog y luego la hoja', () => {
    viewport.set(false);
    let openDialog = () => undefined as void;
    function WithDialog() {
      const [dialog, setDialog] = useState(false);
      openDialog = () => setDialog(true);
      return (
        <>
          <Harness view={rows} />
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
    click(buscar());
    act(() => openDialog());
    const dialogs = () => document.body.querySelectorAll('[role="dialog"]');
    expect(dialogs()).toHaveLength(2);
    press(document.body, 'Escape');
    expect(dialogs()).toHaveLength(1);
    expect(sheetEl()).not.toBeNull();
    press(document.body, 'Escape');
    expect(sheetEl()).toBeNull();
    expect(document.activeElement).toBe(buscar());
  });
});

describe('GlobalSearch · Ctrl/⌘+K (un solo oyente en el shell)', () => {
  function Shell({
    withSearch = true,
    dialog = false,
  }: {
    withSearch?: boolean;
    dialog?: boolean;
  }) {
    const ref = useRef<GlobalSearchHandle>(null);
    const [searchOpen, setSearchOpen] = useState(false);
    const [bellOpen, setBellOpen] = useState(false);
    const [raised, setRaised] = useState(false);
    useGlobalSearchShortcut(ref);
    return (
      <>
        <ShellHeader
          menuOpen={false}
          onMenuOpenChange={() => undefined}
          raised={raised}
          search={
            withSearch ? (
              <Harness
                handleRef={ref}
                view={idle}
                open={searchOpen}
                onOpenChange={(next) => {
                  setSearchOpen(next);
                  if (next) setBellOpen(false);
                }}
                onSheetOpenChange={setRaised}
              />
            ) : undefined
          }
          actions={
            <ActivityBell
              events={[]}
              status="ready"
              onRetry={() => undefined}
              open={bellOpen}
              onOpenChange={(next) => {
                setBellOpen(next);
                if (next) setSearchOpen(false);
              }}
              viewAllHref="/historial"
              viewAllDestination="Historial de actividad"
              emptyDescription="Sin eventos"
            />
          }
        />
        <Dialog open={dialog}>
          <DialogContent>
            <DialogTitle>Diálogo</DialogTitle>
            <DialogDescription>Descripción</DialogDescription>
          </DialogContent>
        </Dialog>
      </>
    );
  }

  const ctrlK = (init: KeyboardEventInit = { ctrlKey: true }) => {
    const event = new KeyboardEvent('keydown', {
      key: 'k',
      bubbles: true,
      cancelable: true,
      ...init,
    });
    act(() => void document.body.dispatchEvent(event));
    return event;
  };

  it('desde lg abre el panel, enfoca el campo, selecciona el texto y hace preventDefault', () => {
    view.render(<Shell />);
    const input = field();
    const event = ctrlK();
    expect(event.defaultPrevented).toBe(true);
    expect(input.getAttribute('aria-expanded')).toBe('true');
    expect(document.activeElement).toBe(input);
    expect(input.selectionStart).toBe(0);
    expect(input.selectionEnd).toBe(input.value.length);
    expect(ctrlK({ metaKey: true }).defaultPrevented).toBe(true);
  });

  it('bajo lg abre la hoja y, con la hoja abierta, enfoca el campo; el header sube (raised)', () => {
    viewport.set(false);
    view.render(<Shell />);
    expect(ctrlK().defaultPrevented).toBe(true);
    expect(sheetEl()).not.toBeNull();
    expect(document.querySelector('header')?.className).toContain('z-(--z-shell-raised)');
    act(() => buscar().focus());
    expect(ctrlK().defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(sheetField());
  });

  it('con un Dialog abierto no actúa ni hace preventDefault', () => {
    view.render(<Shell dialog />);
    const event = ctrlK();
    expect(event.defaultPrevented).toBe(false);
    expect(field().getAttribute('aria-expanded')).toBe('false');
  });

  it('si no abre nada (no hay búsqueda montada) no llama a preventDefault; otras combinaciones tampoco', () => {
    view.render(<Shell withSearch={false} />);
    expect(ctrlK().defaultPrevented).toBe(false);
    view.render(<Shell />);
    expect(ctrlK({ ctrlKey: true, shiftKey: true }).defaultPrevented).toBe(false);
    expect(ctrlK({ altKey: true, ctrlKey: true }).defaultPrevented).toBe(false);
    expect(ctrlK({}).defaultPrevented).toBe(false);
  });

  it('abrir la búsqueda cierra la campana y abrir la campana cierra el panel', () => {
    view.render(<Shell />);
    const bell = () =>
      document.body.querySelector<HTMLButtonElement>(
        'button[aria-haspopup="dialog"][aria-label^="Actividad"]',
      );
    click(bell());
    expect(bell()?.getAttribute('aria-expanded')).toBe('true');
    ctrlK();
    expect(bell()?.getAttribute('aria-expanded')).toBe('false');
    expect(field().getAttribute('aria-expanded')).toBe('true');
    click(bell());
    expect(bell()?.getAttribute('aria-expanded')).toBe('true');
    expect(field().getAttribute('aria-expanded')).toBe('false');
  });
});

describe('GlobalSearch · seguridad', () => {
  it('el contenido del servidor se pinta como texto: sin elementos inyectados ni HTML', () => {
    const evil = '<img src=x onerror="alert(1)"><script>alert(2)</script>';
    const g = subscribers(0);
    view.render(
      <Harness
        view={ready([
          {
            ...g,
            rows: [
              row('x1', evil, {
                titleSnippet: `<mark>${evil}</mark>`,
                detail: [evil],
                matchLabel: evil,
              }),
            ],
          },
        ])}
      />,
    );
    openPanel();
    expect(view.container.querySelector('img, script')).toBeNull();
    expect(options()[0]?.textContent).toContain('<img src=x onerror="alert(1)">');
  });

  it('solo se pintan href internos', () => {
    expect(isInternalSearchHref('/crm/suscriptores/1')).toBe(true);
    for (const bad of [
      '//evil.test',
      'https://evil.test',
      'javascript:alert(1)',
      '/\\evil',
      'ruta',
      '/a\nb',
    ]) {
      expect(isInternalSearchHref(bad)).toBe(false);
    }
    view.render(
      <Harness
        view={ready([
          {
            ...subscribers(0),
            rows: [
              row('ok', 'Interna'),
              row('bad1', 'Externa', { href: 'https://evil.test/x' }),
              row('bad2', 'Script', { href: 'javascript:alert(1)' }),
            ],
          },
        ])}
      />,
    );
    openPanel();
    expect(names().join()).toContain('Interna');
    expect(names().join()).not.toContain('Externa');
    expect(options()).toHaveLength(1);
  });

  it('el resaltado solo cae sobre el título, nunca en el detalle ni en «Ir a»', () => {
    view.render(
      <Harness
        view={ready([
          {
            ...subscribers(0),
            rows: [
              row('h1', 'Persona de ejemplo', { titleSnippet: 'Persona de <mark>ejemplo</mark>' }),
            ],
          },
          {
            ...gotoGroup,
            rows: [{ ...gotoGroup.rows[0]!, titleSnippet: '<mark>Inicio</mark>' }],
          },
        ])}
      />,
    );
    openPanel();
    const [record, goto] = options();
    expect(record?.querySelectorAll('mark')).toHaveLength(1);
    expect(record?.querySelector('mark')?.textContent).toBe('ejemplo');
    expect(goto?.querySelector('mark')).toBeNull();
  });
});
