import { CallHandler, ExecutionContext, Injectable, Logger, NestInterceptor } from '@nestjs/common';
import { ROUTE_ARGS_METADATA } from '@nestjs/common/constants';
import { RouteParamtypes } from '@nestjs/common/enums/route-paramtypes.enum';
import { Reflector } from '@nestjs/core';
import { Request } from 'express';
import { Observable } from 'rxjs';
import { tap } from 'rxjs/operators';
import { AuditAction } from '@iwana/shared';
import { TenantContext } from '@iwana/db';
import { AuditService } from './audit.service';
import { requestChangedFields } from './audit-changed-fields';
import { ANOMALIA_AUDITORIA_PREFIX } from './audit.constants';
import { PlatformAuditService } from './platform-audit.service';
import { AUDIT_ENTITY_KEY } from './decorators/audit-entity.decorator';
import { SKIP_AUDIT_KEY } from './decorators/skip-audit.decorator';
import { AUDIT_OMIT_RESPONSE_FIELDS_KEY } from './decorators/audit-omit-response-fields.decorator';
import {
  AUDIT_ALWAYS_OMITTED_KEYS,
  AUDIT_MAX_SANITIZE_DEPTH,
  AUDIT_NEVER_OMITTED_KEYS,
  AUDIT_PII_KEY_SUFFIX_PATTERN,
  AUDIT_SECRET_KEY_PATTERN,
  AUDIT_TECHNICAL_ADDRESS_PATTERN,
  matchesAuditPiiSuffix,
  normalizeAuditPiiKey,
  sanitizeAuditPayload as applyAuditSanitizePolicy,
  sanitizeAuditTree,
} from './audit-sanitize.policy';
import { JwtPayload } from '../auth/interfaces/jwt-payload.interface';

/**
 * Interceptor global de auditoria automatica para operaciones CUD.
 *
 * Intercepta respuestas de controladores HTTP con metodos POST, PUT, PATCH, DELETE
 * y registra automaticamente una entrada de audit trail sin necesidad de que
 * el codigo de negocio lo haga explicitamente.
 *
 * ENRUTAMIENTO DE AUDIT (RF-AUD-03, ADR-018):
 * - jwt.type === 'platform' (SYSTEM_ADMIN / IWANA_SUPPORT) → PlatformAuditService
 *   → escribe en public.platform_audit_logs
 * - jwt.type === 'tenant' con TenantContext activo → AuditService
 *   → escribe en <schema>.audit_logs del tenant
 * - Sin usuario autenticado ni TenantContext → omite silenciosamente
 *
 * EXCLUSIONES:
 * - Metodos GET, HEAD, OPTIONS (solo lectura)
 * - Handlers marcados con @SkipAudit() (emiten su propio audit o no lo requieren)
 * - Campos de `newValue` declarados con @AuditOmitResponseFields() (sin omitir
 *   el evento HTTP ni alterar la respuesta)
 *
 * CONVENCION DE NOMBRE DE ENTIDAD:
 * - Primero busca @AuditEntity('nombre') en el handler o controlador
 * - Si no hay decorador, deriva el nombre del controlador: 'UsersController' → 'User'
 *
 * CAMPOS CAMBIADOS (`PUT`/`PATCH`): nombres de las claves de primer nivel del cuerpo que la
 * ruta recibe con `@Body()`, nunca sus valores. Un servicio los corrige con `declareAuditChanges()`; hace falta cuando
 * el cuerpo reenvía `role`, `status`, `isActive`, `mfaEnabled` o `password` sin cambiarlos, o
 * cuando el endpoint los cambia sin nombrarlos.
 *
 * ENTITY ID:
 * - Extrae el param :id de la ruta, si existe
 * - Fallback: propiedad `data.id` del cuerpo de la respuesta
 *
 * HLD-MOD01-ARQUITECTURA-v1.0 Seccion 1 (@iwana/audit)
 */
@Injectable()
export class AuditInterceptor implements NestInterceptor {
  private readonly logger = new Logger(AuditInterceptor.name);

  /**
   * Claves cuyo valor string se considera secreto. Es el matcher primario: la
   * lista literal de abajo solo cubre lo que el patrón no puede deducir.
   *
   * **La cobertura es por nombre de clave, no por naturaleza del dato.** Un
   * secreto cuyo nombre el patrón no reconozca pasa igual: `otpauthUri` —que
   * contiene la semilla TOTP completa— sobrevivía hasta que se añadieron `otp`
   * y `qr`. Al añadir un endpoint que devuelva un secreto, comprobar que su
   * clave empareja aquí **o** ponerle `@SkipAudit()`; no basta con confiar en
   * que el patrón lo adivine.
   */
  static readonly SECRET_KEY_PATTERN = AUDIT_SECRET_KEY_PATTERN;

  static readonly ALWAYS_OMITTED_KEYS = AUDIT_ALWAYS_OMITTED_KEYS;

  static readonly NEVER_OMITTED_KEYS = AUDIT_NEVER_OMITTED_KEYS;

  static readonly TECHNICAL_ADDRESS_PATTERN = AUDIT_TECHNICAL_ADDRESS_PATTERN;

