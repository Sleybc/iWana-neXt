import { randomBytes } from 'node:crypto';
import { ConfigService } from '@nestjs/config';
import { createApiTypeOrmOptions, createAppConfigurationSchema } from './app.config';

describe('AppModule configuration', () => {
  const validAesKey = '0123456789abcdef'.repeat(4);

  function productionEnvironment(overrides: Record<string, string> = {}) {
    return {
      NODE_ENV: 'production',
      DB_NAME: 'iwana_test',
      DB_USER: 'iwana_app',
      DB_PASSWORD: 'synthetic-test-password',
      REDIS_PASSWORD: 'synthetic-test-redis-password',
      INTERNAL_QUEUE_SIGNING_KEY: randomBytes(32).toString('base64'),
      JWT_PRIVATE_KEY: 'synthetic-test-private-key',
      JWT_PUBLIC_KEY: 'synthetic-test-public-key',
      EXECUTION_ORDER_IDEMPOTENCY_SECRET: 'x'.repeat(32),
      TASK_IDEMPOTENCY_SECRET: 'x'.repeat(32),
      MFA_ENCRYPTION_KEY: validAesKey,
      PII_HASH_KEY: 'fedcba9876543210'.repeat(4),
      STORAGE_DRIVER: 'minio',
      S3_PUBLIC_ENDPOINT: 'https://archivos.example.test',
      S3_ACCESS_KEY_ID: 'synthetic-user',
      S3_SECRET_ACCESS_KEY: 'synthetic-secret',
      TYPESENSE_HOST: 'typesense',
      TYPESENSE_API_KEY: 'synthetic-key',
      CORS_ORIGIN: 'https://app.example.test,https://portal.example.test',
      FRONTEND_URL: 'https://app.example.test',
      PORTAL_URL: 'https://portal.example.test',
      ...overrides,
    };
  }

  it('falla cerrado en producción si falta PII_ENCRYPTION_KEY', () => {
    const validation = createAppConfigurationSchema().validate(productionEnvironment(), {
      abortEarly: false,
    });

    expect(validation.error?.details.map(({ path }) => path.join('.'))).toContain(
      'PII_ENCRYPTION_KEY',
    );
  });

  it('rechaza en producción PII_ENCRYPTION_KEY igual a MFA_ENCRYPTION_KEY', () => {
    const validation = createAppConfigurationSchema().validate(
      productionEnvironment({ PII_ENCRYPTION_KEY: validAesKey }),
      { abortEarly: false },
    );

    expect(validation.error?.details.map(({ path }) => path.join('.'))).toContain(
      'PII_ENCRYPTION_KEY',
    );
  });

  it('permite fallback PII solo fuera de producción y habilita lectura legado por defecto', () => {
    const validation = createAppConfigurationSchema().validate({
      NODE_ENV: 'development',
      DB_NAME: 'iwana_test',
      DB_USER: 'iwana_app',
      DB_PASSWORD: '',
      REDIS_PASSWORD: 'synthetic-test-redis-password',
      JWT_PRIVATE_KEY: 'synthetic-test-private-key',
      JWT_PUBLIC_KEY: 'synthetic-test-public-key',
      EXECUTION_ORDER_IDEMPOTENCY_SECRET: 'x'.repeat(32),
      TASK_IDEMPOTENCY_SECRET: 'x'.repeat(32),
      MFA_ENCRYPTION_KEY: validAesKey,
      PII_HASH_KEY: 'fedcba9876543210'.repeat(4),
    });

    expect(validation.error).toBeUndefined();
    expect(validation.value.PII_DECRYPT_LEGACY_MFA).toBe(true);
  });

  it.each([
    ['REDIS_PASSWORD', {}],
    ['REDIS_PASSWORD', { REDIS_PASSWORD: '   ' }],
    ['EXECUTION_ORDER_IDEMPOTENCY_SECRET', {}],
    ['EXECUTION_ORDER_IDEMPOTENCY_SECRET', { EXECUTION_ORDER_IDEMPOTENCY_SECRET: 'short' }],
    ['TASK_IDEMPOTENCY_SECRET', { EXECUTION_ORDER_IDEMPOTENCY_SECRET: 'x'.repeat(32) }],
    [
      'TASK_IDEMPOTENCY_SECRET',
      { EXECUTION_ORDER_IDEMPOTENCY_SECRET: 'x'.repeat(32), TASK_IDEMPOTENCY_SECRET: 'short' },
    ],
    [
      'JWT_PRIVATE_KEY',
      {
        EXECUTION_ORDER_IDEMPOTENCY_SECRET: 'x'.repeat(32),
        TASK_IDEMPOTENCY_SECRET: 'x'.repeat(32),
      },
    ],
    [
      'JWT_PUBLIC_KEY',
      {
        EXECUTION_ORDER_IDEMPOTENCY_SECRET: 'x'.repeat(32),
        TASK_IDEMPOTENCY_SECRET: 'x'.repeat(32),
        JWT_PRIVATE_KEY: 'not-a-real-key',
      },
    ],
    [
      'MFA_ENCRYPTION_KEY',
      {
        EXECUTION_ORDER_IDEMPOTENCY_SECRET: 'x'.repeat(32),
        TASK_IDEMPOTENCY_SECRET: 'x'.repeat(32),
        JWT_PRIVATE_KEY: 'not-a-real-key',
        JWT_PUBLIC_KEY: 'not-a-real-key',
      },
    ],
    [
      'PII_HASH_KEY',
      {
        EXECUTION_ORDER_IDEMPOTENCY_SECRET: 'x'.repeat(32),
        TASK_IDEMPOTENCY_SECRET: 'x'.repeat(32),
        JWT_PRIVATE_KEY: 'not-a-real-key',
        JWT_PUBLIC_KEY: 'not-a-real-key',
        MFA_ENCRYPTION_KEY: '0123456789abcdef'.repeat(4),
      },
    ],
  ])('rechaza configuración inválida al arrancar: %s', (variable, environment) => {
    const validation = createAppConfigurationSchema().validate(environment, { abortEarly: false });

    expect(validation.error?.details.map(({ path }) => path.join('.'))).toContain(variable);
  });

  it.each([
    ['S3/MinIO credentials', 'S3_ACCESS_KEY_ID'],
    ['Typesense credentials', 'TYPESENSE_API_KEY'],
  ])('rechaza credenciales de servicios ausentes en producción: %s', (service, variable) => {
    const validation = createAppConfigurationSchema().validate(
      {
        NODE_ENV: 'production',
        DB_NAME: 'dbiw',
        DB_USER: 'iwana_app',
        DB_PASSWORD: 'placeholder',
        REDIS_PASSWORD: 'test-only-redis-password',
        INTERNAL_QUEUE_SIGNING_KEY: randomBytes(32).toString('base64'),
        JWT_PRIVATE_KEY: 'not-a-real-key',
        JWT_PUBLIC_KEY: 'not-a-real-key',
        EXECUTION_ORDER_IDEMPOTENCY_SECRET: 'x'.repeat(32),
        TASK_IDEMPOTENCY_SECRET: 'x'.repeat(32),
        MFA_ENCRYPTION_KEY: 'a'.repeat(64),
        PII_HASH_KEY: '0123456789abcdef'.repeat(4),
        ...(service === 'S3/MinIO credentials'
          ? { TYPESENSE_HOST: 'typesense', TYPESENSE_API_KEY: 'typesense-key' }
          : { S3_ACCESS_KEY_ID: 'minio-user', S3_SECRET_ACCESS_KEY: 'minio-secret' }),
      },
      { abortEarly: false },
    );

    expect(validation.error?.details.map(({ path }) => path.join('.'))).toContain(variable);
  });

  it('no asigna umbrales de lag por defecto', () => {
    const keys = createAppConfigurationSchema().describe().keys;

    expect(keys?.OUTBOX_RELAY_LAG_DEGRADED_SECONDS?.flags?.default).toBeUndefined();
    expect(keys?.OUTBOX_RELAY_LAG_STOPPED_SECONDS?.flags?.default).toBeUndefined();
  });

  it('rechaza el almacenamiento local en producción', () => {
    const validation = createAppConfigurationSchema().validate(
      {
        NODE_ENV: 'production',
        DB_NAME: 'dbiw',
        DB_USER: 'iwana_app',
        DB_PASSWORD: 'test-placeholder',
        REDIS_PASSWORD: 'test-only-redis-password',
        INTERNAL_QUEUE_SIGNING_KEY: randomBytes(32).toString('base64'),
        JWT_PRIVATE_KEY: 'not-a-real-key',
        JWT_PUBLIC_KEY: 'not-a-real-key',
        EXECUTION_ORDER_IDEMPOTENCY_SECRET: 'x'.repeat(32),
        TASK_IDEMPOTENCY_SECRET: 'x'.repeat(32),
        MFA_ENCRYPTION_KEY: 'a'.repeat(64),
        PII_HASH_KEY: '0123456789abcdef'.repeat(4),
        STORAGE_DRIVER: 'local',
        S3_ACCESS_KEY_ID: 'not-a-secret',
        S3_SECRET_ACCESS_KEY: 'not-a-secret',
        TYPESENSE_HOST: 'typesense',
        TYPESENSE_API_KEY: 'not-a-secret',
      },
      { abortEarly: false },
    );

    expect(validation.error?.details.map(({ path }) => path.join('.'))).toContain('STORAGE_DRIVER');
  });

  it('acepta MinIO como driver de almacenamiento en producción', () => {
    const validation = createAppConfigurationSchema().validate(
      {
        NODE_ENV: 'production',
        DB_NAME: 'dbiw',
        DB_USER: 'iwana_app',
        DB_PASSWORD: 'test-placeholder',
        REDIS_PASSWORD: 'test-only-redis-password',
        INTERNAL_QUEUE_SIGNING_KEY: randomBytes(32).toString('base64'),
        JWT_PRIVATE_KEY: 'not-a-real-key',
        JWT_PUBLIC_KEY: 'not-a-real-key',
        EXECUTION_ORDER_IDEMPOTENCY_SECRET: 'x'.repeat(32),
        TASK_IDEMPOTENCY_SECRET: 'x'.repeat(32),
        MFA_ENCRYPTION_KEY: '0123456789abcdef'.repeat(4),
        PII_ENCRYPTION_KEY: 'fedcba9876543210'.repeat(4),
        PII_HASH_KEY: 'fedcba9876543210'.repeat(4),
        STORAGE_DRIVER: 'minio',
        S3_PUBLIC_ENDPOINT: 'https://archivos.example.test',
        S3_ACCESS_KEY_ID: 'not-a-secret',
        S3_SECRET_ACCESS_KEY: 'not-a-secret',
        TYPESENSE_HOST: 'typesense',
        TYPESENSE_API_KEY: 'not-a-secret',
        // Obligatorias en producción desde la Puerta 1 del plan PLAT-OPS-G7
        // (riesgos 1 y 2 de ADR-070). Cobertura propia en
        // app.config.production-urls.spec.ts.
        CORS_ORIGIN: 'https://app.ejemplo.example,https://portal.example.test',
        FRONTEND_URL: 'https://app.ejemplo.example',
        PORTAL_URL: 'https://portal.example.test',
      },
      { abortEarly: false },
    );

    expect(validation.error).toBeUndefined();
    expect(validation.value.STORAGE_DRIVER).toBe('minio');
  });

  it('exige un driver de almacenamiento aprobado en producción', () => {
    const validation = createAppConfigurationSchema().validate(
      {
        NODE_ENV: 'production',
        DB_NAME: 'dbiw',
        DB_USER: 'iwana_app',
        DB_PASSWORD: 'test-placeholder',
        REDIS_PASSWORD: 'test-only-redis-password',
        INTERNAL_QUEUE_SIGNING_KEY: randomBytes(32).toString('base64'),
        JWT_PRIVATE_KEY: 'not-a-real-key',
        JWT_PUBLIC_KEY: 'not-a-real-key',
        EXECUTION_ORDER_IDEMPOTENCY_SECRET: 'x'.repeat(32),
        TASK_IDEMPOTENCY_SECRET: 'x'.repeat(32),
        MFA_ENCRYPTION_KEY: '0123456789abcdef'.repeat(4),
        PII_HASH_KEY: 'fedcba9876543210'.repeat(4),
        S3_ACCESS_KEY_ID: 'not-a-secret',
        S3_SECRET_ACCESS_KEY: 'not-a-secret',
        TYPESENSE_HOST: 'typesense',
        TYPESENSE_API_KEY: 'not-a-secret',
      },
      { abortEarly: false },
    );

    expect(validation.error?.details.map(({ path }) => path.join('.'))).toContain('STORAGE_DRIVER');
  });

  it('mantiene desactivado el DDL automático del runtime en producción', () => {
    const config = new ConfigService({ NODE_ENV: 'production' });

    const options = createApiTypeOrmOptions(config, {
      entities: [],
      migrations: [],
      migrationsTableName: 'typeorm_migrations',
    });

    expect(options.migrationsRun).toBe(false);
    expect(options.synchronize).toBe(false);
  });
});
