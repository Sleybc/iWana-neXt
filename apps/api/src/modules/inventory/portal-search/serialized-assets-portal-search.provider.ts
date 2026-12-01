import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { runInTenantSchema, TenantContext } from '@iwana/db';
import {
  AccessPermissionKey,
  UserRole,
  type PortalSearchIdentifierKind,
  type PortalSearchItem,
  type SerializedAssetStatus,
} from '@iwana/shared';
import { CrmSubscriberReadPort } from '../../crm/ports/crm-subscriber-read.port';
import { withoutProtectedTitulars } from '../../crm/ports/without-protected-titulars';
import {
  applyPortalSearchStatementTimeout,
  PortalSearchProviderMarker,
  type PortalSearchExecution,
  type PortalSearchProvider,
  type PortalSearchProviderResult,
} from '../../search/ports/portal-search-provider.port';

interface AssetRow {
  id: string;
  serial_number: string | null;
  normalized_serial_number: string | null;
  mac_address: string | null;
  normalized_mac_address: string | null;
  status: SerializedAssetStatus;
  brand: string | null;
  model: string | null;
  warehouse: string | null;
  subscriber_ref_id: string | null;
  contract_ref_id: string | null;
  matched_by: PortalSearchIdentifierKind;
}

/**
 * El inventario guarda la MAC como la escribió el operador (`trim().toUpperCase()`, sin
 * normalizar separadores). Se prueban las grafías habituales para usar el índice único
 * `uq_serialized_assets_tenant_normalized_mac`. atajo: otras grafías no coinciden; subir a una
 * columna normalizada con migración si el operador las reporta.
 */
export function macVariants(colonMac: string): string[] {
  const hex = colonMac.replace(/:/gu, '').toUpperCase();
  const pairs = hex.match(/.{2}/gu) ?? [];
  const quads = hex.match(/.{4}/gu) ?? [];
  return [...new Set([pairs.join(':'), pairs.join('-'), quads.join('.'), hex])];
}

/**
 * Equipos por serial o MAC exactos; sin titular (ADR-119 §2.1). Roles y permiso copiados de
 * `GET /inventory/assets` (`InventoryController.listAssets`), que no tiene alcance por fila.
 */
@PortalSearchProviderMarker()
@Injectable()
export class SerializedAssetsPortalSearchProvider implements PortalSearchProvider {
  readonly group = 'equipment' as const;
  readonly requiredRoles = [
    UserRole.ADMIN,
    UserRole.NOC,
    UserRole.SUPPORT,
    UserRole.TECHNICIAN,
    UserRole.AUDITOR,
  ];
  readonly requiredPermission = AccessPermissionKey.INVENTORY_STOCK_READ;
  readonly identifierKinds: PortalSearchIdentifierKind[] = ['serial', 'mac'];
  readonly searchesText = false;

  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly crm: CrmSubscriberReadPort,
  ) {}

  async search({
    query,
    limit,
    budgetMs,
  }: PortalSearchExecution): Promise<PortalSearchProviderResult> {
    const serial = query.identifiers.get('serial') ?? null;
    const mac = query.identifiers.get('mac');
    if (!serial && !mac) return { items: [], total: 0, blockedServed: 0 };
    const { tenantId, schemaName } = TenantContext.getOrThrow();

    const visible = await runInTenantSchema(this.dataSource, schemaName, async (queryRunner) => {
      await applyPortalSearchStatementTimeout(queryRunner, budgetMs);
      // Sin LIMIT: serial y MAC son únicos por tenant, así que a lo sumo 2 filas, y el total
      // se calcula después de excluir a los titulares protegidos (D4, D5).
      const rows = (await queryRunner.query(
        `SELECT a.id, a.serial_number, a.normalized_serial_number, a.mac_address,
                a.normalized_mac_address, a.current_status::text AS status,
                i.brand, i.model, l.name AS warehouse,
                a.subscriber_ref_id::text AS subscriber_ref_id,
                a.contract_ref_id::text AS contract_ref_id,
                CASE WHEN a.normalized_serial_number = $2 THEN 'serial' ELSE 'mac' END AS matched_by
           FROM serialized_assets a
           JOIN inventory_items i ON i.id = a.inventory_item_id AND i.tenant_id = a.tenant_id
           LEFT JOIN stock_locations l ON l.id = a.current_location_id AND l.tenant_id = a.tenant_id
          WHERE a.tenant_id = $1
            AND (a.normalized_serial_number = $2 OR a.normalized_mac_address = ANY($3::text[]))
          ORDER BY (a.normalized_serial_number = $2) DESC NULLS LAST, a.id`,
        [tenantId, serial, mac ? macVariants(mac) : []],
      )) as AssetRow[];
      return withoutProtectedTitulars(
        rows,
        (row) => [
          ...(row.subscriber_ref_id
            ? [{ type: 'SUBSCRIBER' as const, id: row.subscriber_ref_id }]
            : []),
          ...(row.contract_ref_id ? [{ type: 'CONTRACT' as const, id: row.contract_ref_id }] : []),
        ],
        this.crm,
        queryRunner,
      );
    });

    const text = (value: string | null): string | null => {
      const trimmed = value?.trim();
      return trimmed ? trimmed.slice(0, 200) : null;
    };
    const items = visible.slice(0, limit).map(
      (row): PortalSearchItem => ({
        type: 'equipment' as const,
        id: row.id,
        title:
          (row.matched_by === 'mac'
            ? (text(row.mac_address) ?? row.normalized_mac_address)
            : (text(row.serial_number) ?? row.normalized_serial_number)) ?? row.id,
        brand: text(row.brand),
        model: text(row.model),
        status: row.status,
        warehouse: text(row.warehouse),
        matchedBy: row.matched_by,
      }),
    );
    return { items, total: visible.length, blockedServed: 0 };
  }
}
