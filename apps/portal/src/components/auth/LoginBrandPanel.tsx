'use client';

import {
  AUTH_FORM_ASIDE_ACCENT_CLASS,
  AUTH_FORM_ASIDE_CLASS,
  AUTH_FORM_ASIDE_COPY_CLASS,
  AUTH_FORM_ASIDE_EYEBROW_CLASS,
  AUTH_FORM_ASIDE_LEAD_CLASS,
  AUTH_FORM_ASIDE_TITLE_CLASS,
} from '@iwana/ui';
import { type TenantPublicBranding } from '@/lib/api-client';

/**
 * Panel izquierdo del login — identidad iWana neXt.
 * Adaptado del prototipo de identidad visual.
 */
interface LoginBrandPanelProps {
  branding?: TenantPublicBranding | null;
  isLoadingBranding?: boolean;
  title?: string;
  subtitle?: string;
}

export function LoginBrandPanel({
  branding,
  isLoadingBranding = false,
  title,
  subtitle,
}: LoginBrandPanelProps) {
  const headerLogo = branding?.logoDarkUrl ?? branding?.logoLightUrl;
  const productName = branding?.productName ?? branding?.displayName ?? 'iWana neXt';
  const surfaceName = branding?.surfaceName ?? 'Portal empresarial';
  const brandName = branding?.showTenantName ? productName : 'iWana neXt';
  const resolvedTitle = title ?? brandName;
  const resolvedSubtitle = subtitle ?? 'Toda la operación en un solo lugar.';

  return (
    <div className={AUTH_FORM_ASIDE_CLASS}>
      <div className="relative z-10 flex items-center gap-3">
        {headerLogo ? (
          <div className="flex h-12 min-w-[140px] items-center rounded-2xl bg-white/8 px-4 backdrop-blur-md">
            <img src={headerLogo} alt={brandName} className="max-h-7 w-auto object-contain" />
          </div>
        ) : (
          <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-iwana-secondary text-dark-surface">
            <svg width="24" height="24" viewBox="0 0 24 24" fill="none" aria-hidden="true">
              <path d="M12 2L2 7l10 5 10-5-10-5z" fill="currentColor" />
              <path
                d="M2 17l10 5 10-5"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
              <path
                d="M2 12l10 5 10-5"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
          </div>
        )}
        <span className="text-2xl font-bold tracking-tight text-white">{brandName}</span>
      </div>

      <div className="relative z-10">
        <p className={AUTH_FORM_ASIDE_EYEBROW_CLASS}>
          {isLoadingBranding ? 'Resolviendo identidad' : 'Acceso empresarial'}
        </p>
        <h1 className={AUTH_FORM_ASIDE_TITLE_CLASS}>
          {resolvedTitle}
          <span className={AUTH_FORM_ASIDE_ACCENT_CLASS}>
            {branding?.showTenantName || title ? surfaceName : 'Tu empresa al día'}
          </span>
        </h1>
        <p className={AUTH_FORM_ASIDE_LEAD_CLASS}>{resolvedSubtitle}</p>
      </div>

      <p className={`relative z-10 ${AUTH_FORM_ASIDE_COPY_CLASS}`}>© 2026 {brandName}</p>
    </div>
  );
}
