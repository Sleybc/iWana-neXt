import { TICKET_LIST_ORDERS, TicketListItemExtensionSchema } from '@iwana/shared';
import { TICKET_LIST_OPENAPI, TICKET_LIST_ORDER_QUERY_OPENAPI } from './ticket-list.openapi';

describe('ticket-list.openapi (spec MOD05 pestaña Soporte §16 B-1 a B-3)', () => {
  const item = (TICKET_LIST_OPENAPI.properties!['data'] as { items: Record<string, unknown> })
    .items as { required: string[]; properties: Record<string, { nullable?: boolean }> };

  it('cada ticket declara los campos del contrato compartido, todos requeridos; anulables salvo conteos', () => {
    for (const field of Object.keys(TicketListItemExtensionSchema.shape)) {
      expect(item.required).toContain(field);
      if (field === 'commentCount') continue;
      expect(item.properties[field]?.nullable).toBe(true);
    }
    expect(item.required).toEqual(expect.arrayContaining(['id', 'attachmentCount']));
  });

  // QA2 (bandeja §3 L, CA-13): el nombre del solicitante está declarado con el tope del contrato
  // y documenta la regla de nulo.
  it('requesterDisplayName: texto anulable de hasta 300, con la regla de nulo', () => {
    const field = item.properties['requesterDisplayName'] as {
      type: string;
      maxLength: number;
      nullable: boolean;
      description: string;
    };
    expect(field).toMatchObject({ type: 'string', maxLength: 300, nullable: true });
    const contract = TicketListItemExtensionSchema.shape.requesterDisplayName;
    expect(contract.safeParse('x'.repeat(300)).success).toBe(true);
    expect(contract.safeParse('x'.repeat(301)).success).toBe(false);
    expect(contract.safeParse(null).success).toBe(true);
    expect(field.description).toMatch(/crm.subscribers.read/u);
    expect(field.description).toMatch(/bloqueados/u);
  });

  // Vista dividida §4 (CA-9, CA-10): conteo entero ≥ 0 y extracto con el tope del contrato.
  it('commentCount y firstCommentExcerpt reflejan el contrato y la regla de internos', () => {
    expect(item.properties['commentCount']).toMatchObject({ type: 'integer', minimum: 0 });
    const excerpt = item.properties['firstCommentExcerpt'] as {
      maxLength: number;
      nullable: boolean;
      description: string;
    };
    expect(excerpt).toMatchObject({ type: 'string', maxLength: 200, nullable: true });
    expect(excerpt.description).toMatch(/internos/u);
    const contract = TicketListItemExtensionSchema.shape.firstCommentExcerpt;
    expect(contract.safeParse('x'.repeat(200)).success).toBe(true);
    expect(contract.safeParse('x'.repeat(201)).success).toBe(false);
  });

  it('no declara correo ni otros datos del responsable', () => {
    expect(JSON.stringify(TICKET_LIST_OPENAPI)).not.toMatch(/assignedUserEmail|email/u);
  });

  it('meta.total es entero y el orden expone los valores del contrato', () => {
    const meta = TICKET_LIST_OPENAPI.properties!['meta'] as {
      required: string[];
      properties: Record<string, { type: string }>;
    };
    expect(meta.required).toContain('total');
    expect(meta.properties['total']?.type).toBe('integer');
    expect(TICKET_LIST_ORDER_QUERY_OPENAPI.enum).toEqual([...TICKET_LIST_ORDERS]);
    expect(TICKET_LIST_ORDER_QUERY_OPENAPI.default).toBe('recent');
  });

  it('D-6: cada ticket expone pqrCun como string de 16 dígitos o null', () => {
    expect(item.required).toContain('pqrCun');
    expect(item.properties['pqrCun']).toEqual(
      expect.objectContaining({ type: 'string', nullable: true, pattern: '^\\d{16}$' }),
    );
  });
});
