/** @jest-environment jsdom */
import { act, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { ConfirmDialog, type ConfirmDialogProps } from './ConfirmDialog';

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

type Props = Partial<Omit<ConfirmDialogProps, 'open' | 'onOpenChange'>>;

function Harness({ onConfirm = jest.fn(), ...props }: Props) {
  const [open, setOpen] = useState(true);
  return (
    <ConfirmDialog
      open={open}
      onOpenChange={setOpen}
      title="¿Suspender a Suscriptor 1042?"
      description="El servicio se corta hasta que lo reactives."
      confirmLabel="Suspender"
      onConfirm={onConfirm}
      {...props}
    />
  );
}

const render = (props: Props = {}) => {
  act(() => root.render(<Harness key={Math.random()} {...props} />));
  runFrames();
};
const dialog = () => document.querySelector<HTMLElement>('[role="alertdialog"]');
const button = (name: string) =>
  Array.from(document.querySelectorAll<HTMLButtonElement>('button')).find(
    (el) => el.textContent === name,
  ) as HTMLButtonElement;
const escape = () =>
  act(
    () =>
      void document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })),
  );
const type = (input: HTMLInputElement, value: string) =>
  act(() => {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
    setter?.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });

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

describe('ConfirmDialog (§3.16)', () => {
  it('es un alertdialog con título y consecuencia como nombre y descripción, sin × ni cabecera', () => {
    render();
    const el = dialog();
    expect(el?.getAttribute('aria-modal')).toBe('true');
    expect(document.getElementById(el?.getAttribute('aria-labelledby') ?? '')?.textContent).toBe(
      '¿Suspender a Suscriptor 1042?',
    );
    expect(
      document.getElementById(el?.getAttribute('aria-describedby') ?? '')?.textContent,
    ).toContain('se corta');
    expect(el?.querySelector('[aria-label="Cerrar"]')).toBeNull();
  });

  it('«Cancelar» y la acción miden 44 px con cualquier puntero (v2.39, B)', () => {
    for (const tone of [undefined, 'destructive', 'softDestructive'] as const) {
      render(tone ? { tone } : {});
      for (const name of ['Cancelar', 'Suspender']) {
        expect(button(name).className).toMatch(/(?<![:-])h-11\b/);
        expect(button(name).className).not.toMatch(/(?<![:-])h-10\b/);
      }
    }
  });

  it('el foco inicial va a «Cancelar» y la acción va a su derecha', () => {
    render();
    expect(document.activeElement).toBe(button('Cancelar'));
    const buttons = Array.from(dialog()?.querySelectorAll('button') ?? []);
    expect(buttons.map((el) => el.textContent)).toEqual(['Cancelar', 'Suspender']);
  });

  it('confirma con la acción; Cancelar y Escape cierran; el velo no', () => {
    const onConfirm = jest.fn();
    render({ onConfirm });
    act(() => button('Suspender').click());
    expect(onConfirm).toHaveBeenCalledTimes(1);

    act(
      () =>
        void document
          .querySelector('[data-portal-veil]')
          ?.dispatchEvent(new MouseEvent('mousedown', { bubbles: true })),
    );
    expect(dialog()).not.toBeNull();
    escape();
    expect(dialog()).toBeNull();

    render();
    act(() => button('Cancelar').click());
    expect(dialog()).toBeNull();
  });

  it('cancelLabel cambia el rótulo de Cancelar', () => {
    render({ cancelLabel: 'Seguir editando', confirmLabel: 'Descartar', tone: 'softDestructive' });
    expect(button('Seguir editando')).toBeDefined();
    expect(button('Descartar').className).toContain('border-error-600/40');
  });

  it('tone destructive pinta la acción destructiva', () => {
    render({ tone: 'destructive' });
    expect(button('Suspender').className).toContain('bg-error-600');
  });

  it('loading: acción aria-busy, Cancelar disabled y Escape ignorado', () => {
    render({ loading: true });
    expect(button('Suspender').getAttribute('aria-busy')).toBe('true');
    expect(button('Cancelar').disabled).toBe(true);
    escape();
    expect(dialog()).not.toBeNull();
  });

  describe('confirmación tipada', () => {
    const confirmation = {
      text: 'Zona Norte',
      matchAnnouncement: 'El nombre coincide. Ya puedes eliminar la zona.',
    };

    it('el foco inicial va al campo y la acción está disabled hasta que el texto coincide exacto', () => {
      render({ confirmation, confirmLabel: 'Eliminar zona', tone: 'destructive' });
      const input = dialog()?.querySelector('input') as HTMLInputElement;
      expect(document.activeElement).toBe(input);
      expect(input.autocomplete).toBe('off');
      expect(input.getAttribute('spellcheck')).toBe('false');
      expect(input.getAttribute('aria-describedby')).toBeTruthy();
      expect(dialog()?.textContent).toContain('Para confirmar, escribe Zona Norte');
      expect(dialog()?.textContent).toContain('respetando las mayúsculas');
      expect(button('Eliminar zona').disabled).toBe(true);

      type(input, 'zona norte');
      expect(button('Eliminar zona').disabled).toBe(true);
      type(input, '  Zona Norte  ');
      expect(button('Eliminar zona').disabled).toBe(false);
    });

    it('anuncia la coincidencia en un status siempre presente y lo vacía si deja de coincidir', () => {
      render({ confirmation, confirmLabel: 'Eliminar zona' });
      const status = dialog()?.querySelector('[role="status"]') as HTMLElement;
      expect(status.textContent).toBe('');
      const input = dialog()?.querySelector('input') as HTMLInputElement;
      type(input, 'Zona Norte');
      expect(dialog()?.querySelector('[role="status"]')).toBe(status);
      expect(status.textContent).toBe(confirmation.matchAnnouncement);
      type(input, 'Zona Nort');
      expect(status.textContent).toBe('');
    });
  });
  describe('ConfirmDialog con motivo (v2.39 C)', () => {
    const reason = { helperText: 'Queda en el historial del router.' };
    const field = () => dialog()?.querySelector('textarea') as HTMLTextAreaElement;
    const write = (value: string) =>
      act(() => {
        const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set;
        setter?.call(field(), value);
        field().dispatchEvent(new Event('input', { bubbles: true }));
      });

    it('R1: el foco inicial va al campo, con etiqueta, ayuda, tope de 500 y contador visible', () => {
      render({ reason, confirmLabel: 'Desactivar' });
      expect(document.activeElement).toBe(field());
      expect(field().maxLength).toBe(500);
      expect(dialog()?.textContent).toContain('Motivo');
      // §3.16: el texto de la pantalla va antes, en la misma ayuda, y el conteo no se pierde.
      expect(dialog()?.textContent).toContain(
        'Queda en el historial del router. Entre 10 y 500 caracteres. Llevas 0.',
      );
      write('Cambio de equipo');
      expect(dialog()?.textContent).toContain(
        'Queda en el historial del router. Entre 10 y 500 caracteres. Llevas 16.',
      );
    });

    it('sin helperText propio la ayuda dice «Entre 10 y 500 caracteres. Llevas N.», sin contador ni aria-live', () => {
      render({ reason: {}, confirmLabel: 'Desactivar' });
      expect(dialog()?.textContent).toContain('Entre 10 y 500 caracteres. Llevas 0.');
      write('Cambio de equipo');
      expect(dialog()?.textContent).toContain('Entre 10 y 500 caracteres. Llevas 16.');
      expect(dialog()?.textContent).not.toContain('/500 caracteres');
      expect(dialog()?.querySelector('[aria-live]')).toBeNull();
    });

    it('un motivo de menos de 10 caracteres no confirma, marca el error en el campo y no apaga el botón', () => {
      const onConfirm = jest.fn();
      render({ reason, onConfirm, confirmLabel: 'Desactivar' });
      write('corto');
      act(() => button('Desactivar').click());
      expect(onConfirm).not.toHaveBeenCalled();
      expect(field().getAttribute('aria-invalid')).toBe('true');
      expect(dialog()?.textContent).toContain('Escribe un motivo de 10 a 500 caracteres.');
      expect(button('Desactivar').disabled).toBe(false);
      expect(document.activeElement).toBe(field());
      write('motivo suficiente');
      expect(dialog()?.textContent).not.toContain('Escribe un motivo de 10 a 500 caracteres.');
    });

    it('un motivo de más de 500 caracteres tampoco confirma y deja el error en el campo', () => {
      const onConfirm = jest.fn();
      render({ reason, onConfirm, confirmLabel: 'Desactivar' });
      write('x'.repeat(501));
      act(() => button('Desactivar').click());
      expect(onConfirm).not.toHaveBeenCalled();
      expect(dialog()?.textContent).toContain('Escribe un motivo de 10 a 500 caracteres.');
      expect(document.activeElement).toBe(field());
      write('x'.repeat(500));
      act(() => button('Desactivar').click());
      expect(onConfirm).toHaveBeenCalledWith('x'.repeat(500));
    });

    it('con 10 caracteres confirma y entrega el motivo recortado', () => {
      const onConfirm = jest.fn();
      render({ reason, onConfirm, confirmLabel: 'Desactivar' });
      write('  1234567890  ');
      act(() => button('Desactivar').click());
      expect(onConfirm).toHaveBeenCalledWith('1234567890');
    });

    it('R2: el velo no cierra con el motivo tocado; Escape sí', () => {
      render({ reason });
      write('algo escrito');
      act(
        () =>
          void document
            .querySelector('[data-portal-veil]')
            ?.dispatchEvent(new MouseEvent('mousedown', { bubbles: true })),
      );
      expect(dialog()).not.toBeNull();
      escape();
      expect(dialog()).toBeNull();
    });

    it('R3: con loading el segundo envío se ignora, el botón queda aria-busy y el cuerpo inert', () => {
      const onConfirm = jest.fn();
      render({ reason, onConfirm, loading: true, confirmLabel: 'Desactivar' });
      expect(button('Desactivar').getAttribute('aria-busy')).toBe('true');
      act(() => button('Desactivar').click());
      expect(onConfirm).not.toHaveBeenCalled();
      expect(field().closest('[inert]')).not.toBeNull();
    });

    it('note va dentro de la descripción accesible', () => {
      render({ reason, note: 'Solo cambia el registro del sistema.' });
      const el = dialog();
      expect(
        document.getElementById(el?.getAttribute('aria-describedby') ?? '')?.textContent,
      ).toContain('Solo cambia el registro del sistema.');
    });

    it('al cerrar y reabrir el motivo se limpia', () => {
      const dialogProps = {
        onOpenChange: () => undefined,
        title: '¿Suspender a Suscriptor 1042?',
        description: 'El servicio se corta hasta que lo reactives.',
        confirmLabel: 'Suspender',
        onConfirm: jest.fn(),
        reason: {},
      };
      // Mismo árbol y misma clave: el estado interno sobrevive al cierre, como en producción.
      const show = (open: boolean) => {
        act(() =>
          root.render(
            <ConfirmDialog {...dialogProps} open={open} onOpenChange={() => undefined} />,
          ),
        );
        runFrames();
      };
      show(true);
      write('motivo escrito aquí');
      expect(dialog()?.textContent).toContain('Llevas 19.');
      act(() => button('Cancelar').click());
      show(false);
      expect(dialog()).toBeNull();
      show(true);
      expect(dialog()).not.toBeNull();
      expect(field().value).toBe('');
      expect(dialog()?.textContent).toContain('Llevas 0.');
    });
  });

  it('aditivo: sin reason ni note no pinta campo y onConfirm recibe una cadena vacía', () => {
    const onConfirm = jest.fn();
    render({ onConfirm });
    expect(dialog()?.querySelector('textarea')).toBeNull();
    act(() => button('Suspender').click());
    expect(onConfirm).toHaveBeenCalledWith('');
  });
});
