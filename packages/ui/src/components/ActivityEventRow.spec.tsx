/** @jest-environment jsdom */
import { afterEach, beforeEach, describe, expect, it } from '@jest/globals';
import { Pencil } from 'lucide-react';
import {
  ActivityEventRow,
  type ActivityTone,
  ActivityEventRowSkeleton,
  isSafeActivityHref,
} from './ActivityEventRow';
import { mount, type Mounted } from '../lib/sidebar-testing';

let view: Mounted;
beforeEach(() => void (view = mount()));
afterEach(() => view.unmount());

const row = (props: Partial<React.ComponentProps<typeof ActivityEventRow>> = {}) => (
  <ul>
    <ActivityEventRow
      tone="primary"
      icon={<Pencil data-testid="icono" />}
      summary="Actualización · suscriptor"
      actor="Persona de ejemplo"
      dateTime="2026-12-09T15:42"
      timeLabel="hace 12 minutos"
      {...props}
    />
  </ul>
);
const li = () => document.querySelector('li')!;

describe('ActivityEventRow', () => {
  it('es un <li tabindex=-1> con pastilla decorativa de 32 px, resumen, actor y <time>', () => {
    view.render(row());
    expect(li().tabIndex).toBe(-1);
    const pill = li().firstElementChild!;
    expect(pill.getAttribute('aria-hidden')).toBe('true');
    expect(pill.className).toContain('size-8');
    expect(pill.className).toContain('rounded-full');
    expect(pill.querySelector('[data-testid="icono"]')).not.toBeNull();
    expect(li().querySelector('p')?.textContent).toBe('Actualización · suscriptor');
    expect(li().querySelector('a')).toBeNull();
    expect(li().textContent).toContain('Persona de ejemplo');
    const time = li().querySelector('time')!;
    expect(time.getAttribute('datetime')).toBe('2026-12-09T15:42');
    expect(time.textContent).toBe('hace 12 minutos');
  });

  it.each([
    ['primary', 'bg-iwana-primary-100'],
    ['warning', 'bg-warning-50'],
    ['error', 'bg-error-50'],
    ['neutral', 'bg-iwana-neutral-100'],
  ] as [ActivityTone, string][])('el tono %s usa el par de Badge', (tone, token) => {
    view.render(row({ tone }));
    expect(li().firstElementChild!.className).toContain(token);
  });

  it('con ruta segura el resumen es un enlace subrayado con el destino solo para el lector', () => {
    view.render(row({ href: '/suscriptores/1', hrefLabel: 'ver suscriptor' }));
    const link = li().querySelector('a')!;
    expect(link.getAttribute('href')).toBe('/suscriptores/1');
    expect(link.className).toContain('underline');
    expect(link.textContent).toBe('Actualización · suscriptor, ver suscriptor');
    expect(link.querySelector('.sr-only')?.textContent).toBe(', ver suscriptor');
  });

  it('sin actor no escribe «Desconocido» y deja solo la hora', () => {
    view.render(row({ actor: undefined }));
    expect(li().textContent).not.toMatch(/Desconocido|·\s*hace/);
    expect(li().querySelector('time')).not.toBeNull();
  });

  it('la consulta a datos personales lleva su Badge dentro de la fila', () => {
    view.render(row({ personalData: true }));
    expect(li().textContent).toContain('Datos personales');
  });

  it('descarta rutas que no son internas absolutas', () => {
    for (const href of [
      'javascript:alert(1)',
      '//otro.test',
      '/\\otro.test',
      'https://otro.test',
      'ficha',
      '/a\nb',
    ])
      expect(isSafeActivityHref(href)).toBe(false);
    expect(isSafeActivityHref('/suscriptores/1?x=1')).toBe(true);
    view.render(row({ href: 'https://otro.test' }));
    expect(li().querySelector('a')).toBeNull();
  });

  it('el esqueleto está oculto y no tiene texto', () => {
    view.render(
      <ul>
        <ActivityEventRowSkeleton />
      </ul>,
    );
    expect(li().getAttribute('aria-hidden')).toBe('true');
    expect(li().textContent).toBe('');
  });
});
