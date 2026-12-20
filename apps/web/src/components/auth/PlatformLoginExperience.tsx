'use client';

import { AUTH_FORM_INTRO_EYEBROW_CLASS } from '@iwana/ui';
import { LoginForm } from '@/components/auth/LoginForm';
import {
  PlatformAuthExperience,
  type PlatformAuthVisualVariant,
} from '@/components/auth/PlatformAuthExperience';
import { usePlatformBrandingAssets } from '@/components/branding/PlatformBrandingProvider';

export type PlatformLoginVisualVariant = PlatformAuthVisualVariant;

interface PlatformLoginExperienceProps {
  variant?: PlatformLoginVisualVariant;
}

export function PlatformLoginExperience({ variant = 'premium' }: PlatformLoginExperienceProps) {
  const { branding } = usePlatformBrandingAssets();

  return (
    <PlatformAuthExperience
      variant={variant}
      ariaLabel="Página de inicio de sesión"
      shellTestId="platform-login-shell"
      asideAccent="Centro operativo"
      asideDescription="Empresas, usuarios y actividad en un solo lugar."
      intro={
        <>
          <p className={AUTH_FORM_INTRO_EYEBROW_CLASS}>{branding.surfaceName}</p>
          <h2 className="mb-2 text-2xl font-bold wrap-break-word text-iwana-primary sm:text-3xl dark:text-white">
            Bienvenido a {branding.productName}
          </h2>
          <p className="text-base text-iwana-neutral-800 dark:text-iwana-neutral-300">
            Ingresa con tu cuenta de plataforma.
          </p>
        </>
      }
      form={<LoginForm />}
    />
  );
}
