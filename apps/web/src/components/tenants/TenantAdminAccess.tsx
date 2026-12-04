'use client';

import { useState } from 'react';
import { Button, Card, CardContent, CardHeader, CardTitle } from '@iwana/ui';
import type { AdminCredentials } from '@/lib/api-client';
import { AdminRecoveryDialog } from './AdminRecoveryDialog';
import { CredentialsModal } from './CredentialsModal';

interface TenantAdminAccessProps {
  tenantId: string;
  tenantName: string;
  tenantStatus: string;
}

/** Recuperación del acceso del administrador de una empresa ya creada, con motivo y código del operador. */
export function TenantAdminAccess({ tenantId, tenantName, tenantStatus }: TenantAdminAccessProps) {
  const [dialogOpen, setDialogOpen] = useState(false);
  // La contraseña temporal vive solo aquí, hasta que se cierra el modal: no va a storage ni a logs.
  const [credentials, setCredentials] = useState<AdminCredentials | null>(null);

  const isActive = tenantStatus === 'ACTIVE';

  return (
    <Card className="overflow-hidden border border-gray-100/90 dark:border-dark-border">
      <CardHeader className="px-5 pb-4 pt-5">
        <CardTitle>Acceso del administrador inicial</CardTitle>
      </CardHeader>
      <CardContent className="space-y-4 px-5 pb-5 pt-0">
        <p className="text-sm leading-6 text-gray-600 dark:text-gray-300">
          {isActive
            ? 'Si la contraseña temporal se perdió o venció, recupera el acceso con un motivo y tu código de verificación. La nueva contraseña se muestra una sola vez.'
            : 'Podrás recuperar el acceso del administrador cuando la empresa esté activa.'}
        </p>
        <Button
          type="button"
          variant="secondary"
          disabled={!isActive}
          onClick={() => setDialogOpen(true)}
        >
          Recuperar acceso del administrador
        </Button>
      </CardContent>

      <AdminRecoveryDialog
        open={dialogOpen}
        tenantId={tenantId}
        tenantName={tenantName}
        onClose={() => setDialogOpen(false)}
        onRecovered={(issued) => {
          setDialogOpen(false);
          setCredentials(issued);
        }}
      />
      <CredentialsModal credentials={credentials} onClose={() => setCredentials(null)} />
    </Card>
  );
}
