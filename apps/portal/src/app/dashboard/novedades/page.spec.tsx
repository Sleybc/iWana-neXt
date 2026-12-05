import { render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import { RELEASE_NOTES } from '@iwana/shared';
import { formatDateOnlyEsCo } from '@/lib/format-date';
import NovedadesPage from './page';

describe('NovedadesPage', () => {
  it('muestra título, versión, fecha sin desplazar y viñetas de cada versión', () => {
    render(<NovedadesPage />);

    expect(screen.getByRole('heading', { level: 1, name: 'Novedades' })).toBeInTheDocument();
    for (const release of RELEASE_NOTES) {
      expect(
        screen.getByRole('heading', { level: 2, name: new RegExp(`Versión ${release.version}`) }),
      ).toHaveTextContent(formatDateOnlyEsCo(release.date));
      for (const highlight of release.highlights) {
        expect(screen.getByText(highlight)).toBeInTheDocument();
      }
    }
  });
});