  static readonly PII_KEY_SUFFIX_PATTERN = AUDIT_PII_KEY_SUFFIX_PATTERN;

  static readonly MAX_SANITIZE_DEPTH = AUDIT_MAX_SANITIZE_DEPTH;

  static normalizePiiKey(key: string): string {
    return normalizeAuditPiiKey(key);
  }

  static matchesPiiSuffix(key: string): boolean {
    return matchesAuditPiiSuffix(key);
  }

  /** Delegado a la política compartida (también usada por AuditService). */
  static sanitizeAuditPayload(
    data: Record<string, unknown> | null | undefined,
  ): Record<string, unknown> | null {
    return applyAuditSanitizePolicy(data);
  }

  constructor(
    private readonly auditService: AuditService,
    private readonly platformAuditService: PlatformAuditService,
    private readonly reflector: Reflector,
  ) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    // Solo HTTP — ignorar RPC, WebSockets, etc.
    if (context.getType() !== 'http') return next.handle();

    const request = context.switchToHttp().getRequest<Request>();
    const method = request.method.toUpperCase();

    // Solo operaciones de escritura
    const action = this.httpMethodToAuditAction(method);
    if (!action) return next.handle();

    // Verificar si el handler o controlador tiene @SkipAudit()
    const skip = this.reflector.getAllAndOverride<boolean>(SKIP_AUDIT_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (skip) return next.handle();

    const omittedResponseFields =
      this.reflector.getAllAndOverride<readonly string[]>(AUDIT_OMIT_RESPONSE_FIELDS_KEY, [
        context.getHandler(),
        context.getClass(),
      ]) ?? [];

    // Usuario desde el JWT claim adjunto por JwtAuthGuard
    const user = request['user'] as JwtPayload | undefined;
    const isPlatformUser = user?.type === 'platform';

    // Determinar contexto de audit:
    // - Usuario de plataforma → PlatformAuditService (public.platform_audit_logs)
    // - Usuario de tenant con TenantContext → AuditService (<schema>.audit_logs)
    // - Peticion autenticada sin destino resoluble → anomalia en platform_audit_logs
    // - Peticion anonima sin TenantContext → se omite (nada que trazar)
    const tenantCtx = TenantContext.get();

    if (!isPlatformUser && !tenantCtx && !user) return next.handle();

    // Nombre de entidad desde decorador o clase del controlador
    const entityType =
      this.reflector.getAllAndOverride<string>(AUDIT_ENTITY_KEY, [
        context.getHandler(),
        context.getClass(),
      ]) ?? context.getClass().name.replace(/Controller$/i, '');

    const userId = user?.sub ?? null;

    // IP/User-Agent del request
    const ipAddress = (request.ip ?? request.socket?.remoteAddress ?? null) as string | null;
    const rawUserAgent = request.headers['user-agent'];
    const userAgent = typeof rawUserAgent === 'string' ? rawUserAgent : null;

    // ID de entidad desde route param :id
    const routeId = (request.params as Record<string, string> | undefined)?.['id'] ?? null;

    return next.handle().pipe(
      tap({
        next: (response: unknown) => {
          const responseRecord =
            response && typeof response === 'object' ? (response as Record<string, unknown>) : null;
          const responseData =
            responseRecord?.['data'] && typeof responseRecord['data'] === 'object'
              ? (responseRecord['data'] as Record<string, unknown>)
              : responseRecord;

          // Extraer entityId desde la ruta o del cuerpo de la respuesta
          const entityId =
            routeId ??
            (typeof responseData?.['id'] === 'string' ? responseData['id'] : null) ??
            'unknown';

          // Registrar solo el nuevo valor para CREATE; omitir el cuerpo para DELETE
          const newValue =
            action !== AuditAction.DELETE
              ? this.sanitizeResponseData(responseData, omittedResponseFields)
              : null;

          // Solo nombres: claves del cuerpo, corregidas con lo que declaró el servicio.
          const changedFields =
            action === AuditAction.UPDATE
              ? requestChangedFields(
                  this.receivedBody(context, request.body),
                  responseData,
                  response,
                )
              : undefined;

          const entryBase = {
            action,
            changedFields,
            entityType,
            entityId: String(entityId),
            newValue,
            userId,
            ipAddress,
            userAgent,
          };

          // RF-AUD-03 (ADR-018): enrutar según tipo de usuario
          if (isPlatformUser) {
            // SYSTEM_ADMIN / IWANA_SUPPORT → public.platform_audit_logs
            void this.platformAuditService.log(entryBase);
          } else if (tenantCtx) {
            // Usuario de tenant → <schema>.audit_logs
            void this.auditService.log({
              ...entryBase,
              tenantId: tenantCtx.tenantId,
              schemaName: tenantCtx.schemaName,
            });
          } else {
            // Punto ciego cerrado (H-01): una peticion CUD autenticada cuyo destino
            // de auditoria no es resoluble (token de tenant sin TenantContext, p. ej.
            // en rutas excluidas del TenantMiddleware) se descartaba en silencio, y
            // eso fue lo que hizo intrazable la escalada. Ahora queda como anomalia
            // en public.platform_audit_logs.
            this.logger.warn(
              `Operacion ${method} auditada sin destino resoluble ` +
                `[entity=${entityType} tokenType=${user?.type ?? 'desconocido'}]`,
            );
            void this.platformAuditService.log({
              ...entryBase,
              changedFields: undefined,
              entityType: `${ANOMALIA_AUDITORIA_PREFIX}${entityType}`,
              newValue: {
                motivo: 'Peticion autenticada sin contexto de auditoria resoluble',
                tokenType: user?.type ?? null,
                metodo: method,
                controlador: context.getClass().name,
              },
            });
          }
        },
        error: () => {
          // No auditar errores aqui — el handler de errores los registra si aplica
        },
      }),
    );
  }

