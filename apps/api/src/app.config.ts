import * as Joi from 'joi';
import { Buffer } from 'node:buffer';
import { ConfigService } from '@nestjs/config';
import { TypeOrmModuleOptions } from '@nestjs/typeorm';
import { SafeTypeOrmLogger } from '@iwana/db';
import {
  mfaEncryptionKeyJoiSchema,
  mfaEncryptionKeyPreviousJoiSchema,
  piiEncryptionKeyJoiSchema,
  piiEncryptionKeyPreviousJoiSchema,
} from './common/crypto/aes-gcm.util';
import { piiHashKeyJoiSchema } from './common/crypto/pii-hash-key.util';
import {
  DEFAULT_ACCESS_TOKEN_TTL,
  DEFAULT_REFRESH_TOKEN_TTL,
  MIN_ACCESS_TOKEN_TTL_SECONDS,
  parseDurationToSeconds,
  SESSION_MAX_DEFAULTS,
} from './modules/auth/token-ttl.constants';

type ApiDataSourceOptions = Pick<
  TypeOrmModuleOptions,
  'entities' | 'migrations' | 'migrationsTableName' | 'extra'
>;

/**
 * Hosts que solo son alcanzables desde la red de desarrollo. En perfil de
 * producción cualquiera de ellos produce un fallo silencioso: los correos de
 * reset y verificación saldrían con enlaces que el destinatario no puede abrir,
 * y CORS dejaría fuera al frontend real. Riesgos 1 y 2 de ADR-070.
 */
const DEVELOPMENT_ONLY_HOSTNAMES = new Set(['localhost', '127.0.0.1', '0.0.0.0', '::1', '[::1]']);

/** El secreto HMAC se transporta en base64 y debe contener al menos 32 bytes. */
function isValidInternalQueueSigningKey(value: string): boolean {
  if (!/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/u.test(value)) {
    return false;
  }

  const decoded = Buffer.from(value, 'base64');
  return decoded.byteLength >= 32 && decoded.toString('base64') === value;
}

const internalQueueSigningKeyValidator: Joi.CustomValidator<string> = (value, helpers) =>
  isValidInternalQueueSigningKey(value) ? value : helpers.error('any.invalid');

type OriginVerdict = 'ok' | 'not-absolute' | 'development-only';

/** Clasifica un origen aislado sin exponer su valor en el resultado. */
function classifyProductionOrigin(raw: string): OriginVerdict {
  let parsed: URL;

  try {
    parsed = new URL(raw);
  } catch {
    return 'not-absolute';
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return 'not-absolute';
  }

  const hostname = parsed.hostname.toLowerCase();

  if (DEVELOPMENT_ONLY_HOSTNAMES.has(hostname) || hostname.endsWith('.localhost')) {
    return 'development-only';
  }

  return 'ok';
}

const HOST_LABELS =
  /^(?:\[[0-9a-f:.]+\]|[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)*)$/u;

/**
 * Origen https tal como lo envía el navegador: la API compara la cabecera Origin carácter a
 * carácter (surface-origin.ts).
 */
function exactHttpsOriginError(raw: string): string | null {
  const verdict = classifyProductionOrigin(raw);
  if (verdict === 'not-absolute') return 'iwana.origin.notAbsolute';
  if (verdict === 'development-only') return 'iwana.origin.developmentOnly';
  const parsed = new URL(raw);
  if (parsed.protocol !== 'https:') return 'iwana.origin.notHttps';
  // `URL` conserva comodines y etiquetas vacías en el nombre: se excluyen aparte.
  if (parsed.origin !== raw || !HOST_LABELS.test(parsed.hostname)) return 'iwana.origin.notExact';
  return null;
}

const splitOrigins = (value: string): string[] =>
  value
    .split(',')
    .map((origin) => origin.trim())
    .filter((origin) => origin.length > 0);

/** Valida una lista de orígenes separada por comas (formato de CORS_ORIGIN). */
const productionOriginListValidator: Joi.CustomValidator<string> = (value, helpers) => {
  const origins = splitOrigins(value);

  if (origins.length === 0) {
    return helpers.error('iwana.origin.notAbsolute');
  }

  for (const origin of origins) {
    const problem = exactHttpsOriginError(origin);
    if (problem) return helpers.error(problem);
  }

  // Se devuelve el valor sin normalizar: main.ts lee process.env directamente y
  // no debe divergir de lo que validó Joi.
  return value;
};

