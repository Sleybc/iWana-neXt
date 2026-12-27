/**
 * Riesgo 100: el listado y la exportación del historial de la empresa documentan en OpenAPI
 * el filtro `excludeAccessEvents`, igual que la auditoría de plataforma.
 */
import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { AuditController } from './audit.controller';
import { AuditQueryService } from './audit-query.service';
import { EffectivePermissionsService } from '../access-control/services/effective-permissions.service';

describe('AuditController Swagger', () => {
  let app: INestApplication;
  let paths: Record<string, Record<string, { parameters?: Array<{ name: string; in: string }> }>>;

  let schemas: Record<string, { properties?: Record<string, unknown>; required?: string[] }>;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      controllers: [AuditController],
      providers: [
        { provide: AuditQueryService, useValue: {} },
        { provide: EffectivePermissionsService, useValue: {} },
      ],
    }).compile();
    app = moduleRef.createNestApplication();
    await app.init();
    const document = SwaggerModule.createDocument(app, new DocumentBuilder().build());
    paths = document.paths as typeof paths;
    schemas = (document.components?.schemas ?? {}) as typeof schemas;
  });

  afterAll(async () => {
    await app?.close();
  });

  it.each(['/audit-logs', '/audit-logs/export'])('%s documenta excludeAccessEvents', (path) => {
    const names = (paths[path]?.['get']?.parameters ?? [])
      .filter((param) => param.in === 'query')
      .map((param) => param.name);
    expect(names).toContain('excludeAccessEvents');
  });

  const queryNames = (path: string) =>
    (paths[path]?.['get']?.parameters ?? [])
      .filter((param) => param.in === 'query')
      .map((param) => param.name);

  it.each(['/audit-logs', '/audit-logs/export'])('%s documenta group y part', (path) => {
    expect(queryNames(path)).toEqual(expect.arrayContaining(['group', 'part']));
  });

  it('el resumen documenta window y los filtros, sin group, part, cursor ni limit', () => {
    expect(queryNames('/audit-logs/summary').sort()).toEqual(
      [
        'action',
        'entityId',
        'entityType',
        'excludeAccessEvents',
        'fromDate',
        'toDate',
        'userId',
        'window',
      ].sort(),
    );
  });

  it('el listado documenta changedFields como arreglo de textos anulable', () => {
    expect(JSON.stringify(paths['/audit-logs']?.['get'])).toContain(
      '#/components/schemas/AuditLogListResponseDto',
    );
    expect(JSON.stringify(schemas['AuditLogListResponseDto'])).toContain(
      '#/components/schemas/AuditLogResponseDto',
    );
    expect(schemas['AuditLogResponseDto']?.properties?.['changedFields']).toMatchObject({
      type: 'array',
      items: { type: 'string' },
      nullable: true,
    });
  });

  it('la exportación documenta sus errores y la cabecera de archivo incompleto', () => {
    const { responses } = paths['/audit-logs/export']?.['get'] as unknown as {
      responses: Record<string, { headers?: Record<string, unknown> }>;
    };

    expect(Object.keys(responses)).toEqual(
      expect.arrayContaining(['200', '400', '401', '403', '429']),
    );
    expect(responses['200']?.headers).toHaveProperty('X-Export-Truncated');
  });
});