  /**
   * Parte del cuerpo que la ruta recibe de verdad (`@Body()`). Sin ese parámetro nadie leyó ni
   * validó `request.body`: sus nombres los escribe el cliente y no valen para clasificar.
   */
  private receivedBody(context: ExecutionContext, body: unknown): unknown {
    const args = (Reflect.getMetadata(
      ROUTE_ARGS_METADATA,
      context.getClass(),
      context.getHandler().name,
    ) ?? {}) as Record<string, { data?: unknown }>;
    const declared = Object.entries(args)
      .filter(([key]) => key.startsWith(`${RouteParamtypes.BODY}:`))
      .map(([, arg]) => arg.data);

    if (declared.length === 0 || !body || typeof body !== 'object') return undefined;
    if (declared.some((property) => typeof property !== 'string')) return body;
    // `@Body('campo')`: solo esos campos.
    return Object.fromEntries(Object.entries(body).filter(([key]) => declared.includes(key)));
  }

  /**
   * Mapea el metodo HTTP al AuditAction correspondiente.
   * Retorna null para metodos no auditables (GET, HEAD, OPTIONS).
   */
  private httpMethodToAuditAction(method: string): AuditAction | null {
    switch (method) {
      case 'POST':
        return AuditAction.CREATE;
      case 'PUT':
      case 'PATCH':
        return AuditAction.UPDATE;
      case 'DELETE':
        return AuditAction.DELETE;
      default:
        return null;
    }
  }

  /**
   * Sanitiza el objeto de respuesta antes de guardarlo en el audit log.
   *
   * La versión anterior era una denylist de claves literales aplicada **solo al
   * primer nivel**. Dos consecuencias, ambas confirmadas contra la base real:
   * `temporaryPassword` no estaba en la lista, y las respuestas de los endpoints
   * de credenciales devuelven la contraseña dentro de un envoltorio `{data:{…}}`
   * — de modo que el secreto quedó en claro en `platform_audit_logs` y en
   * `<schema>.audit_logs`.
   *
   * Ahora el matcher primario es un patrón sobre el nombre de la clave, y el
   * recorrido es recursivo. La garantía no la da esta lista sino
   * `audit.interceptor.sanitize.spec.ts`, que afirma que ninguna clave que
   * empareje el patrón sobrevive al saneado a ninguna profundidad.
   *
   * **El predicado de secretos/sufijos solo se aplica a valores string.** Las
   * claves de {@link ALWAYS_OMITTED_KEYS} también omiten `number` (coordenadas)
   * y `Date` (p. ej. birthDate). `passwordResetRequired` (booleano) no se omite.
   */
  private sanitizeResponseData(
    data: unknown,
    omittedFields: readonly string[] = [],
  ): Record<string, unknown> | null {
    // Un array en el nivel superior sigue sin auditarse, como hasta ahora: las
    // respuestas de listado no aportan trazabilidad de cambio y el volumen es
    // alto. Cambiarlo sería una decisión aparte.
    if (!data || typeof data !== 'object' || Array.isArray(data)) return null;

    const responseForAudit =
      omittedFields.length > 0
        ? this.omitResponseFields(
            data,
            new Set(omittedFields.map((field) => field.toLowerCase())),
            0,
          )
        : data;

    return this.sanitizeValue(responseForAudit, 0) as Record<string, unknown>;
  }

  /**
   * Crea una copia del payload y omite solo las claves declaradas. El limite
   * comparte la profundidad del saneado posterior: cualquier rama aun mas
   * profunda se reemplaza completa antes de que pueda llegar al audit log.
   */
  private omitResponseFields(value: unknown, fields: ReadonlySet<string>, depth: number): unknown {
    if (depth > AuditInterceptor.MAX_SANITIZE_DEPTH) return '[PROFUNDIDAD_EXCEDIDA]';
    if (
      value === null ||
      typeof value !== 'object' ||
      value instanceof Date ||
      Buffer.isBuffer(value)
    ) {
      return value;
    }

    if (Array.isArray(value)) {
      return value.map((item) => this.omitResponseFields(item, fields, depth + 1));
    }

    const copy: Record<string, unknown> = {};

    for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
      if (fields.has(key.toLowerCase())) continue;
      copy[key] = this.omitResponseFields(item, fields, depth + 1);
    }

    return copy;
  }

  private sanitizeValue(value: unknown, depth: number): unknown {
    return sanitizeAuditTree(value, depth);
  }
}