/** Valida una URL absoluta única (formato de FRONTEND_URL). */
const productionUrlValidator: Joi.CustomValidator<string> = (value, helpers) => {
  const verdict = classifyProductionOrigin(value.trim());

  if (verdict === 'not-absolute') {
    return helpers.error('iwana.origin.notAbsolute');
  }

  if (verdict === 'development-only') {
    return helpers.error('iwana.origin.developmentOnly');
  }

  return value;
};

/** Origen https exacto (formato de PORTAL_URL); tolera una barra final y la quita. */
const productionExactOriginValidator: Joi.CustomValidator<string> = (value, helpers) => {
  const origin = value.trim().replace(/\/$/u, '');
  const problem = exactHttpsOriginError(origin);
  return problem ? helpers.error(problem) : origin;
};

/** Origen público https sin ruta (lo ve el navegador: enlaces firmados del almacenamiento). */
const productionHttpsOriginValidator: Joi.CustomValidator<string> = (value, helpers) => {
  const trimmed = value.trim();
  const verdict = classifyProductionOrigin(trimmed);

  if (verdict === 'not-absolute') {
    return helpers.error('iwana.origin.notAbsolute');
  }

  if (verdict === 'development-only') {
    return helpers.error('iwana.origin.developmentOnly');
  }

  const parsed = new URL(trimmed);
  if (parsed.protocol !== 'https:') {
    return helpers.error('iwana.origin.notHttps');
  }
  if (parsed.pathname !== '/' || parsed.search || parsed.hash) {
    return helpers.error('iwana.origin.notAbsolute');
  }

  return trimmed.replace(/\/$/u, '');
};

/**
 * Construye las opciones efectivas del runtime de la API.
 *
 * El DDL productivo pertenece exclusivamente al migrator; la API solo usa
 * TypeORM para ejecutar consultas con el rol de aplicación.
 */
export function createApiTypeOrmOptions(
  config: ConfigService,
  sourceOptions: ApiDataSourceOptions,
): TypeOrmModuleOptions {
  return {
    type: 'postgres',
    host: config.get<string>('DB_HOST', 'localhost'),
    port: config.get<number>('DB_PORT', 5432),
    username: config.get<string>('DB_USER', 'iwana'),
    password: config.get<string>('DB_PASSWORD', ''),
    database: config.get<string>('DB_NAME', 'iwana_next'),
    entities: sourceOptions.entities ?? [],
    migrations: sourceOptions.migrations ?? [],
    migrationsTableName: sourceOptions.migrationsTableName ?? 'typeorm_migrations',
    migrationsRun: false,
    synchronize: false,
    ssl: false,
    logging: config.get<string>('NODE_ENV') !== 'production' ? ['error', 'migration'] : ['error'],
    logger: new SafeTypeOrmLogger(),
    extra: sourceOptions.extra,
    autoLoadEntities: true,
  };
}

