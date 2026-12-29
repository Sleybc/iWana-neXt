import { Injectable } from '@nestjs/common';
import type { QueryRunner } from 'typeorm';
import {
  readTenantColumns,
  tableExists,
} from '../../crm/privacy-adapters/titular-erasure/titular-erasure-sql';

const REQUEST_OPEN = `request.status NOT IN ('REJECTED', 'CANCELLED', 'CONVERTED_TO_PO')`;

/**
 * Lo que hace proveedor a una ficha en Inventario, cada fuente con las tablas que necesita. Las
 * compras hechas son soporte contable (ADR-094 §D7) y no se les aplica plazo. No cuentan las
 * preferencias: proveedor preferido del catálogo ni sugerido en la línea de una solicitud.
 */
const SUPPLIER_LINKS: ReadonlyArray<{ tables: string[]; sql: string }> = [
  {
    tables: ['supplier_profiles'],
    sql: `SELECT 1 FROM supplier_profiles WHERE party_ref_id::text = $1::text`,
  },
  {
    tables: ['purchase_orders'],
    sql: `SELECT 1 FROM purchase_orders
           WHERE party_ref_id::text = $1::text AND status <> 'CANCELLED'`,
  },
  {
    // La compra de mostrador no crea orden: el proveedor queda en el movimiento. Con el tenant y
    // sin funciones sobre la columna se usa idx_stock_movements_tenant_origin.
    tables: ['stock_movements'],
    sql: `SELECT 1 FROM stock_movements
           WHERE tenant_id = (SELECT id FROM public.tenants WHERE schema_name = current_schema())
             AND origin_context = 'inventory.counter-purchase' AND origin_ref_id = $1::text`,
  },
  {
    tables: ['purchase_rfq_invitations', 'purchase_rfqs', 'purchase_requests'],
    sql: `SELECT 1 FROM purchase_rfq_invitations invitation
            JOIN purchase_rfqs rfq ON rfq.id = invitation.rfq_id
            JOIN purchase_requests request ON request.id = rfq.purchase_request_id
           WHERE invitation.party_ref_id::text = $1::text AND ${REQUEST_OPEN}`,
  },
  {
    tables: ['supplier_quotes', 'purchase_requests'],
    sql: `SELECT 1 FROM supplier_quotes quote
            JOIN purchase_requests request ON request.id = quote.purchase_request_id
           WHERE quote.party_ref_id::text = $1::text AND ${REQUEST_OPEN}`,
  },
  {
    tables: ['purchase_request_line_awards', 'purchase_request_lines', 'purchase_requests'],
    sql: `SELECT 1 FROM purchase_request_line_awards award
            JOIN purchase_request_lines line ON line.id = award.purchase_request_line_id
            JOIN purchase_requests request ON request.id = line.purchase_request_id
           WHERE award.awarded_party_ref_id::text = $1::text AND ${REQUEST_OPEN}`,
  },
];

@Injectable()
export class SupplierProfileReadAdapter {
  /** Con perfil de proveedor o con compras, aunque no tenga el rol ni el perfil. */
  async hasSupplierProfile(partyId: string, qr: QueryRunner): Promise<boolean> {
    const columns = await readTenantColumns(qr);
    const links = SUPPLIER_LINKS.filter(({ tables }) =>
      tables.every((table) => tableExists(columns, table)),
    );
    if (links.length === 0) return false;

    const rows = (await qr.query(
      `SELECT EXISTS (${links.map(({ sql }) => sql).join(' UNION ALL ')}) AS linked`,
      [partyId.toLowerCase()],
    )) as Array<{ linked: boolean }>;
    return rows[0]?.linked === true;
  }
}
