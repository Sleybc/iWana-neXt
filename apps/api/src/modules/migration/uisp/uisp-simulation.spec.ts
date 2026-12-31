import { createHmac } from 'node:crypto';
import type { MigrationMappingAction, MigrationMappingKind } from '@iwana/shared';
import {
  SYNTHETIC_METHOD_ID,
  buildSyntheticUispZip,
  type UispFixtureOptions,
} from '../test/uisp-zip.fixture';
import { readZipEntries } from '../zip/safe-zip-reader';
import { parseUispPackage, type ParseUispResult } from './uisp-parser';
import {
  buildMappingIndex,
  collectTitularKeys,
  coordinatesInColombia,
  extractTitularFacts,
  simulateBatch,
  type SimulationContext,
} from './uisp-simulation';

const hmacKey = Buffer.alloc(32, 7);
const hmacOf = (value: string) => createHmac('sha256', hmacKey).update(value).digest('hex');

const FULL_MAPPINGS: Array<{
  kind: MigrationMappingKind;
  externalValue: string;
  action: MigrationMappingAction;
}> = [
  { kind: 'PLAN', externalValue: '501', action: 'EQUIVALE' },
  { kind: 'PLAN', externalValue: '502', action: 'EQUIVALE' },
  { kind: 'CICLO', externalValue: '5', action: 'EQUIVALE' },
  { kind: 'METODO_PAGO', externalValue: SYNTHETIC_METHOD_ID, action: 'EQUIVALE' },
  { kind: 'ETIQUETA', externalValue: '11', action: 'DESCARTAR' },
];

function context(overrides: Partial<SimulationContext> = {}): SimulationContext {
  return {
    mappings: buildMappingIndex(FULL_MAPPINGS),
    hmacOf,
    existingHmacs: new Set(),
    anonymizedExternalIds: new Set(),
    suppressedHmacs: new Set(),
    importedExternalIds: new Set(),
    ...overrides,
  };
}

async function parsed(options: UispFixtureOptions = {}): Promise<ParseUispResult> {
  return parseUispPackage(await readZipEntries(await buildSyntheticUispZip(options)));
}

