import { z } from 'zod';

/**
 * Mensaje en español para toda validación sin mensaje propio (el propio del esquema manda).
 * Se importa por efecto en cada archivo que declara un esquema de formulario.
 */
z.config({
  customError: (issue) => {
    const unit = issue.origin === 'string' ? ' caracteres' : '';
    switch (issue.code) {
      case 'too_small':
        return issue.origin === 'string' && Number(issue.minimum) === 1
          ? 'Campo obligatorio'
          : `Mínimo ${issue.minimum}${unit}`;
      case 'too_big':
        return `Máximo ${issue.maximum}${unit}`;
      case 'invalid_type':
        return issue.input === undefined || issue.input === null
          ? 'Campo obligatorio'
          : 'Valor inválido';
      case 'invalid_union':
        // Los campos opcionales son «valor o vacío»: se dice qué falló del valor.
        return issue.errors[0]?.[0]?.message ?? 'Valor inválido';
      default:
        return 'Valor inválido';
    }
  },
});
