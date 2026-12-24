/** @jest-environment jsdom */
import { act, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { DescriptionItem, DescriptionList } from './DescriptionList';
import { EditableCard, type EditableCardProps } from './EditableCard';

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

const fields = (
  <>
    <input aria-label="Documento" readOnly defaultValue="••••0000" />
    <input aria-label="Teléfono" defaultValue="300 000 0001" />
  </>
);

function Harness(extra: Partial<EditableCardProps> & { startEditing?: boolean }) {
  const { startEditing = false, ...rest } = extra;
  const [editing, setEditing] = useState(startEditing);
  return (
    <EditableCard
      title="Contacto"
      fields={fields}
      editing={editing}
      onEdit={() => setEditing(true)}
      onCancel={() => setEditing(false)}
      onSave={() => undefined}
      {...rest}
    >
      <DescriptionList>
        <DescriptionItem label="Teléfono">300 000 0001</DescriptionItem>
      </DescriptionList>
    </EditableCard>
  );
}

function render(extra: Parameters<typeof Harness>[0] = {}) {
  act(() => root.render(<Harness {...extra} />));
}

const q = <T extends Element = HTMLElement>(selector: string) =>
  container.querySelector<T>(selector)!;
const button = (name: string) =>
  [...container.querySelectorAll('button')].find((item) => item.textContent === name)!;
const editButton = () => q<HTMLButtonElement>('button[aria-label="Editar Contacto"]');
const press = (target: Element, key: string) =>
  act(() => {
    target.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
  });

describe('EditableCard (§3.14 y §3.13)', () => {
  it('lectura: «Editar» con nombre accesible que contiene el texto visible y el formulario oculto', () => {
    render();

    expect(editButton().textContent).toContain('Editar');
    expect(q('form').hidden).toBe(true);
    expect(q('[data-variant]').getAttribute('data-variant')).toBe('default');
    expect(q('[data-variant]').className).toContain('@container');
  });

  it('bajo @2xs «Editar» queda solo con icono: su texto es sr-only a ese ancho', () => {
    render();

    expect(editButton().querySelector('span')!.className).toContain('@max-2xs:sr-only');
    expect(editButton().className).toContain('@max-2xs:w-8');
  });

  it('abrir: variant active, formulario con nombre y foco al primer campo editable (salta el readonly)', () => {
    render();

    act(() => editButton().click());

    expect(q('[data-variant]').getAttribute('data-variant')).toBe('active');
    expect(q('form').hidden).toBe(false);
    expect(q('form').getAttribute('aria-labelledby')).toBe(q('h3').id);
    expect(document.activeElement).toBe(q('input[aria-label="Teléfono"]'));
  });

  it('cancelar sin cambios cierra sin preguntar y el foco vuelve a «Editar»', () => {
    render();
    act(() => editButton().click());

    act(() => button('Cancelar').click());

    expect(q('form').hidden).toBe(true);
    expect(document.activeElement).toBe(editButton());
  });

  it('Escape sin cambios cancela y con cambios abre la confirmación en línea', () => {
    render({ startEditing: false, dirty: true });
    act(() => editButton().click());

    press(q('form'), 'Escape');

    const group = q('[role="group"]');
    expect(group.textContent).toContain('¿Descartar los cambios?');
    expect(group.getAttribute('aria-labelledby')).toBeTruthy();
    expect(document.activeElement).toBe(button('Seguir editando'));
    expect(q('form').hidden).toBe(false);
  });

  it('dentro de la confirmación Escape es «Seguir editando» y «Descartar cambios» cierra', () => {
    const onCancel = jest.fn();
    render({ dirty: true, onCancel });
    act(() => editButton().click());
    act(() => button('Cancelar').click());

    press(q('form'), 'Escape');
    expect(container.querySelector('[role="group"]')).toBeNull();
    expect(onCancel).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(button('Cancelar'));

    act(() => button('Cancelar').click());
    act(() => button('Descartar cambios').click());
    expect(onCancel).toHaveBeenCalledTimes(1);
  });

  it('«Cambios sin guardar» está en un status siempre presente y se vacía al confirmar', () => {
    render({ dirty: false });
    act(() => editButton().click());
    const status = () => q('form [role="status"]');
    expect(status().textContent).toBe('');

    render({ dirty: true });
    expect(status().textContent).toBe('Cambios sin guardar');
  });

  it('guardar: valida en la pantalla (onSave) y no deja enviar dos veces mientras guarda', () => {
    const onSave = jest.fn();
    render({ onSave });
    act(() => editButton().click());

    act(() => button('Guardar').click());
    expect(onSave).toHaveBeenCalledTimes(1);

    render({ onSave, saving: true });
    act(() => button('Guardar').click());
    expect(onSave).toHaveBeenCalledTimes(1);
  });

  it('guardando: Guardar aria-disabled+aria-busy sin perder el foco, form ocupado, campos inert y Cancelar disabled', () => {
    render({ saving: true, startEditing: true });

    expect(button('Guardar').getAttribute('aria-busy')).toBe('true');
    expect(button('Guardar').getAttribute('aria-disabled')).toBe('true');
    expect(button('Guardar').hasAttribute('disabled')).toBe(false);
    expect(q('form').getAttribute('aria-busy')).toBe('true');
    expect(q('input[aria-label="Teléfono"]').closest('[inert]')).not.toBeNull();
    expect(button('Cancelar').disabled).toBe(true);
  });

  it('Escape mientras guarda se ignora', () => {
    const onCancel = jest.fn();
    render({ saving: true, dirty: true, startEditing: true, onCancel });

    press(q('form'), 'Escape');

    expect(onCancel).not.toHaveBeenCalled();
    expect(container.querySelector('[role="group"]')).toBeNull();
  });

  it('Enter en un campo: el foco pasa a Guardar antes de que el cuerpo quede inert', () => {
    const onSave = jest.fn();
    render({ onSave, startEditing: true });
    q<HTMLInputElement>('input[aria-label="Teléfono"]').focus();

    act(() => {
      q<HTMLFormElement>('form').dispatchEvent(
        new Event('submit', { bubbles: true, cancelable: true }),
      );
    });

    expect(document.activeElement).toBe(button('Guardar'));
    expect(onSave).toHaveBeenCalledTimes(1);
  });

  it('aviso de guardado: región persistente, cierra con «Cerrar aviso» y devuelve el foco a «Editar»', () => {
    const onDismissSaved = jest.fn();
    render({ saved: true, onDismissSaved });

    const region = q('[role="status"][aria-atomic="true"]');
    expect(region.textContent).toContain('Cambios guardados');
    expect(region.textContent).toContain('Contacto');
    act(() =>
      region.querySelector<HTMLButtonElement>('button[aria-label="Cerrar aviso"]')!.click(),
    );
    expect(onDismissSaved).toHaveBeenCalledTimes(1);
    expect(document.activeElement).toBe(editButton());
  });

  it('el aviso existe vacío antes de guardar y desaparece al volver a editar', () => {
    render({ saved: false });
    expect(q('[role="status"][aria-atomic="true"]').textContent).toBe('');

    render({ saved: true });
    act(() => editButton().click());
    expect(q('[role="status"][aria-atomic="true"]').textContent).toBe('');
  });

  it('error de servidor: Alert error al inicio del cuerpo, sigue en edición con lo escrito', () => {
    render({
      startEditing: true,
      error: { title: 'No se pudo guardar el contacto', description: 'Intenta de nuevo.' },
    });

    const alert = q('form [role="alert"]');
    expect(alert.textContent).toContain('No se pudo guardar el contacto');
    expect(q('form').hidden).toBe(false);
    expect(q<HTMLInputElement>('input[aria-label="Teléfono"]').value).toBe('300 000 0001');
  });

  it('«Editar» queda deshabilitado si otra tarjeta edita y se omite sin permiso', () => {
    render({ editDisabled: true });
    expect(editButton().disabled).toBe(true);

    render({ editable: false });
    expect(container.querySelector('button[aria-label="Editar Contacto"]')).toBeNull();
  });
});

describe('EditableCard · cabecera, mensajes y foco a pedido', () => {
  it('pinta icono decorativo, estado junto al título y el nivel de encabezado pedido', () => {
    render({ headingLevel: 2, icon: <svg />, status: <span>Falta 1</span> });

    expect(q('h2').textContent).toBe('Contacto');
    expect(q('h2').parentElement!.textContent).toBe('ContactoFalta 1');
    expect(q('svg').parentElement!.getAttribute('aria-hidden')).toBe('true');
  });

  it('enfoca el control de initialFocusId; si no está en el formulario, el primero editable', () => {
    const extraFields = (
      <>
        <input aria-label="Primero" />
        <input id="segundo" aria-label="Segundo" />
      </>
    );
    render({ fields: extraFields, initialFocusId: 'segundo' });
    act(() => editButton().click());

    expect(document.activeElement).toBe(q('#segundo'));
  });

  it('salta el select nativo oculto de Select y enfoca su combobox', () => {
    render({
      fields: (
        <>
          <select hidden aria-hidden="true" />
          <button type="button" role="combobox" aria-expanded="false" aria-controls="x">
            Resultado
          </button>
        </>
      ),
    });
    act(() => editButton().click());

    expect(document.activeElement).toBe(q('[role="combobox"]'));
  });

  it('statusMessage sustituye «Cambios sin guardar» en el pie', () => {
    render({ dirty: true, statusMessage: 'Corrige el campo marcado' });
    act(() => editButton().click());

    const status = q('form [role="status"]');
    expect(status.textContent).toBe('Corrige el campo marcado');
    expect(status.className).toContain('text-error-700');
  });

  it('savedMessage sustituye el aviso por defecto', () => {
    render({ saved: true, savedMessage: 'Cambios guardados.' });

    expect(q('[role="status"]').textContent).toBe('Cambios guardados.');
  });
});

describe('EditableCard · acción con nombre propio y lectura visible', () => {
  it('muestra la acción sin lápiz, la oculta al editar y conserva la lectura', () => {
    render({ editLabel: 'Registrar contacto', saveLabel: 'Guardar contacto', keepContent: true });
    const open = button('Registrar contacto');
    act(() => open.click());

    expect(open.hidden).toBe(true);
    expect(q('dl').closest('[hidden]')).toBeNull();
    expect(button('Guardar contacto').type).toBe('submit');

    act(() => button('Cancelar').click());
    expect(open.hidden).toBe(false);
    expect(document.activeElement).toBe(open);
  });
});