describe('simulateBatch — validación y rechazos por motivo (ADR-110 D4, D11)', () => {
  it('con todas las equivalencias, todo es válido y se cuentan tareas sin fuente', async () => {
    const result = simulateBatch([await parsed()], context());
    expect(result.counts.entidades).toEqual({
      SUSCRIPTOR: { leidos: 1, validos: 1, rechazados: 0 },
      CONTRATO: { leidos: 2, validos: 2, rechazados: 0 },
      DOCUMENTO_COBRO: { leidos: 3, validos: 3, rechazados: 0 },
      PAGO: { leidos: 2, validos: 2, rechazados: 0 },
      TICKET: { leidos: 2, validos: 2, rechazados: 0 },
      SOPORTE_DOCUMENTAL: { leidos: 2, validos: 2, rechazados: 0 },
    });
    expect(result.counts.tareasSinFuente).toBe(3);
    expect(result.counts.observaciones).toEqual({
      TAREAS_SIN_FUENTE: 1,
      ESTRATO_PENDIENTE_EVIDENCIA: 1,
      FACTURA_SIN_PDF: 1,
    });
    expect(result.rejections).toEqual({});
    expect(result.counts.pendientesEquivalencia).toEqual([]);
    expect(result.counts.archivos).toEqual({ recibidos: 1, leidos: 1, rechazados: {} });
  });

  it('usa external_id uisp:<entidad>:<id> y un código estable para documentos', async () => {
    const first = simulateBatch([await parsed()], context());
    const second = simulateBatch([await parsed()], context());
    const ids = first.records.map((record) => record.externalId);
    expect(ids).toContain('uisp:client:9001');
    expect(ids).toContain('uisp:service:90010');
    expect(ids).toContain('uisp:invoice:900101');
    expect(ids).toContain('uisp:payment:9001001');
    expect(ids).toContain('uisp:ticket:90010001');
    const documents = first.records.filter((record) => record.entity === 'SOPORTE_DOCUMENTAL');
    for (const document of documents) {
      expect(document.externalId).toMatch(/^uisp:document:9001-[0-9a-f]{24}$/u);
      expect(document.externalId).not.toMatch(/contrato|foto/u);
    }
    expect(second.records.map((record) => record.externalId)).toEqual(ids);
    for (const id of ids) expect(id).toMatch(/^uisp:[a-z_]+:[A-Za-z0-9._-]{1,64}$/u);
  });

  it('sin equivalencias rechaza por motivo y lista los pendientes sin inventar', async () => {
    const result = simulateBatch([await parsed()], context({ mappings: new Map() }));
    expect(result.rejections).toEqual({
      SUSCRIPTOR: { ETIQUETA_SIN_EQUIVALENCIA: 1 },
      CONTRATO: { PLAN_SIN_EQUIVALENCIA: 2 },
      PAGO: { METODO_PAGO_SIN_EQUIVALENCIA: 2 },
      DOCUMENTO_COBRO: { DEPENDE_DE_TITULAR_RECHAZADO: 3 },
      TICKET: { DEPENDE_DE_TITULAR_RECHAZADO: 2 },
      SOPORTE_DOCUMENTAL: { DEPENDE_DE_TITULAR_RECHAZADO: 2 },
    });
    expect(result.counts.pendientesEquivalencia).toEqual([
      { kind: 'CICLO', externalValue: '5', externalLabel: null, occurrences: 2 },
      { kind: 'ETIQUETA', externalValue: '11', externalLabel: 'Etiqueta 11', occurrences: 1 },
      {
        kind: 'METODO_PAGO',
        externalValue: SYNTHETIC_METHOD_ID,
        externalLabel: null,
        occurrences: 2,
      },
      { kind: 'PLAN', externalValue: '501', externalLabel: 'Plan sintético 501', occurrences: 1 },
      { kind: 'PLAN', externalValue: '502', externalLabel: 'Plan sintético 502', occurrences: 1 },
    ]);
  });

  it('el método de pago pendiente lleva el nombre leído de UISP (D17)', async () => {
    const result = simulateBatch(
      [await parsed()],
      context({
        mappings: new Map(),
        paymentMethodNames: new Map([[SYNTHETIC_METHOD_ID, 'Transferencia bancaria']]),
      }),
    );
    expect(
      result.counts.pendientesEquivalencia.find((value) => value.kind === 'METODO_PAGO'),
    ).toMatchObject({
      externalValue: SYNTHETIC_METHOD_ID,
      externalLabel: 'Transferencia bancaria',
    });
  });

  it('ciclo sin equivalencia rechaza el contrato con su motivo', async () => {
    const result = simulateBatch([await parsed({ cycleDay: 30 })], context());
    expect(result.rejections.CONTRATO).toEqual({ CICLO_SIN_EQUIVALENCIA: 2 });
  });

  it('documento inválido o ausente → cola de datos fiscales y rechazo anticipado de CRM', async () => {
    // La promoción no puede crear el titular sin documento (`chk_subscriber_person_fields`):
    // la simulación lo anticipa con la misma regla en lugar de dejarlo para la promoción.
    const invalid = simulateBatch([await parsed({ document: 'ABC-12' })], context());
    const missing = simulateBatch([await parsed({ document: null })], context());
    for (const result of [invalid, missing]) {
      expect(result.counts.observaciones.DATOS_FISCALES_INCOMPLETOS).toBe(1);
      expect(result.rejections.SUSCRIPTOR).toEqual({ DATOS_OBLIGATORIOS_AUSENTES: 1 });
      expect(result.rejections.CONTRATO).toEqual({ DEPENDE_DE_TITULAR_RECHAZADO: 2 });
      const titular = result.records.find((record) => record.entity === 'SUSCRIPTOR')!;
      expect((titular.payload.derived as { queues: string[] }).queues).toContain(
        'DATOS_FISCALES_INCOMPLETOS',
      );
    }
  });

  it('coordenadas fuera de Colombia se descartan y van a datos incompletos', async () => {
    const result = simulateBatch([await parsed({ lat: 40.4, lon: -3.7 })], context());
    expect(result.counts.observaciones.COORDENADAS_FUERA_DE_COLOMBIA).toBe(1);
    const titular = result.records.find((record) => record.entity === 'SUSCRIPTOR')!;
    expect(titular.status).toBe('VALIDO');
    expect(titular.payload.derived).toMatchObject({
      coordinatesDiscarded: true,
      queues: ['DATOS_INCOMPLETOS'],
    });
  });

  it('titular existente por HMAC → conflicto, nunca fusión', async () => {
    const result = simulateBatch(
      [await parsed({ document: '1.000.000.001' })],
      context({ existingHmacs: new Set([hmacOf('1000000001')]) }),
    );
    expect(result.rejections.SUSCRIPTOR).toEqual({ TITULAR_EXISTENTE: 1 });
    expect(result.rejections.CONTRATO).toEqual({ DEPENDE_DE_TITULAR_RECHAZADO: 2 });
  });

  it('titular ya importado por external_id no es conflicto: observación', async () => {
    const result = simulateBatch(
      [await parsed()],
      context({
        existingHmacs: new Set([hmacOf('1000000001')]),
        importedExternalIds: new Set(['uisp:client:9001']),
      }),
    );
    expect(result.rejections.SUSCRIPTOR).toBeUndefined();
    expect(result.counts.observaciones.YA_IMPORTADO).toBe(1);
  });

  it('titular anonimizado → rechazo', async () => {
    const result = simulateBatch(
      [await parsed()],
      context({ anonymizedExternalIds: new Set(['uisp:client:9001']) }),
    );
    expect(result.rejections.SUSCRIPTOR).toEqual({ TITULAR_ANONIMIZADO: 1 });
  });

  describe('nota de UISP recortada (spec ola C §13.3)', () => {
    async function withNote(note: string): Promise<ParseUispResult> {
      const result = await parsed();
      if (!result.ok) throw new Error('paquete sintético ilegible');
      (result.value.client as Record<string, unknown>)['note'] = note;
      return result;
    }

    it('cuenta una vez al titular aceptado cuyo cuerpo supera el tope', async () => {
      const result = simulateBatch([await withNote('n'.repeat(2100))], context());
      expect(result.counts.observaciones.NOTA_UISP_RECORTADA).toBe(1);
    });

    it('con nota corta no hay observación', async () => {
      const result = simulateBatch([await withNote('Cliente con portón azul')], context());
      expect(result.counts.observaciones.NOTA_UISP_RECORTADA).toBeUndefined();
    });

    it('un titular ya importado no cuenta la observación', async () => {
      const result = simulateBatch(
        [await withNote('n'.repeat(2100))],
        context({ importedExternalIds: new Set(['uisp:client:9001']) }),
      );
      expect(result.counts.observaciones.YA_IMPORTADO).toBe(1);
      expect(result.counts.observaciones.NOTA_UISP_RECORTADA).toBeUndefined();
    });

    it('un titular rechazado no cuenta la observación', async () => {
      const result = simulateBatch(
        [await withNote('n'.repeat(2100))],
        context({ anonymizedExternalIds: new Set(['uisp:client:9001']) }),
      );
      expect(result.rejections.SUSCRIPTOR).toEqual({ TITULAR_ANONIMIZADO: 1 });
      expect(result.counts.observaciones.NOTA_UISP_RECORTADA).toBeUndefined();
    });
  });

  it('estrato entra pendiente de evidencia y no fija IVA', async () => {
    const result = simulateBatch([await parsed({ stratum: '2' })], context());
    const titular = result.records.find((record) => record.entity === 'SUSCRIPTOR')!;
    expect(titular.payload.derived).toMatchObject({ stratum: { value: 2, evidence: 'PENDIENTE' } });
    expect(JSON.stringify(titular.payload.derived)).not.toMatch(/vat|iva/iu);
  });

  it('archivo rechazado y cliente repetido cuentan por motivo de archivo', async () => {
    const result = simulateBatch(
      [await parsed(), { ok: false, reason: 'ZIP_RUTA_NO_PERMITIDA' }, await parsed()],
      context(),
    );
    expect(result.counts.archivos).toEqual({
      recibidos: 3,
      leidos: 1,
      rechazados: { ZIP_RUTA_NO_PERMITIDA: 1, CLIENTE_REPETIDO: 1 },
    });
    expect(result.counts.entidades.SUSCRIPTOR!.leidos).toBe(1);
  });

  it('registro de otro cliente o sin id → DATOS_INVALIDOS', () => {
    const entries = new Map<string, Buffer>([
      [
        'client.json',
        Buffer.from(
          '{"id":1,"tags":[],"firstName":"A","lastName":"B","attributes":[{"name":"Cédula","value":"1000000009"},{"name":"Estrato","value":"2"}]}',
        ),
      ],
      [
        'payments.json',
        Buffer.from(`[{"id":7,"clientId":2,"methodId":"${SYNTHETIC_METHOD_ID}"},{"x":1}]`),
      ],
    ]);
    const result = simulateBatch([parseUispPackage(entries)], context());
    expect(result.rejections.PAGO).toEqual({ DATOS_INVALIDOS: 2 });
    expect(result.records.map((record) => record.externalId)).toContain('uisp:payment:sin-id-0-1');
  });

  it('id duplicado dentro del paquete se cuenta pero no se guarda dos veces', () => {
    const entries = new Map<string, Buffer>([
      [
        'client.json',
        Buffer.from(
          '{"id":1,"tags":[],"firstName":"A","lastName":"B","attributes":[{"name":"Cédula","value":"1000000009"},{"name":"Estrato","value":"2"}]}',
        ),
      ],
      ['tickets.json', Buffer.from('[{"id":3},{"id":3}]')],
    ]);
    const result = simulateBatch([parseUispPackage(entries)], context());
    expect(result.rejections.TICKET).toEqual({ EXTERNAL_ID_DUPLICADO: 1 });
    expect(result.records.filter((record) => record.entity === 'TICKET')).toHaveLength(1);
  });

  it('DATOS_OBLIGATORIOS_AUSENTES: natural sin estrato o nombres, jurídica sin razón social', async () => {
    const noStratum = simulateBatch([await parsed({ stratum: null })], context());
    const noNames = simulateBatch([await parsed({ firstName: '  ', lastName: null })], context());
    const juridicaSinRazon = simulateBatch(
      [await parsed({ clientType: 2, document: '900123456-7' })],
      context(),
    );
    for (const result of [noStratum, noNames, juridicaSinRazon]) {
      expect(result.rejections.SUSCRIPTOR).toEqual({ DATOS_OBLIGATORIOS_AUSENTES: 1 });
      expect(result.rejections.PAGO).toEqual({ DEPENDE_DE_TITULAR_RECHAZADO: 2 });
    }
    // Jurídica con NIT y razón social: sin estrato ni nombres es válida.
    const juridica = simulateBatch(
      [
        await parsed({
          clientType: 2,
          document: '900123456-7',
          stratum: null,
          firstName: null,
          lastName: null,
          companyName: 'Empresa Ficticia',
        }),
      ],
      context(),
    );
    expect(juridica.rejections.SUSCRIPTOR).toBeUndefined();
    // Ya importado: la promoción reutiliza el existente; no se rechaza por datos.
    const imported = simulateBatch(
      [await parsed({ stratum: null })],
      context({ importedExternalIds: new Set(['uisp:client:9001']) }),
    );
    expect(imported.rejections.SUSCRIPTOR).toBeUndefined();
  });

  it('CICLO_SIN_EQUIVALENCIA si el día destino no está activo en CRM', async () => {
    const inactive = simulateBatch(
      [await parsed()],
      context({ cycles: { targetDayOf: new Map([['5', 5]]), activeDays: new Set([10]) } }),
    );
    expect(inactive.rejections.CONTRATO).toEqual({ CICLO_SIN_EQUIVALENCIA: 2 });
    // Con equivalencia: no es un valor pendiente de mapear.
    expect(inactive.counts.pendientesEquivalencia).toEqual([]);
    const noTarget = simulateBatch(
      [await parsed()],
      context({ cycles: { targetDayOf: new Map([['5', null]]), activeDays: new Set([5]) } }),
    );
    expect(noTarget.rejections.CONTRATO).toEqual({ CICLO_SIN_EQUIVALENCIA: 2 });
    const active = simulateBatch(
      [await parsed()],
      context({ cycles: { targetDayOf: new Map([['5', 5]]), activeDays: new Set([5]) } }),
    );
    expect(active.rejections.CONTRATO).toBeUndefined();
  });

  it('el informe no contiene datos del titular', async () => {
    const result = simulateBatch([await parsed()], context({ mappings: new Map() }));
    const report = JSON.stringify({ counts: result.counts, rejections: result.rejections });
    for (const pii of [
      '1000000001',
      'Titular',
      'Sintético',
      'example.invalid',
      '3000000000',
      'Ficticia',
    ]) {
      expect(report).not.toContain(pii);
    }
  });
});

