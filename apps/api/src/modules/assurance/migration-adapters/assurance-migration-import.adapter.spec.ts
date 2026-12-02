import { Test } from '@nestjs/testing';
import { TICKET_ATTACHMENTS_MAX_PER_COMMENT } from '@iwana/shared';
import { AssuranceMigrationImportAdapter } from './assurance-migration-import.adapter';
import {
  TicketAttachmentMediaPort,
  type TicketAttachmentInspection,
} from '../ports/ticket-attachment-media.port';

/**
 * Adaptador de Soporte para la importación UISP: cableado del puerto de medios, `tenant_id` en
 * los borrados, re-atribución de los adjuntos importados (M3) y motivos de no importación (M4)
 * por la ruta del adaptador. El SQL real lo ejercita ticket-attachments.postgres.integration.
 */
const TENANT = '66666666-6666-4666-8666-666666666666';
const BATCH = '55555555-5555-4555-8555-555555555555';
const IMPORTER = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const ANA = '11111111-1111-4111-8111-111111111111';
const OTRO = '77777777-7777-4777-8777-777777777777';
const TICKET = '88888888-8888-4888-8888-888888888888';
const COMMENT = '99999999-9999-4999-8999-999999999999';

function mediaPort(inspection?: TicketAttachmentInspection) {
  return {
    inspect: jest.fn().mockReturnValue(
      inspection ?? {
        ok: true,
        contentType: 'application/pdf',
        sizeBytes: 8,
        filename: 'acta.pdf',
      },
    ),
    store: jest.fn().mockResolvedValue({ mediaAssetId: 'asset-1' }),
    startAnalysis: jest.fn(),
    removeObjects: jest.fn().mockResolvedValue(0),
    readStatuses: jest.fn(),
    signDownload: jest.fn(),
    retire: jest.fn().mockResolvedValue(1),
  };
}

function writeCtx(query: jest.Mock) {
  return {
    manager: { query },
    tenantId: TENANT,
    schemaName: 'tenant_prueba',
    batchId: BATCH,
    actorId: IMPORTER,
  } as never;
}

const attachmentInput = {
  ticketId: TICKET,
  commentId: COMMENT,
  externalId: 'uisp:ticket_attachment:5',
  filename: 'acta.pdf',
  declaredContentType: 'application/pdf',
  buffer: Buffer.from('%PDF-1.7'),
  uploadedByUserId: null,
};

