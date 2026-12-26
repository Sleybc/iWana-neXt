import { describe, expect, it } from '@jest/globals';
import { cn } from './utils';

describe('cn', () => {
  it('`text-kpi` es un tamaño de letra: convive con el color y reemplaza a otro tamaño', () => {
    expect(cn('text-kpi', 'text-iwana-primary')).toBe('text-kpi text-iwana-primary');
    expect(cn('text-3xl', 'text-kpi')).toBe('text-kpi');
    expect(cn('text-kpi', 'text-sm')).toBe('text-sm');
  });
});