describe('extracción de datos del titular', () => {
  it('NIT con dígito de verificación y CC con separadores', () => {
    expect(
      extractTitularFacts({
        id: 1,
        clientType: 2,
        attributes: [{ key: 'nit', value: '900.123.456-7' }],
      }),
    ).toEqual({ documentType: 'NIT', documentNumber: '900123456', stratum: null });
    expect(
      extractTitularFacts({
        id: 1,
        clientType: 1,
        attributes: [{ name: 'Cédula', value: '1.234.567' }],
      }),
    ).toMatchObject({ documentType: 'CC', documentNumber: '1234567' });
    expect(
      extractTitularFacts({ id: 1, attributes: [{ name: 'Cédula', value: '0000000' }] })
        .documentNumber,
    ).toBeNull();
    expect(
      extractTitularFacts({ id: 1, attributes: [{ name: 'Estrato', value: '9' }] }).stratum,
    ).toBeNull();
  });

  it('usa el «ID de Cliente» de UISP como respaldo si el atributo de cédula está vacío', () => {
    // Caso real (2026-11-15): «Cedula» vacía y la cédula guardada en «ID de Cliente».
    expect(
      extractTitularFacts({
        id: 22,
        clientType: 1,
        attributes: [{ name: 'Cedula', value: '' }],
        userIdent: '74185184',
      } as never),
    ).toMatchObject({ documentType: 'CC', documentNumber: '74185184' });
    expect(
      extractTitularFacts({ id: 1, clientType: 2, userIdent: '900.123.456-7' } as never)
        .documentNumber,
    ).toBe('900123456');
    expect(extractTitularFacts({ id: 1, userIdent: 74185184 } as never).documentNumber).toBe(
      '74185184',
    );
  });

  it('el atributo de cédula prevalece y un «ID de Cliente» sin forma de documento se ignora', () => {
    expect(
      extractTitularFacts({
        id: 1,
        attributes: [{ name: 'Cédula', value: '1234567' }],
        userIdent: '99999999',
      } as never).documentNumber,
    ).toBe('1234567');
    for (const userIdent of ['SINT-9001', 'C-22', '123', '0000000', '']) {
      expect(extractTitularFacts({ id: 1, userIdent } as never).documentNumber).toBeNull();
    }
  });

  it('límites geográficos de Colombia', () => {
    expect(coordinatesInColombia(4.6, -74.08)).toBe(true);
    expect(coordinatesInColombia('12.58', '-81.7')).toBe(true);
    expect(coordinatesInColombia(0, 0)).toBe(false);
    expect(coordinatesInColombia(null, -74)).toBeNull();
  });

  it('collectTitularKeys reúne documentos válidos y external_id', async () => {
    const keys = collectTitularKeys([await parsed(), { ok: false, reason: 'JSON_INVALIDO' }]);
    expect(keys).toEqual({ documents: ['1000000001'], externalIds: ['uisp:client:9001'] });
  });
});

