import { describe, expect, it } from '@jest/globals';
import { renderToStaticMarkup } from 'react-dom/server';
import { Button } from '../Button';
import {
  AUTH_FORM_FIELD_PASSWORD_CLASS,
  AUTH_FORM_PRIMARY_BUTTON_CLASS,
  AUTH_FORM_SECONDARY_BUTTON_CLASS,
  AUTH_FORM_SECONDARY_SHAPE_CLASS,
} from './auth-form-styles';

// CA-4 del plan «estilo suave»: el acceso no hereda la píldora, el peso 600 ni la sombra (§3.1, v2.53).
describe('botones del acceso frente al estilo «Suave» (§3.1 v2.53, excepción de v2.52)', () => {
  it('el principal conserva rounded-xl, sin sombra y su negrita', () => {
    const html = renderToStaticMarkup(
      <Button className={AUTH_FORM_PRIMARY_BUTTON_CLASS}>Ingresar</Button>,
    );
    expect(html).toMatch(/\brounded-xl\b/);
    expect(html).toMatch(/\bshadow-none\b/);
    expect(html).toMatch(/\bfont-bold\b/);
    expect(html).not.toMatch(/\brounded-full\b|\bfont-semibold\b|\bfont-medium\b/);
  });

  it('el secundario conserva rounded-xl, font-medium y el borde primary-300, solo o en fila', () => {
    for (const className of [AUTH_FORM_SECONDARY_SHAPE_CLASS, AUTH_FORM_SECONDARY_BUTTON_CLASS]) {
      const html = renderToStaticMarkup(
        <Button variant="secondary" className={className}>
          Volver
        </Button>,
      );
      expect(html).toMatch(/\brounded-xl\b/);
      expect(html).toMatch(/\bfont-medium\b/);
      expect(html).toContain('border-iwana-primary-300');
      expect(html).not.toMatch(/\brounded-full\b|\bfont-semibold\b|border-iwana-primary\/25/);
    }
  });

  it('el botón del ojo del campo de contraseña conserva su esquina de 16 px', () => {
    expect(AUTH_FORM_FIELD_PASSWORD_CLASS).toContain('[&~button]:rounded-xl');
  });
});
