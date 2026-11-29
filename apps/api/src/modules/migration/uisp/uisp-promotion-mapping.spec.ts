import { SUBSCRIBER_NOTE_BODY_MAX_LENGTH } from '@iwana/shared';
import {
  amount,
  centsToMoney,
  civilDate,
  contractDates,
  contractStatus,
  documentKind,
  DOCUMENT_KEY,
  importedClientNote,
  NOTE_EXTRA_DOCUMENT_LABEL,
  SAFE_ID,
  STRATUM_KEY,
  individualPrice,
  instant,
  invoiceLines,
  invoiceServiceId,
  isPdf,
  paymentCovers,
  serviceAddress,
  serviceAlias,
  subscriberContacts,
  suspensionPeriods,
  ticketCommentEntries,
  ticketComments,
  ticketHistoryEntries,
  ticketStatus,
  UISP_IMPORTED_NOTE_HEADER,
} from './uisp-promotion-mapping';

describe('uisp-promotion-mapping (ADR-110 D3, D5; spec §3.2)', () => {
  describe('subscriberContacts', () => {
    const principal = {
      email: ' titular@example.invalid ',
      phone: '3000000000',
      name: null,
      isContact: true,
      types: [{ id: 1, name: 'Cliente' }],
    };

    it('conserva el principal y lleva el segundo contacto al contacto alternativo', () => {
      const result = subscriberContacts({
        contacts: [
          principal,
          {
            email: 'esposa@example.invalid',
            phone: ' 3110000000 ',
            name: ' María Sintética ',
            isContact: false,
            types: [{ id: 2, name: 'General' }],
          },
        ],
      });
      expect(result).toEqual({
        email: 'titular@example.invalid',
        phone: '3000000000',
        altContactName: 'María Sintética',
        altContactPhone: '3110000000',
        primaryReceivesBillingNotices: false,
        additionalContacts: [
          { type: 'EMAIL', value: 'esposa@example.invalid' },
          { type: 'PHONE', value: '3110000000' },
        ],
      });
    });

    it('elige como principal el de isContact aunque no sea el primero', () => {
      const result = subscriberContacts({
        contacts: [{ phone: '3220000000', name: 'Hijo', isContact: false }, principal],
      });
      expect(result.phone).toBe('3000000000');
      expect(result.altContactName).toBe('Hijo');
      expect(result.altContactPhone).toBe('3220000000');
    });

    it('sin isContact toma el primero como principal (comportamiento previo)', () => {
      const result = subscriberContacts({
        contacts: [
          { email: 'a@example.invalid', phone: '3000000001' },
          { phone: '3000000002', name: 'Otro' },
        ],
      });
      expect(result.email).toBe('a@example.invalid');
      expect(result.phone).toBe('3000000001');
      expect(result.altContactPhone).toBe('3000000002');
    });

    it('el alternativo es el primer secundario con teléfono distinto; los demás no se pierden', () => {
      const result = subscriberContacts({
        contacts: [
          principal,
          { email: 'solo-correo@example.invalid', phone: null, name: 'Sin teléfono' },
          { email: 'TITULAR@example.invalid', phone: '3000000000', name: 'Duplicado' },
          { email: null, phone: '3330000000', name: 'Tercero' },
          { email: null, phone: '3440000000', name: 'Cuarto' },
        ],
      });
      expect(result.altContactName).toBe('Tercero');
      expect(result.altContactPhone).toBe('3330000000');
      expect(result.additionalContacts).toEqual([
        { type: 'EMAIL', value: 'solo-correo@example.invalid' },
        { type: 'PHONE', value: '3330000000' },
        { type: 'PHONE', value: '3440000000' },
      ]);
    });

    it('sin secundarios con teléfono deja el alternativo vacío', () => {
      expect(subscriberContacts({ contacts: [principal] })).toEqual({
        email: 'titular@example.invalid',
        phone: '3000000000',
        altContactName: null,
        altContactPhone: null,
        primaryReceivesBillingNotices: false,
        additionalContacts: [],
      });
      expect(subscriberContacts({})).toEqual({
        email: null,
        phone: null,
        altContactName: null,
        altContactPhone: null,
        primaryReceivesBillingNotices: false,
        additionalContacts: [],
      });
      expect(subscriberContacts({ contacts: [null, 'x', principal] }).phone).toBe('3000000000');
    });

    it('recorta a las longitudes de las columnas', () => {
      const result = subscriberContacts({
        contacts: [principal, { phone: '9'.repeat(40), name: 'N'.repeat(200) }],
      });
      expect(result.altContactPhone).toHaveLength(30);
      expect(result.altContactName).toHaveLength(160);
    });

    it('el aviso de facturación del principal se informa aparte', () => {
      expect(
        subscriberContacts({ contacts: [{ ...principal, isBilling: true }] })
          .primaryReceivesBillingNotices,
      ).toBe(true);
      expect(subscriberContacts({ contacts: [principal] }).primaryReceivesBillingNotices).toBe(
        false,
      );
      expect(
        subscriberContacts({ contacts: [{ ...principal, isBilling: false }] })
          .primaryReceivesBillingNotices,
      ).toBe(false);
    });

    it('marca los contactos secundarios con isBilling y omite la propiedad si no', () => {
      const result = subscriberContacts({
        contacts: [
          principal,
          { email: 'cobro@example.invalid', phone: '3110000000', name: 'Pago', isBilling: true },
          { email: 'otro@example.invalid', phone: null, name: 'Otro', isBilling: false },
        ],
      });
      expect(result.additionalContacts).toEqual([
        { type: 'EMAIL', value: 'cobro@example.invalid', receivesBillingNotices: true },
        { type: 'PHONE', value: '3110000000', receivesBillingNotices: true },
        { type: 'EMAIL', value: 'otro@example.invalid' },
      ]);
      expect(result.additionalContacts[2]).not.toHaveProperty('receivesBillingNotices');
    });

    it('con el mismo correo en dos secundarios, basta que uno tenga isBilling', () => {
      const result = subscriberContacts({
        contacts: [
          principal,
          { email: 'Compartido@example.invalid', phone: null, name: 'Uno' },
          { email: 'compartido@example.invalid', phone: null, name: 'Dos', isBilling: true },
        ],
      });
      expect(result.additionalContacts).toEqual([
        { type: 'EMAIL', value: 'Compartido@example.invalid', receivesBillingNotices: true },
      ]);
    });

    it('un secundario con el valor del principal no marca al principal ni agrega entradas', () => {
      const result = subscriberContacts({
        contacts: [
          principal,
          { email: 'titular@example.invalid', phone: null, name: 'Copia', isBilling: true },
        ],
      });
      expect(result.primaryReceivesBillingNotices).toBe(false);
      expect(result.additionalContacts).toEqual([]);
    });

    it('el nombre de los secundarios distintos del alterno no sale en ningún campo', () => {
      const result = subscriberContacts({
        contacts: [
          principal,
          { phone: '3110000000', name: 'Alterno Visible', isBilling: true },
          { email: 'x@example.invalid', phone: null, name: 'Nombre Secreto', isBilling: true },
        ],
      });
      const serialized = JSON.stringify(result);
      expect(serialized).toContain('Alterno Visible');
      expect(serialized).not.toContain('Nombre Secreto');
    });
  });

  describe('importedClientNote', () => {
    const base = { id: 9001 };

    it('arma encabezado, nota y atributos con id del cliente', () => {
      const result = importedClientNote({
        ...base,
        note: '  Cliente con portón azul  ',
        attributes: [{ key: 'referencia', name: 'Referencia', value: 'Torre 2' }],
      });
      expect(result).toEqual({
        externalId: 'uisp:client_note:9001',
        body: `${UISP_IMPORTED_NOTE_HEADER}\nCliente con portón azul\n\nReferencia: Torre 2`,
        truncated: false,
      });
      expect(UISP_IMPORTED_NOTE_HEADER).toBe('Importada de UISP');
    });

    it('excluye cédula y estrato sin distinguir mayúsculas y omite valores vacíos o no escalares', () => {
      const result = importedClientNote({
        ...base,
        attributes: [
          { key: 'cedula', name: 'Cédula', value: '123' },
          { key: 'Estrato', name: 'Estrato', value: '3' },
          { key: 'a', name: 'Nulo', value: null },
          { key: 'b', name: 'Vacío', value: '' },
          { key: 'c', name: 'Blanco', value: '  ' },
          { key: 'd', name: 'Objeto', value: { x: 1 } },
          { key: 'e', name: '  ', value: 'sin nombre' },
          { key: 'f', value: 'sin nombre' },
          { key: 'g', name: 'Número', value: 5 },
          { key: 'h', name: 'Booleano', value: true },
          { key: 'i', name: 'Falso', value: false },
        ],
      });
      expect(result?.body).toBe(
        `${UISP_IMPORTED_NOTE_HEADER}\nBooleano: true\nFalso: false\nNúmero: 5`,
      );
    });

    it('excluye todo atributo que la simulación toma como documento o estrato', () => {
      const result = importedClientNote({
        ...base,
        attributes: [
          { key: 'documento', name: 'Documento', value: '123' },
          { key: 'x', name: 'Cédula de ciudadanía', value: '456' },
          { key: 'nit', name: 'NIT', value: '900' },
          { key: 'y', name: 'Estrato social', value: '2' },
          { key: 'referencia', name: 'Referencia', value: 'Torre 2' },
        ],
      });
      expect(result?.body).toBe(`${UISP_IMPORTED_NOTE_HEADER}\nReferencia: Torre 2`);
    });

    it.each([
      'CC',
      'C.C.',
      'C. C.',
      'Pasaporte',
      'NUIP',
      'Tarjeta de identidad',
      'T.I.',
      'RUT',
      'Cédula de extranjería',
      'CE',
      'cc cliente',
    ])('excluye de la nota el atributo de identificación «%s»', (name) => {
      const result = importedClientNote({
        ...base,
        attributes: [
          { key: 'k', name, value: '123456' },
          { key: 'referencia', name: 'Referencia', value: 'Torre 2' },
        ],
      });
      expect(result?.body).toBe(`${UISP_IMPORTED_NOTE_HEADER}\nReferencia: Torre 2`);
    });

    it.each(['Acceso', 'Recepción', 'Cerca de', 'Ruta', 'Tipo de cliente', 'Piscina', 'Placer'])(
      'conserva en la nota el atributo «%s» (sin falsos positivos)',
      (name) => {
        expect(NOTE_EXTRA_DOCUMENT_LABEL.test(name)).toBe(false);
        const result = importedClientNote({
          ...base,
          attributes: [{ key: 'k', name, value: 'valor' }],
        });
        expect(result?.body).toBe(`${UISP_IMPORTED_NOTE_HEADER}\n${name}: valor`);
      },
    );

    it('las expresiones compartidas son las de la simulación', () => {
      expect(DOCUMENT_KEY.test('x Cédula de ciudadanía')).toBe(true);
      expect(STRATUM_KEY.test('Estrato')).toBe(true);
      expect(SAFE_ID.test('abc-1')).toBe(true);
      expect(SAFE_ID.test('a b')).toBe(false);
    });

    it('un id que no cumple SAFE_ID no genera nota', () => {
      expect(importedClientNote({ id: 'a b', note: 'Hola' })).toBeNull();
      expect(importedClientNote({ id: 'x:y', note: 'Hola' })).toBeNull();
      expect(importedClientNote({ id: 'a'.repeat(65), note: 'Hola' })).toBeNull();
      expect(importedClientNote({ id: { a: 1 }, note: 'Hola' })).toBeNull();
    });

    it('ordena los atributos por nombre con localeCompare es', () => {
      const result = importedClientNote({
        ...base,
        attributes: [
          { key: 'z', name: 'Zona', value: '1' },
          { key: 'a', name: 'Ángulo', value: '2' },
          { key: 'b', name: 'Barrio', value: '3' },
        ],
      });
      expect(result?.body).toBe(`${UISP_IMPORTED_NOTE_HEADER}\nÁngulo: 2\nBarrio: 3\nZona: 1`);
    });

    it('sin nota ni atributos útiles no hay nota', () => {
      expect(importedClientNote(base)).toBeNull();
      expect(importedClientNote({ ...base, note: '   ' })).toBeNull();
      expect(importedClientNote({ ...base, note: 42 })).toBeNull();
      expect(importedClientNote({ ...base, note: null, attributes: [] })).toBeNull();
      expect(
        importedClientNote({
          ...base,
          attributes: [{ key: 'estrato', name: 'Estrato', value: '3' }],
        }),
      ).toBeNull();
    });

    it('solo atributos: sin línea en blanco intermedia', () => {
      const result = importedClientNote({
        ...base,
        attributes: [{ key: 'referencia', name: 'Referencia', value: 'Torre 2' }],
      });
      expect(result?.body).toBe(`${UISP_IMPORTED_NOTE_HEADER}\nReferencia: Torre 2`);
    });

    it('solo nota: sin línea en blanco final', () => {
      expect(importedClientNote({ ...base, note: 'Hola' })?.body).toBe(
        `${UISP_IMPORTED_NOTE_HEADER}\nHola`,
      );
    });

    it('corta al tope y marca truncated; justo en el tope no', () => {
      const long = importedClientNote({ ...base, note: 'x'.repeat(2100) });
      expect(long?.body).toHaveLength(SUBSCRIBER_NOTE_BODY_MAX_LENGTH);
      expect(long?.truncated).toBe(true);
      const exact = importedClientNote({
        ...base,
        note: 'x'.repeat(SUBSCRIBER_NOTE_BODY_MAX_LENGTH - UISP_IMPORTED_NOTE_HEADER.length - 1),
      });
      expect(exact?.body).toHaveLength(SUBSCRIBER_NOTE_BODY_MAX_LENGTH);
      expect(exact?.truncated).toBe(false);
    });

    it('acepta id de texto y sin id no hay nota', () => {
      expect(importedClientNote({ id: 'abc-1', note: 'Hola' })?.externalId).toBe(
        'uisp:client_note:abc-1',
      );
      expect(importedClientNote({ note: 'Hola' })).toBeNull();
      expect(importedClientNote({ id: '  ', note: 'Hola' })).toBeNull();
      expect(importedClientNote(null)).toBeNull();
    });
  });

  it('civilDate toma la fecha civil de UISP y descarta fechas imposibles', () => {
    expect(civilDate('2023-02-01T00:00:00-0500')).toBe('2023-02-01');
    expect(civilDate('2023-02-30')).toBeNull();
    expect(civilDate('ayer')).toBeNull();
    expect(civilDate(20230201)).toBeNull();
  });

  it('instant y amount normalizan o devuelven null', () => {
    expect(instant('2023-03-01T00:00:00-0500')).toBe('2023-03-01T05:00:00.000Z');
    expect(instant('x')).toBeNull();
    expect(instant(null)).toBeNull();
    expect(amount('80.005')).toBe(80.01);
    expect(amount('')).toBeNull();
    expect(amount('abc')).toBeNull();
    expect(amount(undefined)).toBeNull();
  });

  it('centsToMoney conserva el signo y los centavos', () => {
    expect(centsToMoney(8000)).toBe('80.00');
    expect(centsToMoney(-8005)).toBe('-80.05');
    expect(centsToMoney(0)).toBe('0.00');
  });

  it('contractStatus: 1 activo, 3 suspendido, 2/5/8 terminado, resto borrador', () => {
    expect(contractStatus(1)).toBe('ACTIVE');
    expect(contractStatus('3')).toBe('SUSPENDED');
    for (const status of [2, 5, 8]) expect(contractStatus(status)).toBe('TERMINATED');
    expect(contractStatus(0)).toBe('DRAFT');
    expect(contractStatus(undefined)).toBe('DRAFT');
  });

  it('suspensionPeriods ignora inicios inválidos y fines anteriores al inicio', () => {
    expect(
      suspensionPeriods({
        suspensionPeriods: [
          { startDate: '2023-05-01', endDate: '2023-05-10' },
          { startDate: '2023-06-10', endDate: '2023-06-01' },
          { startDate: 'mal' },
          { startDate: '2023-07-01' },
        ],
      }),
    ).toEqual([
      { startDate: '2023-05-01', endDate: '2023-05-10' },
      { startDate: '2023-06-10', endDate: null },
      { startDate: '2023-07-01', endDate: null },
    ]);
    expect(suspensionPeriods(null)).toEqual([]);
  });

  it('fechas, precio individual, dirección y alias del servicio', () => {
    expect(contractDates({ invoicingStart: '2022-02-01', activeTo: '2024-01-31' })).toEqual({
      startDate: '2022-02-01',
      endDate: '2024-01-31',
    });
    expect(
      contractDates({ activeFrom: '2022-01-15', invoicingStart: '2022-02-01' }).startDate,
    ).toBe('2022-01-15');
    expect(individualPrice({ individualPrice: '75.5' })).toBe(75.5);
    expect(individualPrice({ individualPrice: -1 })).toBeNull();
    expect(individualPrice({})).toBeNull();
    expect(serviceAddress({ street1: ' Calle 1 ' })).toBe('Calle 1');
    expect(serviceAddress({ fullAddress: 'Completa', street1: 'Corta' })).toBe('Completa');
    expect(serviceAlias({ name: '  ' })).toBeNull();
  });

  it('invoiceLines usa los renglones válidos o uno solo por el total', () => {
    expect(
      invoiceLines(
        {
          items: [
            { label: 'Servicio', price: 80, quantity: 1, total: 80 },
            { label: 'Malo', total: 'x' },
            { total: 5 },
          ],
        },
        85,
      ),
    ).toEqual([
      { description: 'Servicio', quantity: 1, unitPrice: 80, total: 80 },
      { description: 'Concepto importado', quantity: 1, unitPrice: 5, total: 5 },
    ]);
    expect(invoiceLines({}, 40)).toEqual([
      { description: 'Factura importada', quantity: 1, unitPrice: 40, total: 40 },
    ]);
  });

  it('invoiceServiceId toma el primer serviceId seguro', () => {
    expect(invoiceServiceId({ items: [{ serviceId: '../x' }, { serviceId: 77 }] })).toBe('77');
    expect(invoiceServiceId({ items: [] })).toBeNull();
  });

  it('paymentCovers ignora notas crédito y montos no positivos', () => {
    expect(
      paymentCovers({
        paymentCovers: [
          { invoiceId: 10, amount: 80 },
          { creditNoteId: 3, amount: 5 },
          { invoiceId: 11, amount: 0 },
        ],
      }),
    ).toEqual([{ invoiceId: '10', amount: 80 }]);
  });

  it('paymentCovers salta toda cobertura con creditNoteId o refundId, aunque traiga invoiceId (CA-A4)', () => {
    expect(
      paymentCovers({
        paymentCovers: [
          { invoiceId: 10, creditNoteId: 9, amount: 10 },
          { invoiceId: 11, refundId: 4, amount: 20 },
          { invoiceId: 12, creditNoteId: null, refundId: null, amount: 30 },
          { invoiceId: 13, creditNoteId: 0, amount: 40 },
        ],
      }),
    ).toEqual([{ invoiceId: '12', amount: 30 }]);
  });

  it('ticketStatus y ticketComments respetan public (privado → interno)', () => {
    expect(ticketStatus(2)).toBe('PENDING_CUSTOMER');
    expect(ticketStatus(3)).toBe('CLOSED');
    expect(ticketStatus(0)).toBe('OPEN');
    const raw = {
      public: true,
      activity: [
        { public: true, comment: { body: 'Visible' }, createdAt: '2023-03-01T00:00:00Z' },
        { public: false, comment: { body: 'Privado' } },
        { public: true, comment: { body: '   ' } },
        { public: true },
      ],
    };
    expect(ticketComments(raw)).toEqual([
      {
        body: 'Visible',
        internal: false,
        createdAt: '2023-03-01T00:00:00.000Z',
        authorKind: 'CUSTOMER',
      },
      { body: 'Privado', internal: true, createdAt: null, authorKind: 'CUSTOMER' },
    ]);
    // Un ticket no público deja todos sus comentarios internos.
    expect(ticketComments({ ...raw, public: false }).every((c) => c.internal)).toBe(true);
  });

  it('ticketComments importa con texto vacío el comentario que solo trae adjuntos (D4)', () => {
    const raw = {
      public: true,
      activity: [
        { public: true, comment: { body: '  ', attachments: [{ id: 1, filename: 'acta.pdf' }] } },
        { public: true, comment: { body: null, attachments: [] } },
        { public: true, comment: { attachments: [{ id: 2, filename: 'foto.jpg' }] } },
      ],
    };
    expect(ticketComments(raw)).toEqual([
      { body: '', internal: false, createdAt: null, authorKind: 'CUSTOMER' },
      { body: '', internal: false, createdAt: null, authorKind: 'CUSTOMER' },
    ]);
  });

  it('ticketCommentEntries marca CUSTOMER al comentario sin userId y STAFF al que lo trae', () => {
    const entries = ticketCommentEntries({
      activity: [
        { comment: { body: 'a' } },
        { userId: null, comment: { body: 'b' } },
        { userId: 5, comment: { body: 'c' } },
      ],
    });
    expect(entries.map((e) => e.comment.authorKind)).toEqual(['CUSTOMER', 'CUSTOMER', 'STAFF']);
  });

  describe('ticketHistoryEntries', () => {
    const at = (day: number) => `2024-01-0${day}T10:00:00-0500`;
    const iso = (day: number) => new Date(at(day)).toISOString();
    const accept = {
      activity: [
        { id: 1, userId: 7, createdAt: at(1), assignment: { assignedUserId: 11 } },
        { id: 2, userId: 8, createdAt: at(2), assignment: { assignedUserId: 12 } },
        { id: 3, userId: 8, createdAt: at(3), statusChange: { status: 3 } },
      ],
    };

    it('caso de aceptación: asignación, reasignación y cierre en orden', () => {
      expect(ticketHistoryEntries(accept)).toEqual([
        {
          kind: 'ASSIGNMENT',
          type: 'ASSIGNED',
          userId: 7,
          previousAssignee: undefined,
          assignee: 11,
          occurredAt: iso(1),
        },
        {
          kind: 'ASSIGNMENT',
          type: 'REASSIGNED',
          userId: 8,
          previousAssignee: 11,
          assignee: 12,
          occurredAt: iso(2),
        },
        { kind: 'STATUS', type: 'CLOSED', userId: 8, from: null, to: 'CLOSED', occurredAt: iso(3) },
      ]);
    });

    it('activity en orden inverso da el mismo resultado que en orden cronológico', () => {
      const reversed = { activity: [...accept.activity].reverse() };
      expect(ticketHistoryEntries(reversed)).toEqual(ticketHistoryEntries(accept));
    });

    it('un empate de fecha conserva el orden de activity', () => {
      const raw = {
        activity: [11, 12].map((assignedUserId, i) => ({
          id: i,
          userId: i,
          createdAt: at(1),
          assignment: { assignedUserId },
        })),
      };
      const entries = ticketHistoryEntries(raw);
      expect(entries.map((e) => e.type)).toEqual(['ASSIGNED', 'REASSIGNED']);
      expect(entries[1]).toMatchObject({ previousAssignee: 11, assignee: 12 });
    });

    it('cadena de estados 0 → 2 → 3', () => {
      const raw = {
        activity: [0, 2, 3].map((status, i) => ({
          userId: 1,
          createdAt: at(i + 1),
          statusChange: { status },
        })),
      };
      const entries = ticketHistoryEntries(raw);
      expect(
        entries.map((e) => [e.type, (e as { from: unknown }).from, (e as { to: unknown }).to]),
      ).toEqual([
        ['STATUS_CHANGED', null, 'OPEN'],
        ['STATUS_CHANGED', 'OPEN', 'PENDING_CUSTOMER'],
        ['CLOSED', 'PENDING_CUSTOMER', 'CLOSED'],
      ]);
    });

    it('omite el cambio 0 → 1 porque ambos son OPEN', () => {
      const raw = {
        activity: [0, 1].map((status, i) => ({ createdAt: at(i + 1), statusChange: { status } })),
      };
      expect(ticketHistoryEntries(raw)).toHaveLength(1);
    });

    it.each([
      ['statusChange sin status', { createdAt: at(1), statusChange: {} }],
      ['status no numérico', { createdAt: at(1), statusChange: { status: 'x' } }],
      ['assignment sin assignedUserId', { createdAt: at(1), assignment: {} }],
      ['createdAt ausente', { statusChange: { status: 3 }, assignment: { assignedUserId: 1 } }],
      [
        'createdAt inválido',
        { createdAt: 'no-fecha', statusChange: { status: 3 }, assignment: { assignedUserId: 1 } },
      ],
      ['solo comentario', { createdAt: at(1), comment: { body: 'hola' } }],
    ])('omite la entrada: %s', (_name, entry) => {
      expect(ticketHistoryEntries({ activity: [entry] })).toEqual([]);
    });

    it('activity ausente o que no es lista da []', () => {
      expect(ticketHistoryEntries({})).toEqual([]);
      expect(ticketHistoryEntries(null)).toEqual([]);
      expect(ticketHistoryEntries({ activity: 'x' })).toEqual([]);
    });

    it('quitar el asignado da REASSIGNED con null y el siguiente es ASSIGNED', () => {
      const raw = {
        activity: [11, null, 12].map((assignedUserId, i) => ({
          createdAt: at(i + 1),
          assignment: { assignedUserId },
        })),
      };
      const entries = ticketHistoryEntries(raw);
      expect(entries.map((e) => e.type)).toEqual(['ASSIGNED', 'REASSIGNED', 'ASSIGNED']);
      expect(entries[1]).toMatchObject({ previousAssignee: 11, assignee: null });
      expect(entries[2]).toMatchObject({ previousAssignee: null, assignee: 12 });
    });

    it('una entrada con comentario y statusChange da el evento y el comentario sigue', () => {
      const raw = {
        activity: [{ createdAt: at(1), statusChange: { status: 3 }, comment: { body: 'Cierro' } }],
      };
      expect(ticketHistoryEntries(raw)).toHaveLength(1);
      expect(ticketCommentEntries(raw)).toHaveLength(1);
    });
  });

  it('documentKind decide por la firma del contenido, nunca por el nombre', () => {
    expect(documentKind(Buffer.from('%PDF-1.4\n'))).toMatchObject({
      kind: 'PDF',
      extension: 'pdf',
    });
    expect(documentKind(Buffer.from([0xff, 0xd8, 0xff, 0xe0]))).toMatchObject({
      kind: 'IMAGEN',
      contentType: 'image/jpeg',
    });
    expect(
      documentKind(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0])),
    ).toMatchObject({ contentType: 'image/png' });
    expect(documentKind(Buffer.from('RIFF0000WEBPVP8 '))).toMatchObject({
      contentType: 'image/webp',
    });
    expect(documentKind(Buffer.from('<html>'))).toEqual({
      kind: 'OTRO',
      contentType: 'application/octet-stream',
      extension: 'bin',
    });
    expect(isPdf(Buffer.from('%PDF-'))).toBe(true);
    expect(isPdf(Buffer.from('MZ'))).toBe(false);
  });
});
