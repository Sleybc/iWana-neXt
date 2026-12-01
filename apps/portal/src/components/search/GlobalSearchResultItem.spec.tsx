import '@testing-library/jest-dom';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { GlobalSearchResultItem, GlobalSearchRetryRow } from './GlobalSearchResultItem';
import type { GlobalSearchItem } from './search-model';

function buildItem(overrides: Partial<GlobalSearchItem> = {}): GlobalSearchItem {
  return {
    id: 'subscriber:subscriber-1',
    type: 'subscriber',
    title: 'Empresa Demo',
    typeLabel: 'Suscriptor',
    detail: 'Bogotá',
    status: 'Activo',
    matchChip: null,
    route: '/dashboard/crm/subscribers/subscriber-1',
    ...overrides,
  };
}

function renderItem(item: GlobalSearchItem, query = 'demo', isActive = false) {
  return render(
    <GlobalSearchResultItem
      id="opt-1"
      item={item}
      query={query}
      isActive={isActive}
      onNavigate={jest.fn()}
      onActivate={jest.fn()}
    />,
  );
}

function collectSourceFiles(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const fullPath = join(directory, entry.name);
    if (entry.isDirectory()) return collectSourceFiles(fullPath);
    return /\.(ts|tsx)$/.test(entry.name) ? [fullPath] : [];
  });
}

describe('GlobalSearchResultItem (portal) — fila', () => {
  it('es un enlace con rol option por id, sin elementos interactivos dentro', () => {
    renderItem(buildItem());

    const option = screen.getByRole('option', { name: 'Empresa Demo, Suscriptor, Bogotá, Activo' });
    expect(option).toHaveAttribute('href', '/dashboard/crm/subscribers/subscriber-1');
    expect(option).toHaveAttribute('tabindex', '-1');
    expect(option.querySelector('a, button')).toBeNull();
  });

  it('Búsqueda CA-22: el chip «Coincide el teléfono» va en la fila, en el nombre accesible y sin resaltar', () => {
    const { container } = renderItem(buildItem({ matchChip: 'Coincide el teléfono' }), 'teléfono');

    const option = screen.getByRole('option', {
      name: 'Empresa Demo, Suscriptor, Bogotá, Activo, Coincide el teléfono',
    });
    expect(option).toHaveTextContent('Coincide el teléfono');
    expect(container.querySelector('mark')).toBeNull();
  });

  it('resalta la coincidencia solo en el título, con marca semántica', () => {
    const { container } = renderItem(buildItem());

    const mark = container.querySelector('mark');
    expect(mark).toHaveTextContent('Demo');
    expect(mark?.parentElement).toHaveTextContent('Empresa Demo');
    expect(container.querySelectorAll('mark')).toHaveLength(1);
  });

  it('un `<mark>` literal en el título del tenant se muestra como texto y solo resalta la coincidencia real', () => {
    const { container } = renderItem(buildItem({ title: 'Ana <mark>VIP</mark> Gómez' }), 'gómez');

    const marks = Array.from(container.querySelectorAll('mark'));
    expect(marks.map((mark) => mark.textContent)).toEqual(['Gómez']);
    expect(container.textContent).toContain('Ana <mark>VIP</mark> Gómez');
  });

  it('un título con `<mark>` literal sin coincidencia no resalta nada', () => {
    const { container } = renderItem(buildItem({ title: 'Ana <mark>VIP</mark>' }), 'zzz');

    expect(container.querySelector('mark')).toBeNull();
    expect(container.textContent).toContain('Ana <mark>VIP</mark>');
  });

  it('resalta sin distinguir mayúsculas ni tildes', () => {
    const { container } = renderItem(buildItem({ title: 'María Gómez' }), 'MARIA');

    expect(container.querySelector('mark')).toHaveTextContent('María');
  });

  it('solo la opción activa lleva aria-selected, barra lima y anillo', () => {
    const { container, rerender } = renderItem(buildItem(), 'demo', true);
    const option = screen.getByRole('option');

    expect(option).toHaveAttribute('aria-selected', 'true');
    expect(option).toHaveClass('ring-2');
    expect(container.querySelector('.bg-iwana-secondary')).not.toBeNull();

    rerender(
      <GlobalSearchResultItem
        id="opt-1"
        item={buildItem()}
        query="demo"
        isActive={false}
        onNavigate={jest.fn()}
        onActivate={jest.fn()}
      />,
    );
    expect(screen.getByRole('option')).not.toHaveAttribute('aria-selected');
  });

  it('un clic normal navega y cierra; Ctrl+clic deja la búsqueda como está', async () => {
    const user = userEvent.setup();
    const onNavigate = jest.fn();
    render(
      <GlobalSearchResultItem
        id="opt-1"
        item={buildItem()}
        query="demo"
        isActive={false}
        onNavigate={onNavigate}
        onActivate={jest.fn()}
      />,
    );

    await user.keyboard('{Control>}');
    await user.click(screen.getByRole('option'));
    await user.keyboard('{/Control}');
    expect(onNavigate).not.toHaveBeenCalled();

    await user.click(screen.getByRole('option'));
    expect(onNavigate).toHaveBeenCalledTimes(1);
  });

  it('la fila de error es una opción con «Reintentar» y un nombre accesible completo', async () => {
    const user = userEvent.setup();
    const onRetry = jest.fn();
    render(
      <GlobalSearchRetryRow
        id="opt-2"
        text="No pudimos buscar en Oportunidades."
        isActive={false}
        onRetry={onRetry}
        onActivate={jest.fn()}
      />,
    );

    await user.click(
      screen.getByRole('option', { name: 'No pudimos buscar en Oportunidades. Reintentar' }),
    );
    expect(onRetry).toHaveBeenCalledTimes(1);
  });
});

