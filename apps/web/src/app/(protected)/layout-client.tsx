'use client';

import { useEffect, useState, type ReactNode } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { ShellLayout, TooltipProvider } from '@iwana/ui';
import { Sidebar } from '@/components/layout/Sidebar';
import { TopHeader } from '@/components/layout/TopHeader';
import { useAuth } from '@/components/auth/AuthProvider';
import { AuthReadyGate } from '@/components/auth/AuthReadyGate';

/**
 * Layout protegido: marco `ShellLayout` de la consola (§3.6, §3.7 y §3.37, con la franja de marca) y sesión activa.
 */
export default function ProtectedLayout({ children }: { children: ReactNode }) {
  const router = useRouter();
  const pathname = usePathname();
  const { isAuthenticated, isLoading } = useAuth();

  // Cajón del menú bajo `lg` (transitorio, no persiste). El plegado en escritorio vive en `data-nav`.
  const [sidebarMobileOpen, setSidebarMobileOpen] = useState(false);

  useEffect(() => {
    if (!isLoading && !isAuthenticated) {
      router.replace(`/auth/login?next=${encodeURIComponent(pathname ?? '/dashboard')}`);
    }
  }, [isAuthenticated, isLoading, pathname, router]);

  // Gate de sesión: durante la validación no monta el chrome ni los hijos
  // protegidos. El layout server opta por `instant = false` porque el acceso
  // depende de auth cliente. El redirect con `next=` sigue en el effect.
  return (
    <AuthReadyGate>
      <TooltipProvider>
        <ShellLayout
          stripe
          sidebar={<Sidebar mobileOpen={sidebarMobileOpen} setMobileOpen={setSidebarMobileOpen} />}
          header={<TopHeader mobileOpen={sidebarMobileOpen} setMobileOpen={setSidebarMobileOpen} />}
        >
          <div className="mx-auto w-full max-w-screen-2xl p-4 md:p-6 2xl:p-10">{children}</div>
        </ShellLayout>
      </TooltipProvider>
    </AuthReadyGate>
  );
}
