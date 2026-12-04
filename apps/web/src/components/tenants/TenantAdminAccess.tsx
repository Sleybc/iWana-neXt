'use client';

import { useState } from 'react';
import { Alert, Button, Card, CardContent, CardHeader, CardTitle } from '@iwana/ui';
import type { AdminContainmentResult, AdminCredentials } from '@/lib/api-client';
import { AdminContainmentDialog } from './AdminContainmentDialog';
import { AdminRecoveryDialog } from './AdminRecoveryDialog';
import { CredentialsModal } from './CredentialsModal';

interface TenantAdminAccessProps {
  tenantId: string;
  tenantSlug?: string;
  tenantName: string;
  tenantStatus: string;
}

/** Recuperación del acceso del administrador de una empresa ya creada, con motivo y código del operador. */
export function TenantAdminAccess({
  tenantId,
  tenantSlug,
  tenantName,
  tenantStatus,
}: TenantAdminAccessProps) {
  const [dialogOpen, setDialogOpen] = useState(false);
  const [containmentOpen, setContainmentOpen] = useState(false);
  const [contained, setContained] = useState<AdminContainmentResult | null>(null);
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

        <div className="space-y-3 border-t border-gray-100 pt-4 dark:border-dark-border">
          <p className="text-sm leading-6 text-gray-600 dark:text-gray-300">
            {isActive && tenantSlug
              ? 'Si otro administrador de la empresa está comprometido, suspéndelo o degrádalo. Suspende si su credencial está comprometida; degrada si tiene más privilegios de los debidos.'
              : 'Podrás contener a un administrador cuando la empresa esté activa.'}
          </p>
          {contained && (
            <Alert variant="success">
              {contained.outcome === 'SUSPENDED'
                ? `Administrador suspendido: ${contained.adminEmail}. Sus sesiones se cerraron, pero la sesión en curso puede seguir activa hasta 15 minutos.`
                : `Administrador degradado: ${contained.adminEmail}. Sus sesiones se cerraron, pero la sesión en curso puede seguir activa hasta 15 minutos.`}
            </Alert>
          )}
          <Button
            type="button"
            variant="secondary"
            disabled={!isActive || !tenantSlug}
            onClick={() => {
              setContained(null);
              setContainmentOpen(true);
            }}
          >
            Contener a un administrador
          </Button>
        </div>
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
      {tenantSlug && (
        <AdminContainmentDialog
          open={containmentOpen}
          tenantId={tenantId}
          tenantSlug={tenantSlug}
          tenantName={tenantName}
          onClose={() => setContainmentOpen(false)}
          onContained={(result) => {
            setContainmentOpen(false);
            setContained(result);
          }}
        />
      )}
      <CredentialsModal credentials={credentials} onClose={() => setCredentials(null)} />
    </Card>
  );
}
