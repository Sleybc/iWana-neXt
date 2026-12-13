import type { Locator } from '@playwright/test';

export interface MeasuredContrast {
  ratio: number;
  foreground: string;
  background: string;
}

/**
 * Contraste WCAG medido en el navegador: color del texto de `target` (computado) sobre el fondo efectivo,
 * que se compone capa a capa desde `background` (el ancestro con la superficie propia, p. ej. la fila o la
 * tarjeta) hacia arriba hasta un fondo opaco. Los colores de Tailwind 4 salen como `oklch()` o `color-mix()`;
 * un `canvas` los convierte a sRGB antes de calcular la luminancia relativa.
 */
export async function measureContrast(
  target: Locator,
  background: Locator,
): Promise<MeasuredContrast> {
  const backgroundHandle = await background.elementHandle();
  if (!backgroundHandle) throw new Error('measureContrast: no hay elemento de fondo');
  return target.evaluate((text, surface) => {
    const context = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
    if (!context) throw new Error('canvas 2d no disponible');
    const toRgba = (css: string): [number, number, number, number] => {
      context.clearRect(0, 0, 1, 1);
      context.fillStyle = '#000';
      context.fillStyle = css;
      context.fillRect(0, 0, 1, 1);
      const [r = 0, g = 0, b = 0, a = 0] = context.getImageData(0, 0, 1, 1).data;
      return [r, g, b, a / 255];
    };
    // Capas de fondo, de la superficie hacia la raíz, hasta la primera opaca.
    const layers: [number, number, number, number][] = [];
    for (let node: Element | null = surface as Element; node; node = node.parentElement) {
      const layer = toRgba(getComputedStyle(node).backgroundColor);
      if (layer[3] > 0) layers.push(layer);
      if (layer[3] >= 1) break;
    }
    let base: [number, number, number] = [255, 255, 255];
    for (const [r, g, b, a] of layers.reverse()) {
      base = [r * a + base[0] * (1 - a), g * a + base[1] * (1 - a), b * a + base[2] * (1 - a)];
    }
    const [fr, fg, fb, fa] = toRgba(getComputedStyle(text).color);
    const front: [number, number, number] = [
      fr * fa + base[0] * (1 - fa),
      fg * fa + base[1] * (1 - fa),
      fb * fa + base[2] * (1 - fa),
    ];
    const luminance = (rgb: [number, number, number]) => {
      const [r = 0, g = 0, b = 0] = rgb.map((channel) => {
        const value = channel / 255;
        return value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
      });
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    };
    const [light, dark] = [luminance(front), luminance(base)].sort((a, b) => b - a) as [
      number,
      number,
    ];
    const hex = (rgb: [number, number, number]) =>
      `#${rgb.map((channel) => Math.round(channel).toString(16).padStart(2, '0')).join('')}`;
    return {
      ratio: (light + 0.05) / (dark + 0.05),
      foreground: hex(front),
      background: hex(base),
    };
  }, backgroundHandle);
}