/** Esquema único de configuración validado por el bootstrap de AppModule. */
export function createAppConfigurationSchema(): Joi.ObjectSchema {
  return Joi.object({
    NODE_ENV: Joi.string().valid('development', 'staging', 'production').default('development'),
    PORT: Joi.number().default(3000),
    // Interfaz de escucha (ADR-078 D2). Deliberadamente sin default en Joi: el
    // valor efectivo depende de NODE_ENV y se resuelve en main.ts (127.0.0.1
    // fuera de produccion, 0.0.0.0 dentro del contenedor productivo). Aqui solo
    // se valida el formato para que un valor invalido falle al arrancar.
    BIND_HOST: Joi.string().trim().min(1).optional(),
    // Base de datos (variables usadas por @iwana/db dataSourceOptions)
    DB_HOST: Joi.string().default('localhost'),
    DB_PORT: Joi.number().default(5432),
    DB_NAME: Joi.string().required(),
    DB_USER: Joi.string().required(),
    DB_PASSWORD: Joi.string().allow('').required(),
    // SEC-04: opcionales — CLI/migraciones y worker DDL las leen de process.env;
    // el runtime TypeORM de esta app sigue en DB_USER.
    DB_MIGRATOR_USER: Joi.string().optional(),
    DB_MIGRATOR_PASSWORD: Joi.string().allow('').optional(),
    // Redis
    REDIS_HOST: Joi.string().default('localhost'),
    REDIS_PORT: Joi.number().default(6379),
    REDIS_PASSWORD: Joi.string().trim().min(1).required().messages({
      'any.required': 'REDIS_PASSWORD es obligatoria para autenticar Redis.',
      'string.empty': 'REDIS_PASSWORD no puede estar vacía.',
      'string.min': 'REDIS_PASSWORD no puede estar vacía.',
    }),
    // Interruptor operativo de reservas: convierte "true"/"false" a booleano
    // y rechaza valores ambiguos durante el bootstrap.
    NETWORK_RESERVATIONS_PAUSED: Joi.boolean().default(false),
    // La captura de IP locales permanece cerrada por defecto; solo ACTIVE
    // permite registrar IPs de infraestructura tras el gate operativo.
    NETWORK_IP_PROTECTION: Joi.string().valid('ACTIVE', 'PENDING').default('PENDING'),
    // MOD14 H-1 (spec 2026-11-13): puntos porcentuales sobre la tarifa sugerida de Tributación que
    // una retención puede tener sin BILLING_COURTESIES_MANAGE. Por encima, 422 propio.
    BILLING_WITHHOLDING_RATE_TOLERANCE_PP: Joi.number().min(0).max(100).default(2),
    // SEC-03 (informe MOD05↔MOD14 v1.0, P-01): envíos de correo de Facturación por titular y hora
    // (EN_COLA + ENVIADO + ERROR) antes de responder 429 BILLING_EMAIL_RATE_LIMITED. Entre 1 y 100.
    BILLING_EMAIL_MAX_PER_SUBSCRIBER_HOUR: Joi.number().integer().min(1).max(100).default(10),
    // ADR-120 SR-13 (ola 1): avisos de lectura de suscriptores por actor y hora; no bloquean.
    // Límites iguales a SUBSCRIBER_ACCESS_SETTINGS (crm/subscribers/access).
    CRM_RECORD_ACCESS_ALERT_PER_HOUR: Joi.number().integer().min(20).max(5000).default(300),
    CRM_LIST_ACCESS_ROWS_ALERT_PER_HOUR: Joi.number().integer().min(100).max(100000).default(2000),
    CRM_LOOKUP_ALERT_PER_HOUR: Joi.number().integer().min(5).max(120).default(60),
    // ADR-120 SR-10: alcance «asignados» de la ficha (OT bloqueada y ventana de la agenda).
    CRM_ASSIGNED_SCOPE_BLOCKED_MAX_HOURS: Joi.number().integer().min(1).max(720).default(72),
    CRM_ASSIGNED_SCOPE_EVENT_WINDOW_HOURS: Joi.number().integer().min(1).max(72).default(12),
    // Relajación de los límites de ruta solo para E2E (spec de límites de
    // peticiones §5): `true` multiplica solo los límites de `@Throttle`
    // (x100) para que Playwright, que corre desde una IP, no reciba 429
    // en la preparación de las suites. El límite global no cambia.
    // Con NODE_ENV=production el arranque se rechaza: la válvula nunca
    // llega a producción. La misma guarda vive en
    // `common/rate-limit-env.ts` al evaluar los decoradores.
    RATE_LIMIT_E2E_RELAXED: Joi.when('NODE_ENV', {
      is: 'production',
      then: Joi.boolean().valid(false).messages({
        'any.only':
          'RATE_LIMIT_E2E_RELAXED no puede definirse con NODE_ENV=production: la relajación de límites solo existe en el entorno E2E.',
      }),
      otherwise: Joi.boolean().default(false),
    }),
    REDIS_DB: Joi.number().default(0),
    // Claves JWT RS256 (contenido PEM; usar \\n para saltos en .env)
    JWT_PRIVATE_KEY: Joi.string().required(),
    JWT_PUBLIC_KEY: Joi.string().required(),
    // TTL de los tokens de sesion (JWT_ACCESS_EXPIRATION / JWT_REFRESH_EXPIRATION).
    // Formato `<numero><s|m|h|d>`; el parser y los defaults viven en
    // modules/auth/token-ttl.constants.ts, y tanto la firma del JWT como el
    // maxAge de las cookies de sesión leen de aquí — la cookie debe vivir lo
    // mismo que el token. Minimo por token: un access de menos de 60s no es
    // una politica, es un typo.
    JWT_ACCESS_EXPIRATION: Joi.string()
      .pattern(/^\d+(s|m|h|d)$/)
      .default(DEFAULT_ACCESS_TOKEN_TTL)
      .custom((value: string, helpers: Joi.CustomHelpers<string>) => {
        const seconds = parseDurationToSeconds(value, Number.NaN);
        if (Number.isNaN(seconds) || seconds < MIN_ACCESS_TOKEN_TTL_SECONDS) {
          return helpers.error('any.invalid');
        }
        return value;
      })
      .messages({
        'any.invalid': `JWT_ACCESS_EXPIRATION debe expresar al menos ${MIN_ACCESS_TOKEN_TTL_SECONDS} segundos en formato <numero><s|m|h|d>.`,
        'string.pattern.base':
          'JWT_ACCESS_EXPIRATION debe usar el formato <numero><s|m|h|d> (ej. 15m, 7d).',
      }),
    JWT_REFRESH_EXPIRATION: Joi.string()
      .pattern(/^\d+(s|m|h|d)$/)
      .default(DEFAULT_REFRESH_TOKEN_TTL)
      .custom((value: string, helpers: Joi.CustomHelpers<string>) => {
        const seconds = parseDurationToSeconds(value, Number.NaN);
        if (Number.isNaN(seconds) || seconds < MIN_ACCESS_TOKEN_TTL_SECONDS) {
          return helpers.error('any.invalid');
        }
        return value;
      })
      .messages({
        'any.invalid': `JWT_REFRESH_EXPIRATION debe expresar al menos ${MIN_ACCESS_TOKEN_TTL_SECONDS} segundos en formato <numero><s|m|h|d>.`,
        'string.pattern.base':
          'JWT_REFRESH_EXPIRATION debe usar el formato <numero><s|m|h|d> (ej. 15m, 7d).',
      }),
    // Vida absoluta de la sesión (spec 2026-11-25 §3.7); sus límites, al final del esquema.
    ...Object.fromEntries(
      Object.values(SESSION_MAX_DEFAULTS).map(({ env, value: fallback }) => [
        env,
        Joi.string()
          .pattern(/^\d+(s|m|h|d)$/)
          .default(fallback),
      ]),
    ),
    // Secreto HMAC para idempotencia durable de comandos de órdenes de ejecución.
    EXECUTION_ORDER_IDEMPOTENCY_SECRET: Joi.string().min(32).required(),
    // Secreto HMAC propio de la idempotencia de `POST /tasks`; no se reutiliza el de OT.
    TASK_IDEMPOTENCY_SECRET: Joi.string().min(32).required(),
    // D8 (MOD11↔MOD12): la clave de firma de Redis solo se exige en producción.
    // 32 bytes aleatorios en base64 (openssl rand -base64 32); los marcadores
    // de las plantillas no son secretos operativos ni válidos para producción.
    INTERNAL_QUEUE_SIGNING_KEY: Joi.when('NODE_ENV', {
      is: 'production',
      then: Joi.string().trim().required().custom(internalQueueSigningKeyValidator).messages({
        'any.required': 'INTERNAL_QUEUE_SIGNING_KEY es obligatoria con NODE_ENV=production.',
        'any.invalid':
          'INTERNAL_QUEUE_SIGNING_KEY debe ser base64 canónico de al menos 32 bytes aleatorios.',
      }),
      otherwise: Joi.string().allow('').optional(),
    }),
    // Solo aceptación durante una rotación. El consumidor puede aceptar ambas
    // claves, pero el emisor siempre firma con INTERNAL_QUEUE_SIGNING_KEY.
    INTERNAL_QUEUE_SIGNING_KEY_PREVIOUS: Joi.when('NODE_ENV', {
      is: 'production',
      then: Joi.string()
        .allow('')
        .optional()
        .custom((value: string, helpers: Joi.CustomHelpers<string>) =>
          value === '' || isValidInternalQueueSigningKey(value)
            ? value
            : helpers.error('any.invalid'),
        )
        .messages({
          'any.invalid':
            'INTERNAL_QUEUE_SIGNING_KEY_PREVIOUS debe ser base64 canónico de al menos 32 bytes aleatorios.',
        }),
      otherwise: Joi.string().allow('').optional(),
    }),
    // Umbrales operativos del relay: no hay valores por defecto aprobados.
    // Si faltan, health expone la medición con "sin umbral aprobado" y no emite veredicto.
    // Compose los pasa como '' cuando la plantilla los deja vacíos: '' equivale a ausente.
    OUTBOX_RELAY_LAG_DEGRADED_SECONDS: Joi.number().integer().min(0).empty('').optional(),
    OUTBOX_RELAY_LAG_STOPPED_SECONDS: Joi.number().integer().min(0).empty('').optional(),
    // Clave global, sin datos de tenant, compartida por worker y API para el
    // timestamp del último ciclo real del scanner.
    OUTBOX_RELAY_SCAN_TIMESTAMP_KEY: Joi.string()
      .trim()
      .pattern(/^[a-z0-9:_-]+$/u)
      .default('iwana:platform:execution-order-relay:last-scan-at'),
    // Clave AES-256-GCM: 64 hex + rechazo de entropía nula (SEC-02 / ADR-058).
    // Generar con: openssl rand -hex 32 — nunca usar placeholders de ceros.
    MFA_ENCRYPTION_KEY: mfaEncryptionKeyJoiSchema,
    MFA_ENCRYPTION_KEY_PREVIOUS: mfaEncryptionKeyPreviousJoiSchema,
    // Clave independiente para PII (ADR-058 fase 2). En desarrollo se omite
    // para permitir el fallback controlado del cargador; producción falla cerrado.
    PII_ENCRYPTION_KEY: Joi.when('NODE_ENV', {
      is: 'production',
      then: piiEncryptionKeyJoiSchema.required().invalid(Joi.ref('MFA_ENCRYPTION_KEY')).messages({
        'any.required': 'PII_ENCRYPTION_KEY es obligatoria con NODE_ENV=production.',
        'any.invalid': 'PII_ENCRYPTION_KEY debe ser distinta de MFA_ENCRYPTION_KEY en producción.',
      }),
      otherwise: piiEncryptionKeyJoiSchema.allow(''),
    }),
    PII_ENCRYPTION_KEY_PREVIOUS: piiEncryptionKeyPreviousJoiSchema,
    PII_DECRYPT_LEGACY_MFA: Joi.boolean().default(true),
    // Clave HMAC-SHA-256 para búsquedas por PII (SEC-P1 / ADR-078 D3).
    // Independiente de MFA_ENCRYPTION_KEY — no derivar por HKDF (D-A).
    PII_HASH_KEY: piiHashKeyJoiSchema,
    // Lista de orígenes permitidos por CORS, separada por comas.
    // Producción: obligatoria y sin default a localhost — riesgo 2 de ADR-070.
    CORS_ORIGIN: Joi.when('NODE_ENV', {
      is: 'production',
      then: Joi.string().trim().required().custom(productionOriginListValidator).messages({
        'any.required':
          'CORS_ORIGIN es obligatorio con NODE_ENV=production: sin él la API arrancaría aceptando solo orígenes de desarrollo y bloquearía al frontend real.',
        'string.empty':
          'CORS_ORIGIN debe ser una lista de orígenes absolutos http(s) separados por comas.',
        'iwana.origin.notAbsolute':
          'CORS_ORIGIN debe ser una lista de orígenes absolutos http(s) separados por comas.',
        'iwana.origin.notHttps': 'CORS_ORIGIN debe usar https en todos sus orígenes.',
        'iwana.origin.notExact':
          'CORS_ORIGIN debe llevar orígenes exactos: en minúsculas, sin ruta, barra final, comodines ni puerto por defecto.',
        'iwana.origin.developmentOnly':
          'CORS_ORIGIN no puede apuntar a localhost/127.0.0.1 con NODE_ENV=production.',
      }),
      otherwise: Joi.string().default('http://localhost:3001,http://localhost:3002'),
    }),
    // Credencial de arranque de la consola de plataforma (MOD01 / primer ingreso).
    //
    // Produccion y staging la prohiben: una credencial que viaja en el fichero de
    // entorno la conoce todo el que despliega, y el cambio forzado del primer
    // ingreso acota esa ventana pero no la cierra.
    //
    // `staging` entra en la prohibicion por [SEC-REVIEW] S-M01-03: un entorno de
    // preproduccion suele cargar datos con forma de produccion —a menudo copiados
    // de ella— y la credencial la conoce el mismo grupo que despliega. Dejar fuera
    // a staging convertia el control en una formalidad: bastaba con que el dato
    // real estuviera un escalon antes.
    //
    // Solo desarrollo lo permite; ahi es la via normal de arranque y la cuenta
    // nace marcada para cambio obligatorio.
    //
    // `empty('')`: una variable declarada pero vacía no es una credencial, y un
    // `.env` compartido suele arrastrarlas. Se rechaza el valor real, no el hueco.
    PLATFORM_SUPER_ADMIN_EMAIL: Joi.when('NODE_ENV', {
      is: Joi.valid('production', 'staging'),
      then: Joi.string().allow('').empty('').forbidden().messages({
        'any.unknown':
          'PLATFORM_SUPER_ADMIN_EMAIL no puede definirse con NODE_ENV=production ni NODE_ENV=staging: la credencial de arranque es conocida por diseno. Cree el usuario de plataforma por el flujo de bootstrap autenticado.',
      }),
      // `tlds: { allow: false }`: se valida la forma del email, no que el TLD
      // este en la lista IANA. Es una variable interna de arranque y puede
      // apuntar a un dominio de laboratorio o reservado (RFC 2606).
      otherwise: Joi.string()
        .trim()
        .email({ tlds: { allow: false } })
        .optional(),
    }),
    PLATFORM_SUPER_ADMIN_PASSWORD: Joi.when('NODE_ENV', {
      is: Joi.valid('production', 'staging'),
      then: Joi.string().allow('').empty('').forbidden().messages({
        'any.unknown':
          'PLATFORM_SUPER_ADMIN_PASSWORD no puede definirse con NODE_ENV=production ni NODE_ENV=staging: la credencial de arranque es conocida por diseno. Cree el usuario de plataforma por el flujo de bootstrap autenticado.',
      }),
      otherwise: Joi.string().min(10).optional(),
    }),
    // C-5 (ADR-081): las cookies de sesión llevan `Secure` y `COOKIE_SECURE` no
    // puede quedar en `false` con NODE_ENV=production — sin `Secure`, un
    // navegador por HTTP mandaría la sesión en claro y el prefijo `__Host-`
    // sería inválido (lo exige el estándar de cookies). El mismo cómputo se
    // replica en runtime en `session-cookies.constants.ts` (`isCookieSecure`),
    // porque ConfigModule no vuelca los defaults validados a `process.env`.
    COOKIE_SECURE: Joi.when('NODE_ENV', {
      is: 'production',
      then: Joi.boolean().valid(true).default(true).messages({
        'any.only':
          'COOKIE_SECURE debe ser true con NODE_ENV=production: las cookies de sesión llevan Secure (ADR-081 C-5).',
      }),
      otherwise: Joi.boolean().default(false),
    }),
    APP_NAME: Joi.string().default('iWana neXt'),
    SMTP_HOST: Joi.string().allow('').optional(),
    SMTP_PORT: Joi.number().integer().min(1).max(65535).optional(),
    SMTP_USER: Joi.string().allow('').optional(),
    SMTP_PASS: Joi.string().allow('').optional(),
    SMTP_FROM: Joi.string().allow('').optional(),
    SMTP_SECURE: Joi.boolean().optional(),
    // Origen de la consola. En producción es obligatoria (ADR-070) y debe estar en CORS_ORIGIN;
    // los enlaces de correo usan PORTAL_URL. Fuera de producción sirve de respaldo de esta.
    FRONTEND_URL: Joi.when('NODE_ENV', {
      is: 'production',
      then: Joi.string().trim().required().custom(productionUrlValidator).messages({
        'any.required':
          'FRONTEND_URL es obligatoria con NODE_ENV=production: identifica el origen de la consola.',
        'string.empty': 'FRONTEND_URL debe ser una URL absoluta http(s).',
        'iwana.origin.notAbsolute': 'FRONTEND_URL debe ser una URL absoluta http(s).',
        'iwana.origin.developmentOnly':
          'FRONTEND_URL no puede apuntar a localhost/127.0.0.1 con NODE_ENV=production.',
      }),
      otherwise: Joi.string().uri().optional(),
    }),
    // Base del portal empresarial (apps/portal) para los enlaces dirigidos al personal del
    // tenant (contraseña, verificación, CRM, privacidad). Producción: obligatoria, porque sus
    // páginas no existen en la consola y el enlace llevaría el token a otro vhost.
    PORTAL_URL: Joi.when('NODE_ENV', {
      is: 'production',
      then: Joi.string().trim().custom(productionExactOriginValidator).required().messages({
        'any.required':
          'PORTAL_URL es obligatoria con NODE_ENV=production: sin ella los enlaces del personal de la empresa apuntarían a la consola.',
        'string.empty': 'PORTAL_URL debe ser una URL absoluta http(s).',
        'iwana.origin.notAbsolute': 'PORTAL_URL debe ser una URL absoluta http(s).',
        'iwana.origin.notHttps': 'PORTAL_URL debe usar https en producción.',
        'iwana.origin.notExact':
          'PORTAL_URL debe ser un origen exacto: sin credenciales, ruta, query, fragmento, comodines ni puerto por defecto.',
        'iwana.origin.developmentOnly':
          'PORTAL_URL no puede apuntar a localhost/127.0.0.1 con NODE_ENV=production.',
      }),
      otherwise: Joi.string().uri().optional(),
    }),
    // S-1: excepción SSRF del cliente de UISP (hosts exactos separados por coma, p. ej.
    // `127.0.0.1` para el UISP falso de pruebas). Prohibida en producción.
    MIGRATION_UISP_ALLOWED_PRIVATE_HOSTS: Joi.when('NODE_ENV', {
      is: 'production',
      then: Joi.string().allow('').empty('').forbidden().messages({
        'any.unknown':
          'MIGRATION_UISP_ALLOWED_PRIVATE_HOSTS no puede definirse con NODE_ENV=production: es una excepción SSRF solo para pruebas.',
      }),
      otherwise: Joi.string().allow('').optional(),
    }),
    API_PUBLIC_BASE_URL: Joi.string().uri().optional(),
    STORAGE_DRIVER: Joi.when('NODE_ENV', {
      is: 'production',
      then: Joi.string().valid('minio').required(),
      otherwise: Joi.string().valid('minio', 'local').default('local'),
    }),
    S3_ENDPOINT: Joi.string().uri().optional(),
    // Origen público con el que se firman los enlaces de descarga (adjuntos, evidencias,
    // medios). En producción es obligatorio y HTTPS: `S3_ENDPOINT` es la red interna de Docker
    // y un enlace firmado con él no lo abre el navegador (D2, informe MOD09 adjuntos).
    S3_PUBLIC_ENDPOINT: Joi.when('NODE_ENV', {
      is: 'production',
      then: Joi.string().trim().required().custom(productionHttpsOriginValidator).messages({
        'any.required': 'S3_PUBLIC_ENDPOINT es obligatorio con NODE_ENV=production.',
        'string.empty': 'S3_PUBLIC_ENDPOINT es obligatorio con NODE_ENV=production.',
        'iwana.origin.notAbsolute': 'S3_PUBLIC_ENDPOINT debe ser un origen https absoluto.',
        'iwana.origin.notHttps': 'S3_PUBLIC_ENDPOINT debe usar https en producción.',
        'iwana.origin.developmentOnly':
          'S3_PUBLIC_ENDPOINT no puede apuntar a localhost/127.0.0.1 con NODE_ENV=production.',
      }),
      otherwise: Joi.string().uri().optional(),
    }),
    S3_REGION: Joi.string().default('us-east-1'),
    S3_ACCESS_KEY_ID: Joi.string()
      .allow('')
      .optional()
      .when('NODE_ENV', { is: 'production', then: Joi.string().min(1).required() }),
    S3_SECRET_ACCESS_KEY: Joi.string()
      .allow('')
      .optional()
      .when('NODE_ENV', { is: 'production', then: Joi.string().min(1).required() }),
    S3_BUCKET: Joi.string().default('iwana-media'),
    S3_FORCE_PATH_STYLE: Joi.boolean().default(true),
    S3_USE_SSL: Joi.boolean().default(false),
    S3_PUBLIC_BASE_URL: Joi.string().uri().optional(),
    S3_BUCKET_PUBLIC: Joi.boolean().default(false),
    TYPESENSE_HOST: Joi.string()
      .default('localhost')
      .when('NODE_ENV', { is: 'production', then: Joi.required() }),
    TYPESENSE_PORT: Joi.number().default(8108),
    TYPESENSE_PROTOCOL: Joi.string().valid('http', 'https').default('http'),
    TYPESENSE_API_KEY: Joi.string()
      .default('CHANGE_ME_TYPESENSE_DEV_KEY')
      .when('NODE_ENV', { is: 'production', then: Joi.required() }),
    TYPESENSE_TIMEOUT_MS: Joi.number().integer().min(100).default(3000),
  })
    .custom(validateSessionMax)
    .custom(validateProductionOrigins);
}

