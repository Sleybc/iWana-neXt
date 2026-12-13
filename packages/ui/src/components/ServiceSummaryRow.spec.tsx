import { describe, expect, it } from '@jest/globals';
import { renderToStaticMarkup } from 'react-dom/server';
import { ContractStatusBadge } from './ContractStatusBadge';
import { ServiceSummaryRow } from './ServiceSummaryRow';

const row = (props: Partial<React.ComponentProps<typeof ServiceSummaryRow>> = {}) =>
  renderToStaticMarkup(
    <ul>
      <ServiceSummaryRow
        alias="Casa principal"
        plan="Fibra 300"
        monthlyPrice={89000}
        status={<ContractStatusBadge status="ACTIVE" />}
        {...props}
      />
    </ul>,
  );

describe('ServiceSummaryRow (§3.32, v2.35 E4d)', () => {
  it('muestra alias, «{plan} · {importe} al mes» con Money y el estado', () => {
    const html = row();

    expect(html).toContain('Casa principal');
    expect(html).toMatch(/Fibra 300 · <span[^>]*font-mono[^>]*>\$\s89\.000<\/span> al mes/);
    expect(html).toContain('Activo');
  });

  it('el estado cae debajo si falta ancho: la fila envuelve', () => {
    expect(row()).toContain('flex-wrap');
  });

  it('sin tarifa no escribe «al mes»', () => {
    expect(row({ monthlyPrice: undefined })).not.toContain('al mes');
  });

  it('con href el alias es un enlace con foco; sin href es texto', () => {
    const linked = row({ href: '/crm/contratos/1' });
    expect(linked).toContain('<a');
    expect(linked).toContain('href="/crm/contratos/1"');
    expect(linked).toContain('focus-visible');
    expect(row()).not.toContain('<a');
  });

  it('archivado atenúa por escalón de token y nunca con opacidad', () => {
    const html = row({ archived: true });

    expect(html).not.toMatch(/opacity-/);
    expect(html).toContain('text-iwana-neutral-700');
    expect(html).not.toContain('text-iwana-primary');
  });

  it('muestra la línea de apoyo y el icono decorativo', () => {
    const html = row({ detail: 'Ciclo día 5' });

    expect(html).toContain('Ciclo día 5');
    expect(html).toMatch(/<svg[^>]*aria-hidden="true"/);
  });
});
