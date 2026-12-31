'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { Alert, AlertDescription, AlertTitle, Button, formatInt } from '@iwana/ui';
import { AccessPermissionKey, type MigrationBatchSummary } from '@iwana/shared';
import { usePermissions } from '@/components/access-control/permissions-context';
import { migrationApi } from '@/lib/api-client';
import {
  MIGRATION_PURGE_WARNING_DAYS,
  MIGRATION_SETTINGS_HREF,
  formatPurgeDay,
  isPurgeOverdue,
  migrationBatchHref,
  purgeDeadlineSentence,
  purgeLossSentence,
} from './migration-labels';

interface Expiring {
  total: number;
  /** El de fecha de borrado más próxima: el API los entrega en ese orden. */
  first: MigrationBatchSummary;
}

function severalDescription(purgeAfter: string): string {
  const day = formatPurgeDay(purgeAfter);
  const deadline = isPurgeOverdue(purgeAfter)
    ? `El plazo más antiguo venció el ${day}. Esos archivos se eliminan en el próximo borrado diario.`
    : `Los primeros archivos se eliminan a partir del ${day}.`;
  // Los estados varían de un lote a otro (solo se lee el primero): la frase lo dice con su condición.
  return `${deadline} Después no podrás usar «Actualizar autores» ni promover los lotes pendientes. Si después reviertes un lote ya promovido, no se podrán quitar todos los datos de los clientes.`;
}

/**
 * Aviso de Inicio: lotes de importación cuyos archivos se borran pronto (spec 2026-11-10 §3.4).
 * Sin el permiso no se consulta. Es secundario: si la lectura falla, Inicio no cambia.
 */
export function MigrationPurgeNotice() {
  const { hasPermission } = usePermissions();
  const allowed = hasPermission(AccessPermissionKey.MIGRATION_CLIENTS_IMPORT_MANAGE);
  const [expiring, setExpiring] = useState<Expiring | null>(null);

  useEffect(() => {
    if (!allowed) return;
    let active = true;
    migrationApi
      .listBatches({ page: 1, limit: 1, purgeWithinDays: MIGRATION_PURGE_WARNING_DAYS })
      .then(({ data, meta }) => {
        const first = data[0];
        if (active) setExpiring(first ? { total: meta.total, first } : null);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [allowed]);

  if (!allowed || !expiring) return null;
  const { total, first } = expiring;
  const single = total === 1;

  return (
    <Alert
      variant="warning"
      density="compact"
      action={
        <Button asChild variant="link">
          <Link href={single ? migrationBatchHref(first.id) : MIGRATION_SETTINGS_HREF}>
            {single ? 'Ver el lote' : 'Ver los lotes'}
          </Link>
        </Button>
      }
    >
      <AlertTitle as="p">
        {single
          ? 'Los archivos de un lote de importación se eliminan pronto'
          : `Los archivos de ${formatInt(total)} lotes de importación se eliminan pronto`}
      </AlertTitle>
      <AlertDescription>
        {single
          ? `${purgeDeadlineSentence(first.purgeAfter)} ${purgeLossSentence(first.status)}`
          : severalDescription(first.purgeAfter)}
      </AlertDescription>
    </Alert>
  );
}
