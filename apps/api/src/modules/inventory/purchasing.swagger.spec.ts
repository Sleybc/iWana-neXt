import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { PermissionsGuard } from '../access-control/guards/permissions.guard';
import { GoodsReceiptService } from './services/goods-receipt.service';
import { PurchasingQueryService } from './services/purchasing-query.service';
import { PurchasingService } from './services/purchasing.service';
import { RfqPdfService } from './services/rfq-pdf.service';
import { PurchaseOrderPdfService } from './services/purchase-order-pdf.service';
import { RfqService } from './services/rfq.service';
import { SupplierProfileService } from './services/supplier-profile.service';
import { PurchasingController } from './purchasing.controller';

function getRequestSchema(
  operation: Record<string, unknown> | undefined,
  mimeType: string,
): Record<string, unknown> | undefined {
  const requestBody = operation?.requestBody as Record<string, unknown> | undefined;
  const content = requestBody?.content as Record<string, unknown> | undefined;
  const typedBody = content?.[mimeType] as Record<string, unknown> | undefined;

  return typedBody?.schema as Record<string, unknown> | undefined;
}

describe('PurchasingController Swagger', () => {
  let app: INestApplication;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      controllers: [PurchasingController],
      providers: [
        { provide: PurchasingService, useValue: {} },
        { provide: PurchasingQueryService, useValue: {} },
        { provide: GoodsReceiptService, useValue: {} },
        { provide: RfqService, useValue: {} },
        { provide: RfqPdfService, useValue: {} },
        { provide: PurchaseOrderPdfService, useValue: {} },
        { provide: SupplierProfileService, useValue: {} },
      ],
    })
      .overrideGuard(JwtAuthGuard)
      .useValue({ canActivate: () => true })
      .overrideGuard(RolesGuard)
      .useValue({ canActivate: () => true })
      .overrideGuard(PermissionsGuard)
      .useValue({ canActivate: () => true })
      .compile();

    app = moduleRef.createNestApplication();
    await app.init();
  });

  afterAll(async () => {
    if (app) {
      await app.close();
    }
  });

  it('documenta paginación cursor ADR-064 en solicitudes de compra', () => {
    const document = SwaggerModule.createDocument(
      app,
      new DocumentBuilder().setTitle('Swagger Purchasing Test').setVersion('1.0').build(),
    );

    const listRequests = document.paths['/purchasing/requests']?.get;
    expect(listRequests?.description).toContain('ADR-064');
    expect(listRequests?.parameters?.some((p) => 'name' in p && p.name === 'limit')).toBe(true);
    expect(listRequests?.parameters?.some((p) => 'name' in p && p.name === 'cursor')).toBe(true);
    expect(listRequests?.parameters?.some((p) => 'name' in p && p.name === 'search')).toBe(true);
    expect(listRequests?.parameters?.some((p) => 'name' in p && p.name === 'kpiPreset')).toBe(true);
    expect(listRequests?.parameters?.some((p) => 'name' in p && p.name === 'page')).toBe(true);

    const listSuppliers = document.paths['/purchasing/suppliers']?.get;
    expect(listSuppliers?.description).toContain('ListMeta');
    expect(listSuppliers?.parameters?.some((p) => 'name' in p && p.name === 'page')).toBe(true);

    const listOrders = document.paths['/purchasing/orders']?.get;
    expect(listOrders?.parameters?.some((p) => 'name' in p && p.name === 'page')).toBe(true);
    expect(listOrders?.parameters?.some((p) => 'name' in p && p.name === 'limit')).toBe(true);

    const badOrder = document.paths['/purchasing/orders']?.post?.responses?.['400'] as {
      description?: string;
    };
    expect(badOrder.description).toContain('ORDER_EXCEEDS_REQUEST');
    expect(badOrder.description).toContain('REQUEST_LINE_REQUIRED');
  });

  it('documenta el eje derivado fulfillmentStatus en listado y detalle', () => {
    const document = SwaggerModule.createDocument(
      app,
      new DocumentBuilder().setTitle('Swagger Purchasing Test').setVersion('1.0').build(),
    );

    const listRequests = document.paths['/purchasing/requests']?.get;
    expect(listRequests?.description).toContain('fulfillmentStatus');
    const okResponse = listRequests?.responses?.['200'] as { description?: string } | undefined;
    expect(okResponse?.description).toContain('fulfillmentStatus');

    const getDetail = document.paths['/purchasing/requests/{id}']?.get;
    expect(getDetail?.description).toContain('fulfillmentStatus');
    expect(getDetail?.description).toContain('lines[].orderedQuantity');

    const schemas = document.components?.schemas as
      | Record<string, { properties?: Record<string, unknown> }>
      | undefined;
    const fulfillmentProperty = schemas?.PurchaseRequestFulfillmentDto?.properties
      ?.fulfillmentStatus as { enum?: string[]; allOf?: unknown } | undefined;
    expect(fulfillmentProperty).toBeDefined();
    expect(schemas?.PurchaseRequestFulfillmentDto?.properties?.closedWithShortage).toMatchObject({
      type: 'boolean',
    });

    const enumSchema = schemas?.PurchaseRequestFulfillmentStatus as { enum?: string[] } | undefined;
    const documentedValues = fulfillmentProperty?.enum ?? enumSchema?.enum ?? [];
    expect(documentedValues.sort()).toEqual(
      ['NOT_ORDERED', 'PARTIALLY_RECEIVED', 'PENDING_RECEIPT', 'RECEIVED'].sort(),
    );
  });

  it('documenta la clave de reintento de la recepción', () => {
    const document = SwaggerModule.createDocument(
      app,
      new DocumentBuilder().setTitle('Swagger Purchasing Test').setVersion('1.0').build(),
    );
    const schemas = document.components?.schemas as Record<
      string,
      { properties?: Record<string, unknown>; required?: string[] }
    >;

    expect(schemas.ReceivePurchaseOrderDto?.properties?.idempotencyKey).toMatchObject({
      maxLength: 160,
    });
    expect(schemas.ReceivePurchaseOrderDto?.required).not.toContain('idempotencyKey');
  });

  it('documenta aprobación por otra persona, cierre con saldo y novedades de recepción', () => {
    const document = SwaggerModule.createDocument(
      app,
      new DocumentBuilder().setTitle('Swagger Purchasing Test').setVersion('1.0').build(),
    );
    const post = (path: string) => document.paths[`/purchasing/${path}`]?.post;

    for (const path of ['requests/{id}/approve', 'orders/{id}/approve', 'orders/{id}/close']) {
      expect(post(path)?.responses).toHaveProperty('400');
    }
    expect(post('requests/{id}/cancel')?.responses['409']).toMatchObject({
      description: expect.stringContaining('REQUEST_HAS_LIVE_ORDERS'),
    });
    expect(post('requests/{id}/awards')?.responses['409']).toMatchObject({
      description: expect.stringContaining('AWARD_ALREADY_ORDERED'),
    });
    expect(post('orders/{id}/close')?.requestBody).toMatchObject({ required: false });

    const schemas = document.components?.schemas as Record<
      string,
      { properties?: Record<string, unknown>; required?: string[] }
    >;
    expect(schemas.ClosePurchaseOrderDto?.properties?.reason).toMatchObject({ minLength: 5 });
    expect(schemas.ClosePurchaseOrderDto?.required ?? []).toEqual([]);
    expect(schemas.ReceivePurchaseOrderLineDto?.properties?.quantityReceived).toMatchObject({
      minimum: 0,
    });
  });

  it('documenta monto estimado, novedades por línea, bodega y ficha de proveedor', () => {
    const { paths } = SwaggerModule.createDocument(app, new DocumentBuilder().build());
    expect(paths['/purchasing/requests/{id}']?.get?.description).toContain('estimatedAmount');
    expect(paths['/purchasing/orders/{id}']?.get?.description).toContain('shortageQuantity');
    expect(Object.keys(paths['/purchasing/orders/{id}/receipts']?.post?.responses ?? {})).toEqual(
      expect.arrayContaining(['400', '404']),
    );
    expect(paths['/purchasing/providers/{partyRefId}/summary']?.get?.responses).toHaveProperty(
      '404',
    );
  });

  it('documenta endpoints RFQ del modulo purchasing', () => {
    const document = SwaggerModule.createDocument(
      app,
      new DocumentBuilder().setTitle('Swagger Purchasing Test').setVersion('1.0').build(),
    );

    const createRfq = document.paths['/purchasing/requests/{id}/rfq']?.post;
    const inviteSuppliers = document.paths['/purchasing/rfqs/{rfqId}/invitations']?.post;
    const sendRfq = document.paths['/purchasing/rfqs/{rfqId}/send']?.post;
    const declineInvitation =
      document.paths['/purchasing/rfqs/{rfqId}/invitations/{invId}/decline']?.post;
    const closeRfq = document.paths['/purchasing/rfqs/{rfqId}/close']?.post;
    const getRfq = document.paths['/purchasing/rfqs/{rfqId}']?.get;
    const getRfqInvitationsZip =
      document.paths['/purchasing/rfqs/{rfqId}/invitations/pdf.zip']?.get;

    expect(createRfq?.summary).toBe(
      'Crear solicitud de cotización (RFQ) desde una solicitud de compra',
    );
    expect(
      getRequestSchema(createRfq as unknown as Record<string, unknown>, 'application/json'),
    ).toBeDefined();

    expect(inviteSuppliers?.summary).toBe('Invitar proveedores a una solicitud de cotización');
    expect(
      getRequestSchema(inviteSuppliers as unknown as Record<string, unknown>, 'application/json'),
    ).toBeDefined();

    expect(sendRfq?.summary).toBe('Enviar solicitud de cotización a proveedores invitados');
    expect(declineInvitation?.summary).toBe(
      'Registrar declinación de una invitación de cotización',
    );
    expect(
      getRequestSchema(declineInvitation as unknown as Record<string, unknown>, 'application/json'),
    ).toBeDefined();
    expect(closeRfq?.summary).toBe('Cerrar ronda de cotización');
    expect(getRfq?.summary).toBe('Obtener detalle de solicitud de cotización');
    expect(getRfqInvitationsZip?.summary).toBe(
      'Descargar un ZIP con un PDF personalizado por proveedor invitado',
    );
  });

  it('verifica que los paths RFQ estan documentados', () => {
    const document = SwaggerModule.createDocument(
      app,
      new DocumentBuilder().setTitle('Swagger Purchasing Test').setVersion('1.0').build(),
    );

    const requiredPaths = [
      '/purchasing/requests/{id}/rfq',
      '/purchasing/rfqs/{rfqId}/invitations',
      '/purchasing/rfqs/{rfqId}/send',
      '/purchasing/rfqs/{rfqId}/invitations/{invId}/decline',
      '/purchasing/rfqs/{rfqId}/close',
      '/purchasing/rfqs/{rfqId}',
      '/purchasing/rfqs/{rfqId}/invitations/pdf.zip',
    ];

    for (const path of requiredPaths) {
      expect(document.paths[path]).toBeDefined();
    }
  });

  it('documenta endpoints de gestión de proveedores', () => {
    const document = SwaggerModule.createDocument(
      app,
      new DocumentBuilder().setTitle('Swagger Purchasing Test').setVersion('1.0').build(),
    );

    const supplierPaths = [
      '/purchasing/suppliers',
      '/purchasing/suppliers/{partyRefId}',
      '/purchasing/suppliers/{partyRefId}/status',
    ];

    for (const path of supplierPaths) {
      expect(document.paths[path]).toBeDefined();
    }

    expect(document.paths['/purchasing/suppliers']?.post?.summary).toBe(
      'Dar de alta un proveedor con perfil comercial',
    );
    expect(document.paths['/purchasing/suppliers']?.get?.summary).toBe(
      'Listar proveedores con perfil comercial',
    );
  });

  it('CA-25-12: documenta taxes en POST de cotizaciones y presets en GET detail', () => {
    const document = SwaggerModule.createDocument(
      app,
      new DocumentBuilder().setTitle('Swagger Purchasing Test').setVersion('1.0').build(),
    );

    const addQuote = document.paths['/purchasing/requests/{id}/quotes']?.post;
    expect(addQuote?.summary).toBe('Registrar cotización para una solicitud');
    expect(addQuote?.description).toContain('taxes');

    const schemas = document.components?.schemas as
      | Record<string, { properties?: Record<string, unknown> }>
      | undefined;
    expect(schemas?.AddSupplierQuoteDto?.properties?.taxes).toBeDefined();
    expect(schemas?.AddSupplierQuoteDto?.properties?.shippingArrangement).toBeDefined();
    expect(schemas?.AddSupplierQuoteTaxDto).toBeDefined();

    const getDetail = document.paths['/purchasing/requests/{id}']?.get;
    expect(getDetail?.description).toContain('purchaseTaxPresets');
  });

  it('documenta PATCH para corregir una cotización registrada', () => {
    const document = SwaggerModule.createDocument(
      app,
      new DocumentBuilder().setTitle('Swagger Purchasing Test').setVersion('1.0').build(),
    );

    const updateQuote = document.paths['/purchasing/requests/{id}/quotes/{quoteId}']?.patch;
    expect(updateQuote?.summary).toBe('Corregir una cotización registrada');
    const schemas = document.components?.schemas as
      | Record<string, { properties?: Record<string, unknown> }>
      | undefined;
    expect(schemas?.UpdateSupplierQuoteDto).toBeDefined();
    expect(document.paths['/purchasing/quotes/{id}']?.patch).toBeUndefined();
    expect(document.paths['/purchasing/quotes/{id}']?.put).toBeUndefined();
  });

  it('Fase 30: documenta POST/DELETE de adjudicaciones y el eje awardCoverage', () => {
    const document = SwaggerModule.createDocument(
      app,
      new DocumentBuilder().setTitle('Swagger Purchasing Test').setVersion('1.0').build(),
    );

    const createAwards = document.paths['/purchasing/requests/{id}/awards']?.post;
    expect(createAwards?.summary).toBe('Registrar adjudicaciones por línea');
    expect(createAwards?.description).toContain('AWARD_QUOTE_MISMATCH');
    expect(createAwards?.description).toContain('AWARD_PARTY_CONFLICT');
    expect(createAwards?.description).toContain('NO-OP idempotente');
    const createAwardsOk = createAwards?.responses?.['201'] as { description?: string } | undefined;
    expect(createAwardsOk?.description).toContain('coverage');
    expect(createAwards?.responses?.['409']).toBeDefined();

    const revokeAward = document.paths['/purchasing/requests/{id}/awards/{awardId}']?.delete;
    expect(revokeAward?.summary).toBe('Revocar una adjudicación de línea');
    expect(revokeAward?.description).toContain('AWARD_ALREADY_ORDERED');
    const revokeOk = revokeAward?.responses?.['200'] as { description?: string } | undefined;
    expect(revokeOk?.description).toContain('lineStatusAfter');
    expect(revokeAward?.responses?.['409']).toBeDefined();

    const listRequests = document.paths['/purchasing/requests']?.get;
    expect(listRequests?.description).toContain('awardCoverage');
    const listOk = listRequests?.responses?.['200'] as { description?: string } | undefined;
    expect(listOk?.description).toContain('awardCoverage');

    const getDetail = document.paths['/purchasing/requests/{id}']?.get;
    expect(getDetail?.description).toContain('awardCoverage');

    const schemas = document.components?.schemas as
      | Record<string, { properties?: Record<string, unknown>; enum?: string[] }>
      | undefined;
    const coverageProperty = schemas?.PurchaseRequestAwardCoverageDto?.properties?.awardCoverage as
      | { enum?: string[]; allOf?: unknown }
      | undefined;
    expect(coverageProperty).toBeDefined();
    // Con enumName el valor se documenta como $ref al enum con nombre.
    const coverageEnumSchema = schemas?.PurchaseRequestAwardCoverage as
      | { enum?: string[] }
      | undefined;
    const documentedCoverage = coverageProperty?.enum ?? coverageEnumSchema?.enum ?? [];
    expect(documentedCoverage).toEqual(
      expect.arrayContaining([
        'NOT_AWARDED',
        'PARTIALLY_AWARDED',
        'FULLY_AWARDED',
        'PARTIALLY_ORDERED',
        'FULLY_ORDERED',
      ]),
    );
  });
});
