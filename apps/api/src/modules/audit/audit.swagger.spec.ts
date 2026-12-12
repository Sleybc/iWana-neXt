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
});
