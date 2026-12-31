import type { Readable } from 'node:stream';

/**
 * Opciones para subir un objeto al almacenamiento.
 */
export interface PutObjectOptions {
  /** MIME type del archivo (ej: 'image/png', 'image/svg+xml') */
  contentType: string;
  /** Tamaño en bytes — recomendado para S3 multipart correcto */
  contentLength?: number;
  /** Metadatos arbitrarios asociados al objeto */
  metadata?: Record<string, string>;
}

/**
 * Contrato de almacenamiento de objetos de iWana neXt.
 *
 * El adaptador primario es MinioStorageAdapter (MinIO S3-compatible).
 * En entornos de desarrollo local sin MinIO, se puede usar LocalFsStorageAdapter
 * configurando STORAGE_DRIVER=local.
 *
 * Naming de objectKey: {tenantSchema}/{usage}/{assetId}.{ext}
 * - tenantSchema: schema del tenant (ej: 'tenant_mi_isp') o 'platform' para assets globales.
 * - usage: 'logo' | 'seal' | 'favicon' | 'login_background' | 'general'
 * - assetId: UUID del MediaAsset
 * - ext: extensión del archivo (sin punto, ej: 'png')
 *
 * ADR-033 — Storage MinIO + StoragePort
 */
/** Objeto listado por prefijo (barridos de huérfanos). */
export interface StoredObjectSummary {
  key: string;
  /** Última modificación; null si el almacenamiento no la informa. */
  lastModified: Date | null;
}

/** Cabeceras que la URL firmada impone a la respuesta del almacenamiento. */
export interface SignedUrlResponseOptions {
  responseContentType?: string;
  responseContentDisposition?: string;
}

export interface StoragePort {
  /**
   * Sube un objeto al bucket configurado.
   * @param objectKey Clave del objeto (path relativo dentro del bucket)
   * @param body Buffer o stream con el contenido del archivo
   * @param options Opciones de content-type, tamaño y metadatos
   */
  putObject(objectKey: string, body: Buffer | Readable, options: PutObjectOptions): Promise<void>;

  /**
   * Elimina un objeto del bucket.
   * No lanza error si el objeto no existe.
   * @param options.signal Aborta la petición de red; sin ella, el tiempo no tiene tope.
   */
  deleteObject(objectKey: string, options?: { signal?: AbortSignal }): Promise<void>;

  /**
   * Lista las claves bajo un prefijo (con `/` final). Opcional: lo usan los barridos de
   * huérfanos; quien lo necesite debe fallar cerrado si el adaptador no lo implementa.
   * @param options.signal Igual que en `deleteObject`.
   */
  listObjects?(prefix: string, options?: { signal?: AbortSignal }): Promise<StoredObjectSummary[]>;

  /**
   * Verifica si un objeto existe en el bucket.
   */
  objectExists(objectKey: string): Promise<boolean>;

  /**
   * Lee el contenido completo de un objeto para validaciones de integridad.
   * El consumidor debe tratar el resultado como bytes no confiables.
   */
  getObject(objectKey: string): Promise<Buffer>;

  /**
   * Construye la URL pública de un objeto (bucket público o CDN configurado).
   * Síncrono — no realiza ninguna petición de red.
   */
  getPublicUrl(objectKey: string): string;

  /**
   * Genera una URL pre-firmada para acceso temporal a un objeto privado.
   * @param objectKey Clave del objeto
   * @param expiresInSeconds Tiempo de validez en segundos (máx. 604800 = 7 días)
   * @param options Cabeceras de respuesta firmadas (opcional): fuerzan `Content-Type` y
   *        `Content-Disposition` al descargar (adjuntos de tickets, spec MOD09 §2.2).
   */
  getSignedUrl(
    objectKey: string,
    expiresInSeconds: number,
    options?: SignedUrlResponseOptions,
  ): Promise<string>;
}

/**
 * Token de inyección de dependencias para el StoragePort.
 * Usar con @Inject(STORAGE_PORT) en constructores NestJS.
 */
export const STORAGE_PORT = Symbol('STORAGE_PORT');
