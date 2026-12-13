import { describe, expect, it } from '@jest/globals';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  CONTRACT_STATUS_DISPLAY,
  ContractStatusBadge,
  type ContractStatusKey,
} from './ContractStatusBadge';

const STATES: ReadonlyArray<[ContractStatusKey, string, string]> = [
  ['DRAFT', 'Borrador', 'bg-iwana-neutral-100'],
  ['ACTIVE', 'Activo', 'bg-success-50'],
  ['SUSPENDED', 'Suspendido', 'bg-warning-50'],
  ['TERMINATED', 'Terminado', 'bg-error-50'],
  ['ARCHIVED', 'Archivado', 'bg-iwana-neutral-100'],
];

describe('ContractStatusBadge (§3.32, v2.35 E4d)', () => {
  it.each(STATES)('%s: texto «%s», tono (%s) e icono decorativo', (status, label, tone) => {
    const html = renderToStaticMarkup(<ContractStatusBadge status={status} />);

    expect(html).toContain(label);
    expect(html).toContain(tone);
    expect(html).toMatch(/<svg[^>]*aria-hidden="true"/);
  });

  it('el tono nunca va solo: cada estado trae icono y texto, y «Terminado» nunca es «Cancelado»', () => {
    for (const display of Object.values(CONTRACT_STATUS_DISPLAY)) {
      expect(display.icon).toBeDefined();
      expect(display.label).not.toBe('');
    }
    expect(CONTRACT_STATUS_DISPLAY.TERMINATED.label).toBe('Terminado');
    expect(
      JSON.stringify(Object.values(CONTRACT_STATUS_DISPLAY).map((d) => d.label)),
    ).not.toContain('Cancelado');
  });

  it('Borrador y Archivado comparten tono pero no icono', () => {
    expect(CONTRACT_STATUS_DISPLAY.DRAFT.tone).toBe(CONTRACT_STATUS_DISPLAY.ARCHIVED.tone);
    expect(CONTRACT_STATUS_DISPLAY.DRAFT.icon).not.toBe(CONTRACT_STATUS_DISPLAY.ARCHIVED.icon);
  });

  it('admite el tamaño md de la cabecera del detalle', () => {
    const html = renderToStaticMarkup(<ContractStatusBadge status="ACTIVE" size="md" />);

    expect(html).toContain('h-6 px-3');
  });
});
