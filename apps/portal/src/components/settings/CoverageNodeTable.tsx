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
import type { CoverageNodeConfig } from '@/lib/api-client';
import { getPortalActiveBadgeVariant } from '@/lib/portal-status-badge-rules';

interface CoverageNodeTableProps {
  nodes: CoverageNodeConfig[];
  canEdit: boolean;
  onEdit: (node: CoverageNodeConfig) => void;
  onDelete: (nodeId: string) => void;
  onToggle: (nodeId: string, isActive: boolean) => void;
}

export function CoverageNodeTable({
  nodes,
  canEdit,
  onEdit,
  onDelete,
  onToggle,
}: CoverageNodeTableProps) {
  return (
    <Card padding="none" className="overflow-hidden" data-testid="coverage-node-table">
      <Table caption="Nodos comerciales">
        <TableHeader>
          <TableRow>
            <TableHead>Nombre</TableHead>
            <TableHead>Latitud</TableHead>
            <TableHead>Longitud</TableHead>
            <TableHead>Estado</TableHead>
            {canEdit && <TableHead>Acciones</TableHead>}
          </TableRow>
        </TableHeader>
        <TableBody>
          {nodes.map((node) => (
            <TableRow key={node.id}>
              <TableCell rowHeader>{node.name}</TableCell>
              <TableCell mono>{node.latitude.toFixed(6)}</TableCell>
              <TableCell mono>{node.longitude.toFixed(6)}</TableCell>
              <TableCell>
                <Badge variant={getPortalActiveBadgeVariant(node.isActive)}>
                  {node.isActive ? 'Activo' : 'Inactivo'}
                </Badge>
              </TableCell>
              {canEdit && (
                <TableCell>
                  <div className="flex items-center gap-2">
                    <Checkbox
                      label="Activo"
                      checked={node.isActive}
                      aria-label={`Activo: ${node.name}`}
                      onChange={() => onToggle(node.id, !node.isActive)}
                    />
                    <Button
                      type="button"
                      variant="secondary"
                      size="sm"
                      data-testid={`node-edit-btn-${node.id}`}
                      aria-label={`Editar nodo ${node.name}`}
                      onClick={() => onEdit(node)}
                    >
                      Editar
                    </Button>
                    <Button
                      type="button"
                      variant="destructive"
                      size="sm"
                      data-testid={`node-delete-btn-${node.id}`}
                      aria-label={`Eliminar nodo ${node.name}`}
                      onClick={() => onDelete(node.id)}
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
      {nodes.length === 0 && (
        <EmptyState variant="embedded" message="No hay nodos registrados todavía." />
      )}
    </Card>
  );
}
