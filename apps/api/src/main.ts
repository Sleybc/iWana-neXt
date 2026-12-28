import './common/startup-node-env';
import { join } from 'node:path';
import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import cookieParser from 'cookie-parser';
import { createRequire } from 'node:module';
import type { NextFunction, Request, Response } from 'express';
import helmet from 'helmet';
import { APP_VERSION } from '@iwana/shared';
import { AppModule } from './app.module';
import { consoleSurfaceMiddleware } from './common/console-surface';
import { surfaceOriginMiddleware } from './common/surface-origin';
import { createGlobalValidationPipe } from './common/pipes/global-validation.pipe';

/**
 * Bootstrap de la aplicacion iWana neXt API — MOD01 produccion.
 *
 * Configuracion de seguridad activa:
 * - Helmet: headers HTTP de seguridad (CSP, HSTS, X-Frame-Options, etc.)
 * - ValidationPipe global: class-validator + class-transformer, whitelist estricto
 * - cookie-parser: lectura de refresh token httpOnly
 * - Rate limiting global: ThrottlerModule 100 req/min (configurado en AppModule)
 * - Swagger UI: solo en non-prod, accesible en /api/v1/docs
 * - CORS: origen controlado por variable CORS_ORIGIN (validada por Joi en AppModule)
 *
 * Puerto: process.env.PORT ?? 3000
 * Interfaz: process.env.BIND_HOST ?? 127.0.0.1 (0.0.0.0 solo con NODE_ENV=production)
 */
