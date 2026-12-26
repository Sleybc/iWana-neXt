import PDFDocument from 'pdfkit';
import {
  BILLING_INVOICE_NOT_DIAN_LEGEND,
  BILLING_INVOICE_STATUS_LABELS,
  renderBillingDocumentPdf,
} from './billing-documents.pdf';

describe('BR-2.11 PDF de facturación', () => {
  it('incluye número, periodo, líneas, IVA, total, leyenda y pagina sin desbordar', async () => {
    const text = jest.spyOn(PDFDocument.prototype, 'text');
    const document = {
      id: 'fixture',
      number: 'DC-000001',
      issueDate: '2026-11-05',
      dueDate: '2026-11-19',
      status: 'EMITIDO',
      subtotal: '100.00',
      taxTotal: '19.00',
      total: '119.00',
      periodStart: '2026-10-05',
      periodEnd: '2026-11-04',
      coveredStart: '2026-10-20',
      buyerSnapshot: null,
      issuerSnapshot: null,
      lines: Array.from({ length: 100 }, (_, i) => ({
        description: `Concepto ${i}`,
        baseAmount: '1.00',
        taxAmount: '0.19',
        total: '1.19',
      })),
    };
    const buffer = await renderBillingDocumentPdf(document as never);
    const contents = text.mock.calls.map((args) => String(args[0])).join('\n');
    expect(contents).toContain('2026-10-05');
    expect(contents).toContain('2026-11-04');
    expect(contents).toContain('2026-10-20');
    for (const value of [
      'DC-000001',
      'Concepto 99',
      'IVA',
      '119.00',
      'Documento sin validez como factura electrónica DIAN.',
      'Estado: Emitida',
      'Documento generado por iWana neXt',
    ])
      expect(contents).toContain(value);
    expect((buffer.toString('latin1').match(/\/Type \/Page\b/gu) ?? []).length).toBeGreaterThan(1);
    text.mockRestore();
  });

  it('imprime la identidad fiscal del adquirente y el NIT del emisor con dígito de verificación', async () => {
    const text = jest.spyOn(PDFDocument.prototype, 'text');
    const buffer = await renderBillingDocumentPdf({
      id: 'fixture-2',
      number: 'FE-000007',
      issueDate: '2026-11-05',
      dueDate: '2026-11-19',
      status: 'EMITIDO',
      subtotal: '100.00',
      taxTotal: '19.00',
      total: '119.00',
      periodStart: '2026-10-05',
      periodEnd: '2026-11-04',
      buyerSnapshot: {
        displayName: 'Cliente S.A.S.',
        documentType: 'NIT',
        documentNumber: '900123456',
        address: 'Calle 1 # 2-3',
        rutResponsibilities: ['RESPONSABLE_IVA'],
      },
      issuerSnapshot: {
        legalName: 'Proveedor S.A.S.',
        nit: '900654321',
        verificationDigit: '7',
      },
      lines: [{ description: 'Plan', baseAmount: '100.00', taxAmount: '19.00', total: '119.00' }],
    } as never);
    const contents = text.mock.calls.map((args) => String(args[0])).join('\n');
    for (const value of [
      'Cliente S.A.S.',
      'Tipo de documento: NIT',
      'Documento: 900123456',
      'Calle 1 # 2-3',
      'Proveedor S.A.S.',
      'NIT: 900654321-7',
    ])
      expect(contents).toContain(value);
    expect(buffer.length).toBeGreaterThan(0);
    text.mockRestore();
  });

  it('usa textos de pendiente y omite el dígito de verificación cuando faltan', async () => {
    const text = jest.spyOn(PDFDocument.prototype, 'text');
    await renderBillingDocumentPdf({
      id: 'fixture-4',
      number: null,
      issueDate: null,
      dueDate: '2026-11-19',
      status: 'BORRADOR',
      subtotal: '0.00',
      taxTotal: '0.00',
      total: '0.00',
      buyerSnapshot: null,
      issuerSnapshot: { legalName: 'Proveedor', nit: '900654321', verificationDigit: null },
      lines: undefined,
    } as never);

    const contents = text.mock.calls.map((args) => String(args[0])).join('\n');
    expect(contents).toContain('Número: Sin número');
    expect(contents).toContain('Fecha de emisión: Pendiente');
    expect(contents).toContain('Periodo: Pendiente a Pendiente');
    expect(contents).toContain('Estado: Borrador');
    expect(contents).toContain('NIT: 900654321');
    expect(contents).not.toContain('NIT: 900654321-');
    text.mockRestore();
  });

  it('abre página nueva cuando el bloque de totales no cabe al final de la hoja', async () => {
    const originalText = PDFDocument.prototype.text;
    const text = jest.spyOn(PDFDocument.prototype, 'text').mockImplementation(function (
      this: { y: number; page: { height: number; margins: { bottom: number } } },
      ...args: unknown[]
    ) {
      const result = originalText.apply(this, args as never);
      if (typeof args[0] === 'string' && args[0].startsWith('Concepto final')) {
        this.y = this.page.height - this.page.margins.bottom - 60;
      }
      return result;
    } as never);
    const addPage = jest.spyOn(PDFDocument.prototype, 'addPage');

    await renderBillingDocumentPdf({
      id: 'fixture-3',
      number: 'FE-000008',
      dueDate: '2026-11-19',
      status: 'EMITIDO',
      subtotal: '10.00',
      taxTotal: '1.90',
      total: '11.90',
      periodStart: '2026-10-05',
      periodEnd: '2026-11-04',
      buyerSnapshot: null,
      issuerSnapshot: null,
      lines: [
        { description: 'Concepto final', baseAmount: '10.00', taxAmount: '1.90', total: '11.90' },
      ],
    } as never);

    expect(addPage).toHaveBeenCalled();
    text.mockRestore();
    addPage.mockRestore();
  });

  it('agrega el valor real de la instalación sin tocar los totales (spec MOD14 2026-11-13 R3, R4)', async () => {
    const text = jest.spyOn(PDFDocument.prototype, 'text');
    await renderBillingDocumentPdf({
      id: 'fixture-5',
      number: 'FE-000009',
      issueDate: '2026-11-13',
      dueDate: '2026-11-28',
      status: 'EMITIDO',
      subtotal: '100000.00',
      taxTotal: '19000.00',
      total: '119000.00',
      buyerSnapshot: null,
      issuerSnapshot: null,
      lines: [
        {
          description: 'Instalación',
          baseAmount: '100000.00',
          taxAmount: '19000.00',
          total: '119000.00',
        },
      ],
      installationBreakdown: {
        executionOrders: [
          { executionOrderNumber: 'OT-0001', closedAt: '2026-11-13T15:00:00.000Z' },
        ],
        items: [
          {
            executionOrderNumber: 'OT-0001',
            position: 1,
            description: 'Cable drop',
            quantity: '60.00',
            unitOfMeasure: 'METER',
            unitReferenceValue: '1500.00',
            referenceValue: '90000.00',
            valueSource: 'PRECIO_COMERCIAL',
            isLoan: false,
            serialNumbers: [],
          },
          {
            executionOrderNumber: 'OT-0001',
            position: 2,
            description: 'Router WiFi',
            quantity: '1.00',
            unitOfMeasure: 'UND',
            unitReferenceValue: '180000.00',
            referenceValue: '180000.00',
            valueSource: 'COSTO_PROMEDIO',
            isLoan: true,
            serialNumbers: ['SN-ROUTER-1'],
          },
          {
            executionOrderNumber: 'OT-0001',
            position: 3,
            description: 'Herraje',
            quantity: '2.00',
            unitOfMeasure: 'UND',
            unitReferenceValue: null,
            referenceValue: null,
            valueSource: 'SIN_VALOR',
            isLoan: false,
            serialNumbers: [],
          },
        ],
        realValue: '270000.00',
        chargedValue: '119000.00',
        itemsWithoutValue: 1,
        serialsProtected: false,
      },
    } as never);
    const contents = text.mock.calls.map((args) => String(args[0])).join('\n');
    for (const value of [
      'Valor real de la instalación (informativo, no se cobra)',
      'Orden de trabajo: OT-0001',
      'Cable drop',
      '60 metros',
      '1 unidad',
      '$ 1.500,00',
      'Router WiFi\nEn comodato',
      'Seriales: SN-ROUTER-1',
      'Valor no disponible',
      'Valor real de la instalación: $ 90.000,00',
      'Valor cobrado por la instalación: $ 119.000,00',
      '2 ítem(s) sin valor disponible no suman.',
      'Los equipos en comodato se entregan en préstamo y se devuelven.',
      'Total: 119000.00',
    ])
      expect(contents).toContain(value);
    // El costo promedio de inventario nunca va en el PDF: puede llegar al cliente.
    expect(contents).not.toMatch(/180\.?000/u);
    expect(contents).not.toMatch(/METER|UNIT|UND|Sin valor/u);
    text.mockRestore();
  });

  it('un nombre largo de la instalación pasa a otra línea completo y no pisa la fila siguiente', async () => {
    const text = jest.spyOn(PDFDocument.prototype, 'text');
    const longName = 'Cable de fibra óptica drop para exteriores con mensajero de acero '.repeat(3);
    const item = (position: number, description: string) => ({
      executionOrderNumber: 'OT-0003',
      position,
      description,
      quantity: '12.50',
      unitOfMeasure: 'METER',
      unitReferenceValue: '1500.00',
      referenceValue: '18750.00',
      valueSource: 'PRECIO_COMERCIAL',
      isLoan: true,
      serialNumbers: [],
    });
    await renderBillingDocumentPdf({
      id: 'fixture-8',
      number: 'FE-000012',
      dueDate: '2026-11-28',
      status: 'EMITIDO',
      subtotal: '100000.00',
      taxTotal: '19000.00',
      total: '119000.00',
      buyerSnapshot: null,
      issuerSnapshot: null,
      lines: [],
      installationBreakdown: {
        executionOrders: [
          { executionOrderNumber: 'OT-0003', closedAt: '2026-11-13T15:00:00.000Z' },
        ],
        items: [item(1, longName), item(2, 'Conector')],
        realValue: '37500.00',
        chargedValue: '119000.00',
        itemsWithoutValue: 0,
        serialsProtected: false,
      },
    } as never);
    const cells = (text.mock.calls as unknown[][]).map(([value, x, y]) => ({ value, x, y }));
    text.mockRestore();
    const long = cells.find(({ value }) => value === `${longName}\nEn comodato`);
    const next = cells.find(({ value }) => value === 'Conector\nEn comodato');
    const quantities = cells.filter(({ value }) => value === '12,5 metros');
    expect(quantities.map(({ y }) => y)).toEqual([long?.y, next?.y]);
    expect(new Set(quantities.map(({ x }) => x)).size).toBe(1);
    // Cinco líneas o más de 9 pt en la primera fila.
    expect(Number(next?.y) - Number(long?.y)).toBeGreaterThan(45);
  });

  // Con 10, la leyenda final caía sola en otra página sin encabezado.
  it.each([10, 60])(
    'un desglose de %i ítems repite encabezado, leyenda y títulos de columna en cada página',
    async (count) => {
      const text = jest.spyOn(PDFDocument.prototype, 'text');
      const addPage = jest.spyOn(PDFDocument.prototype, 'addPage');
      await renderBillingDocumentPdf({
        id: 'fixture-9',
        number: 'FE-000013',
        dueDate: '2026-11-28',
        status: 'EMITIDO',
        subtotal: '100000.00',
        taxTotal: '19000.00',
        total: '119000.00',
        buyerSnapshot: null,
        issuerSnapshot: null,
        lines: [],
        installationBreakdown: {
          executionOrders: [
            { executionOrderNumber: 'OT-0004', closedAt: '2026-11-13T15:00:00.000Z' },
          ],
          items: Array.from({ length: count }, (_, index) => ({
            executionOrderNumber: 'OT-0004',
            position: index + 1,
            description: 'Equipo',
            quantity: '1.00',
            unitOfMeasure: 'UNIT',
            unitReferenceValue: index ? '10.00' : null,
            referenceValue: index ? '10.00' : null,
            valueSource: index ? 'PRECIO_COMERCIAL' : 'SIN_VALOR',
            isLoan: true,
            serialNumbers: index % 3 ? [] : ['SN-1'],
          })),
          realValue: '590.00',
          chargedValue: '119000.00',
          itemsWithoutValue: 1,
          serialsProtected: false,
        },
      } as never);
      const values = text.mock.calls.map((args) => String(args[0]));
      // Incluye la primera: el constructor también la abre con `addPage`.
      const pages = addPage.mock.calls.length;
      text.mockRestore();
      addPage.mockRestore();
      expect(pages).toBeGreaterThan(1);
      // La última página puede llevar solo los totales, sin filas que titular.
      expect(values.filter((value) => value === 'Material o equipo').length).toBeGreaterThanOrEqual(
        pages - 1,
      );
      expect(values.filter((value) => value === BILLING_INVOICE_NOT_DIAN_LEGEND)).toHaveLength(
        pages,
      );
    },
  );

  it('si ningún ítem tiene valor, omite el valor real y la nota de lo que no suma', async () => {
    const text = jest.spyOn(PDFDocument.prototype, 'text');
    await renderBillingDocumentPdf({
      id: 'fixture-7',
      number: 'FE-000011',
      dueDate: '2026-11-28',
      status: 'EMITIDO',
      subtotal: '100000.00',
      taxTotal: '19000.00',
      total: '119000.00',
      buyerSnapshot: null,
      issuerSnapshot: null,
      lines: [],
      installationBreakdown: {
        executionOrders: [
          { executionOrderNumber: 'OT-0002', closedAt: '2026-11-13T15:00:00.000Z' },
        ],
        items: [
          {
            executionOrderNumber: 'OT-0002',
            position: 1,
            description: 'Router WiFi',
            quantity: '1.00',
            unitOfMeasure: 'UND',
            unitReferenceValue: '180000.00',
            referenceValue: '180000.00',
            valueSource: 'COSTO_PROMEDIO',
            isLoan: false,
            serialNumbers: [],
          },
        ],
        realValue: '180000.00',
        chargedValue: '119000.00',
        itemsWithoutValue: 0,
        serialsProtected: false,
      },
    } as never);
    const contents = text.mock.calls.map((args) => String(args[0])).join('\n');
    expect(contents).not.toContain('Valor real de la instalación:');
    expect(contents).toContain('Valor cobrado por la instalación: $ 119.000,00');
    expect(contents).not.toContain('no suman');
    text.mockRestore();
  });

  it('omite la sección cuando el documento no trae desglose', async () => {
    const text = jest.spyOn(PDFDocument.prototype, 'text');
    await renderBillingDocumentPdf({
      id: 'fixture-6',
      number: 'FE-000010',
      dueDate: '2026-11-28',
      status: 'EMITIDO',
      subtotal: '1.00',
      taxTotal: '0.19',
      total: '1.19',
      buyerSnapshot: null,
      issuerSnapshot: null,
      lines: [],
      installationBreakdown: null,
    } as never);
    const contents = text.mock.calls.map((args) => String(args[0])).join('\n');
    expect(contents).not.toContain('Valor real de la instalación');
    text.mockRestore();
  });

  it('se titula «Factura», lleva la leyenda DIAN en cada página y no muestra vocabulario interno', async () => {
    const text = jest.spyOn(PDFDocument.prototype, 'text');
    const buffer = await renderBillingDocumentPdf({
      id: 'fixture-vocab',
      number: 'FE-000010',
      issueDate: '2026-11-05',
      dueDate: '2026-11-19',
      status: 'ANULADO',
      subtotal: '100.00',
      taxTotal: '0.00',
      total: '100.00',
      buyerSnapshot: { displayName: 'Cliente Uno' },
      issuerSnapshot: null,
      lines: Array.from({ length: 100 }, (_, i) => ({
        description: `Concepto ${i}`,
        baseAmount: '1.00',
        taxAmount: '0.00',
        total: '1.00',
      })),
    } as never);
    const calls = text.mock.calls.map((args) => String(args[0]));
    const contents = calls.join('\n');
    const pages = (buffer.toString('latin1').match(/\/Type \/Page\b/gu) ?? []).length;
    expect(pages).toBeGreaterThan(1);
    expect(calls.filter((value) => value === 'Factura')).toHaveLength(pages);
    expect(
      calls.filter((value) => value === 'Documento sin validez como factura electrónica DIAN'),
    ).toHaveLength(pages);
    expect(contents).toContain('Estado: Anulada');
    expect(calls).toContain('Cliente');
    for (const legacy of ['Documento de cobro', 'Adquirente', 'ANULADO', 'Documento interno'])
      expect(contents).not.toContain(legacy);
    text.mockRestore();
  });

  it('nombra cada estado de la factura en femenino y sin claves internas', () => {
    expect(BILLING_INVOICE_STATUS_LABELS).toEqual({
      BORRADOR: 'Borrador',
      EMITIDO: 'Emitida',
      ANULADO: 'Anulada',
      IMPORTADO: 'Importada de otro sistema',
    });
  });
});