describe('simulateBatch — complemento de titular existente (spec 2026-11-15 §2.2)', () => {
  const CANDIDATE = '11111111-2222-4333-8444-555555555555';
  const OTHER = '99999999-2222-4333-8444-555555555555';
  const docHmac = () => hmacOf('1000000001');
  const complement = (overrides: Partial<SimulationContext> = {}): SimulationContext =>
    context({
      existingHmacs: new Set([docHmac()]),
      subscriberIdByHmac: new Map([[docHmac(), CANDIDATE]]),
      restrictedSubscriberIds: new Set(),
      externalIdBySubscriber: new Map([[CANDIDATE, null]]),
      titularLinks: new Map([['9001', CANDIDATE]]),
      firstOwnIssueDates: new Map(),
      ...overrides,
    });

  it('sin equivalencia → TITULAR_EXISTENTE y pendiente TITULAR con candidateRef, sin etiqueta', async () => {
    const result = simulateBatch([await parsed()], complement({ titularLinks: new Map() }));
    expect(result.rejections.SUSCRIPTOR).toEqual({ TITULAR_EXISTENTE: 1 });
    expect(result.counts.pendientesEquivalencia).toContainEqual({
      kind: 'TITULAR',
      externalValue: '9001',
      externalLabel: null,
      occurrences: 1,
      candidateRef: CANDIDATE,
      titularSummary: expect.objectContaining({ facturas: 3, cruces: 0 }),
    });
    expect(result.counts.titulares.complementados).toBe(0);
  });

  it('el pendiente resume lo que traería el titular y sus cruces antes de confirmar (D4)', async () => {
    const pkg = await parsed();
    if (!pkg.ok) throw new Error('fixture');
    const result = simulateBatch(
      [pkg],
      complement({
        titularLinks: new Map(),
        firstOwnIssueDates: new Map([[CANDIDATE, '2023-02-01']]),
      }),
    );
    const pending = result.counts.pendientesEquivalencia.find((p) => p.kind === 'TITULAR');
    expect(pending?.titularSummary).toEqual({
      servicios: pkg.value.services.length,
      facturas: 3,
      pagos: pkg.value.payments.length,
      tickets: pkg.value.tickets.length,
      cruces: 2,
    });
    // Sin confirmar no hay complemento: la observación del lote no se cuenta todavía.
    expect(result.counts.observaciones.CRUCE_CON_FACTURACION_IWANA).toBeUndefined();
  });

  it('con equivalencia al candidato → VALIDO en complemento, dependientes válidos y conteo', async () => {
    const result = simulateBatch([await parsed({ firstName: null, lastName: null })], complement());
    expect(result.rejections.SUSCRIPTOR).toBeUndefined();
    expect(result.rejections.CONTRATO).toBeUndefined();
    expect(result.counts.entidades.DOCUMENTO_COBRO).toEqual({
      leidos: 3,
      validos: 3,
      rechazados: 0,
    });
    const titular = result.records.find((record) => record.entity === 'SUSCRIPTOR')!;
    expect(titular.status).toBe('VALIDO');
    expect((titular.payload['derived'] as Record<string, unknown>)['complementSubscriberId']).toBe(
      CANDIDATE,
    );
    expect(result.counts.titulares.complementados).toBe(1);
    expect(result.counts.pendientesEquivalencia.some((p) => p.kind === 'TITULAR')).toBe(false);
    expect(result.counts.observaciones.CRUCE_CON_FACTURACION_IWANA).toBeUndefined();
  });

  it('acepta external_id del candidato igual al del cliente', async () => {
    const result = simulateBatch(
      [await parsed()],
      complement({ externalIdBySubscriber: new Map([[CANDIDATE, 'uisp:client:9001']]) }),
    );
    expect(result.counts.titulares.complementados).toBe(1);
  });

  it('equivalencia hacia otro suscriptor → TITULAR_EXISTENTE con pendiente', async () => {
    const result = simulateBatch(
      [await parsed()],
      complement({ titularLinks: new Map([['9001', OTHER]]) }),
    );
    expect(result.rejections.SUSCRIPTOR).toEqual({ TITULAR_EXISTENTE: 1 });
    expect(
      result.counts.pendientesEquivalencia.find((p) => p.kind === 'TITULAR')?.candidateRef,
    ).toBe(CANDIDATE);
    expect(result.counts.titulares.complementados).toBe(0);
  });

  it('candidato enlazado a otro cliente de UISP → TITULAR_VINCULADO_A_OTRO_CLIENTE', async () => {
    const result = simulateBatch(
      [await parsed()],
      complement({ externalIdBySubscriber: new Map([[CANDIDATE, 'uisp:client:7']]) }),
    );
    expect(result.rejections.SUSCRIPTOR).toEqual({ TITULAR_VINCULADO_A_OTRO_CLIENTE: 1 });
    expect(result.rejections.CONTRATO).toEqual({ DEPENDE_DE_TITULAR_RECHAZADO: 2 });
    expect(result.counts.titulares.complementados).toBe(0);
  });

  it('candidato con datos bloqueados → TITULAR_EXISTENTE, sin complemento', async () => {
    const result = simulateBatch(
      [await parsed()],
      complement({ restrictedSubscriberIds: new Set([CANDIDATE]) }),
    );
    expect(result.rejections.SUSCRIPTOR).toEqual({ TITULAR_EXISTENTE: 1 });
    expect(result.counts.titulares.complementados).toBe(0);
  });

  it('coincidencia solo en expediente → TITULAR_EXISTENTE sin pendiente', async () => {
    const result = simulateBatch([await parsed()], complement({ subscriberIdByHmac: new Map() }));
    expect(result.rejections.SUSCRIPTOR).toEqual({ TITULAR_EXISTENTE: 1 });
    expect(result.counts.pendientesEquivalencia.some((p) => p.kind === 'TITULAR')).toBe(false);
  });

  it('cuenta facturas con fecha civil ≥ primera factura propia como cruce', async () => {
    // Facturas sintéticas: 2023-01-01, 2023-02-01 y 2023-03-01 (-0500).
    const result = simulateBatch(
      [await parsed()],
      complement({ firstOwnIssueDates: new Map([[CANDIDATE, '2023-02-01']]) }),
    );
    expect(result.counts.observaciones.CRUCE_CON_FACTURACION_IWANA).toBe(2);
  });
});

