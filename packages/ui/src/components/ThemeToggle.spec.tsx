/** @jest-environment jsdom */
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { describe, expect, it } from '@jest/globals';
import { ThemeProvider } from './ThemeProvider';
import { ThemeToggle } from './ThemeToggle';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe('ThemeToggle', () => {
  it('es `Button ghost icon` de 40 px (44 con puntero grueso), sin borde, no un óvalo (§3.7, v2.53)', () => {
    window.matchMedia = ((query: string) => ({
      matches: false,
      media: query,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
    })) as unknown as typeof window.matchMedia;
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);
    act(() =>
      root.render(
        <ThemeProvider>
          <ThemeToggle />
        </ThemeProvider>,
      ),
    );
    const button = container.querySelector('button')!;
    expect(button.getAttribute('aria-label')).toMatch(/^Cambiar a tema/);
    expect(button.className).toContain('size-10');
    expect(button.className).toContain('pointer-coarse:size-11');
    expect(button.className).not.toContain('w-14');
    expect(button.className).toContain('hover:bg-iwana-neutral-100');
    expect(button.className).not.toContain('border-iwana-primary');
    expect(button.className).not.toMatch(/\bborder\b/);
    act(() => root.unmount());
    container.remove();
  });
});
