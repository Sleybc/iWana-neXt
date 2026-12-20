'use client';

// apps/web/src/components/auth/PlatformAuthExperience.tsx
import type { ReactNode } from 'react';
import {
  AUTH_FORM_ASIDE_ACCENT_CLASS,
  AUTH_FORM_ASIDE_CLASS,
  AUTH_FORM_ASIDE_COPY_CLASS,
  AUTH_FORM_ASIDE_EYEBROW_CLASS,
  AUTH_FORM_ASIDE_LEAD_CLASS,
  AUTH_FORM_ASIDE_TITLE_CLASS,
  AuthBrandHeader,
  AuthPremiumShell,
} from '@iwana/ui';
import { usePlatformBrandingAssets } from '@/components/branding/PlatformBrandingProvider';
import { PLATFORM_UI_COPY } from '@/lib/platform-ui-copy';

export type PlatformAuthVisualVariant = 'premium' | 'sobria';

interface PlatformAuthExperienceProps {
  variant?: PlatformAuthVisualVariant;
  ariaLabel: string;
  shellTestId?: string;
  /** Eyebrow del panel de marca (aside). */
  asideEyebrow?: string;
  /** Título principal del aside; por defecto el nombre del producto. */
  asideTitle?: string;
  /** Línea de acento lima bajo el título del aside. */
  asideAccent: string;
  /** Descripción del aside. */
  asideDescription: string;
  panelClassName?: string;
  intro: ReactNode;
  form: ReactNode;
}

/**
 * Shell canónico de autenticación de la consola de plataforma.
 *
 * Composición compartida sobre `AuthPremiumShell` (@iwana/ui): panel de marca
 * con branding dinámico, cabecera móvil y panel de formulario. Lo consumen el
 * login (`PlatformLoginExperience`) y las pantallas secundarias de auth
 * (change-password, forgot-password, mfa/verify).
 */
export function PlatformAuthExperience({
  variant = 'premium',
  ariaLabel,
  shellTestId,
  asideEyebrow = PLATFORM_UI_COPY.shell.workspace,
  asideTitle,
  asideAccent,
  asideDescription,
  panelClassName = 'max-w-[560px] lg:max-w-[520px]',
  intro,
  form,
}: PlatformAuthExperienceProps) {
  const { branding, logoUrl, loginBackgroundLightUrl, loginBackgroundDarkUrl } =
    usePlatformBrandingAssets();
  const backgroundUrl = loginBackgroundDarkUrl || loginBackgroundLightUrl;

  return (
    <AuthPremiumShell
      ariaLabel={ariaLabel}
      backgroundUrl={backgroundUrl}
      {...(shellTestId !== undefined ? { shellTestId } : {})}
      shellDataVariant={variant}
      panelClassName={panelClassName}
      aside={
        <aside className={AUTH_FORM_ASIDE_CLASS}>
          <AuthBrandHeader
            name={branding.productName}
            logoUrl={logoUrl ?? null}
            textClassName="text-2xl text-white"
          />

          <div>
            <p className={AUTH_FORM_ASIDE_EYEBROW_CLASS}>{asideEyebrow}</p>
            <h1 className={AUTH_FORM_ASIDE_TITLE_CLASS}>
              {asideTitle ?? branding.productName}
              <span className={AUTH_FORM_ASIDE_ACCENT_CLASS}>{asideAccent}</span>
            </h1>
            <p className={AUTH_FORM_ASIDE_LEAD_CLASS}>{asideDescription}</p>
          </div>

          <p className={AUTH_FORM_ASIDE_COPY_CLASS}>© 2026 {branding.productName}</p>
        </aside>
      }
      mobileHeader={
        <AuthBrandHeader
          name={branding.productName}
          logoUrl={logoUrl ?? null}
          className="mb-6 lg:hidden"
          logoContainerClassName="h-8 w-8"
          textClassName="text-iwana-primary dark:text-white"
        />
      }
      intro={intro}
      form={form}
    />
  );
}
