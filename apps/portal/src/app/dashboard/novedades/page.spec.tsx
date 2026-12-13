import { render, screen, within } from '@testing-library/react';
import '@testing-library/jest-dom';
import { RELEASE_NOTES } from '@iwana/shared';
import { formatDateOnlyLongEsCo } from '@/lib/format-date';
import NovedadesPage from './page';

describe('NovedadesPage', () => {
  it('muestra título, una tarjeta por versión con la versión en el encabezado y sus viñetas', () => {
    render(<NovedadesPage />);

    expect(screen.getByRole('heading', { level: 1, name: 'Novedades' })).toBeInTheDocument();
    const list = screen.getByRole('list', {
      name: 'Versiones publicadas, de la más reciente a la más antigua',
    });
    expect(list.children).toHaveLength(RELEASE_NOTES.length);
    for (const release of RELEASE_NOTES) {
      const card = screen.getByRole('article', { name: `Versión ${release.version}` });
      expect(
        within(card).getByRole('heading', { level: 2, name: `Versión ${release.version}` }),
      ).toBeInTheDocument();
      for (const highlight of release.highlights) {
        expect(within(card).getByText(highlight)).toBeInTheDocument();
      }
    }
  });

  it('la fecha va en <time> con fecha larga y sin desplazar el día', () => {
    render(<NovedadesPage />);

    for (const release of RELEASE_NOTES) {
      const card = screen.getByRole('article', { name: `Versión ${release.version}` });
      const time = card.querySelector('time')!;
      expect(time).toHaveAttribute('datetime', release.date);
      expect(time).toHaveTextContent(formatDateOnlyLongEsCo(release.date));
    }
    expect(formatDateOnlyLongEsCo('2026-12-02')).toBe('2 de diciembre de 2026');
    expect(formatDateOnlyLongEsCo('no-es-fecha')).toBe('no-es-fecha');
  });
});
