'use client';

import { useId } from 'react';
import { Avatar, Card, CardContent } from '@iwana/ui';

interface UserIdentityCardProps {
  /** Nombre completo de la persona; vacío si solo se conoce el correo. */
  fullName: string;
  email: string;
}

// atajo: composición de Avatar tile + Card soft sin receta propia en @iwana/ui; subir cuando el DS
// defina la fila de persona (§3.25). La comparten los diálogos de eliminar y de reiniciar contraseña.
export function UserIdentityCard({ fullName, email }: UserIdentityCardProps) {
  const nameId = useId();

  return (
    <Card variant="soft" density="compact">
      <CardContent className="flex items-center gap-3">
        <Avatar shape="tile" size="md" name={fullName} labelledById={nameId} />
        <div className="min-w-0">
          <p id={nameId} className="text-sm font-medium text-iwana-primary dark:text-white/90">
            {fullName || email}
          </p>
          <p className="text-sm text-iwana-neutral-700 dark:text-iwana-neutral-400">{email}</p>
        </div>
      </CardContent>
    </Card>
  );
}
