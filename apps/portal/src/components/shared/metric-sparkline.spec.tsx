import { render, screen } from '@testing-library/react';
import { MetricSparkline, hasSeriesVariation } from './metric-sparkline';

describe('hasSeriesVariation', () => {
  it('exige al menos dos puntos y algún cambio', () => {
    expect(hasSeriesVariation([])).toBe(false);
    expect(hasSeriesVariation([4])).toBe(false);
    expect(hasSeriesVariation([0, 0, 0])).toBe(false);
    expect(hasSeriesVariation([3, 3, 3])).toBe(false);
    expect(hasSeriesVariation([0, 1])).toBe(true);
  });
});

describe('MetricSparkline', () => {
  it('no dibuja una serie plana ni una de un punto', () => {
    const { rerender } = render(<MetricSparkline values={[2, 2, 2]} />);
    expect(screen.queryByTestId('portal-metric-sparkline')).not.toBeInTheDocument();
    rerender(<MetricSparkline values={[5]} />);
    expect(screen.queryByTestId('portal-metric-sparkline')).not.toBeInTheDocument();
  });

  it('dibuja una serie con variación como decorativa', () => {
    render(<MetricSparkline values={[1, 3, 2]} />);
    expect(screen.getByTestId('portal-metric-sparkline')).toHaveAttribute('aria-hidden', 'true');
  });
});
