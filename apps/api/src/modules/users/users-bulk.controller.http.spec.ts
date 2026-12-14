/**
 * Ola E de MOD04 — superficie HTTP del alta masiva asincrona.
 *
 * Tres rutas: `POST /users/bulk` (202 + jobId), `GET /users/bulk/jobs/:jobId` y
 * `POST /users/bulk/jobs/:jobId/result` (reclamo one-time de credenciales).
 *
 * Lo que se fija aqui es el contrato del borde: codigos de estado, la exigencia
 * del header `Idempotency-Key`, la autorizacion (rol + permiso `USERS_MANAGE`) y
 * el rechazo del rol de plataforma por el camino Zod, distinto del DTO de
 * class-validator del CRUD sincrono.
 *
 * SEGURIDAD: sin PII real; las contrasenas de fixture son sinteticas.
 */

import {
  BadRequestException,
  INestApplication,
  NotFoundException,
  UnauthorizedException,
  ValidationPipe,
} from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import request from 'supertest';
import { PlatformRole, AccessPermissionKey, UserRole } from '@iwana/shared';
import { PermissionsGuard } from '../access-control/guards/permissions.guard';
import { EffectivePermissionsService } from '../access-control/services/effective-permissions.service';
import { JwtPayload } from '../auth/interfaces/jwt-payload.interface';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { UsersBulkController } from './users-bulk.controller';
import { UsersService } from './users.service';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';

jest.mock('../auth/guards/jwt-auth.guard', () => ({
  JwtAuthGuard: class JwtAuthGuard {
    canActivate(context: {
      switchToHttp: () => {
        getRequest: () => { headers: Record<string, string | undefined>; user?: JwtPayload };
      };
    }): boolean {
      const req = context.switchToHttp().getRequest();
      const authHeader = req.headers.authorization;

      if (authHeader === 'Bearer admin-token') {
        req.user = {
          sub: 'usr-admin',
          email: 'hash-admin',
          role: UserRole.ADMIN,
          tenantId: 'tenant-test',
          schemaName: 'tenant_test',
          jti: 'jti-admin',
          type: 'tenant',
        };
        return true;
      }

      if (authHeader === 'Bearer restricted-admin-token') {
        req.user = {
          sub: 'usr-admin-restricted',
          email: 'hash-admin-restricted',
          role: UserRole.ADMIN,
          tenantId: 'tenant-test',
          schemaName: 'tenant_test',
          jti: 'jti-admin-restricted',
          type: 'tenant',
        };
        return true;
      }

      if (authHeader === 'Bearer technician-token') {
        req.user = {
          sub: 'usr-tecnico',
          email: 'hash-tecnico',
          role: UserRole.TECHNICIAN,
          tenantId: 'tenant-test',
          schemaName: 'tenant_test',
          jti: 'jti-tecnico',
          type: 'tenant',
        };
        return true;
      }

      throw new UnauthorizedException('Token de acceso invalido o expirado.');
    }
  },
}));

jest.mock('../auth/guards/roles.guard', () => ({
  RolesGuard: class RolesGuard {
    canActivate(context: {
      switchToHttp: () => { getRequest: () => { user?: JwtPayload } };
      getHandler: () => unknown;
      getClass: () => unknown;
    }): boolean {
      const user = context.switchToHttp().getRequest().user;
      const requiredRoles: string[] =
        Reflect.getMetadata('roles', context.getHandler() as object) ??
        Reflect.getMetadata('roles', context.getClass() as object) ??
        [];

      if (requiredRoles.length === 0) return true;
      return Boolean(user) && requiredRoles.includes(user!.role);
    }
  },
}));

const RUTA_BULK = '/api/v1/users/bulk';
const JOB_ID = 'users-bulk-tenant-test-lote-001';

