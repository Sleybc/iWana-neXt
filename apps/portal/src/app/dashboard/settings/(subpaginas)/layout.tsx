import type { ReactNode } from 'react';
import { SettingsShell } from '@/components/settings/SettingsShell';

/** Las subpantallas de Configuración; el inicio queda fuera y no lleva raíl. */
export default function SettingsSubpagesLayout({ children }: { children: ReactNode }) {
  return <SettingsShell>{children}</SettingsShell>;
}
