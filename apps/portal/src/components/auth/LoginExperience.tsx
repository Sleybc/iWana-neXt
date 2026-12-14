'use client';

import { startTransition, useDeferredValue, useEffect, useState } from 'react';
import { AuthIntro } from '@/components/auth/AuthIntro';
import { AuthScreen } from '@/components/auth/AuthScreen';
import { LoginBrandPanel } from '@/components/auth/LoginBrandPanel';
import { LoginForm } from '@/components/auth/LoginForm';
import { tenantSelfApi, type TenantPublicBranding } from '@/lib/api-client';
import { normalizeTenantSlug, resolveTenantSlug } from '@/lib/tenant-resolution';
import { AuthBrandHeader } from '@iwana/ui';

const DEFAULT_FAVICON_PATH = '/brand/iwiso6.png';
const BRANDING_LOOKUP_DEBOUNCE_MS = 350;
const MIN_BRANDING_SLUG_LENGTH = 3;

function isBrowser(): boolean {
  return typeof window !== 'undefined' && typeof document !== 'undefined';
}

function resolvePublicFaviconUrl(branding: TenantPublicBranding | null, isDark: boolean): string {
  if (!branding) {
    return DEFAULT_FAVICON_PATH;
  }

  const themedFavicon = isDark
    ? (branding.faviconDarkUrl ?? branding.faviconLightUrl)
    : (branding.faviconLightUrl ?? branding.faviconDarkUrl);

  if (themedFavicon) {
    return themedFavicon;
  }

  const themedSeal = isDark
    ? (branding.sealDarkUrl ?? branding.sealLightUrl)
    : (branding.sealLightUrl ?? branding.sealDarkUrl);

  return themedSeal ?? DEFAULT_FAVICON_PATH;
}

function upsertFaviconLink(kind: string, rel: string, href: string): void {
  if (!isBrowser()) {
    return;
  }

  let link = document.head.querySelector<HTMLLinkElement>(
    `link[data-iwana-login-favicon="${kind}"]`,
  );
  if (!link) {
    link = document.createElement('link');
    link.dataset.iwanaLoginFavicon = kind;
    document.head.appendChild(link);
  }

  link.rel = rel;
  link.href = href;
}

function applyFavicon(href: string): void {
  upsertFaviconLink('icon', 'icon', href);
  upsertFaviconLink('shortcut', 'shortcut icon', href);
}

function canFetchPublicBranding(slug: string): boolean {
  // Evita consultas en cada tecla para slugs demasiado cortos o con formato inválido.
  if (slug.length < MIN_BRANDING_SLUG_LENGTH) {
    return false;
  }

  return /^[a-z][a-z0-9-]*$/.test(slug);
}

export function LoginExperience() {
  const [tenantSlug, setTenantSlug] = useState('');
  const [branding, setBranding] = useState<TenantPublicBranding | null>(null);
  const [isBrandingLoading, setIsBrandingLoading] = useState(false);
  const [isDark, setIsDark] = useState(false);
  const tenantResolution = resolveTenantSlug(tenantSlug);
  const brandingLookupSlug = tenantResolution.isLocked
    ? tenantResolution.slug
    : normalizeTenantSlug(tenantSlug);
  const deferredBrandingLookupSlug = useDeferredValue(brandingLookupSlug);

  useEffect(() => {
    const initialResolution = resolveTenantSlug();
    if (initialResolution.slug) {
      setTenantSlug(initialResolution.slug);
    }
  }, []);

  useEffect(() => {
    if (!isBrowser()) {
      return;
    }

    const html = document.documentElement;
    const updateTheme = () => setIsDark(html.classList.contains('dark'));

    updateTheme();

    const observer = new MutationObserver(updateTheme);
    observer.observe(html, { attributes: true, attributeFilter: ['class'] });

    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (!deferredBrandingLookupSlug || !canFetchPublicBranding(deferredBrandingLookupSlug)) {
      startTransition(() => setBranding(null));
      setIsBrandingLoading(false);
      return;
    }

    let active = true;
    setIsBrandingLoading(true);

    const timerId = window.setTimeout(() => {
      void tenantSelfApi
        .getPublicBranding(deferredBrandingLookupSlug)
        .then((result) => {
          if (!active) {
            return;
          }

          startTransition(() => setBranding(result));
        })
        .catch(() => {
          if (!active) {
            return;
          }

          startTransition(() => setBranding(null));
        })
        .finally(() => {
          if (active) {
            setIsBrandingLoading(false);
          }
        });
    }, BRANDING_LOOKUP_DEBOUNCE_MS);

    return () => {
      active = false;
      window.clearTimeout(timerId);
    };
  }, [deferredBrandingLookupSlug]);

  useEffect(() => {
    applyFavicon(resolvePublicFaviconUrl(branding, isDark));
  }, [branding, isDark]);

  useEffect(() => {
    if (!isBrowser()) {
      return;
    }

    document.title = branding?.metadataTitle ?? 'iWana neXt';
  }, [branding]);

  const tenantProductName = branding?.productName ?? branding?.displayName ?? 'iWana neXt';
  const tenantSurfaceName = branding?.surfaceName ?? 'Portal corporativo';
  const tenantName = branding?.showTenantName ? tenantProductName : 'iWana neXt';
  const tenantLogo = branding?.logoDarkUrl ?? branding?.logoLightUrl ?? null;
  const backgroundUrl =
    branding?.loginBackgroundDarkUrl ?? branding?.loginBackgroundLightUrl ?? null;

  return (
    <AuthScreen
      ariaLabel="Página de inicio de sesión"
      backgroundUrl={backgroundUrl}
      aside={<LoginBrandPanel branding={branding} isLoadingBranding={isBrandingLoading} />}
      mobileHeader={
        <AuthBrandHeader name={tenantName} logoUrl={tenantLogo} className="mb-6 lg:hidden" />
      }
      intro={
        <AuthIntro
          as="h2"
          eyebrow={tenantSurfaceName}
          title={
            branding?.showTenantName ? `Bienvenido a ${tenantProductName}` : 'Bienvenido al portal'
          }
          description="Ingresa tus credenciales para acceder a tus servicios y a la operación de la empresa."
        />
      }
    >
      <LoginForm
        tenantSlug={tenantSlug}
        tenantLocked={tenantResolution.isLocked}
        onTenantSlugChange={setTenantSlug}
      />
    </AuthScreen>
  );
}
