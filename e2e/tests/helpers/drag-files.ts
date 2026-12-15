import type { Locator } from '@playwright/test';

export interface SyntheticFile {
  name: string;
  type: string;
  /** Contenido de prueba mínimo; con `size` se arma un `Blob` de ese tamaño sin copiarlo entero. */
  size?: number;
}

/**
 * Dispara eventos de arrastre con un `DataTransfer` que lleva archivos reales (`File`) y devuelve, por
 * evento, si el navegador quedó impedido de abrir el archivo (`defaultPrevented`).
 */
export async function dragFiles(
  zone: Locator,
  files: SyntheticFile[],
  events: Array<'dragenter' | 'dragover' | 'drop'>,
): Promise<boolean[]> {
  return zone.evaluate(
    (element, [specs, types]) => {
      const mib = new Uint8Array(1024 * 1024);
      const transfer = new DataTransfer();
      for (const spec of specs as SyntheticFile[]) {
        const parts = spec.size
          ? [
              new Blob(
                Array.from({ length: Math.ceil(spec.size / mib.byteLength) }, () => mib),
              ).slice(0, spec.size),
            ]
          : ['PK\u0003\u0004 prueba'];
        transfer.items.add(new File(parts, spec.name, { type: spec.type }));
      }
      return (types as string[]).map((type) => {
        const event = new DragEvent(type, {
          bubbles: true,
          cancelable: true,
          dataTransfer: transfer,
        });
        element.dispatchEvent(event);
        return event.defaultPrevented;
      });
    },
    [files, events] as const,
  );
}