describe('simulateBatch — observaciones de facturación de la ola A mínima (spec 2026-11-28 §13)', () => {
  const billingItem = (discountTotal: unknown = 0) => ({
    id: 1,
    type: 'service',
    label: 'Servicio sintético',
    price: 80,
    quantity: 1,
    total: 80,
    discountTotal,
  });
  const invoice = (id: number, extra: Record<string, unknown> = {}) => ({
    id,
    clientId: 9001,
    number: `SINT-X-${id}`,
    createdDate: '2023-06-01T00:00:00-0500',
    total: 80,
    items: [billingItem()],
    paymentCovers: [],
    ...extra,
  });

  it('cuenta impuesto, descuento, nota crédito, reembolso y proforma, y omite la proforma', async () => {
    const result = simulateBatch(
      [
        await parsed({
          extraInvoices: [
            // Impuesto como texto: una vez, aunque el renglón no traiga descuento.
            invoice(900104, { totalTaxAmount: '19.00' }),
            // Descuento de cabecera.
            invoice(900105, { totalDiscount: 5 }),
            // Descuento solo en un renglón.
            invoice(900106, { items: [billingItem(0), billingItem('3')] }),
            // Impuesto y descuento (cabecera y dos renglones): una vez cada código.
            invoice(900107, {
              totalTaxAmount: 10,
              totalDiscount: 2,
              items: [billingItem(1), billingItem(1)],
              // La misma cobertura vive en el pago: aquí no se cuenta de nuevo.
              paymentCovers: [{ paymentId: 9001003, creditNoteId: 9, amount: 10 }],
            }),
            // Proforma con impuesto: se omite y sus datos no se observan.
            invoice(900108, { proforma: true, totalTaxAmount: 5, totalDiscount: 5 }),
            // `proforma: false` es una factura normal.
            invoice(900109, { proforma: false }),
          ],
          extraPayments: [
            {
              id: 9001003,
              clientId: 9001,
              methodId: SYNTHETIC_METHOD_ID,
              createdDate: '2023-06-10T00:00:00-0500',
              amount: 30,
              paymentCovers: [
                { invoiceId: 900107, creditNoteId: 9, amount: 10 },
                { creditNoteId: 10, amount: 1 },
                { invoiceId: 900101, refundId: 4, amount: 5 },
                { invoiceId: 900102, creditNoteId: null, refundId: null, amount: 14 },
              ],
            },
          ],
          refunds: [{ id: 1 }, { id: 2 }],
        }),
      ],
      context(),
    );
    expect(result.counts.observaciones).toEqual({
      TAREAS_SIN_FUENTE: 1,
      ESTRATO_PENDIENTE_EVIDENCIA: 1,
      FACTURA_SIN_PDF: 1 + 5,
      FACTURA_CON_IMPUESTO: 2,
      FACTURA_CON_DESCUENTO: 3,
      COBERTURA_NOTA_CREDITO: 2,
      REEMBOLSO_SIN_IMPORTAR: 3,
      FACTURA_PROFORMA: 1,
    });
    // 3 de la fixture + 5 normales; la proforma no suma a `leidos`.
    expect(result.counts.entidades.DOCUMENTO_COBRO).toEqual({
      leidos: 8,
      validos: 8,
      rechazados: 0,
    });
    expect(result.counts.entidades.PAGO).toEqual({ leidos: 3, validos: 3, rechazados: 0 });
    const staged = result.records
      .filter((record) => record.entity === 'DOCUMENTO_COBRO')
      .map((record) => record.externalId);
    expect(staged).toHaveLength(8);
    expect(staged).not.toContain('uisp:invoice:900108');
    expect(result.rejections).toEqual({});
    // Las observaciones no cambian el estado de nada.
    expect(result.records.every((record) => record.status === 'VALIDO')).toBe(true);
  });

  it('el resumen del titular existente pendiente no cuenta las proformas (facturas ni cruces)', async () => {
    const CANDIDATE = '11111111-2222-4333-8444-555555555555';
    const docHmac = hmacOf('1000000001');
    const result = simulateBatch(
      [
        await parsed({
          extraInvoices: [
            invoice(900104, { proforma: true, createdDate: '2023-06-01T00:00:00-0500' }),
          ],
        }),
      ],
      context({
        existingHmacs: new Set([docHmac]),
        subscriberIdByHmac: new Map([[docHmac, CANDIDATE]]),
        restrictedSubscriberIds: new Set(),
        externalIdBySubscriber: new Map([[CANDIDATE, null]]),
        titularLinks: new Map(),
        firstOwnIssueDates: new Map([[CANDIDATE, '2023-02-01']]),
      }),
    );
    const pending = result.counts.pendientesEquivalencia.find((p) => p.kind === 'TITULAR');
    expect(pending?.titularSummary).toMatchObject({ facturas: 3, cruces: 2 });
  });

  it('un paquete sin facturación especial no suma observaciones nuevas ni cambia los registros', async () => {
    const result = simulateBatch([await parsed()], context());
    for (const code of [
      'FACTURA_CON_IMPUESTO',
      'FACTURA_CON_DESCUENTO',
      'COBERTURA_NOTA_CREDITO',
      'REEMBOLSO_SIN_IMPORTAR',
      'FACTURA_PROFORMA',
    ]) {
      expect(result.counts.observaciones).not.toHaveProperty(code);
    }
    expect(result.records).toHaveLength(1 + 2 + 3 + 2 + 2 + 2);
    expect(result.counts.entidades.DOCUMENTO_COBRO).toEqual({
      leidos: 3,
      validos: 3,
      rechazados: 0,
    });
  });

  it('refunds.json sin arreglo no cuenta reembolsos', async () => {
    const result = simulateBatch([await parsed({ refunds: { id: 1 } })], context());
    expect(result.counts.observaciones).not.toHaveProperty('REEMBOLSO_SIN_IMPORTAR');
  });

  it('una proforma de otro cliente también se omite sin rechazarla', async () => {
    const result = simulateBatch(
      [await parsed({ extraInvoices: [invoice(900110, { proforma: true, clientId: 777 })] })],
      context(),
    );
    expect(result.counts.observaciones.FACTURA_PROFORMA).toBe(1);
    expect(result.counts.entidades.DOCUMENTO_COBRO?.leidos).toBe(3);
    expect(result.rejections).toEqual({});
  });
});
