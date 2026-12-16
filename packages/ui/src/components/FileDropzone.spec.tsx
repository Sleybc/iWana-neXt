/** @jest-environment jsdom */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { FileDropzone, type FileDropzoneProps } from './FileDropzone';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

function render(props: Partial<FileDropzoneProps> = {}) {
  const onFiles = jest.fn<(files: File[]) => void>();
  act(() => root.render(<FileDropzone onFiles={onFiles} {...props} />));
  return onFiles;
}

const input = () => container.querySelector<HTMLInputElement>('input[type="file"]')!;
const zone = () => container.querySelector<HTMLLabelElement>('label')!;
const alerta = () => container.querySelector('[role="alert"]');
const file = (name: string, size = 10, type = 'image/png') => {
  const value = new File(['x'], name, { type });
  Object.defineProperty(value, 'size', { value: size });
  return value;
};

function choose(files: File[]) {
  Object.defineProperty(input(), 'files', { configurable: true, value: files });
  act(() => void input().dispatchEvent(new Event('change', { bubbles: true })));
}

function dragEvent(type: string, files: File[] = []) {
  const event = new Event(type, { bubbles: true, cancelable: true });
  Object.defineProperty(event, 'dataTransfer', { value: { types: ['Files'], files } });
  return event;
}
const fire = (type: string, files?: File[]) => {
  const event = dragEvent(type, files);
  act(() => void zone().dispatchEvent(event));
  return event;
};

