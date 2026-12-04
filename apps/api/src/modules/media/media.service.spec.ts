import {
  BadRequestException,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { ConfigService } from '@nestjs/config';
import { MediaAsset, MediaUsage } from '@iwana/db';
import { STORAGE_PORT } from '@iwana/storage';
import { imageSize } from 'image-size';
import { MediaService } from './media.service';
import { UploadMediaDto } from './dto/upload-media.dto';
import { validate } from 'class-validator';

jest.mock('image-size', () => ({
  imageSize: jest.fn(),
}));

/**
 * Factoría de MediaAsset para pruebas — sin PII real.
 */
function buildMediaAsset(overrides: Partial<MediaAsset> = {}): MediaAsset {
  const asset = new MediaAsset();
  asset.id = '00000000-0000-0000-0000-000000000001';
  asset.tenantSchema = 'tenant_test_isp';
  asset.usage = MediaUsage.LOGO;
  asset.themeVariant = 'light';
  asset.originalFilename = 'logo.png';
  asset.mimeType = 'image/png';
  asset.ext = 'png';
  asset.sizeBytes = 1024;
  asset.objectKey = 'tenant_test_isp/logo/00000000-0000-0000-0000-000000000001.png';
  asset.publicUrl = null;
  asset.uploadedByUserId = 'user-001';
  asset.createdAt = new Date('2026-01-01T00:00:00Z');
  asset.updatedAt = new Date('2026-01-01T00:00:00Z');
  asset.deletedAt = null;
  return Object.assign(asset, overrides);
}

// Tipo local para pruebas — evita dependencia directa del namespace Express.Multer
type MockMulterFile = {
  fieldname: string;
  originalname: string;
  encoding: string;
  mimetype: string;
  buffer: Buffer;
  size: number;
  stream: NodeJS.ReadableStream;
  destination: string;
  filename: string;
  path: string;
};

/**
 * Cabecera PNG real. El fixture usaba `Buffer.from('fake-image-bytes')`, que
 * bastaba mientras la subida solo validaba el `mimetype` declarado por el
 * cliente. Desde que también se valida el contenido —un `image/png` declarado
 * con bytes de otro formato hacía que `image-size` eligiese otro parser—, un
 * buffer arbitrario ya no representa una subida válida.
 */
const PNG_HEADER = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  Buffer.alloc(8),
]);
const PDF_HEADER = Buffer.from('%PDF-1.7\n%fixture');
const JPEG_HEADER = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(12)]);
const WEBP_HEADER = Buffer.concat([
  Buffer.from('RIFF'),
  Buffer.alloc(4),
  Buffer.from('WEBP'),
  Buffer.alloc(4),
]);

/**
 * Factoría de archivo simulado para pruebas de upload.
 */
function buildMulterFile(overrides: Partial<MockMulterFile> = {}): Express.Multer.File {
  return {
    fieldname: 'file',
    originalname: 'logo.png',
    encoding: '7bit',
    mimetype: 'image/png',
    buffer: PNG_HEADER,
    size: 16,
    stream: null as unknown as NodeJS.ReadableStream,
    destination: '',
    filename: '',
    path: '',
    ...overrides,
  } as Express.Multer.File;
}

