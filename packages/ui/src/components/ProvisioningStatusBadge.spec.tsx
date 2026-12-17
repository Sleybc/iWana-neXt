import { describe, expect, it } from '@jest/globals';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  PROVISIONING_NO_SERVICE_DISPLAY,
  PROVISIONING_STATUS_DISPLAY,
  ProvisioningStatusBadge,
  RegularizedBadge,
  type ProvisioningStatusKey,
} from './ProvisioningStatusBadge';

const STATES: ReadonlyArray<[ProvisioningStatusKey, string, string]> = [
  ['RESERVED', 'Reservado', 'bg-warning-50'],
  ['CERTIFIED', 'Certificado', 'bg-iwana-primary-100'],
  ['ACTIVE', 'Activo', 'bg-success-50'],
  ['FAILED', 'Cerrada sin certificar', 'bg-error-50'],
  ['RELEASED', 'Liberado', 'bg-iwana-neutral-100'],
];

describe('ProvisioningStatusBadge (§3.29, v2.47)', () => {
  it.each(STATES)('%s: texto «%s», tono (%s) e icono decorativo', (status, label, tone) => {
    const html = renderToStaticMarkup(<ProvisioningStatusBadge status={status} />);

    expect(html).toContain(label);
    expect(html).toContain(tone);
    expect(html).toMatch(/<svg[^>]*aria-hidden="true"/);
  });

  it('«Certificado» es primary (ya no success) y FAILED es femenino', () => {
    expect(PROVISIONING_STATUS_DISPLAY.CERTIFIED.tone).toBe('primary');
    expect(PROVISIONING_STATUS_DISPLAY.FAILED.label).toBe('Cerrada sin certificar');
  });

  it('`null` pinta «Sin reserva» con icono, no se oculta', () => {
    const html = renderToStaticMarkup(<ProvisioningStatusBadge status={null} />);

    expect(html).toContain('Sin reserva');
    expect(html).toMatch(/<svg[^>]*aria-hidden="true"/);
    expect(PROVISIONING_NO_SERVICE_DISPLAY.tone).toBe('neutral');
  });

  it('cada estado trae icono y texto distintos', () => {
    const labels = Object.values(PROVISIONING_STATUS_DISPLAY).map((d) => d.label);
    expect(new Set(labels).size).toBe(labels.length);
    for (const display of Object.values(PROVISIONING_STATUS_DISPLAY)) {
      expect(display.icon).toBeDefined();
    }
  });

  it('admite el tamaño md de la cabecera de «Servicio técnico»', () => {
    expect(renderToStaticMarkup(<ProvisioningStatusBadge status="ACTIVE" size="md" />)).toContain(
      'h-6 px-3',
    );
  });

  it('«Regularizado» es una insignia aparte, lime y con icono', () => {
    const html = renderToStaticMarkup(<RegularizedBadge />);

    expect(html).toContain('Regularizado');
    expect(html).toContain('bg-iwana-secondary-100');
    expect(html).toMatch(/<svg[^>]*aria-hidden="true"/);
    expect(Object.keys(PROVISIONING_STATUS_DISPLAY)).not.toContain('REGULARIZED');
  });
});
