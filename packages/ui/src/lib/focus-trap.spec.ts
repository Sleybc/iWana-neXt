/** @jest-environment jsdom */
import { afterEach, describe, expect, it } from '@jest/globals';
import { tabbableIn, trapTab } from './focus-trap';

const mount = (html: string) => {
  document.body.innerHTML = `<div id="layer" tabindex="-1">${html}</div>`;
  return document.getElementById('layer') as HTMLDivElement;
};
const ids = (container: HTMLElement) => tabbableIn(container).map((element) => element.id);

afterEach(() => {
  document.body.innerHTML = '';
});

describe('tabbableIn y `<fieldset disabled>`', () => {
  it('descarta lo desactivado por el fieldset y conserva el primer `<legend>` y los enlaces', () => {
    const layer = mount(`
      <fieldset disabled>
        <legend><button id="legend">Ayuda</button></legend>
        <legend><button id="second-legend">No</button></legend>
        <input id="input" /><select id="select"></select><textarea id="textarea"></textarea>
        <button id="button">No</button><button id="forced" tabindex="0">No</button>
        <a id="link" href="/x">Sí</a>
        <fieldset><input id="nested" /></fieldset>
      </fieldset>
      <fieldset><input id="enabled" /></fieldset>`);
    expect(ids(layer)).toEqual(['legend', 'link', 'enabled']);
  });

  it('con el último control en un fieldset desactivado, Tab y Shift+Tab ciclan entre los reales', () => {
    const layer = mount(`
      <button id="first">Uno</button><button id="last">Dos</button>
      <fieldset disabled><button id="off">No</button></fieldset>`);
    const tab = (from: string, shiftKey = false) => {
      document.getElementById(from)?.focus();
      const event = new KeyboardEvent('keydown', { key: 'Tab', shiftKey, cancelable: true });
      trapTab(event, layer);
      return [event.defaultPrevented, document.activeElement?.id];
    };
    expect(tab('last')).toEqual([true, 'first']);
    expect(tab('first', true)).toEqual([true, 'last']);
  });
});