describe('MediaService', () => {
  let service: MediaService;
  const configMap: Record<string, unknown> = {
    STORAGE_DRIVER: 'minio',
    S3_BUCKET_PUBLIC: 'false',
    S3_PUBLIC_BASE_URL: undefined,
  };

  const mockRepo = {
    create: jest.fn(),
    save: jest.fn(),
    findOne: jest.fn(),
    update: jest.fn(),
    delete: jest.fn(),
  };

  const mockStorage = {
    putObject: jest.fn(),
    deleteObject: jest.fn(),
    objectExists: jest.fn(),
    getPublicUrl: jest.fn(),
    getSignedUrl: jest.fn(),
  };

  const mockConfig = {
    get: jest.fn((key: string, fallback?: unknown) => {
      return configMap[key] ?? fallback;
    }),
  };

  beforeEach(async () => {
    jest.clearAllMocks();
    (imageSize as jest.Mock).mockReturnValue({ width: 1600, height: 900 });
    configMap.STORAGE_DRIVER = 'minio';
    configMap.S3_BUCKET_PUBLIC = 'false';
    configMap.S3_PUBLIC_BASE_URL = undefined;
    configMap.NODE_ENV = undefined;

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        MediaService,
        { provide: getRepositoryToken(MediaAsset), useValue: mockRepo },
        { provide: STORAGE_PORT, useValue: mockStorage },
        { provide: ConfigService, useValue: mockConfig },
      ],
    }).compile();

    service = module.get<MediaService>(MediaService);
  });

  describe('upload', () => {
    it('rechaza EXECUTION_EVIDENCE en la validación del DTO genérico', async () => {
      const dto = Object.assign(new UploadMediaDto(), {
        usage: MediaUsage.EXECUTION_EVIDENCE,
      });

      const errors = await validate(dto);

      expect(errors.some((error) => error.property === 'usage')).toBe(true);
      expect(errors[0]?.constraints).toEqual(expect.objectContaining({ isIn: expect.any(String) }));
    });

    it('rechaza STRATUM_EVIDENCE en la validación del DTO genérico', async () => {
      const dto = Object.assign(new UploadMediaDto(), {
        usage: MediaUsage.STRATUM_EVIDENCE,
      });

      const errors = await validate(dto);

      expect(errors.some((error) => error.property === 'usage')).toBe(true);
    });

    it('rechaza TICKET_ATTACHMENT en el DTO y en el servicio genérico', async () => {
      const dto = Object.assign(new UploadMediaDto(), { usage: MediaUsage.TICKET_ATTACHMENT });
      const errors = await validate(dto);
      expect(errors.some((error) => error.property === 'usage')).toBe(true);

      await expect(
        service.upload(
          'tenant_test_isp',
          { usage: MediaUsage.TICKET_ATTACHMENT } as UploadMediaDto,
          buildMulterFile(),
        ),
      ).rejects.toMatchObject({ response: { code: 'MEDIA_GENERIC_USAGE_FORBIDDEN' } });
      expect(mockRepo.save).not.toHaveBeenCalled();
      expect(mockStorage.putObject).not.toHaveBeenCalled();
    });

    it('rechaza PRIVACY_EVIDENCE en la validación del DTO genérico', async () => {
      const dto = Object.assign(new UploadMediaDto(), {
        usage: MediaUsage.PRIVACY_EVIDENCE,
      });

      const errors = await validate(dto);

      expect(errors.some((error) => error.property === 'usage')).toBe(true);
    });

    it('rechaza PRIVACY_EVIDENCE aunque llegue directamente al servicio genérico', async () => {
      await expect(
        service.upload(
          'tenant_test_isp',
          { usage: MediaUsage.PRIVACY_EVIDENCE } as UploadMediaDto,
          buildMulterFile(),
        ),
      ).rejects.toMatchObject({
        response: { code: 'MEDIA_GENERIC_PRIVACY_EVIDENCE_FORBIDDEN' },
      });
      expect(mockRepo.save).not.toHaveBeenCalled();
      expect(mockStorage.putObject).not.toHaveBeenCalled();
    });

    it('sube evidencia de privacidad solo con MIME y bytes admitidos', async () => {
      const saved = buildMediaAsset({ usage: MediaUsage.PRIVACY_EVIDENCE });
      mockRepo.create.mockReturnValue(saved);
      mockRepo.save.mockResolvedValue(saved);
      mockRepo.update.mockResolvedValue(undefined);
      mockStorage.putObject.mockResolvedValue(undefined);
      mockStorage.getPublicUrl.mockReturnValue('http://localhost/storage/evidence.pdf');

      const result = await service.uploadPrivacyEvidence(
        'tenant_test_isp',
        buildMulterFile({
          mimetype: 'application/pdf',
          buffer: PDF_HEADER,
          size: PDF_HEADER.length,
        }),
        'user-001',
      );

      expect(result.usage).toBe(MediaUsage.PRIVACY_EVIDENCE);
      expect(mockStorage.putObject).toHaveBeenCalledWith(
        expect.stringContaining('/privacy_evidence/'),
        PDF_HEADER,
        expect.objectContaining({ contentType: 'application/pdf' }),
      );
    });

    it.each<[string, Buffer]>([
      ['application/pdf', PDF_HEADER],
      ['image/jpeg', JPEG_HEADER],
      ['image/png', PNG_HEADER],
      ['image/webp', WEBP_HEADER],
    ])('acepta el formato autorizado %s con firma válida', async (mimetype, buffer) => {
      const saved = buildMediaAsset({ usage: MediaUsage.PRIVACY_EVIDENCE, mimeType: mimetype });
      mockRepo.create.mockReturnValue(saved);
      mockRepo.save.mockResolvedValue(saved);
      mockRepo.update.mockResolvedValue(undefined);
      mockStorage.putObject.mockResolvedValue(undefined);
      mockStorage.getPublicUrl.mockReturnValue('http://localhost/storage/evidence');

      await expect(
        service.uploadPrivacyEvidence(
          'tenant_test_isp',
          buildMulterFile({ mimetype, buffer, size: buffer.length }),
        ),
      ).resolves.toMatchObject({ usage: MediaUsage.PRIVACY_EVIDENCE });
    });

    it('rechaza evidencia de privacidad cuyo contenido no coincide con el MIME', async () => {
      await expect(
        service.uploadPrivacyEvidence(
          'tenant_test_isp',
          buildMulterFile({ mimetype: 'application/pdf', buffer: PNG_HEADER }),
        ),
      ).rejects.toMatchObject({
        response: { code: 'PRIVACY_EVIDENCE_TYPE_NOT_ALLOWED' },
      });
      expect(mockRepo.save).not.toHaveBeenCalled();
    });

    it('limita la evidencia de privacidad a 10 MiB', async () => {
      await expect(
        service.uploadPrivacyEvidence(
          'tenant_test_isp',
          buildMulterFile({
            mimetype: 'application/pdf',
            buffer: PDF_HEADER,
            size: 10 * 1024 * 1024 + 1,
          }),
        ),
      ).rejects.toThrow(BadRequestException);
      expect(mockRepo.save).not.toHaveBeenCalled();
    });

    it('rechaza tenant ausente o platform sin escribir en BD ni storage', async () => {
      const file = buildMulterFile();

      await expect(
        service.upload(undefined as unknown as string, { usage: MediaUsage.LOGO }, file),
      ).rejects.toThrow(BadRequestException);
      await expect(service.upload('platform', { usage: MediaUsage.LOGO }, file)).rejects.toThrow(
        BadRequestException,
      );
      expect(mockRepo.save).not.toHaveBeenCalled();
      expect(mockStorage.putObject).not.toHaveBeenCalled();
    });

    it('debe subir un archivo válido y retornar el DTO de respuesta', async () => {
      configMap.STORAGE_DRIVER = 'local';
      const saved = buildMediaAsset();
      mockRepo.create.mockReturnValue(saved);
      mockRepo.save.mockResolvedValue(saved);
      mockRepo.update.mockResolvedValue(undefined);
      mockStorage.putObject.mockResolvedValue(undefined);
      mockStorage.getPublicUrl.mockReturnValue(
        'http://localhost:3000/storage/tenant_test_isp/logo/00000000-0000-0000-0000-000000000001.png',
      );

      const file = buildMulterFile();
      const result = await service.upload(
        'tenant_test_isp',
        { usage: MediaUsage.LOGO, themeVariant: 'light' },
        file,
        'user-001',
      );

      expect(mockStorage.putObject).toHaveBeenCalledTimes(1);
      expect(result.id).toBe(saved.id);
      expect(result.usage).toBe(MediaUsage.LOGO);
      expect(result.mimeType).toBe('image/png');
      expect(result.publicUrl).toBe(
        'http://localhost:3000/storage/tenant_test_isp/logo/00000000-0000-0000-0000-000000000001.png',
      );
      expect(mockRepo.create).toHaveBeenCalledWith(
        expect.objectContaining({
          originalFilename: expect.stringMatching(/^[0-9a-f-]{36}\.png$/i),
        }),
      );
      expect(mockRepo.create).not.toHaveBeenCalledWith(
        expect.objectContaining({ originalFilename: file.originalname }),
      );
    });

    it('debe asignar publicUrl cuando existe S3_PUBLIC_BASE_URL aunque el bucket no sea público', async () => {
      const saved = buildMediaAsset();
      mockRepo.create.mockReturnValue(saved);
      mockRepo.save.mockResolvedValue(saved);
      mockRepo.update.mockResolvedValue(undefined);
      mockStorage.putObject.mockResolvedValue(undefined);
      mockStorage.getPublicUrl.mockReturnValue(
        'https://cdn.example.test/tenant_test_isp/logo/00000000-0000-0000-0000-000000000001.png',
      );
      configMap.S3_BUCKET_PUBLIC = 'false';
      configMap.S3_PUBLIC_BASE_URL = 'https://cdn.example.test';
      configMap.STORAGE_DRIVER = 'minio';

      const file = buildMulterFile();
      const result = await service.upload(
        'tenant_test_isp',
        { usage: MediaUsage.LOGO, themeVariant: 'light' },
        file,
        'user-001',
      );

      expect(mockStorage.getPublicUrl).toHaveBeenCalledWith(
        'tenant_test_isp/logo/00000000-0000-0000-0000-000000000001.png',
      );
      expect(result.publicUrl).toBe(
        'https://cdn.example.test/tenant_test_isp/logo/00000000-0000-0000-0000-000000000001.png',
      );
    });

    it('debe lanzar BadRequestException si el MIME type no es permitido para el uso', async () => {
      const file = buildMulterFile({ mimetype: 'application/pdf' });

      await expect(
        service.upload('tenant_test_isp', { usage: MediaUsage.LOGO }, file, 'user-001'),
      ).rejects.toThrow(BadRequestException);

      expect(mockStorage.putObject).not.toHaveBeenCalled();
    });

    it('debe rechazar el contenido que no corresponde al MIME declarado', async () => {
      // El allowlist compara contra `mimetype`, que lo declara el cliente en el
      // multipart. Declarando `image/png` con bytes de otro formato se llegaba a
      // `image-size`, que elige su parser por el contenido real y arrastra
      // avisos de DoS sin versión parcheada. Debe cortarse antes.
      const file = buildMulterFile({
        mimetype: 'image/png',
        buffer: Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(12)]),
      });

      await expect(
        service.upload('tenant_test_isp', { usage: MediaUsage.LOGO }, file, 'user-001'),
      ).rejects.toThrow(BadRequestException);

      expect(mockStorage.putObject).not.toHaveBeenCalled();
    });

    it('debe rechazar evidencia de ejecución en el upload genérico sin persistir ni escribir en storage', async () => {
      const file = buildMulterFile({
        mimetype: 'application/pdf',
        originalname: 'evidence.pdf',
      });

      const rejection = service.upload(
        'tenant_test_isp',
        { usage: MediaUsage.EXECUTION_EVIDENCE },
        file,
        'user-001',
      );

      await expect(rejection).rejects.toBeInstanceOf(BadRequestException);
      await expect(rejection).rejects.toMatchObject({
        response: {
          code: 'MEDIA_GENERIC_EXECUTION_EVIDENCE_FORBIDDEN',
        },
      });
      expect(mockRepo.create).not.toHaveBeenCalled();
      expect(mockRepo.save).not.toHaveBeenCalled();
      expect(mockStorage.putObject).not.toHaveBeenCalled();
    });

    it('debe rechazar STRATUM_EVIDENCE en el upload genérico sin persistir ni escribir en storage', async () => {
      const file = buildMulterFile({ mimetype: 'application/pdf', buffer: PDF_HEADER });

      await expect(
        service.upload('tenant_test_isp', { usage: MediaUsage.STRATUM_EVIDENCE }, file, 'user-001'),
      ).rejects.toMatchObject({
        response: { code: 'MEDIA_GENERIC_STRATUM_EVIDENCE_FORBIDDEN' },
      });
      expect(mockRepo.create).not.toHaveBeenCalled();
      expect(mockRepo.save).not.toHaveBeenCalled();
      expect(mockStorage.putObject).not.toHaveBeenCalled();
    });

    it('sube PDF con uso STRATUM_EVIDENCE y extensión PDF', async () => {
      const saved = buildMediaAsset({
        usage: MediaUsage.STRATUM_EVIDENCE,
        mimeType: 'application/pdf',
        ext: 'pdf',
      });
      mockRepo.create.mockReturnValue(saved);
      mockRepo.save.mockResolvedValue(saved);
      mockRepo.update.mockResolvedValue(undefined);
      mockStorage.putObject.mockResolvedValue(undefined);
      const file = buildMulterFile({
        originalname: 'documento.pdf',
        mimetype: 'application/pdf',
        buffer: PDF_HEADER,
        size: PDF_HEADER.length,
      });

      const result = await service.uploadStratumEvidence('tenant_test_isp', file, 'user-001');

      expect(result.usage).toBe(MediaUsage.STRATUM_EVIDENCE);
      expect(result.mimeType).toBe('application/pdf');
      expect(mockRepo.create).toHaveBeenCalledWith(
        expect.objectContaining({ usage: MediaUsage.STRATUM_EVIDENCE, ext: 'pdf' }),
      );
      expect(mockStorage.putObject).toHaveBeenCalledWith(
        expect.stringContaining('/stratum_evidence/'),
        PDF_HEADER,
        expect.objectContaining({ contentType: 'application/pdf' }),
      );
    });

    describe.each([
      [
        'estrato',
        MediaUsage.STRATUM_EVIDENCE,
        'uploadStratumEvidence',
        'getStratumEvidenceSignedUrl',
        'STRATUM_EVIDENCE_STORAGE_MUST_BE_PRIVATE',
      ],
      [
        'privacidad',
        MediaUsage.PRIVACY_EVIDENCE,
        'uploadPrivacyEvidence',
        'getPrivacyEvidenceSignedUrl',
        'PRIVACY_EVIDENCE_STORAGE_MUST_BE_PRIVATE',
      ],
    ] as const)(
      'almacenamiento privado del soporte de %s',
      (_label, usage, uploadMethod, signMethod, code) => {
        const pdf = () =>
          buildMulterFile({
            originalname: 'soporte.pdf',
            mimetype: 'application/pdf',
            buffer: PDF_HEADER,
            size: PDF_HEADER.length,
          });

        it.each(['development', 'test'])(
          'en %s admite base URL pública y nunca guarda publicUrl',
          async (runtimeEnv) => {
            Object.assign(configMap, {
              NODE_ENV: runtimeEnv,
              S3_PUBLIC_BASE_URL: 'http://localhost:9002/iwana',
            });
            const saved = buildMediaAsset({ usage, mimeType: 'application/pdf', ext: 'pdf' });
            mockRepo.create.mockReturnValue(saved);
            mockRepo.save.mockResolvedValue(saved);
            mockRepo.update.mockResolvedValue(undefined);
            mockStorage.putObject.mockResolvedValue(undefined);
            mockStorage.getPublicUrl.mockReturnValue('http://localhost:9002/iwana/filtrado.pdf');

            const result = await service[uploadMethod]('tenant_test_isp', pdf(), 'user-001');

            expect(result.publicUrl).toBeNull();
            expect(mockStorage.getPublicUrl).not.toHaveBeenCalled();
            expect(mockRepo.update).toHaveBeenCalledWith(
              saved.id,
              expect.objectContaining({ publicUrl: null }),
            );

            mockRepo.findOne.mockResolvedValue({ ...saved, deletedAt: null });
            mockStorage.getSignedUrl.mockResolvedValue('http://localhost:9002/firmada');
            await expect(service[signMethod](saved.id, 'tenant_test_isp')).resolves.toMatchObject({
              signedUrl: 'http://localhost:9002/firmada',
            });
          },
        );

        it.each([
          ['driver local', { STORAGE_DRIVER: 'local' }],
          ['bucket público', { S3_BUCKET_PUBLIC: 'true' }],
          [
            'base URL pública en producción',
            { NODE_ENV: 'production', S3_PUBLIC_BASE_URL: 'https://cdn.example.test' },
          ],
          [
            'base URL pública en staging',
            { NODE_ENV: 'staging', S3_PUBLIC_BASE_URL: 'https://cdn.example.test' },
          ],
        ])('falla cerrada con %s antes de crear el asset o firmar', async (_reason, config) => {
          Object.assign(configMap, config);

          await expect(
            service[uploadMethod]('tenant_test_isp', pdf(), 'user-001'),
          ).rejects.toMatchObject({
            status: 503,
            response: expect.objectContaining({ code }),
          });
          await expect(service[signMethod]('asset-1', 'tenant_test_isp')).rejects.toMatchObject({
            status: 503,
          });
          expect(mockRepo.create).not.toHaveBeenCalled();
          expect(mockRepo.findOne).not.toHaveBeenCalled();
          expect(mockStorage.putObject).not.toHaveBeenCalled();
          expect(mockStorage.getSignedUrl).not.toHaveBeenCalled();
        });
      },
    );

    it('acepta soporte de estrato de exactamente 10 MiB', async () => {
      const maxBytes = 10 * 1024 * 1024;
      const saved = buildMediaAsset({
        usage: MediaUsage.STRATUM_EVIDENCE,
        mimeType: 'application/pdf',
        ext: 'pdf',
        sizeBytes: maxBytes,
      });
      mockRepo.create.mockReturnValue(saved);
      mockRepo.save.mockResolvedValue(saved);
      mockRepo.update.mockResolvedValue(undefined);
      mockStorage.putObject.mockResolvedValue(undefined);
      const file = buildMulterFile({
        originalname: 'support.pdf',
        mimetype: 'application/pdf',
        buffer: PDF_HEADER,
        size: maxBytes,
      });

      const result = await service.uploadStratumEvidence('tenant_test_isp', file, 'user-001');

      expect(result.sizeBytes).toBe(maxBytes);
      expect(mockRepo.save).toHaveBeenCalledTimes(1);
      expect(mockStorage.putObject).toHaveBeenCalledTimes(1);
    });

    it('rechaza soporte de estrato superior a 10 MiB antes de persistir', async () => {
      const file = buildMulterFile({
        originalname: 'support.pdf',
        mimetype: 'application/pdf',
        buffer: PDF_HEADER,
        size: 10 * 1024 * 1024 + 1,
      });

      await expect(
        service.uploadStratumEvidence('tenant_test_isp', file, 'user-001'),
      ).rejects.toThrow(BadRequestException);
      expect(mockRepo.save).not.toHaveBeenCalled();
      expect(mockStorage.putObject).not.toHaveBeenCalled();
    });

    it('rechaza la carga dedicada cuando falta el archivo', async () => {
      await expect(
        service.uploadStratumEvidence(
          'tenant_test_isp',
          undefined as unknown as Express.Multer.File,
        ),
      ).rejects.toThrow(BadRequestException);
      expect(mockRepo.save).not.toHaveBeenCalled();
      expect(mockStorage.putObject).not.toHaveBeenCalled();
    });

    it('responde 422 con código estable si el PDF declara bytes de otro tipo', async () => {
      const file = buildMulterFile({
        originalname: 'documento.pdf',
        mimetype: 'application/pdf',
        buffer: Buffer.from('not a PDF document'),
        size: 19,
      });

      await expect(
        service.uploadStratumEvidence('tenant_test_isp', file, 'user-001'),
      ).rejects.toMatchObject({
        status: 422,
        response: { code: 'STRATUM_EVIDENCE_TYPE_NOT_ALLOWED' },
      });
      expect(mockRepo.save).not.toHaveBeenCalled();
      expect(mockStorage.putObject).not.toHaveBeenCalled();
    });

    it('responde 422 con formatos de negocio si el MIME no pertenece a la allowlist', async () => {
      const file = buildMulterFile({
        originalname: 'documento.gif',
        mimetype: 'image/gif',
        buffer: Buffer.from('GIF89a0123456789'),
        size: 16,
      });

      await expect(
        service.uploadStratumEvidence('tenant_test_isp', file, 'user-001'),
      ).rejects.toMatchObject({
        status: 422,
        response: {
          code: 'STRATUM_EVIDENCE_TYPE_NOT_ALLOWED',
          message: expect.stringContaining('PDF'),
        },
      });
      expect(mockRepo.save).not.toHaveBeenCalled();
      expect(mockStorage.putObject).not.toHaveBeenCalled();
    });

    it('debe lanzar BadRequestException si el archivo supera el tamaño máximo', async () => {
      // Logo tiene límite de 1 MB = 1048576 bytes
      const file = buildMulterFile({
        mimetype: 'image/png',
        size: 2 * 1024 * 1024, // 2 MB
      });

      await expect(
        service.upload('tenant_test_isp', { usage: MediaUsage.LOGO }, file, 'user-001'),
      ).rejects.toThrow(BadRequestException);
    });

    it('debe rechazar logo cuando la proporción no cumple las reglas de diseño', async () => {
      const saved = buildMediaAsset();
      mockRepo.create.mockReturnValue(saved);
      mockRepo.save.mockResolvedValue(saved);
      (imageSize as jest.Mock).mockReturnValue({ width: 300, height: 300 });

      const file = buildMulterFile({ mimetype: 'image/png', size: 1024 });

      await expect(
        service.upload('tenant_test_isp', { usage: MediaUsage.LOGO }, file, 'user-001'),
      ).rejects.toThrow(BadRequestException);

      expect(mockStorage.putObject).not.toHaveBeenCalled();
    });

    it('debe rechazar fondo de login con resolución menor a la mínima', async () => {
      const saved = buildMediaAsset({ usage: MediaUsage.LOGIN_BACKGROUND });
      mockRepo.create.mockReturnValue(saved);
      mockRepo.save.mockResolvedValue(saved);
      (imageSize as jest.Mock).mockReturnValue({ width: 1024, height: 600 });

      const file = buildMulterFile({ mimetype: 'image/png', size: 4096 });

      await expect(
        service.upload(
          'tenant_test_isp',
          { usage: MediaUsage.LOGIN_BACKGROUND, themeVariant: 'light' },
          file,
          'user-001',
        ),
      ).rejects.toThrow(BadRequestException);

      expect(mockStorage.putObject).not.toHaveBeenCalled();
    });

    it('debe hacer rollback en BD si falla el storage', async () => {
      const saved = buildMediaAsset();
      mockRepo.create.mockReturnValue(saved);
      mockRepo.save.mockResolvedValue(saved);
      mockStorage.putObject.mockRejectedValue(new Error('Storage error'));

      const file = buildMulterFile();

      await expect(
        service.upload('tenant_test_isp', { usage: MediaUsage.LOGO }, file, 'user-001'),
      ).rejects.toThrow(BadRequestException);

      // Debe haberse eliminado el registro de BD
      expect(mockRepo.delete).toHaveBeenCalledWith(saved.id);
    });
  });

  describe('findOne', () => {
    it('debe retornar el DTO cuando el asset existe', async () => {
      const asset = buildMediaAsset();
      mockRepo.findOne.mockResolvedValue(asset);

      const result = await service.findOne(asset.id, 'tenant_test_isp');

      expect(result.id).toBe(asset.id);
    });

    it('debe lanzar NotFoundException si el asset no existe', async () => {
      mockRepo.findOne.mockResolvedValue(null);

      await expect(service.findOne('no-existe', 'tenant_test_isp')).rejects.toThrow(
        NotFoundException,
      );
    });

    it('debe lanzar NotFoundException si el asset tiene deletedAt', async () => {
      const asset = buildMediaAsset({ deletedAt: new Date() });
      mockRepo.findOne.mockResolvedValue(asset);

      await expect(service.findOne(asset.id, 'tenant_test_isp')).rejects.toThrow(NotFoundException);
    });

    it('responde 404 a un adjunto de ticket: solo Soporte lo lee, con los permisos del comentario', async () => {
      const asset = buildMediaAsset({ usage: MediaUsage.TICKET_ATTACHMENT });
      mockRepo.findOne.mockResolvedValue(asset);

      await expect(service.findOne(asset.id, 'tenant_test_isp')).rejects.toThrow(NotFoundException);
    });
  });

  describe('getSignedUrl', () => {
    it('debe retornar URL firmada con expiración dentro del límite de 1 hora', async () => {
      const asset = buildMediaAsset();
      mockRepo.findOne.mockResolvedValue(asset);
      mockStorage.getSignedUrl.mockResolvedValue('https://minio/signed-url?...');

      const result = await service.getSignedUrl(asset.id, 'tenant_test_isp', 7200);

      // Debe limitar a 3600 segundos por política de seguridad
      expect(mockStorage.getSignedUrl).toHaveBeenCalledWith(asset.objectKey, 3600);
      expect(result.signedUrl).toBe('https://minio/signed-url?...');
    });

    it('oculta los adjuntos de tickets del endpoint genérico (visibilidad del comentario)', async () => {
      const asset = buildMediaAsset({ usage: MediaUsage.TICKET_ATTACHMENT });
      mockRepo.findOne.mockResolvedValue(asset);

      await expect(service.getSignedUrl(asset.id, 'tenant_test_isp')).rejects.toThrow(
        NotFoundException,
      );
      expect(mockStorage.getSignedUrl).not.toHaveBeenCalled();
    });

    it('oculta assets STRATUM_EVIDENCE del endpoint genérico', async () => {
      const asset = buildMediaAsset({ usage: MediaUsage.STRATUM_EVIDENCE });
      mockRepo.findOne.mockResolvedValue(asset);

      await expect(service.getSignedUrl(asset.id, 'tenant_test_isp')).rejects.toThrow(
        NotFoundException,
      );
      expect(mockStorage.getSignedUrl).not.toHaveBeenCalled();
    });

    it('D-6: la evidencia de ejecución de una OT no se firma por la ruta genérica', async () => {
      const asset = buildMediaAsset({ usage: MediaUsage.EXECUTION_EVIDENCE });
      mockRepo.findOne.mockResolvedValue(asset);

      await expect(service.getSignedUrl(asset.id, 'tenant_test_isp')).rejects.toThrow(
        NotFoundException,
      );
      expect(mockStorage.getSignedUrl).not.toHaveBeenCalled();
    });

    it('D-6: un uso que no es de branding no se firma aunque no esté en la lista de privados', async () => {
      const asset = buildMediaAsset({ usage: 'uso_futuro' as MediaUsage });
      mockRepo.findOne.mockResolvedValue(asset);

      await expect(service.getSignedUrl(asset.id, 'tenant_test_isp')).rejects.toThrow(
        NotFoundException,
      );
      expect(mockStorage.getSignedUrl).not.toHaveBeenCalled();
    });

    it.each([
      MediaUsage.LOGO,
      MediaUsage.SEAL,
      MediaUsage.FAVICON,
      MediaUsage.LOGIN_BACKGROUND,
      MediaUsage.GENERAL,
    ])('D-6: el branding (%s) sigue firmándose por la ruta genérica', async (usage) => {
      const asset = buildMediaAsset({ usage });
      mockRepo.findOne.mockResolvedValue(asset);
      mockStorage.getSignedUrl.mockResolvedValue('https://minio/branding');

      await expect(service.getSignedUrl(asset.id, 'tenant_test_isp')).resolves.toMatchObject({
        signedUrl: 'https://minio/branding',
      });
    });

    it('oculta PRIVACY_EVIDENCE del endpoint genérico', async () => {
      const asset = buildMediaAsset({ usage: MediaUsage.PRIVACY_EVIDENCE });
      mockRepo.findOne.mockResolvedValue(asset);

      await expect(service.getSignedUrl(asset.id, 'tenant_test_isp')).rejects.toThrow(
        NotFoundException,
      );
      expect(mockStorage.getSignedUrl).not.toHaveBeenCalled();
    });

    it('solo firma PRIVACY_EVIDENCE por el método dedicado y limita a 300 segundos', async () => {
      const asset = buildMediaAsset({ usage: MediaUsage.PRIVACY_EVIDENCE });
      mockRepo.findOne.mockResolvedValue(asset);
      mockStorage.getSignedUrl.mockResolvedValue('https://minio/privacy-proof');

      const result = await service.getPrivacyEvidenceSignedUrl(asset.id, 'tenant_test_isp');

      expect(mockStorage.getSignedUrl).toHaveBeenCalledWith(asset.objectKey, 300);
      expect(result.signedUrl).toBe('https://minio/privacy-proof');
    });

    it('el método dedicado no firma un asset con otro uso', async () => {
      const asset = buildMediaAsset({ usage: MediaUsage.GENERAL });
      mockRepo.findOne.mockResolvedValue(asset);

      await expect(
        service.getPrivacyEvidenceSignedUrl(asset.id, 'tenant_test_isp'),
      ).rejects.toThrow(NotFoundException);
      expect(mockStorage.getSignedUrl).not.toHaveBeenCalled();
    });
  });

  describe('softDelete', () => {
    it('debe marcar deleted_at en el asset existente', async () => {
      const asset = buildMediaAsset();
      mockRepo.findOne.mockResolvedValue(asset);
      mockRepo.update.mockResolvedValue(undefined);

      await service.softDelete(asset.id, 'tenant_test_isp');

      expect(mockRepo.update).toHaveBeenCalledWith(
        asset.id,
        expect.objectContaining({ deletedAt: expect.any(Date) }),
      );
    });

    it('debe lanzar NotFoundException si el asset no existe', async () => {
      mockRepo.findOne.mockResolvedValue(null);

      await expect(service.softDelete('no-existe', 'tenant_test_isp')).rejects.toThrow(
        NotFoundException,
      );
    });

    it('debe lanzar NotFoundException si el asset ya está eliminado', async () => {
      const asset = buildMediaAsset({ deletedAt: new Date() });
      mockRepo.findOne.mockResolvedValue(asset);

      await expect(service.softDelete(asset.id, 'tenant_test_isp')).rejects.toThrow(
        NotFoundException,
      );
    });

    it.each([
      MediaUsage.STRATUM_EVIDENCE,
      MediaUsage.PRIVACY_EVIDENCE,
      MediaUsage.TICKET_ATTACHMENT,
      MediaUsage.EXECUTION_EVIDENCE,
    ])('el borrado genérico no alcanza la evidencia %s', async (usage) => {
      mockRepo.findOne.mockResolvedValue(buildMediaAsset({ usage }));

      await expect(service.softDelete('asset-1', 'tenant_test_isp')).rejects.toThrow(
        NotFoundException,
      );
      expect(mockRepo.update).not.toHaveBeenCalled();
    });

    it('el retiro dedicado borra solo soportes de estrato', async () => {
      mockRepo.findOne.mockResolvedValueOnce(
        buildMediaAsset({ usage: MediaUsage.STRATUM_EVIDENCE }),
      );
      mockRepo.update.mockResolvedValue(undefined);
      await service.softDeleteStratumEvidence('asset-1', 'tenant_test_isp');
      expect(mockRepo.update).toHaveBeenCalledTimes(1);

      mockRepo.findOne.mockResolvedValueOnce(buildMediaAsset({ usage: MediaUsage.LOGO }));
      await expect(service.softDeleteStratumEvidence('asset-2', 'tenant_test_isp')).rejects.toThrow(
        NotFoundException,
      );
      expect(mockRepo.update).toHaveBeenCalledTimes(1);
    });
  });
});