/**
 * Control negativo del cierre de C-10
 * (SECURITY-REVIEW-TRANSVERSAL-XSS-BUSQUEDA-GLOBAL-v1.0).
 *
 * El título es dato y lo resalta el componente de @iwana/ui: el marcado del título se
 * muestra literal y ningún elemento de la carga se materializa. Estas pruebas fallan si
 * se reintroduce un sink de HTML crudo en el render del resaltado.
 */
describe('GlobalSearchResultItem (portal) — control negativo de XSS almacenado', () => {
  const scriptPayload = '<script>window.__xssProbe = true;</script>';
  const attributePayload = '<img src="x" onerror="window.__xssProbe = true" />';

  afterEach(() => {
    delete (window as unknown as Record<string, unknown>).__xssProbe;
  });

  it('renderiza una carga de script en el título como texto literal', () => {
    const { container } = renderItem(buildItem({ title: `Empresa ${scriptPayload}` }));

    expect(container.querySelector('script')).toBeNull();
    expect(container.textContent).toContain(scriptPayload);
    expect((window as unknown as Record<string, unknown>).__xssProbe).toBeUndefined();
  });

  it('renderiza una carga basada en atributos como texto literal', () => {
    const { container } = renderItem(buildItem({ title: `Empresa ${attributePayload}` }));

    expect(container.querySelector('img')).toBeNull();
    expect(container.textContent).toContain(attributePayload);
    expect((window as unknown as Record<string, unknown>).__xssProbe).toBeUndefined();
  });

  it('mantiene libres de sinks de HTML crudo los directorios del resaltado', () => {
    // Se compone en tiempo de ejecucion para que este archivo no sea su propia
    // coincidencia. CA-C10-01 / P5 del contrato DS.
    const sink = ['dangerously', 'SetInnerHTML'].join('');
    const uiComponentsDirectory = join(
      __dirname,
      '..',
      '..',
      '..',
      '..',
      '..',
      'packages',
      'ui',
      'src',
      'components',
    );

    const offenders = [__dirname, uiComponentsDirectory]
      .flatMap(collectSourceFiles)
      .filter((file) => readFileSync(file, 'utf8').includes(sink));

    expect(offenders).toEqual([]);
  });
});
