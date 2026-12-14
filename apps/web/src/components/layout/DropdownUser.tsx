// apps/web/src/components/layout/DropdownUser.tsx
'use client';
import { useId, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ChevronDown, LogOut, Settings, User as UserIcon } from 'lucide-react';
import {
  Avatar,
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuHeader,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  Tooltip,
  cn,
} from '@iwana/ui';
import { useAuth } from '@/components/auth/AuthProvider';
import { guardLeave } from '@/lib/leave-guard';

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
  const { user, logout } = useAuth();
  const [open, setOpen] = useState(false);
  const [isLoggingOut, setIsLoggingOut] = useState(false);
  const menuId = 'web-user-menu';

  const handleLogout = async () => {
    try {
      setIsLoggingOut(true);
      await logout();
      setOpen(false);
      router.push('/auth/login');
    } finally {
      setIsLoggingOut(false);
    }
  };

  const displayName = user?.displayName ?? 'Usuario';
  const subtitle = user?.role ? platformRoleToLabel(user.role) : 'Sesión no inicializada';
  const nameId = useId();

  return (
    <DropdownMenu open={open} onOpenChange={setOpen}>
      <Tooltip label={'Menú de usuario'} side="bottom">
        <DropdownMenuTrigger asChild aria-label="Menú de usuario" aria-controls={menuId}>
          <Button variant="bare" className="pointer-coarse:min-w-11">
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
  );
};
