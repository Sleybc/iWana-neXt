/**
 * Riesgo 259: OpenAPI de `GET /search/global` documenta `matchedBy` y `exactMatch`, las señales
 * sin valor que reemplazan al correo en la respuesta.
 */
import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { SearchController } from './search.controller';
import { SearchService } from './search.service';

type Operation = { responses?: Record<string, unknown> };
type Schema = { properties?: Record<string, { enum?: string[]; nullable?: boolean }> };

describe('SearchController Swagger', () => {
  let app: INestApplication;
  let schemas: Record<string, Schema>;
  let operation: Operation | undefined;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      controllers: [SearchController],
      providers: [{ provide: SearchService, useValue: {} }],
    }).compile();
    app = moduleRef.createNestApplication();
    await app.init();
    const document = SwaggerModule.createDocument(app, new DocumentBuilder().build());
    schemas = (document.components?.schemas ?? {}) as Record<string, Schema>;
    operation = (document.paths['/search/global'] as Record<string, Operation> | undefined)?.[
      'get'
    ];
  });

  afterAll(async () => {
    await app?.close();
  });

  it('cada resultado dice qué identificador coincidió, sin su valor', () => {
    expect(schemas['GlobalSearchItemDto']?.properties?.['matchedBy']).toMatchObject({
      enum: ['email', 'slug'],
      nullable: true,
    });
  });

  it('la respuesta lleva la «Mejor coincidencia» como tipo e id', () => {
    expect(schemas['GlobalSearchResponseDto']?.properties).toHaveProperty('exactMatch');
    expect(Object.keys(schemas['GlobalSearchExactMatchDto']?.properties ?? {})).toEqual([
      'type',
      'id',
    ]);
  });

  it('documenta el límite de uso (429) y la falla del límite o la auditoría (503)', () => {
    expect(Object.keys(operation?.responses ?? {})).toEqual(
      expect.arrayContaining(['200', '429', '503']),
    );
    expect(Object.keys(schemas['GlobalSearchRateLimitedDto']?.properties ?? {})).toEqual([
      'code',
      'message',
      'window',
      'retryAfterSeconds',
    ]);
  });
});
