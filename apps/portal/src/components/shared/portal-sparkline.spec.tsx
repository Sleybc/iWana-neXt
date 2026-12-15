import { render, waitFor } from '@testing-library/react';
import { PortalSparkline } from './portal-chart';

describe('PortalSparkline (§3.41.8)', () => {
  it('CA-4: mientras llega el chunk del motor reserva h-8 con un esqueleto de ancho completo', async () => {
    const { container } = render(<PortalSparkline data={[1, 3, 2]} />);
    const root = container.firstElementChild as HTMLElement;
    expect(root).toHaveAttribute('aria-hidden', 'true');
    expect(root.className).toContain('h-8');
    const skeleton = root.querySelector('.animate-pulse');
    expect(skeleton).not.toBeNull();
    expect(skeleton?.className).toContain('h-8');
    expect(skeleton?.className).toContain('w-full');

    // Al llegar el motor el esqueleto cede su sitio al trazo y el hueco conserva sus 32 px.
    await waitFor(() =>
      expect(container.querySelector('.recharts-responsive-container')).not.toBeNull(),
    );
    expect(container.querySelector('.animate-pulse')).toBeNull();
    expect(container.firstElementChild?.className).toContain('h-8');
  });

  it('serie plana: texto del primitive, sin pedir el motor', () => {
    const { container } = render(<PortalSparkline data={[2, 2, 2]} />);
    expect(container).toHaveTextContent('Sin movimiento en el periodo');
    expect(container.querySelector('.animate-pulse')).toBeNull();
  });
});
