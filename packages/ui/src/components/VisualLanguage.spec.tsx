/** @jest-environment jsdom */
import { act } from 'react';
import type { FormEvent, ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { cn } from '../lib/utils';
import { Alert } from './Alert';
import { Button } from './Button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from './Card';
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from './Dialog';
import { Input } from './Input';
import { Tabs, TabsList, TabsTrigger } from './Tabs';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

const mount = (element: ReactElement) => act(() => root.render(element));

describe('cn y las sombras del sistema (contrato DS 2026-12-08 §2.11)', () => {
  it('shadow-none reemplaza a shadow-iwana-rest en vez de mezclarse como si fuera un color', () => {
    expect(cn('shadow-iwana-rest', 'shadow-none')).toBe('shadow-none');
    expect(cn('shadow-iwana-rest', 'shadow-iwana-overlay')).toBe('shadow-iwana-overlay');
  });

  it('el alto táctil no pisa al alto de escritorio', () => {
    expect(cn('h-10 pointer-coarse:h-11', 'h-8')).toContain('pointer-coarse:h-11');
  });
});

describe('Button (§3.1)', () => {
  it('loading es aria-disabled + aria-busy, no disabled, y el clic no se entrega', () => {
    const onClick = jest.fn();
    mount(
      <Button loading onClick={onClick}>
        Guardar
      </Button>,
    );
    const button = container.querySelector('button') as HTMLButtonElement;
    expect(button.disabled).toBe(false);
    expect(button.getAttribute('aria-disabled')).toBe('true');
    expect(button.getAttribute('aria-busy')).toBe('true');
    act(() => button.click());
    expect(onClick).not.toHaveBeenCalled();
  });

  it('loading dentro de un <form>: el clic en submit no dispara onSubmit', () => {
    // §3.1: `aria-disabled` no impide el envío por sí solo; `Button` lo bloquea con preventDefault.
    const onSubmit = jest.fn((event: FormEvent) => event.preventDefault());
    mount(
      <form onSubmit={onSubmit}>
        <Button type="submit" loading>
          Guardar
        </Button>
      </form>,
    );
    act(() => (container.querySelector('button') as HTMLButtonElement).click());
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it('sin loading, el mismo submit sí dispara onSubmit (control del caso anterior)', () => {
    // Evita que el caso con loading pase en vacío si el <form> no enviara nunca.
    const onSubmit = jest.fn((event: FormEvent) => event.preventDefault());
    mount(
      <form onSubmit={onSubmit}>
        <Button type="submit">Guardar</Button>
      </form>,
    );
    act(() => (container.querySelector('button') as HTMLButtonElement).click());
    expect(onSubmit).toHaveBeenCalledTimes(1);
  });

  it('sin loading entrega el clic y no marca aria-busy', () => {
    const onClick = jest.fn();
    mount(<Button onClick={onClick}>Guardar</Button>);
    const button = container.querySelector('button') as HTMLButtonElement;
    expect(button.hasAttribute('aria-busy')).toBe(false);
    act(() => button.click());
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it('link inline no agrega área táctil; link suelto sí', () => {
    mount(
      <>
        <Button variant="link" inline>
          en línea
        </Button>
        <Button variant="link">suelto</Button>
      </>,
    );
    const [inline, loose] = Array.from(container.querySelectorAll('button'));
    expect(inline?.className).not.toContain('pointer-coarse:min-h-11');
    expect(loose?.className).toContain('pointer-coarse:min-h-11');
  });

  it('receta de tamaño (§3.1 v2.32, D3): 40 px con puntero fino y 44 con puntero grueso; sin lg', () => {
    mount(
      <>
        <Button size="md">md</Button>
        <Button size="sm">sm</Button>
        <Button size="icon" aria-label="icono" />
        <Button size="icon-sm" aria-label="icono pequeño" />
      </>,
    );
    const classes = (label: string) =>
      (
        container.querySelector(`button[aria-label="${label}"]`) ??
        Array.from(container.querySelectorAll('button')).find((b) => b.textContent === label)
      )?.className.split(/\s+/) ?? [];
    expect(classes('md')).toEqual(expect.arrayContaining(['h-10', 'pointer-coarse:h-11']));
    expect(classes('sm')).toEqual(
      expect.arrayContaining(['h-8', 'pointer-coarse:h-11', 'pointer-coarse:min-w-11']),
    );
    expect(classes('icono')).toEqual(expect.arrayContaining(['size-10', 'pointer-coarse:size-11']));
    expect(classes('icono pequeño')).toEqual(
      expect.arrayContaining(['size-8', 'pointer-coarse:size-11']),
    );
    // `md` no lleva alto compensatorio ni el `lg` retirado (h-12 = 48 px).
    expect(classes('md')).not.toEqual(expect.arrayContaining(['min-h-11']));
    expect(classes('md')).not.toContain('h-12');
  });
});

describe('Input (§3.13)', () => {
  const error = () => container.querySelector('p');

  it('un error nacido al salir del campo se anuncia con role="alert"', () => {
    mount(<Input label="Correo" error="Correo no válido" errorOrigin="blur" />);
    expect(error()?.getAttribute('role')).toBe('alert');
  });

  it('un error nacido al enviar no lleva role: lo anuncia el resumen', () => {
    mount(<Input label="Correo" error="Correo no válido" errorOrigin="submit" />);
    expect(error()?.hasAttribute('role')).toBe(false);
    expect(container.querySelector('input')?.getAttribute('aria-invalid')).toBe('true');
  });

  it('solo lectura marca el borde como no editable; size sm baja a 32 px', () => {
    mount(<Input label="Código" readOnly size="sm" defaultValue="A-1" />);
    const input = container.querySelector('input') as HTMLInputElement;
    expect(input.className).toContain('h-8');
    expect(input.className).toContain('read-only:');
  });
});

describe('Card (§3.3)', () => {
  it('la carcasa usa borde de contenedor y sombra de reposo; soft no lleva sombra', () => {
    mount(
      <>
        <Card data-testid="base" />
        <Card variant="soft" />
      </>,
    );
    const [base, soft] = Array.from(container.children);
    expect(base?.className).toContain('border-line');
    // v2.53 (§2.3, §3.3): la superficie en reposo lleva `soft`; `rest` queda para elementos pequeños.
    expect(base?.className).toContain('shadow-iwana-soft');
    expect(soft?.className).not.toContain('shadow-iwana-soft');
  });

  it('density, padding y busy viajan por data-* y aria-busy', () => {
    mount(<Card density="compact" padding="none" busy />);
    const card = container.firstElementChild;
    expect(card?.getAttribute('data-density')).toBe('compact');
    expect(card?.getAttribute('data-padding')).toBe('none');
    expect(card?.getAttribute('aria-busy')).toBe('true');
  });

  it('las partes componen cabecera, título, descripción y contenido', () => {
    mount(
      <Card>
        <CardHeader>
          <CardTitle as="h2">Resumen</CardTitle>
          <CardDescription>Detalle</CardDescription>
        </CardHeader>
        <CardContent>Cuerpo</CardContent>
      </Card>,
    );
    expect(container.querySelector('h2')?.textContent).toBe('Resumen');
    expect(container.textContent).toContain('Detalle');
  });
});

describe('Alert (§3.4)', () => {
  it('error es role="alert"; el resto, role="status"; live="off" no lleva role', () => {
    mount(
      <>
        <Alert variant="error">a</Alert>
        <Alert variant="success">b</Alert>
        <Alert variant="success" live="off">
          c
        </Alert>
      </>,
    );
    const [error, success, off] = Array.from(container.children);
    expect(error?.getAttribute('role')).toBe('alert');
    expect(success?.getAttribute('role')).toBe('status');
    expect(off?.hasAttribute('role')).toBe(false);
  });

  it('mantiene la franja izquierda del tono y info se pinta como primary', () => {
    mount(
      <>
        <Alert variant="error">a</Alert>
        <Alert variant="info">b</Alert>
      </>,
    );
    const [error, info] = Array.from(container.children);
    expect(error?.className).toContain('border-l-error-500');
    expect(info?.className).toContain('border-l-iwana-primary');
  });

  it('placement="page" ocupa el ancho y onClose ofrece «Cerrar aviso»', () => {
    const onClose = jest.fn();
    mount(
      <Alert variant="warning" placement="page" onClose={onClose}>
        Aviso
      </Alert>,
    );
    expect(container.firstElementChild?.className).toContain('w-full');
    const close = container.querySelector<HTMLButtonElement>('button[aria-label="Cerrar aviso"]');
    act(() => close?.click());
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});

describe('Tabs variant="underline" (§3.8)', () => {
  it('la lista lleva borde inferior y la pestaña activa, el subrayado lima', () => {
    mount(
      <Tabs variant="underline" defaultValue="a">
        <TabsList>
          <TabsTrigger value="a">Resumen</TabsTrigger>
          <TabsTrigger value="b">Historial</TabsTrigger>
        </TabsList>
      </Tabs>,
    );
    const list = container.querySelector('[role="tablist"]');
    expect(list?.className).toContain('border-b');
    const [active] = Array.from(container.querySelectorAll('[role="tab"]'));
    expect(active?.className).toContain('data-[state=active]:border-iwana-secondary');
    expect(active?.className).toContain('pointer-coarse:h-11');
  });
});

describe('Dialog con size (§3.16)', () => {
  it('estructura cabecera, cuerpo y pie sin relleno en el contenedor', () => {
    mount(
      <Dialog defaultOpen>
        <DialogContent size="md">
          <DialogHeader>
            <DialogTitle>Título</DialogTitle>
          </DialogHeader>
          <DialogBody>Cuerpo</DialogBody>
          <DialogFooter>Pie</DialogFooter>
        </DialogContent>
      </Dialog>,
    );
    const dialog = document.querySelector('[role="dialog"]');
    expect(dialog?.className).toContain('p-0');
    expect(dialog?.className).toContain('w-[min(36rem,calc(100vw-2rem))]');
    expect(document.querySelector('[role="dialog"] h2')?.className).toContain('text-base');
    expect(dialog?.innerHTML).toContain('overflow-y-auto');
  });

  // Modo heredado retirado (ola 6a): sin `size` el ancho es el defecto `sm` del contrato (§3.16).
  it('sin size toma sm (28 rem), sin p-6 ni max-w-2xl', () => {
    mount(
      <Dialog defaultOpen>
        <DialogContent>
          <DialogTitle>Título</DialogTitle>
        </DialogContent>
      </Dialog>,
    );
    const dialog = document.querySelector('[role="dialog"]');
    expect(dialog?.className).toContain('p-0');
    expect(dialog?.className).toContain('w-[min(28rem,calc(100vw-2rem))]');
    expect(dialog?.className).not.toContain('p-6');
    expect(dialog?.className).not.toContain('max-w-2xl');
  });
});