describe('UsersBulkController HTTP', () => {
  let app: INestApplication;

  const usersServiceMock = {
    bulkCreate: jest.fn(),
    getBulkJobStatus: jest.fn(),
    claimBulkJobResult: jest.fn(),
  };

  const effectivePermissionsServiceMock = {
    getEffectivePermissionsForUser: jest.fn(),
  };

  beforeAll(async () => {
    const moduleRef: TestingModule = await Test.createTestingModule({
      controllers: [UsersBulkController],
      providers: [
        { provide: UsersService, useValue: usersServiceMock },
        { provide: EffectivePermissionsService, useValue: effectivePermissionsServiceMock },
        JwtAuthGuard,
        RolesGuard,
        PermissionsGuard,
      ],
    }).compile();

    app = moduleRef.createNestApplication();
    app.setGlobalPrefix('api/v1');
    app.useGlobalPipes(
      new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }),
    );
    await app.init();
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(() => {
    jest.clearAllMocks();
    effectivePermissionsServiceMock.getEffectivePermissionsForUser.mockImplementation(
      async (userId: string) =>
        userId === 'usr-admin-restricted'
          ? []
          : [AccessPermissionKey.USERS_MANAGE, AccessPermissionKey.USERS_READ],
    );
  });

  const loteValido = {
    users: [{ email: 'tecnico.uno@empresa-demo.test', role: UserRole.TECHNICIAN }],
  };

  describe('POST /users/bulk', () => {
    it('acepta el lote con 202 y devuelve el jobId, no los usuarios', async () => {
      usersServiceMock.bulkCreate.mockResolvedValue({ jobId: JOB_ID, status: 'queued' });

      await request(app.getHttpServer())
        .post(RUTA_BULK)
        .set('Authorization', 'Bearer admin-token')
        .set('Idempotency-Key', 'lote-001')
        .send(loteValido)
        .expect(202)
        .expect(({ body }) => {
          expect(body).toEqual({ jobId: JOB_ID, status: 'queued' });
        });

      expect(usersServiceMock.bulkCreate).toHaveBeenCalledWith(
        loteValido.users,
        { sub: 'usr-admin', role: UserRole.ADMIN, type: 'tenant' },
        '::ffff:127.0.0.1',
        'lote-001',
      );
    });

    it('pasa estado y roles de empresa al servicio junto con el rol del JWT (spec 2026-11-28 §3)', async () => {
      usersServiceMock.bulkCreate.mockResolvedValue({ jobId: JOB_ID, status: 'queued' });
      const loteConCampos = {
        users: [
          {
            email: 'tecnico.dos@empresa-demo.test',
            role: UserRole.TECHNICIAN,
            status: 'INACTIVE',
            accessProfileIds: ['22222222-2222-4222-8222-222222222222'],
          },
        ],
      };

      await request(app.getHttpServer())
        .post(RUTA_BULK)
        .set('Authorization', 'Bearer admin-token')
        .set('Idempotency-Key', 'lote-002')
        .send(loteConCampos)
        .expect(202);

      expect(usersServiceMock.bulkCreate).toHaveBeenCalledWith(
        loteConCampos.users,
        { sub: 'usr-admin', role: UserRole.ADMIN, type: 'tenant' },
        '::ffff:127.0.0.1',
        'lote-002',
      );
    });

    it('INVARIANTE: sin Idempotency-Key la peticion es 400 y no llega al servicio', async () => {
      await request(app.getHttpServer())
        .post(RUTA_BULK)
        .set('Authorization', 'Bearer admin-token')
        .send(loteValido)
        .expect(400);

      expect(usersServiceMock.bulkCreate).not.toHaveBeenCalled();
    });

    it('INVARIANTE: un Idempotency-Key en blanco tampoco vale', async () => {
      await request(app.getHttpServer())
        .post(RUTA_BULK)
        .set('Authorization', 'Bearer admin-token')
        .set('Idempotency-Key', '   ')
        .send(loteValido)
        .expect(400);

      expect(usersServiceMock.bulkCreate).not.toHaveBeenCalled();
    });

    it('acepta la clave que envía el portal (UUID) y una de 128 caracteres', async () => {
      for (const clave of ['3f2b8c1e-9a4d-4e6f-8b7a-1c2d3e4f5a6b', 'a'.repeat(128)]) {
        await request(app.getHttpServer())
          .post(RUTA_BULK)
          .set('Authorization', 'Bearer admin-token')
          .set('Idempotency-Key', clave)
          .send(loteValido)
          .expect(202);
      }
      expect(usersServiceMock.bulkCreate).toHaveBeenCalledTimes(2);
    });

    it.each([
      ['de más de 128 caracteres', 'a'.repeat(129), 'no puede exceder 128 caracteres'],
      ['con espacios internos', 'lote 001', 'solo admite'],
      ['con arroba', 'persona@correo.test', 'solo admite'],
      ['con tilde', 'importación-001', 'solo admite'],
      ['con barra', 'lote/001', 'solo admite'],
    ])('INVARIANTE: un Idempotency-Key %s es 400 y no se encola', async (_caso, clave, mensaje) => {
      await request(app.getHttpServer())
        .post(RUTA_BULK)
        .set('Authorization', 'Bearer admin-token')
        .set('Idempotency-Key', clave)
        .send(loteValido)
        .expect(400)
        .expect(({ body }) => {
          expect(JSON.stringify(body)).toContain(mensaje);
        });

      expect(usersServiceMock.bulkCreate).not.toHaveBeenCalled();
    });

    it.each([PlatformRole.SYSTEM_ADMIN, PlatformRole.IWANA_SUPPORT])(
      'INVARIANTE: un lote con el rol de plataforma %s es 400 y no se encola',
      async (role) => {
        await request(app.getHttpServer())
          .post(RUTA_BULK)
          .set('Authorization', 'Bearer admin-token')
          .set('Idempotency-Key', 'lote-001')
          .send({ users: [{ email: 'infiltrado@empresa-demo.test', role }] })
          .expect(400);

        expect(usersServiceMock.bulkCreate).not.toHaveBeenCalled();
      },
    );

    it('un lote de mas de 100 filas es 400', async () => {
      const users = Array.from({ length: 101 }, (_, i) => ({
        email: `tecnico.${i}@empresa-demo.test`,
        role: UserRole.TECHNICIAN,
      }));

      await request(app.getHttpServer())
        .post(RUTA_BULK)
        .set('Authorization', 'Bearer admin-token')
        .set('Idempotency-Key', 'lote-001')
        .send({ users })
        .expect(400);

      expect(usersServiceMock.bulkCreate).not.toHaveBeenCalled();
    });

    it('INVARIANTE: un rol de tenant sin USERS_MANAGE no puede encolar altas', async () => {
      await request(app.getHttpServer())
        .post(RUTA_BULK)
        .set('Authorization', 'Bearer restricted-admin-token')
        .set('Idempotency-Key', 'lote-001')
        .send(loteValido)
        .expect(403);

      expect(usersServiceMock.bulkCreate).not.toHaveBeenCalled();
    });

    it('INVARIANTE: un TECHNICIAN no alcanza la ruta bulk', async () => {
      await request(app.getHttpServer())
        .post(RUTA_BULK)
        .set('Authorization', 'Bearer technician-token')
        .set('Idempotency-Key', 'lote-001')
        .send(loteValido)
        .expect(403);

      expect(usersServiceMock.bulkCreate).not.toHaveBeenCalled();
    });

    it('sin token es 401', async () => {
      await request(app.getHttpServer()).post(RUTA_BULK).send(loteValido).expect(401);
    });

    it('propaga la IP de la conexion al servicio para la auditoria', async () => {
      usersServiceMock.bulkCreate.mockResolvedValue({ jobId: JOB_ID, status: 'queued' });

      await request(app.getHttpServer())
        .post(RUTA_BULK)
        .set('Authorization', 'Bearer admin-token')
        .set('Idempotency-Key', 'lote-001')
        .send(loteValido)
        .expect(202);

      expect(usersServiceMock.bulkCreate).toHaveBeenCalledWith(
        loteValido.users,
        { sub: 'usr-admin', role: UserRole.ADMIN, type: 'tenant' },
        '::ffff:127.0.0.1',
        'lote-001',
      );
    });
  });

  describe('GET /users/bulk/jobs/:jobId', () => {
    it('devuelve 200 con el estado del job', async () => {
      usersServiceMock.getBulkJobStatus.mockResolvedValue({
        jobId: JOB_ID,
        status: 'completed',
        summary: { total: 2, succeeded: 2, failed: 0 },
        failed: [],
        credentialsClaimed: false,
      });

      await request(app.getHttpServer())
        .get(`/api/v1/users/bulk/jobs/${JOB_ID}`)
        .set('Authorization', 'Bearer admin-token')
        .expect(200)
        .expect(({ body }) => {
          expect(body.status).toBe('completed');
          expect(JSON.stringify(body)).not.toContain('temporaryPassword');
        });

      expect(usersServiceMock.getBulkJobStatus).toHaveBeenCalledWith(JOB_ID, 'usr-admin', {
        actorType: 'tenant',
        ipAddress: '::ffff:127.0.0.1',
      });
    });

    it('un job de otro tenant se resuelve como 404', async () => {
      usersServiceMock.getBulkJobStatus.mockRejectedValue(
        new NotFoundException('Importación no encontrada.'),
      );

      await request(app.getHttpServer())
        .get('/api/v1/users/bulk/jobs/job-ajeno')
        .set('Authorization', 'Bearer admin-token')
        .expect(404);
    });

    it('INVARIANTE: consultar el estado exige USERS_MANAGE', async () => {
      await request(app.getHttpServer())
        .get(`/api/v1/users/bulk/jobs/${JOB_ID}`)
        .set('Authorization', 'Bearer restricted-admin-token')
        .expect(403);

      expect(usersServiceMock.getBulkJobStatus).not.toHaveBeenCalled();
    });
  });

  describe('POST /users/bulk/jobs/:jobId/result', () => {
    it('devuelve 200 con las credenciales en el primer reclamo', async () => {
      usersServiceMock.claimBulkJobResult.mockResolvedValue({
        jobId: JOB_ID,
        status: 'completed',
        summary: { total: 1, succeeded: 1, failed: 0 },
        succeeded: [
          {
            email: 'tecnico.uno@empresa-demo.test',
            firstName: null,
            lastName: null,
            role: UserRole.TECHNICIAN,
            temporaryPassword: 'clave-sintetica-de-prueba',
            createdAt: '2026-07-22T10:00:00.000Z',
          },
        ],
        failed: [],
        credentialsClaimed: true,
      });

      await request(app.getHttpServer())
        .post(`/api/v1/users/bulk/jobs/${JOB_ID}/result`)
        .set('Authorization', 'Bearer admin-token')
        .expect(200)
        .expect(({ body }) => {
          expect(body.credentialsClaimed).toBe(true);
          expect(body.succeeded[0].temporaryPassword).toBe('clave-sintetica-de-prueba');
        });

      // El dueño del lote sale del token, nunca del cliente.
      expect(usersServiceMock.claimBulkJobResult).toHaveBeenCalledWith(JOB_ID, 'usr-admin', {
        actorType: 'tenant',
        ipAddress: '::ffff:127.0.0.1',
      });
    });

    it('INVARIANTE: el segundo reclamo sigue siendo 200 pero sin contrasenas', async () => {
      usersServiceMock.claimBulkJobResult.mockResolvedValue({
        jobId: JOB_ID,
        status: 'completed',
        summary: { total: 1, succeeded: 1, failed: 0 },
        succeeded: [
          {
            email: 'tecnico.uno@empresa-demo.test',
            firstName: null,
            lastName: null,
            role: UserRole.TECHNICIAN,
            createdAt: '2026-07-22T10:00:00.000Z',
          },
        ],
        failed: [],
        credentialsClaimed: true,
      });

      await request(app.getHttpServer())
        .post(`/api/v1/users/bulk/jobs/${JOB_ID}/result`)
        .set('Authorization', 'Bearer admin-token')
        .expect(200)
        .expect(({ body }) => {
          expect(JSON.stringify(body)).not.toContain('temporaryPassword');
        });
    });

    it('reclamar un job que aun no termino es 400', async () => {
      usersServiceMock.claimBulkJobResult.mockRejectedValue(
        new BadRequestException('La importación aún no ha terminado.'),
      );

      await request(app.getHttpServer())
        .post(`/api/v1/users/bulk/jobs/${JOB_ID}/result`)
        .set('Authorization', 'Bearer admin-token')
        .expect(400);
    });

    it('INVARIANTE: reclamar credenciales exige USERS_MANAGE', async () => {
      await request(app.getHttpServer())
        .post(`/api/v1/users/bulk/jobs/${JOB_ID}/result`)
        .set('Authorization', 'Bearer restricted-admin-token')
        .expect(403);

      expect(usersServiceMock.claimBulkJobResult).not.toHaveBeenCalled();
    });

    it('INVARIANTE: un TECHNICIAN no puede reclamar credenciales de un lote', async () => {
      await request(app.getHttpServer())
        .post(`/api/v1/users/bulk/jobs/${JOB_ID}/result`)
        .set('Authorization', 'Bearer technician-token')
        .expect(403);

      expect(usersServiceMock.claimBulkJobResult).not.toHaveBeenCalled();
    });
  });

  it('OpenAPI: el alta masiva documenta USER_ROLE_ADMIN_WRITE_FORBIDDEN por fila (ADR-120 B8-8)', () => {
    const document = SwaggerModule.createDocument(
      app,
      new DocumentBuilder().setTitle('users-bulk').setVersion('1').build(),
    );
    expect(JSON.stringify(document.paths['/api/v1/users/bulk']?.post?.responses['403'])).toContain(
      'USER_ROLE_ADMIN_WRITE_FORBIDDEN',
    );
  });

  it('OpenAPI: el alta masiva documenta el formato de Idempotency-Key', () => {
    const document = SwaggerModule.createDocument(
      app,
      new DocumentBuilder().setTitle('users-bulk').setVersion('1').build(),
    );
    const header = document.paths['/api/v1/users/bulk']?.post?.parameters?.find(
      (param) => 'name' in param && param.name === 'Idempotency-Key',
    );
    expect(header).toMatchObject({
      in: 'header',
      required: true,
      schema: { type: 'string', maxLength: 128, pattern: '^[A-Za-z0-9_-]+$' },
    });
  });
});
