import {
  DeleteObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  ListObjectsV2Command,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import type { Readable } from 'node:stream';
import type {
  PutObjectOptions,
  SignedUrlResponseOptions,
  StoragePort,
  StoredObjectSummary,
} from '../ports/storage.port';

/**
 * Configuración para el adaptador MinIO / S3.
 */
export interface MinioStorageConfig {
  /** Endpoint completo, ej: 'http://localhost:9002' o 'http://minio:9000' */
  endpoint: string;
  /** Región — MinIO acepta cualquier valor, ej: 'us-east-1' */
  region: string;
  accessKeyId: string;
  secretAccessKey: string;
  /** Nombre del bucket donde se almacenan los objetos */
  bucket: string;
  /**
   * Forzar path-style para MinIO on-premise.
   * Con virtual-hosted-style MinIO requiere wildcard DNS — no disponible on-prem.
   */
  forcePathStyle: boolean;
  /**
   * URL base para construir URLs públicas de los objetos.
   * Si no se provee, se construye desde endpoint + bucket.
   * Ej: 'https://cdn.midominio.co'
   */
  publicBaseUrl?: string;
  /**
   * Origen público con el que se firman los enlaces de descarga (`S3_PUBLIC_ENDPOINT`), p. ej.
   * `https://archivos.iwana.co`. La firma SigV4 incluye el host: un enlace firmado con el
   * endpoint interno (`http://minio:9000`) no lo abre ningún navegador. Sin valor se firma con
   * `endpoint` (desarrollo). Firmar no hace llamadas de red: el cliente público solo calcula.
   */
  signingEndpoint?: string;
}

/**
 * Adaptador de almacenamiento MinIO / S3 compatible.
 *
 * Usa @aws-sdk/client-s3 v3 con path-style forced para compatibilidad on-premise
 * con MinIO sin DNS wildcard.
 *
 * ADR-033 — Storage MinIO + StoragePort
 */
export class MinioStorageAdapter implements StoragePort {
  private readonly client: S3Client;
  /** Solo firma enlaces con el origen público; nunca envía peticiones. */
  private readonly signingClient: S3Client;
  private readonly bucket: string;
  private readonly publicBaseUrl: string;

  constructor(private readonly config: MinioStorageConfig) {
    this.bucket = config.bucket;

    const clientFor = (endpoint: string) =>
      new S3Client({
        endpoint,
        region: config.region,
        credentials: {
          accessKeyId: config.accessKeyId,
          secretAccessKey: config.secretAccessKey,
        },
        forcePathStyle: config.forcePathStyle,
      });
    this.client = clientFor(config.endpoint);
    const signingEndpoint = config.signingEndpoint?.trim();
    this.signingClient =
      signingEndpoint && signingEndpoint !== config.endpoint
        ? clientFor(signingEndpoint)
        : this.client;

    // URL pública: si se configura publicBaseUrl, usarla; si no, construir desde endpoint+bucket
    this.publicBaseUrl =
      config.publicBaseUrl?.replace(/\/$/, '') ??
      `${config.endpoint.replace(/\/$/, '')}/${config.bucket}`;
  }

  async putObject(
    objectKey: string,
    body: Buffer | Readable,
    options: PutObjectOptions,
  ): Promise<void> {
    await this.client.send(
      new PutObjectCommand({
        Bucket: this.bucket,
        Key: objectKey,
        Body: body,
        ContentType: options.contentType,
        ContentLength: options.contentLength,
        Metadata: options.metadata,
      }),
    );
  }

  async deleteObject(objectKey: string, options?: { signal?: AbortSignal }): Promise<void> {
    await this.client.send(
      new DeleteObjectCommand({
        Bucket: this.bucket,
        Key: objectKey,
      }),
      options?.signal ? { abortSignal: options.signal } : {},
    );
  }

  async listObjects(
    prefix: string,
    options?: { signal?: AbortSignal },
  ): Promise<StoredObjectSummary[]> {
    const objects: StoredObjectSummary[] = [];
    let token: string | undefined;
    do {
      const page = await this.client.send(
        new ListObjectsV2Command({ Bucket: this.bucket, Prefix: prefix, ContinuationToken: token }),
        options?.signal ? { abortSignal: options.signal } : {},
      );
      for (const item of page.Contents ?? []) {
        if (item.Key) objects.push({ key: item.Key, lastModified: item.LastModified ?? null });
      }
      token = page.IsTruncated ? page.NextContinuationToken : undefined;
    } while (token);
    return objects;
  }

  async objectExists(objectKey: string): Promise<boolean> {
    try {
      await this.client.send(
        new HeadObjectCommand({
          Bucket: this.bucket,
          Key: objectKey,
        }),
      );
      return true;
    } catch (err) {
      // HeadObject lanza NotFound o NoSuchKey cuando el objeto no existe
      const code = (err as { name?: string })?.name;
      if (code === 'NotFound' || code === 'NoSuchKey') {
        return false;
      }
      throw err;
    }
  }

  async getObject(objectKey: string): Promise<Buffer> {
    const response = await this.client.send(
      new GetObjectCommand({
        Bucket: this.bucket,
        Key: objectKey,
      }),
    );

    if (!response.Body) {
      throw new Error('Storage object returned without a body');
    }

    if ('transformToByteArray' in response.Body) {
      return Buffer.from(await response.Body.transformToByteArray());
    }

    const chunks: Buffer[] = [];
    for await (const chunk of response.Body as AsyncIterable<Uint8Array | string>) {
      chunks.push(Buffer.from(chunk));
    }
    return Buffer.concat(chunks);
  }

  getPublicUrl(objectKey: string): string {
    return `${this.publicBaseUrl}/${objectKey}`;
  }

  async getSignedUrl(
    objectKey: string,
    expiresInSeconds: number,
    options?: SignedUrlResponseOptions,
  ): Promise<string> {
    const command = new GetObjectCommand({
      Bucket: this.bucket,
      Key: objectKey,
      ...(options?.responseContentType ? { ResponseContentType: options.responseContentType } : {}),
      ...(options?.responseContentDisposition
        ? { ResponseContentDisposition: options.responseContentDisposition }
        : {}),
    });

    return getSignedUrl(this.signingClient, command, { expiresIn: expiresInSeconds });
  }
}
