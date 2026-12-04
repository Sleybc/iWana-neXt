import { join } from 'node:path';
import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { TypeOrmModule } from '@nestjs/typeorm';
import { BullModule } from '@nestjs/bullmq';
import { MediaAsset } from '@iwana/db';
import { createStorageAdapter, STORAGE_PORT } from '@iwana/storage';
import { AccessControlModule } from '../access-control/access-control.module';
import { MediaService } from './media.service';
import { MediaController } from './media.controller';
import { EvidenceAssetProvider } from './evidence-asset.provider';
import { EVIDENCE_ANALYSIS_QUEUE } from './evidence-asset.provider';
import { EVIDENCE_ASSET_PORT } from '../tasks/ports/evidence-asset.port';
import { MediaPrivacyModule } from './privacy/media-privacy.module';
import { TicketAttachmentMediaPort } from '../assurance/ports/ticket-attachment-media.port';
import { TicketAttachmentMediaProvider } from './ticket-attachment-media.provider';

/**
 * Módulo Media — MOD03 Media/Assets.
 *
 * Provee:
 * - MediaService: subida, consulta, signed URLs y soft delete de assets
 * - MediaController: endpoints REST /api/v1/media/...
 * - STORAGE_PORT: adaptador de almacenamiento (MinIO o FS local según STORAGE_DRIVER)
 *
 * El provider STORAGE_PORT es un singleton global dentro del módulo.
 * Se instancia según la variable de entorno STORAGE_DRIVER:
 * - 'minio' (defecto producción): usa @aws-sdk/client-s3 contra MinIO
 * - 'local' (dev sin MinIO): usa el sistema de archivos del contenedor
 *
 * ADR-033 + ADR-034
 */
@Module({
  imports: [
    TypeOrmModule.forFeature([MediaAsset]),
    ConfigModule,
    MediaPrivacyModule,
    AccessControlModule,
    BullModule.registerQueue({ name: EVIDENCE_ANALYSIS_QUEUE }),
  ],
  providers: [
    // Provider del StoragePort — selecciona adaptador según STORAGE_DRIVER
    {
      provide: STORAGE_PORT,
      useFactory: (config: ConfigService) => {
        const driver = config.get<string>('STORAGE_DRIVER', 'local') as 'minio' | 'local';
        const forcePathStyleSetting = config.get<boolean | string>('S3_FORCE_PATH_STYLE', true);
        const forcePathStyle =
          typeof forcePathStyleSetting === 'boolean'
            ? forcePathStyleSetting
            : forcePathStyleSetting.trim().toLowerCase() === 'true';

        if (driver === 'minio') {
          return createStorageAdapter({
            driver: 'minio',
            minio: {
              endpoint: config.get<string>('S3_ENDPOINT', 'http://minio:9000'),
              region: config.get<string>('S3_REGION', 'us-east-1'),
              accessKeyId: config.get<string>('S3_ACCESS_KEY_ID', ''),
              secretAccessKey: config.get<string>('S3_SECRET_ACCESS_KEY', ''),
              bucket: config.get<string>('S3_BUCKET', 'iwana-media'),
              forcePathStyle,
              // publicBaseUrl es opcional — solo se incluye si está configurada
              ...(config.get<string>('S3_PUBLIC_BASE_URL')
                ? { publicBaseUrl: config.get<string>('S3_PUBLIC_BASE_URL') as string }
                : {}),
              // Origen público de los enlaces firmados (D2 adjuntos MOD09): el navegador no
              // resuelve el endpoint interno. Obligatorio y HTTPS en producción (app.config).
              ...(config.get<string>('S3_PUBLIC_ENDPOINT')
                ? { signingEndpoint: config.get<string>('S3_PUBLIC_ENDPOINT') as string }
                : {}),
            },
          });
        }

        // Fallback local — solo desarrollo sin MinIO
        return createStorageAdapter({
          driver: 'local',
          localBasePath: join(process.cwd(), 'storage', 'media'),
          localPublicBaseUrl: `${config.get('API_PUBLIC_BASE_URL', `http://localhost:${config.get('PORT', 3000)}`)}/storage`,
        });
      },
      inject: [ConfigService],
    },
    MediaService,
    EvidenceAssetProvider,
    {
      provide: EVIDENCE_ASSET_PORT,
      useExisting: EvidenceAssetProvider,
    },
    // Adjuntos de tickets: Soporte solo ve este puerto (spec MOD09 adjuntos §2.2).
    TicketAttachmentMediaProvider,
    { provide: TicketAttachmentMediaPort, useExisting: TicketAttachmentMediaProvider },
  ],
  controllers: [MediaController],
  exports: [
    MediaService,
    STORAGE_PORT,
    EVIDENCE_ASSET_PORT,
    TicketAttachmentMediaPort,
    MediaPrivacyModule,
  ],
})
export class MediaModule {}