describe('AssuranceMigrationImportAdapter', () => {
  describe('cableado', () => {
    it('falla al arrancar si no hay TicketAttachmentMediaPort (sin @Optional)', async () => {
      await expect(
        Test.createTestingModule({ providers: [AssuranceMigrationImportAdapter] }).compile(),
      ).rejects.toThrow(/TicketAttachmentMediaPort/);
    });

    it('arranca con el puerto de medios registrado', async () => {
      const moduleRef = await Test.createTestingModule({
        providers: [
          AssuranceMigrationImportAdapter,
          { provide: TicketAttachmentMediaPort, useValue: mediaPort() },
        ],
      }).compile();
      expect(moduleRef.get(AssuranceMigrationImportAdapter)).toBeInstanceOf(
        AssuranceMigrationImportAdapter,
      );
    });
  });

  describe('retireBatchAttachments', () => {
    it('borra los adjuntos del lote acotando por tenant_id', async () => {
      const media = mediaPort();
      const adapter = new AssuranceMigrationImportAdapter(media as never);
      const query = jest
        .fn()
        .mockResolvedValueOnce([{ id: 'att-1', media_asset_id: 'asset-1', imported: true }])
        .mockResolvedValueOnce([]);

      await expect(adapter.retireBatchAttachments(writeCtx(query))).resolves.toEqual({
        attachments: 1,
        manual: 0,
        mediaAssetIds: ['asset-1'],
      });
      const [sql, params] = query.mock.calls[1] as [string, unknown[]];
      expect(sql).toMatch(/DELETE FROM ticket_comment_attachments/);
      expect(sql).toMatch(/tenant_id = \$1/);
      expect(params).toEqual([TENANT, ['att-1']]);
    });
  });

  describe('refreshImportedAuthors — adjuntos importados (M3)', () => {
    function refreshQuery(attachments: Array<{ id: string; uploaded_by: string }>) {
      return jest.fn(async (sql: string, _params?: unknown[]) => {
        if (sql.includes('FROM support_tickets')) {
          return [{ assigned: ANA, created_by: ANA }];
        }
        if (sql.includes('FROM ticket_comments')) {
          return [
            {
              id: COMMENT,
              body: 'Abre',
              created_at: new Date('2023-03-01T00:00:00Z'),
              author: IMPORTER,
            },
          ];
        }
        if (sql.includes('FROM ticket_comment_attachments')) return attachments;
        return [];
      });
    }

    it('pasa al autor del comentario los adjuntos importados que siguen a nombre de quien importó', async () => {
      const adapter = new AssuranceMigrationImportAdapter(mediaPort() as never);
      const query = refreshQuery([
        { id: 'att-1', uploaded_by: IMPORTER },
        { id: 'att-2', uploaded_by: OTRO },
        { id: 'att-3', uploaded_by: ANA },
      ]);

      const result = await adapter.refreshImportedAuthors(
        { ...(writeCtx(query) as object), importerIds: [IMPORTER] } as never,
        [
          {
            ticketId: TICKET,
            assignedUserId: null,
            createdByUserId: null,
            comments: [
              {
                body: 'Abre',
                createdAt: '2023-03-01T00:00:00Z',
                authorUserId: ANA,
                authorKind: 'STAFF',
              },
            ],
            history: [],
          },
        ],
      );

      const select = query.mock.calls.find(([sql]) =>
        String(sql).includes('FROM ticket_comment_attachments'),
      ) as [string, unknown[]];
      expect(select[0]).toMatch(/tenant_id = \$1/);
      expect(select[0]).toMatch(/import_batch_id = \$3/);
      expect(select[1]).toEqual([TENANT, COMMENT, BATCH]);
      const update = query.mock.calls.find(([sql]) =>
        String(sql).includes('UPDATE ticket_comment_attachments'),
      ) as [string, unknown[]];
      expect(update[0]).toMatch(/SET uploaded_by_user_id = \$3::uuid/);
      expect(update[0]).toMatch(/tenant_id = \$1/);
      expect(update[1]).toEqual([TENANT, ['att-1'], ANA]);
      expect(result.comments).toBe(1);
      // El adjunto que alguien cambió después se respeta y se cuenta.
      expect(result.respected).toBe(1);
      expect(result.changes).toContainEqual({
        entity: 'TICKET_COMMENT_ATTACHMENT',
        id: 'att-1',
        field: 'uploaded_by_user_id',
        from: IMPORTER,
        to: ANA,
      });
    });

    it('sin adjuntos importados en el comentario no emite UPDATE de adjuntos', async () => {
      const adapter = new AssuranceMigrationImportAdapter(mediaPort() as never);
      const query = refreshQuery([]);
      await adapter.refreshImportedAuthors(
        { ...(writeCtx(query) as object), importerIds: [IMPORTER] } as never,
        [
          {
            ticketId: TICKET,
            assignedUserId: null,
            createdByUserId: null,
            comments: [
              {
                body: 'Abre',
                createdAt: '2023-03-01T00:00:00Z',
                authorUserId: ANA,
                authorKind: 'STAFF',
              },
            ],
            history: [],
          },
        ],
      );
      expect(
        query.mock.calls.some(([sql]) => String(sql).includes('UPDATE ticket_comment_attachments')),
      ).toBe(false);
    });
  });

  describe('createImportedAttachment — motivos de no importación (M4)', () => {
    it(`EXCEDE_MAXIMO_POR_COMENTARIO con ${TICKET_ATTACHMENTS_MAX_PER_COMMENT} adjuntos ya en el comentario, sin validar ni subir`, async () => {
      const media = mediaPort();
      const adapter = new AssuranceMigrationImportAdapter(media as never);
      const query = jest
        .fn()
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([{ total: TICKET_ATTACHMENTS_MAX_PER_COMMENT }]);

      await expect(
        adapter.createImportedAttachment(writeCtx(query), attachmentInput),
      ).resolves.toEqual({ status: 'SKIPPED', reason: 'EXCEDE_MAXIMO_POR_COMENTARIO' });
      expect(media.inspect).not.toHaveBeenCalled();
      expect(media.store).not.toHaveBeenCalled();
    });

    it.each([
      ['TAMANO_EXCEDIDO', 'TAMANO_EXCEDIDO'],
      ['FIRMA_NO_COINCIDE', 'TIPO_NO_PERMITIDO'],
      ['TIPO_NO_PERMITIDO', 'TIPO_NO_PERMITIDO'],
      ['ARCHIVO_VACIO', 'ARCHIVO_AUSENTE'],
    ] as const)('rechazo %s de medios → motivo %s, sin subir', async (code, reason) => {
      const media = mediaPort({ ok: false, code, message: 'rechazado' });
      const adapter = new AssuranceMigrationImportAdapter(media as never);
      const query = jest
        .fn()
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([{ total: 0 }]);

      await expect(
        adapter.createImportedAttachment(writeCtx(query), attachmentInput),
      ).resolves.toEqual({ status: 'SKIPPED', reason });
      expect(media.store).not.toHaveBeenCalled();
      expect(query).toHaveBeenCalledTimes(2);
    });
  });

  describe('historial y comentarios del cliente (ola B)', () => {
    const EVENTS = [
      {
        type: 'STATUS_CHANGED' as const,
        occurredAt: '2023-03-01T00:00:00Z',
        actorUserId: ANA,
        payload: { from: 'OPEN', to: 'PENDING_CUSTOMER' },
      },
      {
        type: 'ASSIGNED' as const,
        occurredAt: '2023-03-02T00:00:00Z',
        actorUserId: null,
        payload: { assignedUserId: ANA },
      },
      {
        type: 'CLOSED' as const,
        occurredAt: '2023-03-03T00:00:00Z',
        actorUserId: null,
        payload: { from: 'PENDING_CUSTOMER', to: 'CLOSED' },
      },
    ];
    const baseInput = {
      externalId: 'uisp:ticket:9',
      sourceId: '9',
      subscriberId: 'sub-1',
      subject: 'Sin servicio',
      status: 'CLOSED' as const,
      createdAt: null,
      comments: [],
    };
    const calls = (query: jest.Mock, needle: string) =>
      query.mock.calls.filter(([sql]) => String(sql).includes(needle)) as Array<
        [string, unknown[]]
      >;

    function createQuery() {
      return jest.fn(async (sql: string) => {
        if (sql.includes('INSERT INTO support_tickets')) return [{ id: TICKET }];
        if (sql.includes('INSERT INTO ticket_comments')) return [{ id: COMMENT }];
        return [];
      });
    }

    it('createImportedTicket inserta un evento por cada entrada de history con el lote', async () => {
      const adapter = new AssuranceMigrationImportAdapter(mediaPort() as never);
      const query = createQuery();
      await adapter.createImportedTicket(writeCtx(query), { ...baseInput, history: EVENTS });
      const inserts = calls(query, 'INSERT INTO ticket_timeline_events');
      expect(inserts).toHaveLength(3);
      expect(inserts[0]![0].replace(/\s+/g, ' ')).toMatch(
        /\( ticket_id, tenant_id, event_type, payload, actor_user_id, occurred_at, import_batch_id\)/,
      );
      expect(inserts[0]![0]).toMatch(/\$3::ticket_timeline_event_type/);
      expect(inserts.map(([, params]) => params)).toEqual([
        [
          TICKET,
          TENANT,
          'STATUS_CHANGED',
          JSON.stringify(EVENTS[0]!.payload),
          ANA,
          EVENTS[0]!.occurredAt,
          BATCH,
        ],
        [
          TICKET,
          TENANT,
          'ASSIGNED',
          JSON.stringify(EVENTS[1]!.payload),
          null,
          EVENTS[1]!.occurredAt,
          BATCH,
        ],
        [
          TICKET,
          TENANT,
          'CLOSED',
          JSON.stringify(EVENTS[2]!.payload),
          null,
          EVENTS[2]!.occurredAt,
          BATCH,
        ],
      ]);
    });

    it('createImportedTicket sin history no inserta eventos', async () => {
      const adapter = new AssuranceMigrationImportAdapter(mediaPort() as never);
      const query = createQuery();
      await adapter.createImportedTicket(writeCtx(query), baseInput);
      expect(calls(query, 'INSERT INTO ticket_timeline_events')).toHaveLength(0);
    });

    it('comentario CUSTOMER: author_kind CUSTOMER y sin autor (no cae en quien importa); STAFF sin autor sí', async () => {
      const adapter = new AssuranceMigrationImportAdapter(mediaPort() as never);
      const query = createQuery();
      await adapter.createImportedTicket(writeCtx(query), {
        ...baseInput,
        comments: [
          { body: 'Del cliente', internal: false, createdAt: null, authorKind: 'CUSTOMER' },
          { body: 'Del personal', internal: false, createdAt: null, authorKind: 'STAFF' },
          { body: 'Sin tipo', internal: true, createdAt: null },
        ],
      });
      const inserts = calls(query, 'INSERT INTO ticket_comments');
      expect(inserts[0]![0]).toMatch(/author_kind/);
      expect(inserts[0]![1]).toEqual([
        TICKET,
        TENANT,
        'Del cliente',
        false,
        null,
        null,
        'CUSTOMER',
      ]);
      expect(inserts[1]![1]).toEqual([
        TICKET,
        TENANT,
        'Del personal',
        false,
        IMPORTER,
        null,
        'STAFF',
      ]);
      expect(inserts[2]![1]).toEqual([TICKET, TENANT, 'Sin tipo', true, IMPORTER, null, 'STAFF']);
    });

    function refreshQuery(stored: Array<{ id: string; body: string; author: string | null }> = []) {
      return jest.fn(async (sql: string, _params?: unknown[]) => {
        if (sql.includes('FROM support_tickets')) return [{ assigned: ANA, created_by: ANA }];
        if (sql.includes('FROM ticket_comments')) {
          return stored.map((row) => ({
            ...row,
            created_at: new Date('2023-03-01T00:00:00Z'),
          }));
        }
        return [];
      });
    }
    const refreshCtx = (query: jest.Mock) =>
      ({ ...(writeCtx(query) as object), importerIds: [IMPORTER] }) as never;
    const noChange = {
      ticketId: TICKET,
      assignedUserId: null,
      createdByUserId: null,
      comments: [],
    };

    it('refresh reconstruye los eventos del lote aunque no haya autores que cambiar', async () => {
      const adapter = new AssuranceMigrationImportAdapter(mediaPort() as never);
      const query = refreshQuery();
      const result = await adapter.refreshImportedAuthors(refreshCtx(query), [
        { ...noChange, history: EVENTS },
      ]);
      const [del] = calls(query, 'DELETE FROM ticket_timeline_events');
      expect(del![0].replace(/\s+/g, ' ')).toMatch(
        /WHERE ticket_id = \$1 AND tenant_id = \$2 AND import_batch_id = \$3/,
      );
      expect(del![1]).toEqual([TICKET, TENANT, BATCH]);
      expect(calls(query, 'INSERT INTO ticket_timeline_events')).toHaveLength(3);
      // El borrado va antes de la reinserción.
      const order = query.mock.calls.map(([sql]) => String(sql));
      expect(
        order.findIndex((sql) => sql.includes('DELETE FROM ticket_timeline_events')),
      ).toBeLessThan(order.findIndex((sql) => sql.includes('INSERT INTO ticket_timeline_events')));
      expect(result.events).toBe(3);
      expect(result.tickets).toBe(0);
      expect(result.comments).toBe(0);
      expect(result.changes).toEqual([]);
    });

    it('refresh cambia el creador si sigue a nombre del importador y respeta al que alguien cambió', async () => {
      const adapter = new AssuranceMigrationImportAdapter(mediaPort() as never);
      const withCreator = (createdBy: string) =>
        jest.fn(async (sql: string) =>
          sql.includes('FROM support_tickets') ? [{ assigned: ANA, created_by: createdBy }] : [],
        );
      const item = { ...noChange, createdByUserId: ANA, history: [] };

      const imported = withCreator(IMPORTER);
      const changed = await adapter.refreshImportedAuthors(refreshCtx(imported), [item]);
      expect(changed.tickets).toBe(1);
      expect(changed.changes).toEqual([
        expect.objectContaining({ field: 'created_by_user_id', from: IMPORTER, to: ANA }),
      ]);

      const edited = withCreator('99999999-9999-4999-8999-999999999999');
      const respected = await adapter.refreshImportedAuthors(refreshCtx(edited), [item]);
      expect(respected.tickets).toBe(0);
      expect(respected.respected).toBe(1);
    });

    it('refresh con history vacío borra los eventos del lote y no inserta', async () => {
      const adapter = new AssuranceMigrationImportAdapter(mediaPort() as never);
      const query = refreshQuery();
      const result = await adapter.refreshImportedAuthors(refreshCtx(query), [
        { ...noChange, history: [] },
      ]);
      expect(calls(query, 'DELETE FROM ticket_timeline_events')).toHaveLength(1);
      expect(calls(query, 'INSERT INTO ticket_timeline_events')).toHaveLength(0);
      expect(result.events).toBe(0);
    });

    const customerItem = {
      ...noChange,
      history: [],
      comments: [
        {
          body: 'Hola',
          createdAt: '2023-03-01T00:00:00Z',
          authorUserId: null,
          authorKind: 'CUSTOMER' as const,
        },
      ],
    };

    it('esperado CUSTOMER a nombre de quien importó: pasa a CUSTOMER sin usuario y lo registra', async () => {
      const adapter = new AssuranceMigrationImportAdapter(mediaPort() as never);
      const query = refreshQuery([{ id: COMMENT, body: 'Hola', author: IMPORTER }]);
      const result = await adapter.refreshImportedAuthors(refreshCtx(query), [customerItem]);
      const [update] = calls(query, 'UPDATE ticket_comments');
      expect(update![0]).toMatch(/author_kind = 'CUSTOMER'/);
      expect(update![0]).toMatch(/author_user_id = NULL/);
      expect(update![0]).toMatch(/tenant_id = \$2/);
      expect(update![1]).toEqual([COMMENT, TENANT]);
      expect(result.comments).toBe(1);
      expect(result.respected).toBe(0);
      expect(result.changes).toEqual([
        {
          entity: 'TICKET_COMMENT',
          id: COMMENT,
          field: 'author_user_id',
          from: IMPORTER,
          to: null,
        },
      ]);
      // Los adjuntos no tienen autor del cliente: no se tocan.
      expect(calls(query, 'ticket_comment_attachments')).toHaveLength(0);
    });

    it('esperado CUSTOMER que ya es CUSTOMER: no hace nada ni lo cuenta como respetado', async () => {
      const adapter = new AssuranceMigrationImportAdapter(mediaPort() as never);
      const query = refreshQuery([{ id: COMMENT, body: 'Hola', author: null }]);
      const result = await adapter.refreshImportedAuthors(refreshCtx(query), [customerItem]);
      expect(calls(query, 'UPDATE ticket_comments')).toHaveLength(0);
      expect(result).toMatchObject({ comments: 0, respected: 0, changes: [] });
    });

    it('esperado CUSTOMER a nombre de otra persona: se respeta', async () => {
      const adapter = new AssuranceMigrationImportAdapter(mediaPort() as never);
      const query = refreshQuery([{ id: COMMENT, body: 'Hola', author: OTRO }]);
      const result = await adapter.refreshImportedAuthors(refreshCtx(query), [customerItem]);
      expect(calls(query, 'UPDATE ticket_comments')).toHaveLength(0);
      expect(result).toMatchObject({ comments: 0, respected: 1, changes: [] });
    });
  });

  describe('revertBatch y revertBlockers (ola B)', () => {
    it('revertBatch borra primero los eventos importados del lote, acotado por tenant', async () => {
      const adapter = new AssuranceMigrationImportAdapter(mediaPort() as never);
      const query = jest.fn(async (sql: string, _params?: unknown[]) =>
        sql.includes('DELETE FROM support_tickets') ? [[{ id: TICKET }], 1] : [],
      );
      await expect(adapter.revertBatch(writeCtx(query))).resolves.toEqual({ tickets: 1 });
      const [first, second] = query.mock.calls as unknown as Array<[string, unknown[]]>;
      expect(first![0].replace(/\s+/g, ' ')).toMatch(
        /DELETE FROM ticket_timeline_events WHERE tenant_id = \$1 AND import_batch_id = \$2/,
      );
      expect(first![1]).toEqual([TENANT, BATCH]);
      expect(second![0]).toMatch(/DELETE FROM ticket_comments/);
    });

    it('revertBlockers solo cuenta como actividad los eventos sin import_batch_id', async () => {
      const adapter = new AssuranceMigrationImportAdapter(mediaPort() as never);
      const query = jest.fn(async () => [{ tickets: 0, work_orders: 0, activity: 0 }]);
      await adapter.revertBlockers({ manager: { query }, tenantId: TENANT } as never, BATCH, {
        subscriberIds: ['s1'],
        contractIds: [],
      } as never);
      const [sql] = query.mock.calls[0] as unknown as [string];
      expect(sql).toMatch(/FROM ticket_timeline_events e[\s\S]*AND e\.import_batch_id IS NULL/);
    });
  });

  describe('enlace de OT importada y bloqueos (ola D, E3)', () => {
    const OT = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
    const linkInput = {
      tenantId: TENANT,
      batchId: BATCH,
      ticketId: TICKET,
      workOrderId: OT,
      occurredAt: new Date('2024-03-09T15:00:00.000Z'),
      actorUserId: ANA,
    };
    const flat = (sql: string) => sql.replace(/\s+/g, ' ').replace(/\( /g, '(');

    it('inserta el enlace y el evento WORK_ORDER_LINKED con import_batch_id y payload { workOrderId }', async () => {
      const adapter = new AssuranceMigrationImportAdapter(mediaPort() as never);
      const query = jest.fn(async (sql: string, _params?: unknown[]) =>
        sql.includes('INSERT INTO ticket_work_order_links') ? [{ id: 'l1' }] : [],
      );

      const result = await adapter.linkImportedWorkOrder({ query } as never, linkInput);

      expect(result).toEqual({ linked: true });
      const [linkCall, eventCall] = query.mock.calls as unknown as Array<[string, unknown[]]>;
      expect(flat(linkCall![0])).toContain('INSERT INTO ticket_work_order_links');
      expect(flat(linkCall![0])).toContain('import_batch_id');
      expect(linkCall![1]).toEqual([TICKET, TENANT, OT, linkInput.occurredAt, ANA, BATCH]);
      expect(flat(eventCall![0])).toContain('INSERT INTO ticket_timeline_events');
      expect(flat(eventCall![0])).toContain("'WORK_ORDER_LINKED'");
      expect(eventCall![1]).toEqual([
        TICKET,
        TENANT,
        OT,
        JSON.stringify({ workOrderId: OT }),
        ANA,
        linkInput.occurredAt,
        BATCH,
      ]);
    });

    it('es idempotente: enlace y evento llevan NOT EXISTS por ticket + OT y no reporta enlace nuevo', async () => {
      const adapter = new AssuranceMigrationImportAdapter(mediaPort() as never);
      const query = jest.fn(async () => []);

      const result = await adapter.linkImportedWorkOrder({ query } as never, linkInput);

      expect(result).toEqual({ linked: false });
      const [linkSql, eventSql] = (query.mock.calls as unknown as Array<[string]>).map((c) =>
        flat(c[0]),
      );
      expect(linkSql).toMatch(
        /WHERE NOT EXISTS \(SELECT 1 FROM ticket_work_order_links WHERE tenant_id = \$2 AND ticket_id = \$1 AND work_order_id = \$3\)/,
      );
      expect(eventSql).toMatch(
        /WHERE NOT EXISTS \(SELECT 1 FROM ticket_timeline_events WHERE tenant_id = \$2 AND ticket_id = \$1 AND event_type = 'WORK_ORDER_LINKED' AND payload ->> 'workOrderId' = \$3\)/,
      );
    });

    it('revertBatch borra los enlaces del lote antes de borrar los tickets', async () => {
      const adapter = new AssuranceMigrationImportAdapter(mediaPort() as never);
      const query = jest.fn(async (sql: string, _params?: unknown[]) =>
        sql.includes('DELETE FROM support_tickets') ? [[{ id: TICKET }], 1] : [],
      );

      await adapter.revertBatch(writeCtx(query));

      const sqls = (query.mock.calls as unknown as Array<[string]>).map((c) => flat(c[0]));
      const linksAt = sqls.findIndex((q) =>
        /DELETE FROM ticket_work_order_links WHERE tenant_id = \$1 AND import_batch_id = \$2/.test(
          q,
        ),
      );
      const ticketsAt = sqls.findIndex((q) => q.includes('DELETE FROM support_tickets'));
      expect(linksAt).toBeGreaterThanOrEqual(0);
      expect(linksAt).toBeLessThan(ticketsAt);
      const linkParams = (query.mock.calls as unknown as Array<[string, unknown[]]>)[linksAt]![1];
      expect(linkParams).toEqual([TENANT, BATCH]);
    });

    it('el bloqueo ORDEN_DE_TRABAJO excluye los enlaces del propio lote (E3)', async () => {
      const adapter = new AssuranceMigrationImportAdapter(mediaPort() as never);
      const query = jest.fn(async (_sql: string, _params?: unknown[]) => [
        { tickets: 0, work_orders: 0, activity: 0 },
      ]);

      const blockers = await adapter.revertBlockers(
        { manager: { query }, tenantId: TENANT } as never,
        BATCH,
        { subscriberIds: ['s1'], contractIds: [] } as never,
      );

      const [sql, params] = query.mock.calls[0] as unknown as [string, unknown[]];
      expect(flat(sql)).toMatch(
        /FROM ticket_work_order_links l JOIN support_tickets t ON t\.id = l\.ticket_id WHERE t\.tenant_id = \$1 AND t\.import_batch_id = \$3 AND l\.import_batch_id IS DISTINCT FROM \$3/,
      );
      expect(params).toEqual([TENANT, ['s1'], BATCH, []]);
      expect(blockers).toEqual([]);
    });

    it('cuenta tickets y enlaces ajenos al lote que apuntan a OT del lote, sin doble conteo (M-2)', async () => {
      const adapter = new AssuranceMigrationImportAdapter(mediaPort() as never);
      const query = jest.fn(async () => [{ tickets: 0, work_orders: 2, activity: 0 }]);
      const ids = [OT, 'dddddddd-dddd-4ddd-8ddd-dddddddddddd'];

      const blockers = await adapter.revertBlockers(
        { manager: { query }, tenantId: TENANT } as never,
        BATCH,
        { subscriberIds: [], contractIds: [], workOrderIds: ids } as never,
      );

      const [sql, params] = query.mock.calls[0] as unknown as [string, unknown[]];
      expect(params).toEqual([TENANT, [], BATCH, ids]);
      // Tickets que no son del lote y llevan work_order_id de una OT del lote.
      expect(flat(sql)).toMatch(
        /FROM support_tickets WHERE tenant_id = \$1 AND import_batch_id IS DISTINCT FROM \$3 AND work_order_id = ANY\(\$4::uuid\[\]\)/,
      );
      // Enlaces de tickets ajenos al lote (los enlaces importados del propio lote no cuentan).
      expect(flat(sql)).toMatch(
        /FROM ticket_work_order_links l JOIN support_tickets t ON t\.id = l\.ticket_id WHERE t\.tenant_id = \$1 AND t\.import_batch_id IS DISTINCT FROM \$3 AND l\.work_order_id = ANY\(\$4::uuid\[\]\)/,
      );
      expect(blockers).toEqual([{ motivo: 'ORDEN_DE_TRABAJO', cantidad: 2 }]);
    });

    it('sin titulares ni contratos pero con OT del lote igual consulta', async () => {
      const adapter = new AssuranceMigrationImportAdapter(mediaPort() as never);
      const query = jest.fn(async () => [{ tickets: 0, work_orders: 1, activity: 0 }]);
      await expect(
        adapter.revertBlockers({ manager: { query }, tenantId: TENANT } as never, BATCH, {
          subscriberIds: [],
          contractIds: [],
          workOrderIds: [OT],
        } as never),
      ).resolves.toEqual([{ motivo: 'ORDEN_DE_TRABAJO', cantidad: 1 }]);
      expect(query).toHaveBeenCalledTimes(1);
    });

    it('sin titulares, contratos ni OT del lote no consulta', async () => {
      const adapter = new AssuranceMigrationImportAdapter(mediaPort() as never);
      const query = jest.fn();
      await expect(
        adapter.revertBlockers({ manager: { query }, tenantId: TENANT } as never, BATCH, {
          subscriberIds: [],
          contractIds: [],
        } as never),
      ).resolves.toEqual([]);
      expect(query).not.toHaveBeenCalled();
    });

    it('un enlace posterior (sin lote o de otro lote) sigue bloqueando', async () => {
      const adapter = new AssuranceMigrationImportAdapter(mediaPort() as never);
      const query = jest.fn(async () => [{ tickets: 0, work_orders: 2, activity: 0 }]);

      const blockers = await adapter.revertBlockers(
        { manager: { query }, tenantId: TENANT } as never,
        BATCH,
        { subscriberIds: ['s1'], contractIds: [] } as never,
      );

      expect(blockers).toEqual([{ motivo: 'ORDEN_DE_TRABAJO', cantidad: 2 }]);
    });
  });
});