async function bootstrap(): Promise<void> {
  const app = await NestFactory.create<NestExpressApplication>(AppModule, { bodyParser: false });
  // Docker para con SIGTERM: sin esto el job en curso queda huérfano (ADR-105 §2, condición 6).
  // En desarrollo no: con Redis caído `worker.close()` no se resuelve y el proceso no moriría.
  if (process.env['NODE_ENV'] !== 'development') app.enableShutdownHooks(['SIGTERM']);

  // La firma del contrato llega como PNG en base64 (hasta 700.000 caracteres, ADR-109):
  // solo esa ruta admite 1 MB; el resto conserva el límite por defecto de Nest (100 KB).
  // `express` no es dependencia directa de @iwana/api: se toma la instancia que trae
  // @nestjs/platform-express para no depender de un paquete que pnpm no enlaza aquí.
  const express = createRequire(require.resolve('@nestjs/platform-express'))(
    'express',
  ) as typeof import('express');
  app.use('/api/v1/crm/contracts/:id/signature', express.json({ limit: '1mb' }));
  app.useBodyParser('json');
  app.useBodyParser('urlencoded', { extended: true });

  // Prefijo global de la API — todos los endpoints quedan en /api/v1/*
  app.setGlobalPrefix('api/v1');

  // Storage local de desarrollo: expone /storage/* para que los assets subidos
  // puedan usarse como imágenes públicas en branding sin depender de MinIO público.
  if (process.env['STORAGE_DRIVER'] !== 'minio') {
    app.useStaticAssets(join(process.cwd(), 'storage', 'media'), {
      prefix: '/storage/',
      setHeaders: (response: Response) => {
        response.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
        response.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
      },
    });
  }

  // Validacion global de DTOs: rechaza propiedades desconocidas y transforma tipos
  app.useGlobalPipes(createGlobalValidationPipe());

  // Helmet: headers HTTP de seguridad — debe aplicarse antes de cualquier otro middleware
  // Configura: Content-Security-Policy, HSTS, X-Frame-Options, X-Content-Type-Options, etc.
  // En desarrollo se relaja crossOriginResourcePolicy a 'same-site' para que el visor
  // JSON de Firefox pueda cargar recursos (favicon, etc.) sin error CORP.
  app.use(
    helmet({
      crossOriginResourcePolicy: {
        policy: process.env['NODE_ENV'] === 'production' ? 'same-origin' : 'same-site',
      },
    }),
  );

  app.use((request: Request, response: Response, next: NextFunction) => {
    if (request.method === 'GET' && request.path === '/') {
      response
        .type('text/plain; charset=utf-8')
        .setHeader('Cross-Origin-Resource-Policy', 'same-site')
        .send('iWana neXt API. Health: /api/v1/health. Docs: /api/v1/docs');
      return;
    }

    if (request.method === 'GET' && request.path === '/favicon.ico') {
      response
        .status(204)
        .setHeader('Cache-Control', 'public, max-age=86400')
        .setHeader('Cross-Origin-Resource-Policy', 'cross-origin')
        .end();
      return;
    }

    next();
  });

  // Confiar en nginx como unico reverse proxy para que req.ip devuelva la IP real
  // del cliente. El emparejamiento con nginx (`proxy_set_header X-Forwarded-For
  // $remote_addr`, que SOBRESCRIBE la cabecera) es ahora efectivo: hasta el
  // 2026-09-12 nginx usaba `$proxy_add_x_forwarded_for`, que anexa al valor del
  // cliente, y esta linea daba por supuesta una precondicion que no se cumplia.
  //
  // El valor es el numero de saltos de confianza, no `true`. Con `true` Express
  // recorre toda la cadena XFF y acepta cualquier entrada que el cliente haya
  // inyectado; con `1` toma exactamente el salto que anade nginx. Si algun dia se
  // antepone otro proxy (CDN, balanceador), este numero sube — no vuelve a `true`.
  app.set('trust proxy', 1);

  // Plataforma solo desde el vhost de la consola (spec 2026-11-25 §5.3).
  app.use(consoleSurfaceMiddleware);

  // Habilitar lectura de cookies (refresh token llega como cookie httpOnly)
  app.use(cookieParser());

  // CORS: origen controlado por CORS_ORIGIN (puede ser lista separada por comas)
  // Con NODE_ENV=production, Joi exige CORS_ORIGIN y rechaza cualquier origen
  // localhost/127.0.0.1 (app.config.ts): el arranque falla antes de llegar aqui.
  // El fallback de esta linea solo puede activarse en desarrollo o test.
  const corsOrigins = (process.env['CORS_ORIGIN'] ?? 'http://localhost:3001,http://localhost:3002')
    .split(',')
    .map((origin) => origin.trim());
  // En producción cada vhost admite solo su propio origen (spec 2026-11-25 §5.3).
  app.use(surfaceOriginMiddleware(corsOrigins));
  app.enableCors({
    origin: corsOrigins,
    credentials: true, // Necesario para enviar/recibir cookies
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
  });

  // OpenAPI — Swagger UI disponible en /api/v1/docs
  // Solo se habilita fuera de produccion para no exponer el schema en ambientes productivos
  if (process.env['NODE_ENV'] !== 'production') {
    const config = new DocumentBuilder()
      .setTitle('iWana neXt API')
      .setDescription('API REST del sistema ISP/OSS/BSS/NMS/EMS/ERP iWana neXt Colombia')
      .setVersion(APP_VERSION)
      .addBearerAuth({ type: 'http', scheme: 'bearer', bearerFormat: 'JWT' }, 'access-token')
      .addTag('auth', 'Autenticacion, MFA TOTP y gestion de sesiones')
      .addTag('tenants', 'Gestion de tenants (SYSTEM_ADMIN)')
      .addTag('users', 'Gestion de usuarios por tenant')
      .addTag('audit-logs', 'Consulta del audit trail del tenant')
      .addTag('search', 'Busqueda global indexada de plataforma')
      .build();

    const document = SwaggerModule.createDocument(app, config);
    SwaggerModule.setup('api/v1/docs', app, document);
  }

  const port = process.env['PORT'] ?? 3000;

  // Interfaz de red donde la API acepta conexiones (ADR-078 D2 — mitigacion P0).
  //
  // Fuera de produccion el default es 127.0.0.1: mientras no exista TLS, ligar a
  // todas las interfaces deja las respuestas con PII descifrada alcanzables en
  // claro desde cualquier equipo del segmento de red. Con loopback la superficie
  // queda restringida al propio equipo.
  //
  // En produccion el proceso corre aislado en la red del contenedor y nginx lo
  // alcanza por nombre de servicio (`api-prod:3000`): alli el default sigue
  // siendo 0.0.0.0 y esta mitigacion no altera el comportamiento desplegado.
  //
  // BIND_HOST sobrescribe ambos defaults de forma explicita y consciente
  // (p. ej. BIND_HOST=0.0.0.0 para usar el proxy nginx de desarrollo o para
  // probar desde otro equipo de la LAN). Revertir no requiere tocar codigo.
  const bindHost =
    process.env['BIND_HOST']?.trim() ||
    (process.env['NODE_ENV'] === 'production' ? '0.0.0.0' : '127.0.0.1');

  await app.listen(port, bindHost);
  new Logger('Bootstrap').log(`iWana neXt API v${APP_VERSION}`);
}

void bootstrap();