/**
 * No menor que el access y, en producción, no mayor que el valor por defecto. Va sobre el objeto
 * completo porque Joi no ejecuta las reglas de una clave sobre su valor por defecto.
 */
function validateSessionMax(
  config: Record<string, string>,
  helpers: Joi.CustomHelpers,
): Record<string, string> | Joi.ErrorReport {
  const access = parseDurationToSeconds(config['JWT_ACCESS_EXPIRATION'], Number.NaN);
  const problems = Object.values(SESSION_MAX_DEFAULTS)
    .filter(({ env, seconds: cap }) => {
      const seconds = parseDurationToSeconds(config[env], Number.NaN);
      const tooLong = config['NODE_ENV'] === 'production' && seconds > cap;
      return !(seconds >= Math.max(MIN_ACCESS_TOKEN_TTL_SECONDS, access)) || tooLong;
    })
    .map(
      ({ env, value }) =>
        `${env} debe ser al menos JWT_ACCESS_EXPIRATION y, en producción, ${value} como máximo.`,
    );
  if (problems.length > 0) return helpers.message({ custom: problems.join(' ') });
  return config;
}

/** Consola y portal son orígenes distintos y ambos figuran en CORS_ORIGIN. */
function validateProductionOrigins(
  config: Record<string, string>,
  helpers: Joi.CustomHelpers,
): Record<string, string> | Joi.ErrorReport {
  const { NODE_ENV, CORS_ORIGIN, FRONTEND_URL, PORTAL_URL: portal } = config;
  // Las reglas de cada clave ya exigen que las tres existan y sean válidas en producción.
  if (NODE_ENV !== 'production' || !CORS_ORIGIN || !FRONTEND_URL || !portal) return config;
  const allowed = splitOrigins(CORS_ORIGIN);
  const consola = new URL(FRONTEND_URL).origin;
  const problems = [
    ...(portal === consola ? ['PORTAL_URL debe ser distinta de FRONTEND_URL.'] : []),
    ...(allowed.includes(portal) ? [] : ['PORTAL_URL debe estar en CORS_ORIGIN.']),
    ...(allowed.includes(consola) ? [] : ['FRONTEND_URL debe estar en CORS_ORIGIN.']),
  ];
  if (problems.length > 0) return helpers.message({ custom: problems.join(' ') });
  return config;
}
