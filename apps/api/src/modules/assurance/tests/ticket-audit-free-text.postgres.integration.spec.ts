// El controlador arrastra `otplib` (ESM) por sus guardias.
jest.mock('otplib', () => ({
  TOTP: class {},
  NobleCryptoPlugin: class {},
  ScureBase32Plugin: class {},
}));

import { randomUUID } from 'node:crypto';
import { CallHandler, ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { from, lastValueFrom } from 'rxjs';
import { DataSource } from 'typeorm';
import {
  AuditLog,
  resolveMigrationDbCredentials,
  SupportTicket,
  TenantContext,
  TicketComment,
  TicketTimelineEvent,
} from '@iwana/db';
import { TicketStatus } from '@iwana/shared';
import { AuditInterceptor } from '../../audit/audit.interceptor';
import { AuditService } from '../../audit/audit.service';
import type { JwtPayload } from '../../auth/interfaces/jwt-payload.interface';
import { AssuranceController } from '../assurance.controller';
import { CommentsService } from '../services/comments.service';
import { SlaService } from '../services/sla.service';
import { TicketsService } from '../services/tickets.service';
import { TimelineService } from '../services/timeline.service';
import {
  applyTenantMigrationsInOrder,
  createTenantDataSource,
} from '../../../../../../packages/database/src/migrations/tenant/runner';
import { ephemeralSchemaName } from '../../../../../../packages/database/test/ephemeral-schema';

const dbAvailable = process.env['IWANA_DB_INTEGRATION_AVAILABLE'] === 'true';
const describeWithDb = dbAvailable ? describe : describe.skip;
const databaseName = process.env['DB_NAME'] ?? '';
const allowedDatabaseName = /^(test|iwana_it_[a-z0-9_]+)$/u;
const schemaName = ephemeralSchemaName('tenant_assurance_audit_');
const quotedSchema = `"${schemaName}"`;
const tenantId = randomUUID();
const actorId = randomUUID();

if (dbAvailable && !allowedDatabaseName.test(databaseName)) {
  throw new Error(
    'Integración de auditoría de Soporte: DB_NAME debe ser test o iwana_it_*; solo crea y limpia un schema efímero.',
  );
}

describeWithDb('Auditoría de Soporte en PostgreSQL real (D16)', () => {
  const CUSTOMER = 'Cliente Ficticio De Prueba';
  const COMMENT = 'SINTETICO-texto del comentario';
  let dataSource: DataSource;
  let controller: AssuranceController;

  beforeAll(async () => {
    const credentials = resolveMigrationDbCredentials();
    dataSource = new DataSource({
      type: 'postgres',
      host: process.env['DB_HOST'] ?? '127.0.0.1',
      port: Number.parseInt(process.env['DB_PORT'] ?? '5432', 10),
      username: credentials.username,
      password: credentials.password,
      database: databaseName,
      entities: [SupportTicket, TicketComment, TicketTimelineEvent, AuditLog],
      migrations: [],
      synchronize: false,
      logging: false,
      extra: { max: 3, min: 1, connectionTimeoutMillis: 5_000 },
    });
    await dataSource.initialize();
    await dataSource.query(
      `INSERT INTO public.tenants (id, name, slug, schema_name, status, contact_email)
       VALUES ($1, $2, $3, $4, 'ACTIVE', $5)`,
      [
        tenantId,
        'Assurance auditoría sintética',
        `assurance-audit-${tenantId.slice(0, 8)}`,
        schemaName,
        'assurance-audit@example.invalid',
      ],
    );
    await dataSource.query(`CREATE SCHEMA ${quotedSchema}`);
    const tenantDataSource = createTenantDataSource(
      dataSource,
      schemaName,
      `assurance-audit-${schemaName}`,
    );
    await tenantDataSource.initialize();
    try {
      await applyTenantMigrationsInOrder(tenantDataSource);
    } finally {
      await tenantDataSource.destroy();
    }

    const timeline = new TimelineService(dataSource);
    const subscribers = { assertWritableReferences: async () => undefined } as never;
    const unused = {} as never;
    const tickets = new TicketsService(
      dataSource,
      new SlaService(dataSource, unused),
      unused,
      unused,
      timeline,
      unused,
      subscribers,
      unused,
      unused,
    );
    controller = new AssuranceController(
      tickets,
      new CommentsService(dataSource, timeline, subscribers),
      timeline,
      unused,
      unused,
      unused,
    );
  }, 180_000);

  afterAll(async () => {
    if (dataSource?.isInitialized) {
      try {
        await dataSource.query(`DROP SCHEMA IF EXISTS ${quotedSchema} CASCADE`);
        await dataSource.query('DELETE FROM public.tenants WHERE id = $1', [tenantId]);
      } finally {
        await dataSource.destroy();
      }
    }
  });

  const actor = {
    sub: actorId,
    role: 'ADMIN',
    type: 'tenant',
    tenantId,
    schemaName,
  } as unknown as JwtPayload;

  /** Llama la ruta real tras el interceptor real y espera a que el asiento quede escrito. */
  async function audited<T>(
    handler: 'findOrCreateInstallationTicket' | 'addComment',
    ticketId: string | undefined,
    call: () => Promise<T>,
  ): Promise<T> {
    const auditService = new AuditService(dataSource, {} as never);
    const written = jest.spyOn(auditService, 'log');
    const interceptor = new AuditInterceptor(auditService, {} as never, new Reflector());
    const context = {
      getType: () => 'http',
      getClass: () => AssuranceController,
      getHandler: () => AssuranceController.prototype[handler],
      switchToHttp: () => ({
        getRequest: () => ({
          method: 'POST',
          user: actor,
          params: ticketId ? { id: ticketId } : {},
          headers: {},
          body: {},
          socket: {},
        }),
      }),
    } as unknown as ExecutionContext;

    const response = await TenantContext.run({ tenantId, schemaName } as never, () =>
      lastValueFrom(interceptor.intercept(context, { handle: () => from(call()) } as CallHandler)),
    );
    await Promise.all(written.mock.results.map((result) => result.value as Promise<void>));
    return response as T;
  }

  it('crear el ticket de instalación y comentarlo no deja el nombre ni el texto', async () => {
    const { ticket } = await audited('findOrCreateInstallationTicket', undefined, () =>
      controller.findOrCreateInstallationTicket(
        { expedienteId: randomUUID(), expedienteFullName: CUSTOMER },
        actor,
      ),
    );
    const comment = await audited('addComment', ticket.id, () =>
      controller.addComment(ticket.id, { body: COMMENT, isInternal: false }, actor, 'ALL', []),
    );

    // La respuesta HTTP no se toca.
    expect(ticket.subject).toContain(CUSTOMER);
    expect(comment.body).toBe(COMMENT);

    const rows = (await dataSource.query(
      `SELECT entity_id, new_value FROM ${quotedSchema}.audit_logs
        WHERE entity_type = 'Assurance' ORDER BY created_at`,
    )) as Array<{ entity_id: string; new_value: Record<string, unknown> }>;
    expect(rows).toHaveLength(2);
    expect(rows[0]!.new_value).toMatchObject({
      created: true,
      ticket: { id: ticket.id, ticketNumber: ticket.ticketNumber, status: TicketStatus.OPEN },
    });
    expect(rows[1]!.entity_id).toBe(ticket.id);
    expect(rows[1]!.new_value).toMatchObject({ id: comment.id, ticketId: ticket.id });
    const stored = JSON.stringify(rows);
    expect(stored).not.toContain(CUSTOMER);
    expect(stored).not.toContain(COMMENT);
  });
});
