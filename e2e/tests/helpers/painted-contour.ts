import type { Locator, Page } from '@playwright/test';

export interface PaintedContour {
  /** Píxeles que cambian al quitar el foco: 0 si el navegador no pinta ningún contorno. */
  changedPixels: number;
  /**
   * Contraste WCAG del trazo contra el fondo que tapa (1 = invisible): el percentil 75 de los píxeles que cambian.
   * El anillo y su desfase pintan franjas del mismo ancho; el cuarto superior es el trazo y el resto, el desfase.
   */
  ratio: number;
  /** Color del trazo, el del píxel que fija `ratio`. */
  stroke: [number, number, number];
}

/**
 * Mide el contorno de foco que el navegador PINTA, no la clase que lo pide: captura la zona con el
 * elemento enfocado y otra vez tras quitarle el foco, y compara cada píxel que cambió con el fondo que
 * había debajo (WCAG 1.4.11 pide ≥ 3:1 contra los colores adyacentes). Si no se pinta nada, `ratio` es 1.
 * `target` debe tener el foco visible (`:focus-visible`) al llamar; la función le quita el foco.
 */
export async function measurePaintedFocusContour(
  page: Page,
  target: Locator,
  pad = 8,
): Promise<PaintedContour> {
  const box = await target.boundingBox();
  const viewport = page.viewportSize();
  if (!box || !viewport) throw new Error('measurePaintedFocusContour: el elemento no tiene caja');
  const x = Math.max(0, Math.floor(box.x - pad));
  const y = Math.max(0, Math.floor(box.y - pad));
  const clip = {
    x,
    y,
    width: Math.min(viewport.width - x, Math.ceil(box.width + pad * 2)),
    height: Math.min(viewport.height - y, Math.ceil(box.height + pad * 2)),
  };
  // Las transiciones del anillo no pueden estar a medias en la captura.
  const settled = () =>
    page.waitForFunction(() => document.getAnimations().length === 0, undefined, {
      timeout: 5_000,
    });

  await settled();
  const withFocus = await page.screenshot({ clip });
  await target.evaluate((element) => (element as HTMLElement).blur());
  await settled();
  const withoutFocus = await page.screenshot({ clip });

  return page.evaluate(
    async ([a, b]) => {
      const decode = async (base64: string) => {
        const bytes = Uint8Array.from(atob(base64), (char) => char.charCodeAt(0));
        const bitmap = await createImageBitmap(new Blob([bytes], { type: 'image/png' }));
        const canvas = document.createElement('canvas');
        canvas.width = bitmap.width;
        canvas.height = bitmap.height;
        const context = canvas.getContext('2d', { willReadFrequently: true });
        if (!context) throw new Error('canvas 2d no disponible');
        context.drawImage(bitmap, 0, 0);
        return context.getImageData(0, 0, bitmap.width, bitmap.height).data;
      };
      const luminance = (data: Uint8ClampedArray, at: number) => {
        const [r = 0, g = 0, bl = 0] = [0, 1, 2].map((offset) => {
          const value = (data[at + offset] ?? 0) / 255;
          return value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
        });
        return 0.2126 * r + 0.7152 * g + 0.0722 * bl;
      };
      const [focused, plain] = await Promise.all([decode(a), decode(b)]);
      const painted: Array<{ ratio: number; at: number }> = [];
      for (let at = 0; at < focused.length; at += 4) {
        const changed = [0, 1, 2].some((offset) => focused[at + offset] !== plain[at + offset]);
        if (!changed) continue;
        const [hi, lo] = [luminance(focused, at), luminance(plain, at)].sort((p, q) => q - p) as [
          number,
          number,
        ];
        painted.push({ ratio: (hi + 0.05) / (lo + 0.05), at });
      }
      painted.sort((p, q) => p.ratio - q.ratio);
      const pick = painted[Math.floor(painted.length * 0.75)];
      const at = pick?.at ?? 0;
      return {
        changedPixels: painted.length,
        ratio: Math.round((pick?.ratio ?? 1) * 100) / 100,
        stroke: [focused[at] ?? 0, focused[at + 1] ?? 0, focused[at + 2] ?? 0] as [
          number,
          number,
          number,
        ],
      };
    },
    [withFocus.toString('base64'), withoutFocus.toString('base64')],
  );
}

/** Color (sRGB) de un token del DS en el tema activo, p. ej. `--color-focus`, resuelto por el navegador. */
export async function resolveColorToken(
  page: Page,
  token: string,
): Promise<[number, number, number]> {
  return page.evaluate((name) => {
    const probe = document.createElement('div');
    probe.style.color = `var(${name})`;
    document.body.append(probe);
    const resolved = getComputedStyle(probe).color;
    probe.remove();
    const context = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
    if (!context) throw new Error('canvas 2d no disponible');
    context.fillStyle = resolved;
    context.fillRect(0, 0, 1, 1);
    const [r = 0, g = 0, b = 0] = context.getImageData(0, 0, 1, 1).data;
    return [r, g, b] as [number, number, number];
  }, token);
}
