import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from '@jest/globals';
import { Sparkline, type SparklinePlotProps } from './Sparkline';

function StubPlot({ data }: SparklinePlotProps) {
  return <svg data-points={data.length} />;
}

describe('Sparkline (render en servidor)', () => {
  it('reserva el hueco de 32 px, decorativo, con trazo o con texto', () => {
    const withPlot = renderToStaticMarkup(<Sparkline data={[1, 3, 2]} Plot={StubPlot} />);
    expect(withPlot).toContain('aria-hidden="true"');
    expect(withPlot).toContain('h-8');
    const flat = renderToStaticMarkup(<Sparkline data={[2, 2]} Plot={StubPlot} />);
    expect(flat).toContain('h-8');
    expect(flat).toContain('Sin movimiento en el periodo');
  });
});
