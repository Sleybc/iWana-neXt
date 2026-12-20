// packages/ui/src/components/ThemeToggle.tsx
'use client';
import { Moon, Sun } from 'lucide-react';
import { useTheme } from './ThemeProvider';
import { Tooltip } from './Tooltip';
import { Button } from './Button';

/**
 * Botón de alternancia de tema claro/oscuro.
 * §3.7 (v2.53): `Button ghost icon`. Componente compartido — usa el ThemeProvider de @iwana/ui.
 * Se importa como `import { ThemeToggle } from '@iwana/ui'` en las apps.
 */
export const ThemeToggle = ({ withTooltip = false }: { withTooltip?: boolean }) => {
  const { theme, toggleTheme } = useTheme();

  const label = theme === 'dark' ? 'Cambiar a tema claro' : 'Cambiar a tema oscuro';

  const button = (
    <Button type="button" variant="ghost" size="icon" onClick={toggleTheme} aria-label={label}>
      {theme === 'dark' ? <Sun className="size-5" /> : <Moon className="size-5" />}
    </Button>
  );

  return withTooltip ? (
    <Tooltip label={label} side="bottom">
      {button}
    </Tooltip>
  ) : (
    button
  );
};
