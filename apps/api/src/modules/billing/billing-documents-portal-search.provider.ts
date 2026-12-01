import { Inject, Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { runInTenantSchema, TenantContext } from '@iwana/db';
import {
  AccessPermissionKey,
  UserRole,
  type BillingDocumentStatus,
  type PortalSearchIdentifierKind,
  type PortalSearchItem,
} from '@iwana/shared';
import { IPrivacyMarksReadPort } from '../privacy/ports/privacy-marks-read.port';
import {
  applyPortalSearchStatementTimeout,
  PortalSearchProviderMarker,
  type PortalSearchExecution,
  type PortalSearchProvider,
  type PortalSearchProviderResult,
} from '../search/ports/portal-search-provider.port';
import { BillingContractReadPort } from './ports/billing-contract-read.port';

interface InvoiceRow {
  id: string;
  number: string;
  status: BillingDocumentStatus;
  subscriber_id: string;
  period_start: string;
  period_end: string;
  due_date: string;
}

/**
 * Facturas por número exacto; sin monto ni titular (ADR-119 §2.1). Roles y permiso copiados de
 * `GET /billing/documents` (`BillingDocumentsController.list`). El titular se resuelve por los
 * puertos de contratos y de privacidad, no por tablas del CRM.
 */
@PortalSearchProviderMarker()
@Injectable()
export class BillingDocumentsPortalSearchProvider implements PortalSearchProvider {
  readonly group = 'invoice' as const;
  readonly requiredRoles = [
    UserRole.ADMIN,
    UserRole.ACCOUNTANT,
    UserRole.SUPPORT,
    UserRole.SALES,
    UserRole.AUDITOR,
  ];
  readonly requiredPermission = AccessPermissionKey.BILLING_INVOICES_READ;
  readonly identifierKinds: PortalSearchIdentifierKind[] = ['invoice_number'];
  readonly searchesText = false;

  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly contracts: BillingContractReadPort,
    @Inject(IPrivacyMarksReadPort) private readonly privacyMarks: IPrivacyMarksReadPort,
  ) {}

  async search({
    query,
    limit,
    budgetMs,
  }: PortalSearchExecution): Promise<PortalSearchProviderResult> {
    const invoiceNumber = query.identifiers.get('invoice_number');
    if (!invoiceNumber) return { items: [], total: 0, blockedServed: 0 };
    const { tenantId, schemaName } = TenantContext.getOrThrow();

    const visible = await runInTenantSchema(this.dataSource, schemaName, async (queryRunner) => {
      await applyPortalSearchStatementTimeout(queryRunner, budgetMs);
      // Sin LIMIT: `(tenant_id, number)` es único (a lo sumo 1 fila); el total sale después de D5.
      const rows = (await queryRunner.query(
        `SELECT d.id, d.number, d.status, d.subscriber_id::text AS subscriber_id,
                to_char(p.period_start, 'YYYY-MM-DD') AS period_start,
                to_char(p.period_end, 'YYYY-MM-DD') AS period_end,
                to_char(d.due_date, 'YYYY-MM-DD') AS due_date
           FROM billing_documents d
           JOIN billing_periods p ON p.id = d.period_id AND p.tenant_id = d.tenant_id
          WHERE d.tenant_id = $1 AND d.number = $2`,
        [tenantId, invoiceNumber],
      )) as InvoiceRow[];
      if (rows.length === 0) return rows;

      // D5 por los puertos de contratos y privacidad, en la misma transacción. Sin excepción por
      // permiso y falla cerrado: un titular que no se resuelve (borrado o inexistente) no se sirve.
      const ctx = { manager: queryRunner.manager };
      const refs = await this.contracts.findTitularRefs(
        [...new Set(rows.map((row) => row.subscriber_id))],
        ctx,
      );
      const refBySubscriber = new Map(refs.map((ref) => [ref.subscriberId, ref]));
      const partyIds = refs.flatMap((ref) => (ref.partyId ? [ref.partyId] : []));
      const marks = partyIds.length ? await this.privacyMarks.activeMarks(partyIds, ctx) : {};
      return rows.filter((row) => {
        const ref = refBySubscriber.get(row.subscriber_id);
        return (
          !!ref &&
          !ref.anonymized &&
          !(ref.partyId && marks[ref.partyId]?.includes('DATOS_BLOQUEADOS'))
        );
      });
    });

    const items = visible.slice(0, limit).map(
      (row): PortalSearchItem => ({
        type: 'invoice' as const,
        id: row.id,
        title: row.number,
        status: row.status,
        periodStart: row.period_start,
        periodEnd: row.period_end,
        dueDate: row.due_date,
        matchedBy: 'invoice_number' as const,
      }),
    );
    return { items, total: visible.length, blockedServed: 0 };
  }
}
