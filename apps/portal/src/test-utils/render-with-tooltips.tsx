import type { ReactElement } from 'react';
import { render, type RenderOptions, type RenderResult } from '@testing-library/react';
import { TooltipProvider } from '@iwana/ui';

export function renderWithTooltips(
  element: ReactElement,
  options?: Omit<RenderOptions, 'wrapper'>,
): RenderResult {
  return render(element, { ...options, wrapper: TooltipProvider });
}