describe('FileDropzone (contrato DS §3.35 y §3.41.10)', () => {
  it('CA-1 y CA-2: el input es real, no oculto, y está dentro de su label con «Seleccionar archivo»', () => {
    render({ accept: 'image/png' });

    expect(input().closest('label')).toBe(zone());
    expect(input().className).toContain('sr-only');
    expect(input().hidden).toBe(false);
    expect(input().tabIndex).toBe(0);
    expect(input().getAttribute('accept')).toBe('image/png');
    expect(zone().textContent).toContain('Seleccionar archivo');
    expect(zone().textContent).toContain('o arrástralo aquí');
    // Con puntero táctil no se puede arrastrar: la invitación se oculta, no por ancho.
    const invitacion = Array.from(zone().querySelectorAll('span')).find(
      (span) => span.textContent === 'o arrástralo aquí',
    );
    expect(invitacion?.className).toContain('pointer-coarse:hidden');
  });

  it('entrega al selector solo los archivos elegidos y vacía el input para repetir el mismo', () => {
    const onFiles = render({ accept: 'image/png' });
    const logo = file('logo.png');

    choose([logo]);

    expect(onFiles).toHaveBeenCalledTimes(1);
    expect(onFiles).toHaveBeenCalledWith([logo]);
    expect(input().value).toBe('');
  });

  it('con multiple entrega todos; sin multiple, el primero', () => {
    const a = file('a.png');
    const b = file('b.png');

    const unico = render();
    choose([a, b]);
    expect(unico).toHaveBeenCalledWith([a]);

    const varios = render({ multiple: true });
    expect(input().multiple).toBe(true);
    choose([a, b]);
    expect(varios).toHaveBeenCalledWith([a, b]);
  });

  it('CA-3: arrastrar marca data-drag y al salir o soltar se quita', () => {
    const onFiles = render();
    expect(zone().hasAttribute('data-drag')).toBe(false);

    const enter = fire('dragenter');
    expect(enter.defaultPrevented).toBe(true);
    expect(zone().getAttribute('data-drag')).toBe('true');

    fire('dragleave');
    expect(zone().hasAttribute('data-drag')).toBe(false);

    fire('dragover');
    expect(zone().getAttribute('data-drag')).toBe('true');
    const dropped = file('soltado.png');
    const drop = fire('drop', [dropped]);
    expect(drop.defaultPrevented).toBe(true);
    expect(zone().hasAttribute('data-drag')).toBe(false);
    expect(onFiles).toHaveBeenCalledWith([dropped]);
  });

  it('un arrastre que no lleva archivos (texto, enlaces) no se intercepta', () => {
    const onFiles = render();
    const event = new Event('dragenter', { bubbles: true, cancelable: true });
    Object.defineProperty(event, 'dataTransfer', { value: { types: ['text/plain'], files: [] } });

    act(() => void zone().dispatchEvent(event));

    expect(event.defaultPrevented).toBe(false);
    expect(zone().hasAttribute('data-drag')).toBe(false);
    expect(onFiles).not.toHaveBeenCalled();
  });

  it('CA-4: invalid pone aria-invalid y aria-describedby al error de la pantalla', () => {
    render({ invalid: true, describedBy: 'error-logo' });

    expect(input().getAttribute('aria-invalid')).toBe('true');
    expect(input().getAttribute('aria-describedby')).toContain('error-logo');
    expect(zone().getAttribute('data-invalid')).toBe('true');
  });

  it('sin invalid ni error no marca aria-invalid', () => {
    render({ describedBy: 'ayuda-logo' });

    expect(input().hasAttribute('aria-invalid')).toBe(false);
    expect(input().getAttribute('aria-describedby')).toBe('ayuda-logo');
  });

  it('CA-5: un archivo mayor que maxBytes no se entrega y se anuncia el error', () => {
    const onFiles = render({ maxBytes: 1024 * 1024 });

    choose([file('grande.png', 2 * 1024 * 1024)]);

    expect(onFiles).not.toHaveBeenCalled();
    expect(alerta()?.textContent).toBe('«grande.png» supera el tope de 1 MB.');
    expect(input().getAttribute('aria-invalid')).toBe('true');
    expect(input().getAttribute('aria-describedby')).toContain(alerta()!.id);
  });

  it('CA-5 al soltar: el grande se descarta, el que cabe se entrega y un acierto limpia el error', () => {
    const onFiles = render({ multiple: true, maxBytes: 1000 });
    const chico = file('chico.png', 500);

    fire('drop', [file('grande.png', 5000), chico]);
    expect(onFiles).toHaveBeenCalledWith([chico]);
    expect(alerta()?.textContent).toBe('«grande.png» supera el tope de 1 KB.');

    choose([file('otro.png', 500)]);
    expect(alerta()).toBeNull();
  });

  it('un archivo soltado de otro formato que accept se rechaza, como lo haría el selector', () => {
    const onFiles = render({ accept: 'image/png,image/jpeg' });

    fire('drop', [file('nota.pdf', 10, 'application/pdf')]);

    expect(onFiles).not.toHaveBeenCalled();
    expect(alerta()?.textContent).toBe('«nota.pdf» no es un formato admitido.');
  });

  it('accept admite extensiones y comodines al soltar', () => {
    const onFiles = render({ multiple: true, accept: '.zip,image/*' });
    const zip = file('lote.ZIP', 10, 'application/x-zip-compressed');
    const foto = file('foto.webp', 10, 'image/webp');

    fire('drop', [zip, foto]);

    expect(onFiles).toHaveBeenCalledWith([zip, foto]);
    expect(alerta()).toBeNull();
  });

  it('la ayuda sale de accept y maxBytes y llega como descripción, no en el nombre', () => {
    render({ accept: 'image/png,image/jpeg,image/webp', maxBytes: 2 * 1024 * 1024 });

    const ayuda = document.getElementById(input().getAttribute('aria-describedby')!);
    expect(ayuda?.textContent).toBe('PNG, JPG o WEBP · hasta 2 MB');
    expect(ayuda?.getAttribute('aria-hidden')).toBe('true');
  });

  it('sin accept ni maxBytes no dibuja ayuda', () => {
    render();

    expect(container.querySelectorAll('span[id]')).toHaveLength(0);
    expect(input().hasAttribute('aria-describedby')).toBe(false);
  });

  describe('v2.42 (§3.41.10): disabled, id y aria-label', () => {
    const dropEffect = (event: Event) =>
      (event as unknown as { dataTransfer: { dropEffect?: string } }).dataTransfer.dropEffect;

    it('CA-6: con disabled el input se deshabilita y la zona se atenúa sin hover', () => {
      render({ disabled: true });

      expect(input().disabled).toBe(true);
      expect(zone().getAttribute('data-disabled')).toBe('true');
      expect(zone().className).toContain('opacity-50');
      expect(zone().className).toContain('cursor-not-allowed');
      expect(zone().className).not.toContain('cursor-pointer');
      expect(zone().className).not.toContain('hover:border-iwana-primary');
    });

    it('CA-6 al revés: activa conserva cursor y hover y no marca data-disabled', () => {
      render();

      expect(input().disabled).toBe(false);
      expect(zone().hasAttribute('data-disabled')).toBe(false);
      expect(zone().className).toContain('cursor-pointer');
      expect(zone().className).toContain('hover:border-iwana-primary');
      expect(zone().className).not.toContain('opacity-50');
    });

    it('CA-7: arrastrar sobre una zona deshabilitada no marca data-drag ni entrega ni muestra error', () => {
      const onFiles = render({ disabled: true, accept: 'image/png', maxBytes: 10 });

      const enter = fire('dragenter', [file('grande.pdf', 999, 'application/pdf')]);
      const over = fire('dragover', [file('grande.pdf', 999, 'application/pdf')]);
      const drop = fire('drop', [file('grande.pdf', 999, 'application/pdf')]);

      expect(zone().hasAttribute('data-drag')).toBe(false);
      // El navegador no debe abrir el archivo en la pestaña.
      expect(enter.defaultPrevented).toBe(true);
      expect(over.defaultPrevented).toBe(true);
      expect(drop.defaultPrevented).toBe(true);
      expect(dropEffect(over)).toBe('none');
      expect(onFiles).not.toHaveBeenCalled();
      expect(alerta()).toBeNull();
    });

    it('CA-7: un arrastre sin archivos tampoco se intercepta con disabled', () => {
      render({ disabled: true });
      const event = new Event('dragover', { bubbles: true, cancelable: true });
      Object.defineProperty(event, 'dataTransfer', { value: { types: ['text/plain'], files: [] } });

      act(() => void zone().dispatchEvent(event));

      expect(event.defaultPrevented).toBe(false);
    });

    it('un error ya presente sigue visible al deshabilitarse y la ayuda sigue en la descripción', () => {
      render({ maxBytes: 1000, accept: 'image/png' });
      choose([file('grande.png', 5000)]);
      expect(alerta()?.textContent).toBe('«grande.png» supera el tope de 1 KB.');

      render({ maxBytes: 1000, accept: 'image/png', disabled: true });

      expect(alerta()?.textContent).toContain('supera el tope');
      expect(input().getAttribute('aria-describedby')).toContain('-ayuda');
      expect(zone().getAttribute('data-invalid')).toBe('true');
    });

    it('al volver a activarse acepta archivos otra vez', () => {
      const onFiles = render({ disabled: true });
      fire('drop', [file('a.png')]);
      expect(onFiles).not.toHaveBeenCalled();

      render({ disabled: false, onFiles });
      const dropped = file('b.png');
      fire('drop', [dropped]);
      expect(onFiles).toHaveBeenCalledWith([dropped]);
    });

    it('CA-8: id queda en el input real y la etiqueta del campo lo nombra antes que la zona', () => {
      const onFiles = jest.fn<(files: File[]) => void>();
      act(() =>
        root.render(
          <>
            <label htmlFor="archivos-zip">Archivos ZIP</label>
            <FileDropzone id="archivos-zip" onFiles={onFiles} />
          </>,
        ),
      );

      expect(input().id).toBe('archivos-zip');
      expect(zone().hasAttribute('id')).toBe(false);
      expect(input().hasAttribute('aria-label')).toBe(false);
      const labels = Array.from(input().labels ?? []).map((item) => item.textContent ?? '');
      expect(labels[0]).toBe('Archivos ZIP');
      expect(labels[1]).toContain('Seleccionar archivo');
    });

    it('CA-9 y CA-10: aria-label compone «Seleccionar archivo: {aria-label}» en el input', () => {
      render({ 'aria-label': 'evidencia' });

      expect(input().getAttribute('aria-label')).toBe('Seleccionar archivo: evidencia');
      expect(input().getAttribute('aria-label')).toContain('Seleccionar archivo');
      expect(input().hasAttribute('id')).toBe(false);
    });

    it('CA-11: sin disabled, id ni aria-label el input queda como en la v2.41', () => {
      render();

      expect(input().hasAttribute('id')).toBe(false);
      expect(input().hasAttribute('aria-label')).toBe(false);
      expect(input().hasAttribute('disabled')).toBe(false);
    });
  });
});
