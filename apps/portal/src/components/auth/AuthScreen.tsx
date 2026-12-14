import type { ComponentProps, ReactNode } from 'react';
import { AuthPremiumShell } from '@iwana/ui';

type AuthScreenProps = Pick<
  ComponentProps<typeof AuthPremiumShell>,
  'ariaLabel' | 'backgroundUrl' | 'mobileHeader'
> & {
  /** Panel de marca de la izquierda (`LoginBrandPanel`). */
  aside: ReactNode;
  /** Encabezado de la tarjeta (`AuthIntro`). */
  intro: ReactNode;
  children: ReactNode;
};

/** Marco único de las pantallas de acceso del portal: panel de marca y tarjeta de formulario. */
export function AuthScreen({ aside, intro, children, ...shell }: AuthScreenProps) {
  return (
    <AuthPremiumShell
      {...shell}
      panelClassName="max-w-[560px] lg:max-w-[520px]"
      aside={aside}
      intro={intro}
      form={children}
    />
  );
}
