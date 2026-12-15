import Link from 'next/link';
import { formatRelativeTime } from '@iwana/shared';
import {
  Badge,
  Button,
  EmptyState,
  ErrorState,
  Panel,
  SkeletonBlock,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@iwana/ui';
import type { TenantListItem } from '@/lib/api-client';
import { PLATFORM_UI_COPY } from '@/lib/platform-ui-copy';
import { labelForTenantStatus, variantForTenantStatus } from '@/lib/tenant-status-label';

const COPY = PLATFORM_UI_COPY.dashboard;

const shortDate = new Intl.DateTimeFormat('es-CO', { day: 'numeric', month: 'short' });

interface LatestTenantsPanelProps {
  tenants: readonly TenantListItem[];
  isLoading: boolean;
  error?: string | null;
  onRetry?: () => void;
}

/** B4 · Últimas empresas: tabla en tarjeta, 5 filas, sin paginador. */
export function LatestTenantsPanel({
  tenants,
  isLoading,
  error,
  onRetry,
}: LatestTenantsPanelProps) {
  return (
    <Panel
      title={COPY.latestTitle}
      className="w-full"
      actions={
        !isLoading && !error ? (
          <Button size="lg" asChild variant="link">
            <Link href="/tenants">{COPY.latestFooter}</Link>
          </Button>
        ) : null
      }
    >
      {isLoading ? (
        <div className="space-y-3" aria-hidden="true">
          {Array.from({ length: 5 }).map((_, index) => (
            <SkeletonBlock key={`latest-skeleton-${index}`} className="h-6 w-full rounded" />
          ))}
        </div>
      ) : error ? (
        <ErrorState message={error} onRetry={onRetry} retryLabel={COPY.retry} />
      ) : tenants.length === 0 ? (
        <EmptyState
          variant="block"
          size="compact"
          title={COPY.latestEmptyTitle}
          message={COPY.latestEmpty}
        />
      ) : (
        <Table caption={COPY.latestTitle} density="compact">
          <TableHeader>
            <TableRow>
              <TableHead>{COPY.latestColCompany}</TableHead>
              <TableHead>{COPY.latestColStatus}</TableHead>
              <TableHead>{COPY.latestColCreated}</TableHead>
              <TableHead>{COPY.latestColUpdated}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {tenants.map((tenant) => (
              <TableRow key={tenant.id}>
                <TableCell>
                  <Button size="lg" asChild variant="link">
                    <Link href={`/tenants/${tenant.id}/settings`}>{tenant.name}</Link>
                  </Button>
                </TableCell>
                <TableCell>
                  <Badge variant={variantForTenantStatus(tenant.status)}>
                    {labelForTenantStatus(tenant.status, { form: 'singular' })}
                  </Badge>
                </TableCell>
                <TableCell mono>
                  <time dateTime={tenant.createdAt}>
                    {shortDate.format(new Date(tenant.createdAt))}
                  </time>
                </TableCell>
                <TableCell>
                  <time dateTime={tenant.updatedAt}>{formatRelativeTime(tenant.updatedAt)}</time>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
    </Panel>
  );
}
