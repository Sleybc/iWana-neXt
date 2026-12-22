/** @jest-environment jsdom */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from '@jest/globals';
import { ExpedienteStatus } from '@iwana/shared';
import { StageProgress } from './StageProgress';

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

const items = () => Array.from(container.querySelectorAll('li')).map((item) => item.textContent);
const current = () => container.querySelector('[aria-current="step"]')?.textContent;

describe('StageProgress', () => {
  it('marca completadas, actual y pendientes con texto para lector de pantalla', () => {
    act(() => root.render(<StageProgress status={ExpedienteStatus.VALIDANDO_COBERTURA} />));

    expect(container.querySelector('ol[aria-label="Etapas de la oportunidad"]')).not.toBeNull();
    expect(items()).toEqual([
      'Nuevo (completada)',
      'Precalificado (completada)',
      'Validando cobertura (actual)',
      '4En cotización (pendiente)',
      '5Listo para instalación (pendiente)',
      '6Instalación agendada (pendiente)',
      '7Activo (pendiente)',
    ]);
    expect(current()).toBe('Validando cobertura (actual)');
    expect(container.querySelector('button, a')).toBeNull();
  });

  it('en «Descartado» añade la octava píldora actual y completa hasta la etapa anterior', () => {
    act(() =>
      root.render(
        <StageProgress
          status={ExpedienteStatus.DESCARTADO}
          previousStatus={ExpedienteStatus.PRECALIFICADO}
        />,
      ),
    );

    expect(items()).toHaveLength(8);
    expect(items()[1]).toBe('Precalificado (completada)');
    expect(items()[2]).toBe('3Validando cobertura (pendiente)');
    expect(current()).toBe('Descartado (actual)');
  });

  it('en «Descartado» sin etapa anterior no marca ninguna completada', () => {
    act(() => root.render(<StageProgress status={ExpedienteStatus.DESCARTADO} />));

    expect(items().filter((text) => text?.includes('(completada)'))).toHaveLength(0);
  });
});
