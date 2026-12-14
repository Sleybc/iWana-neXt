'use client';

import {
  Badge,
  Button,
  Card,
  Checkbox,
  EmptyState,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@iwana/ui';
import type { CoverageZoneConfig } from '@/lib/api-client';
import { getPortalActiveBadgeVariant } from '@/lib/portal-status-badge-rules';

interface CoverageZoneTableProps {
  zones: CoverageZoneConfig[];
  canEdit: boolean;
  onEdit: (zone: CoverageZoneConfig) => void;
  onDelete: (zoneId: string) => void;
  onToggle: (zoneId: string, isActive: boolean) => void;
}

export function CoverageZoneTable({
  zones,
  canEdit,
  onEdit,
  onDelete,
  onToggle,
}: CoverageZoneTableProps) {
  return (
    <Card padding="none" className="overflow-hidden" data-testid="coverage-zone-table">
      <Table caption="Zonas de cobertura">
        <TableHeader>
          <TableRow>
            <TableHead>Nombre</TableHead>
            <TableHead>Lat centro</TableHead>
            <TableHead>Lng centro</TableHead>
            <TableHead>Radio (km)</TableHead>
            <TableHead>Estado</TableHead>
            {canEdit && <TableHead>Acciones</TableHead>}
          </TableRow>
        </TableHeader>
        <TableBody>
          {zones.map((zone) => (
            <TableRow key={zone.id}>
              <TableCell rowHeader>{zone.name}</TableCell>
              <TableCell mono>{zone.centerLatitude.toFixed(6)}</TableCell>
              <TableCell mono>{zone.centerLongitude.toFixed(6)}</TableCell>
              <TableCell mono>{zone.radiusKm.toFixed(2)}</TableCell>
              <TableCell>
                <Badge variant={getPortalActiveBadgeVariant(zone.isActive)}>
                  {zone.isActive ? 'Activa' : 'Inactiva'}
                </Badge>
              </TableCell>
              {canEdit && (
                <TableCell>
                  <div className="flex items-center gap-2">
                    <Checkbox
                      label="Activa"
                      checked={zone.isActive}
                      aria-label={`Activa: ${zone.name}`}
                      onChange={() => onToggle(zone.id, !zone.isActive)}
                    />
                    <Button
                      type="button"
                      variant="secondary"
                      size="sm"
                      data-testid={`zone-edit-btn-${zone.id}`}
                      aria-label={`Editar zona ${zone.name}`}
                      onClick={() => onEdit(zone)}
                    >
                      Editar
                    </Button>
                    <Button
                      type="button"
                      variant="destructive"
                      size="sm"
                      data-testid={`zone-delete-btn-${zone.id}`}
                      aria-label={`Eliminar zona ${zone.name}`}
                      onClick={() => onDelete(zone.id)}
                    >
                      Eliminar
                    </Button>
                  </div>
                </TableCell>
              )}
            </TableRow>
          ))}
        </TableBody>
      </Table>
      {zones.length === 0 && (
        <EmptyState variant="embedded" message="No hay zonas registradas todavía." />
      )}
    </Card>
  );
}
