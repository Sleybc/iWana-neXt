// apps/web/src/components/layout/DropdownUser.tsx
'use client';
import { useId, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ChevronDown, LogOut, Settings, User as UserIcon } from 'lucide-react';
import {
  Avatar,
  Button,
  ConfirmDialog,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuHeader,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  Tooltip,
  cn,
  guardLeave,
} from '@iwana/ui';
import { useAuth } from '@/components/auth/AuthProvider';

export function platformRoleToLabel(role: string): string {
  const labels: Record<string, string> = {
    system_admin: 'Administrador de plataforma',
    SYSTEM_ADMIN: 'Administrador de plataforma',
    iwana_support: 'Soporte iWana',
    IWANA_SUPPORT: 'Soporte iWana',
  };

  return labels[role] ?? role;
}

export const DropdownUser = () => {
  const router = useRouter();
  const { user, logout, logoutFailed, dismissLogoutFailure } = useAuth();
  const triggerRef = useRef<HTMLButtonElement>(null);
  const [retried, setRetried] = useState(false);
  const [open, setOpen] = useState(false);
  const [isLoggingOut, setIsLoggingOut] = useState(false);
  const menuId = 'web-user-menu';

  const handleLogout = async () => {
    try {
      setIsLoggingOut(true);
      await logout();
      setOpen(false);
      router.push('/auth/login');
    } catch {
      // La sesión sigue abierta: `logoutFailed` abre el aviso y se queda en la pantalla.
      setOpen(false);
    } finally {
      setIsLoggingOut(false);
    }
  };

  const displayName = user?.displayName ?? 'Usuario';
  const subtitle = user?.role ? platformRoleToLabel(user.role) : 'Sesión no inicializada';
  const nameId = useId();

  return (
    <>
      <DropdownMenu open={open} onOpenChange={setOpen}>
        <Tooltip label={'Menú de usuario'} side="bottom">
          <DropdownMenuTrigger asChild aria-label="Menú de usuario" aria-controls={menuId}>
            <Button ref={triggerRef} variant="bare" className="pointer-coarse:min-w-11">
              <span className="hidden text-right lg:block">
                <span
                  id={nameId}
                  className="block text-sm font-medium text-iwana-primary dark:text-white/90"
                >
                  {displayName}
                </span>
                <span className="block text-xs text-iwana-neutral-700 dark:text-iwana-neutral-400">
                  {subtitle}
                </span>
              </span>

              <Avatar size="sm" name={displayName} labelledById={nameId} />

              <ChevronDown
                aria-hidden="true"
                className={cn(
                  'size-4 text-iwana-neutral-700 transition-transform max-sm:hidden dark:text-iwana-neutral-400',
                  open && 'rotate-180',
                )}
              />
            </Button>
          </DropdownMenuTrigger>
        </Tooltip>

        <DropdownMenuContent id={menuId} width="w-64" align="end" sideOffset={12} size="lg">
          <DropdownMenuHeader title={displayName} subtitle={subtitle} />

          <DropdownMenuItem asChild>
            <Link href="/profile">
              <UserIcon className="w-4 h-4" aria-hidden="true" />
              Editar perfil
            </Link>
          </DropdownMenuItem>

          <DropdownMenuItem asChild>
            <Link href="/settings">
              <Settings className="w-4 h-4" aria-hidden="true" />
              Configuración
            </Link>
          </DropdownMenuItem>

          <DropdownMenuSeparator />

          <DropdownMenuItem
            disabled={isLoggingOut}
            onClick={(event) => {
              event.preventDefault();
              // Con cambios sin guardar se cierra el menú para dejar paso al diálogo de confirmación.
              if (guardLeave(() => void handleLogout())) setOpen(false);
            }}
          >
            <LogOut className="w-4 h-4" aria-hidden="true" />
            {isLoggingOut ? 'Cerrando sesión...' : 'Cerrar sesión'}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>

      {/* También lo abre un cierre pedido desde otra pantalla (cambio de contraseña). */}
      <ConfirmDialog
        open={Boolean(logoutFailed)}
        onOpenChange={(next) => {
          if (next) return;
          setRetried(false);
          dismissLogoutFailure();
        }}
        title="¿Reintentar el cierre de sesión?"
        description="No se pudo cerrar la sesión. Sigue abierta en este equipo."
        confirmLabel="Reintentar"
        cancelLabel="Seguir aquí"
        loading={isLoggingOut}
        // Sin preguntar otra vez por cambios sin guardar: esa decisión ya se tomó.
        onConfirm={() => {
          setRetried(true);
          void handleLogout();
        }}
        returnFocusFallbackRef={triggerRef}
      >
        <p role="status" className="text-sm text-iwana-neutral-800 dark:text-iwana-neutral-300">
          {retried && !isLoggingOut ? 'Tampoco se pudo cerrar. La sesión sigue abierta.' : ''}
        </p>
      </ConfirmDialog>
    </>
  );
};
