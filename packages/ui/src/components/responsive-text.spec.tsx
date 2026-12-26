/** @jest-environment jsdom */
import { describe, expect, it } from '@jest/globals';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { Alert } from './Alert';
import { AttentionQueue } from './AttentionQueue';
import { Button } from './Button';
import { DataListItem } from './DataList';
import { EntityHeader } from './EntityHeader';
import { StackedBar } from './StackedBar';
import { AUTH_FORM_PRIMARY_BUTTON_CLASS } from './auth/auth-form-styles';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/* jsdom no calcula anchos: estas pruebas fijan las clases que permiten partir y reacomodar. */
const dom = (element: React.ReactElement) => {
  const container = document.createElement('div');
  act(() => createRoot(container).render(element));
  return container;
};

describe('texto que no se corta en pantallas angostas', () => {
  it('DataListItem: título y subtítulo parten y las acciones pueden bajar', () => {
    const root = dom(
      <DataListItem
        title={<Button variant="link">Nombre muy largo</Button>}
        subtitle="Subtítulo largo"
        actions={<Button>Editar</Button>}
      />,
    );
    expect(root.querySelector('.truncate')).toBeNull();
    const title = root.querySelector('article > div > div > div > div')!;
    expect(title.className).toContain('[&_button]:whitespace-normal');
    expect(root.querySelector('article > div')!.className).toContain('flex-wrap');
  });

  it('EntityHeader: las acciones no pasan del ancho disponible', () => {
    const root = dom(<EntityHeader name="Cliente" actions={<Button>Más acciones</Button>} />);
    expect(root.querySelector('button')!.parentElement!.className).toContain('max-w-full');
  });

  it('StackedBar: la leyenda parte en vez de recortar', () => {
    const root = dom(
      <StackedBar
        ariaLabel="Antigüedad"
        legend
        segments={[{ key: 'a', label: 'Más de 90 días', value: 3, series: 'chart-1' }]}
      />,
    );
    expect(root.querySelector('dt')!.className).not.toContain('truncate');
  });

  it('AttentionQueue: el botón baja antes de aplastar el asunto', () => {
    const root = dom(
      <AttentionQueue
        state="ready"
        rows={[{ id: '1', severity: 'at-risk', title: 'Asunto', area: 'Área', href: '/x' }]}
        title="Requiere atención"
        labels={{
          severity: { 'at-risk': 'En riesgo', attention: 'Atención' },
          allClear: '',
          allClearHint: '',
          partial: '',
          retry: 'Reintentar',
          showMore: () => '',
          showLess: '',
        }}
      />,
    );
    expect(root.querySelector('li')!.className).toContain('flex-wrap');
  });

  it.each(['error', 'warning', 'success', 'info', 'primary'] as const)(
    'un enlace dentro de un aviso %s usa el tono con contraste AA',
    (variant) => {
      const root = dom(
        <Alert variant={variant}>
          <Button variant="link">Reintentar</Button>
        </Alert>,
      );
      expect(root.querySelector('[data-tinted="true"]')!.className).toContain('group/alert');
      expect(root.querySelector('button')!.className).toContain(
        'group-data-[tinted=true]/alert:text-iwana-secondary-800',
      );
    },
  );

  it('el aviso neutro conserva el tono del enlace', () => {
    expect(dom(<Alert>Texto</Alert>).querySelector('[data-tinted]')).toBeNull();
  });

  it('el botón principal del acceso parte su texto', () => {
    expect(AUTH_FORM_PRIMARY_BUTTON_CLASS).toContain('whitespace-normal');
  });
});
