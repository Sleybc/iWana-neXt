import { describe, expect, it } from '@jest/globals';
import { renderToStaticMarkup } from 'react-dom/server';
import { Money, formatMoney } from './Money';

// `Intl` separa el signo y la cifra con un espacio duro; el contrato escribe `$ 1.234.567`.
const plain = (text: string) => text.replace(/ /g, ' ');
const textOf = (html: string) => plain(html.replace(/<[^>]*>/g, ''));

describe('Money (§3.23, §3.40)', () => {
  it('formatMoney: pesos con punto de miles y sin centavos', () => {
    expect(plain(formatMoney(1234567))).toBe('$ 1.234.567');
    expect(plain(formatMoney(89900))).toBe('$ 89.900');
    expect(plain(formatMoney(0))).toBe('$ 0');
    expect(plain(formatMoney(1234.5))).toBe('$ 1.235');
  });

  it('es monoespaciado, de cifras tabulares y no parte línea; sin peso propio por defecto', () => {
    const html = renderToStaticMarkup(<Money value={1500} />);

    expect(html).toContain('font-mono');
    expect(html).toContain('tabular-nums');
    expect(html).toContain('whitespace-nowrap');
    expect(html).not.toContain('font-bold');
    expect(textOf(html)).toBe('$ 1.500');
  });

  it('bold aplica el peso de catálogo', () => {
    expect(renderToStaticMarkup(<Money value={89900} bold />)).toContain('font-bold');
  });

  it('balance negativo se pinta en positivo con «a favor» al lado', () => {
    const html = renderToStaticMarkup(<Money value={-25000} kind="balance" />);

    expect(textOf(html)).toBe('$ 25.000a favor');
    expect(html).toContain('>a favor<');
  });

  it('balance positivo no lleva «a favor»', () => {
    expect(textOf(renderToStaticMarkup(<Money value={25000} kind="balance" />))).toBe('$ 25.000');
  });

  it('deduction muestra «−» visible y «menos» solo para el lector', () => {
    const html = renderToStaticMarkup(<Money value={5000} kind="deduction" />);

    expect(html).toContain('<span aria-hidden="true">−</span>');
    expect(html).toContain('<span class="sr-only">menos </span>');
    expect(textOf(html)).toBe('−menos $ 5.000');
  });
});
