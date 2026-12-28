import {
  Body,
  Controller,
  ForbiddenException,
  Get,
  Header,
  HttpCode,
  HttpStatus,
  Logger,
  Post,
  Request,
  Response,
  UnauthorizedException,
  UseGuards,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Throttle } from '@nestjs/throttler';
import { ApiBearerAuth, ApiBody, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { CookieOptions, Request as ExpressRequest, Response as ExpressResponse } from 'express';
import { TenantContext } from '@iwana/db';
import { AuthService } from './auth.service';
import { SkipAudit } from '../audit/decorators/skip-audit.decorator';
import { CurrentUser } from './decorators/current-user.decorator';
import { Public } from './decorators/public.decorator';
import {
  ChangePasswordDto,
  EmailVerifyDto,
  ForgotPasswordDto,
  LoginDto,
  MfaDisableDto,
  MfaSetupDto,
  MfaVerifyDto,
  PlatformMfaVerifyDto,
  PlatformSelfMfaSetupDto,
  PlatformSelfMfaSetupResponseDto,
  PlatformSelfMfaVerifyDto,
  ResendVerificationDto,
  ResetPasswordDto,
} from './dto/auth.dto';
import { JwtAuthGuard } from './guards/jwt-auth.guard';
import {
  AuthResponse,
  MfaSetupResponse,
  SessionCookieTtl,
} from './interfaces/auth-response.interface';
import { SessionEndedException } from './auth-errors';
import { PlatformLoginThrottle } from './platform-login-throttle.service';
import { JwtPayload } from './interfaces/jwt-payload.interface';
import {
  isCookieSecure,
  platformAccessCookieName,
  platformRefreshCookieName,
  tenantAccessCookieName,
  tenantRefreshCookieName,
  declaredSessionAudience,
} from './session-cookies.constants';
import { resolveAccessTokenTtlSeconds, resolveRefreshTokenTtlSeconds } from './token-ttl.constants';
import { resolveRouteRateLimit } from '../../common/rate-limit-env';
import { isConsoleSurface } from '../../common/console-surface';
import { getIpRateLimitTracker } from '../../common/rate-limit-tracker';
import { PlatformRole } from '@iwana/shared';
import { AudienceGuard } from './guards/audience.guard';
import { TenantAudience } from './decorators/audience.decorator';

/** Nombre de la cookie del refresh token del portal (audiencia tenant). */
const REFRESH_TOKEN_COOKIE = tenantRefreshCookieName();

/** Path de las cookies de refresh: restringido al flujo de autenticacion. */
const REFRESH_COOKIE_PATH = '/api/v1/auth';

/**
 * Controlador de autenticacion.
 *
 * Pipeline de seguridad (HLD Seccion 2):
 *   Rate Limiter → TLS → JwtAuthGuard → TenantMiddleware → RolesGuard → Business Logic
 *
 * Todos los endpoints de autenticacion son publicos o requieren solo JwtAuthGuard.
 * No requieren RolesGuard ni AbacGuard (son operaciones de la propia sesion del usuario).
 *
 * El refresh token se maneja exclusivamente via cookie httpOnly para prevenir XSS.
 *
 * Prefijo: /api/v1/auth
 * HLD-MOD01-ARQUITECTURA-v1.0 Seccion 4 (contratos de API)
 */
@Controller('auth')
@UseGuards(JwtAuthGuard, AudienceGuard)
@ApiTags('auth')
@ApiBearerAuth('access-token')
@TenantAudience(PlatformRole.SYSTEM_ADMIN, PlatformRole.IWANA_SUPPORT)
export class AuthController {
  /** Reason codes de sesion — nunca tokens, hashes completos, correos ni IPs. */
  private readonly logger = new Logger(AuthController.name);

  constructor(
    private readonly authService: AuthService,
    private readonly configService: ConfigService,
    private readonly platformLoginThrottle: PlatformLoginThrottle,
  ) {}

  /**
   * Opciones de la cookie de access. El `maxAge` se sincroniza con el TTL
   * configurado del token (JWT_ACCESS_EXPIRATION): la cookie no debe sobrevivir
   * a la credencial que contiene.
   *
   * `Secure` lo resuelve `isCookieSecure()` (C-5, ADR-081). El prefijo
   * `__Host-` en produccion lo resuelve el nombre de la cookie.
   *
   * Los borrados usan estas mismas opciones: el navegador descarta un
   * `Set-Cookie` de nombre `__Host-` sin `Secure`, y la cookie seguiria viva.
   */
  private accessCookieOptions(ttl?: SessionCookieTtl): CookieOptions {
    return {
      httpOnly: true,
      secure: isCookieSecure(),
      sameSite: 'strict',
      maxAge: (ttl?.accessSeconds ?? resolveAccessTokenTtlSeconds(this.configService)) * 1000,
      path: '/',
    };
  }

  /**
   * Opciones de la cookie de refresh: httpOnly, SameSite=Strict y `maxAge`
   * sincronizado con el TTL configurado del token (JWT_REFRESH_EXPIRATION).
   * `Secure` lo resuelve `isCookieSecure()` (C-5, ADR-081).
   */
  private refreshCookieOptions(ttl?: SessionCookieTtl): CookieOptions {
    return {
      httpOnly: true,
      secure: isCookieSecure(),
      sameSite: 'strict',
      maxAge: (ttl?.refreshSeconds ?? resolveRefreshTokenTtlSeconds(this.configService)) * 1000,
      path: REFRESH_COOKIE_PATH,
    };
  }

  /**
   * POST /api/v1/auth/login
   * Autentica un usuario. Si MFA esta habilitado, responde con mfaRequired=true
   * y el cliente debe reenviar con totpCode.
   * Emite el refresh token como cookie httpOnly.
   *
   * RF-AUTH-01, RF-AUTH-02, RF-AUTH-03, RF-AUTH-04
   */
  @Public()
  @Post('login')
  // D2 (G0): 30/min por IP en `login` (subido de 10 por la oficina con una
  // sola IP compartida, spec de límites §3). La clave es `global` y no
  // `default`: el guard global solo consulta el nombre configurado en
  // `app.module.ts` (`name: 'global'`, @nestjs/throttler@6.5.0
  // `throttler.guard.js`) — con `{ default: ... }` el límite nunca se
  // aplica y CA-8 (11ª petición → 200) lo demuestra.
  @Throttle({
    global: { ttl: 60000, limit: resolveRouteRateLimit(30), getTracker: getIpRateLimitTracker },
  })
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Iniciar sesion con email y password (+ TOTP si MFA activo)' })
  @ApiResponse({ status: 200, description: 'Login exitoso — access token emitido.' })
  @ApiResponse({
    status: 401,
    description:
      'Credenciales invalidas (sin `code`), `AUTH_MFA_CODE_INVALID` o `AUTH_ACCOUNT_LOCKED`.',
  })
  @ApiResponse({ status: 429, description: 'Demasiadas solicitudes.' })
  async login(
    @Body() dto: LoginDto,
    @Request() req: ExpressRequest,
    @Response({ passthrough: true }) res: ExpressResponse,
  ): Promise<{ data: AuthResponse }> {
    const ipAddress = req.ip ?? req.socket?.remoteAddress;
    const userAgent = req.headers['user-agent'];

    const result = await this.authService.login(dto, ipAddress, userAgent);

    // Cookie de access (ADR-081): solo cuando el login fue completo. El token
    // de alcance limitado (mfa-setup) queda fuera de la cookie: vive en memoria
    // en el cliente (decision 6 del ADR), nunca en almacenamiento persistente.
    if (
      !result.mfaRequired &&
      !result.mfaSetupRequired &&
      !result.passwordResetRequired &&
      result.accessToken
    ) {
      res.cookie(
        tenantAccessCookieName(),
        result.accessToken,
        this.accessCookieOptions(result.cookieTtl),
      );
    }

    // ADR-117: sin esto, la sesión anterior de otra persona en el mismo navegador seguiría viva.
    if (result.passwordResetRequired || result.mfaSetupRequired) {
      res.clearCookie(tenantAccessCookieName(), this.accessCookieOptions());
      res.clearCookie(tenantRefreshCookieName(), this.refreshCookieOptions());
    }

    if (!result.mfaRequired && result.refreshToken) {
      // Solo emitir cookie si el login fue completo (no requiere MFA)
      res.cookie(
        REFRESH_TOKEN_COOKIE,
        result.refreshToken,
        this.refreshCookieOptions(result.cookieTtl),
      );
    }

    return {
      data: {
        accessToken: result.accessToken,
        ...(result.mfaRequired ? { mfaRequired: true } : {}),
        // Propagado al cliente para que el portal redirija al flujo de MFA setup
        // sin intentar llamar a /auth/me con un token de alcance limitado.
        ...(result.mfaSetupRequired ? { mfaSetupRequired: true } : {}),
        ...(result.passwordResetRequired ? { passwordResetRequired: true } : {}),
      },
    };
  }

  /**
   * POST /api/v1/auth/platform/login
   * Login de plataforma para SYSTEM_ADMIN e IWANA_SUPPORT.
   *
   * No requiere contexto de tenant ni header X-Tenant-Slug.
   */
  @Public()
  @Post('platform/login')
  @Header('Cache-Control', 'no-store')
  @Throttle({
    global: { ttl: 60000, limit: resolveRouteRateLimit(5), getTracker: getIpRateLimitTracker },
  })
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Iniciar sesion de plataforma (SYSTEM_ADMIN / IWANA_SUPPORT)' })
  @ApiResponse({ status: 200, description: 'Login de plataforma exitoso.' })
  @ApiResponse({
    status: 401,
    description:
      'Credenciales invalidas o intentos frenados para esa cuenta e IP (sin `code`), `AUTH_MFA_CODE_INVALID` o `AUTH_ACCOUNT_LOCKED`.',
  })
  @ApiResponse({ status: 403, description: 'Cuenta suspendida, con la contrasena correcta.' })
  @ApiResponse({ status: 503, description: 'Servicio temporalmente no disponible.' })
  @ApiResponse({ status: 429, description: 'Demasiadas solicitudes.' })
  async platformLogin(
    @Body() dto: LoginDto,
    @Request() req: ExpressRequest,
    @Response({ passthrough: true }) res: ExpressResponse,
  ): Promise<{ data: AuthResponse }> {
    const ipAddress = req.ip ?? req.socket?.remoteAddress;
    const userAgent = req.headers['user-agent'];

    const attempt = await this.platformLoginThrottle.reserve(dto.email, ipAddress);
    // Misma respuesta que una contraseña errónea: no revela el freno ni la cuenta.
    if (!attempt) throw new UnauthorizedException('Credenciales invalidas.');
    const result = await this.authService
      .loginPlatform(dto, ipAddress, userAgent, attempt)
      .finally(() => attempt.release());

    // C-6 (ADR-081): la consola de plataforma gana ciclo de refresco. Emite la
    // cookie de access y la de refresh solo en el login completo. El token de
    // alcance limitado (password-change) no entra en cookies: queda en memoria.
    const fullSession =
      !result.mfaRequired && !result.passwordResetRequired && !result.mfaSetupRequired;
    if (fullSession && result.accessToken) {
      res.cookie(
        platformAccessCookieName(),
        result.accessToken,
        this.accessCookieOptions(result.cookieTtl),
      );
    }

    if (fullSession && result.refreshToken) {
      res.cookie(
        platformRefreshCookieName(),
        result.refreshToken,
        this.refreshCookieOptions(result.cookieTtl),
      );
    }

    return {
      data: {
        accessToken: result.accessToken,
        ...(result.mfaRequired ? { mfaRequired: true } : {}),
        ...(result.mfaSetupRequired ? { mfaSetupRequired: true } : {}),
        // Propagado explicitamente: NestJS descarta los campos omitidos al
        // serializar. Si este indicador no viaja, la consola deja entrar al
        // usuario sin cambiar nada mientras el backend cree que lo exigio.
        ...(result.passwordResetRequired ? { passwordResetRequired: true } : {}),
      },
    };
  }

  /**
   * POST /api/v1/auth/refresh
   * Rota el refresh token. Lee la cookie httpOnly, emite nuevos tokens.
   *
   * Ruteo por audiencia: el cliente declara su audiencia con el header
   * `X-Tenant-Slug` (el portal lo envia SIEMPRE) o `X-Session-Audience`.
   *
   * - Con audiencia tenant declarada: fail-fast. Solo se intenta la rama
   *   tenant. Si la cookie tenant falta o es rechazada, se responde 401
   *   inmediato; la cookie de plataforma presente se ignora sin consumirla
   *   (una sesion de plataforma jamas autoriza al portal, asi que el fallback
   *   seria un ciclo desperdiciado que rota tokens inutilmente y pospone el
   *   error que de todos modos termina en el modal de recuperacion).
   * - Con `X-Session-Audience: platform` (consola): solo la rama de plataforma.
   * - Sin header (clientes sin declarar): platform-first con
   *   fallback a tenant por retrocompatibilidad con llamadas que solo traen
   *   esa credencial.
   *
   * Cada cookie se valida por su propio nombre, nunca por la ausencia de la
   * otra, y la deteccion de reuse sigue operando en el servicio.
   *
   * RF-AUTH-05, RF-AUTH-06 (reuse attack detection)
   */
  @Public()
  @Post('refresh')
  @Throttle({ global: { ttl: 60000, limit: resolveRouteRateLimit(60) } })
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Rotar el refresh token (cookie httpOnly)' })
  @ApiResponse({ status: 200, description: 'Nuevo access token emitido.' })
  @ApiResponse({
    status: 401,
    description:
      'Refresh token invalido, expirado, revocado o sesion con su duracion maxima superada.',
  })
  @ApiResponse({ status: 429, description: 'Demasiadas solicitudes.' })
  async refresh(
    @Request() req: ExpressRequest,
    @Response({ passthrough: true }) res: ExpressResponse,
  ): Promise<{ data: { accessToken: string } }> {
    const cookies = (req.cookies ?? {}) as Record<string, string>;
    const rawTenantRefreshToken = cookies[tenantRefreshCookieName()];
    // Fuera de la consola la sesión de plataforma se ignora sin consumirla.
    const rawPlatformRefreshToken = isConsoleSurface(req)
      ? cookies[platformRefreshCookieName()]
      : undefined;
    const ipAddress = req.ip ?? req.socket?.remoteAddress;
    const userAgent = req.headers['user-agent'];

    const audience = declaredSessionAudience(req);

    // Fail-fast: con audiencia tenant declarada, la sesion de plataforma no
    // autoriza nada y se ignora sin consumirla.
    if (audience === 'tenant') {
      if (!rawTenantRefreshToken) {
        this.logger.warn('REFRESH_COOKIE_MISSING — audiencia tenant declarada sin cookie tenant.');
        throw new UnauthorizedException('No se encontro el refresh token.');
      }

      return this.refreshTenantSession(rawTenantRefreshToken, ipAddress, userAgent, res);
    }

    // Simétrico: la consola no consume ni rota la sesión del portal.
    if (audience === 'platform') {
      if (!rawPlatformRefreshToken) {
        this.logger.warn('REFRESH_COOKIE_MISSING — audiencia de plataforma sin su cookie.');
        throw new UnauthorizedException('No se encontro el refresh token.');
      }

      return this.refreshPlatformSession(rawPlatformRefreshToken, ipAddress, userAgent, res);
    }

    if (!rawTenantRefreshToken && !rawPlatformRefreshToken) {
      this.logger.warn('REFRESH_COOKIE_MISSING — peticion sin cookie de refresh.');
      throw new UnauthorizedException('No se encontro el refresh token.');
    }

    if (rawPlatformRefreshToken) {
      try {
        return await this.refreshPlatformSession(
          rawPlatformRefreshToken,
          ipAddress,
          userAgent,
          res,
        );
      } catch (primaryError) {
        // Un fallo no-401 no es credencial rechazada: no se enmascara.
        if (!(primaryError instanceof UnauthorizedException) || !rawTenantRefreshToken) {
          throw primaryError;
        }

        this.logger.warn('REFRESH_FALLBACK_ATTEMPTED — platform rechazado, probando tenant.');
        try {
          return await this.refreshTenantSession(rawTenantRefreshToken, ipAddress, userAgent, res);
        } catch (fallbackError) {
          // Ambas rechazadas: manda el error de la credencial prioritaria.
          if (!(fallbackError instanceof UnauthorizedException)) {
            throw fallbackError;
          }
          throw primaryError;
        }
      }
    }

    // Sin cookie de plataforma, el guard inicial garantiza que la credencial
    // presente es la del tenant (TS no sigue la disyuncion del guard).
    return this.refreshTenantSession(rawTenantRefreshToken!, ipAddress, userAgent, res);
  }

  /**
   * Rama tenant del refresh: rota la sesion del portal y re-emite sus cookies.
   * Las cookies de respuesta solo se emiten si la rama fue exitosa.
   */
  private async refreshTenantSession(
    rawRefreshToken: string,
    ipAddress: string | undefined,
    userAgent: string | undefined,
    res: ExpressResponse,
  ): Promise<{ data: { accessToken: string } }> {
    const result = await this.authService
      .refreshTokens(rawRefreshToken, ipAddress, userAgent)
      .catch((error: unknown) => {
        if (error instanceof SessionEndedException) {
          res.clearCookie(tenantAccessCookieName(), this.accessCookieOptions());
          res.clearCookie(tenantRefreshCookieName(), this.refreshCookieOptions());
        }
        throw error;
      });

    // La cookie de access tambien se rota: el cliente no puede escribirla
    // (httpOnly), asi que la emite el servidor en cada renovacion.
    res.cookie(
      tenantAccessCookieName(),
      result.accessToken,
      this.accessCookieOptions(result.cookieTtl),
    );
    res.cookie(
      REFRESH_TOKEN_COOKIE,
      result.refreshToken,
      this.refreshCookieOptions(result.cookieTtl),
    );

    return { data: { accessToken: result.accessToken } };
  }

  /**
   * Rama de plataforma del refresh (C-6, ADR-081): rota la sesion de la consola
   * y re-emite sus cookies. Las cookies solo se emiten si la rama fue exitosa.
   */
  private async refreshPlatformSession(
    rawRefreshToken: string,
    ipAddress: string | undefined,
    userAgent: string | undefined,
    res: ExpressResponse,
  ): Promise<{ data: { accessToken: string } }> {
    const result = await this.authService
      .refreshPlatformTokens(rawRefreshToken, ipAddress, userAgent)
      .catch((error: unknown) => {
        if (error instanceof SessionEndedException) {
          res.clearCookie(platformAccessCookieName(), this.accessCookieOptions());
          res.clearCookie(platformRefreshCookieName(), this.refreshCookieOptions());
        }
        throw error;
      });

    res.cookie(
      platformAccessCookieName(),
      result.accessToken,
      this.accessCookieOptions(result.cookieTtl),
    );
    res.cookie(
      platformRefreshCookieName(),
      result.refreshToken,
      this.refreshCookieOptions(result.cookieTtl),
    );

    return { data: { accessToken: result.accessToken } };
  }

  /**
   * POST /api/v1/auth/logout
   * Cierra sesion: blacklist del JTI en Redis y revoca refresh token.
   *
   * RF-AUTH-05 (JTI blacklist)
   */
  @Post('logout')
  // El servicio ya audita LOGOUT; sin esto el interceptor duplicaba CREATE/Auth (C-D3).
  @SkipAudit()
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Cerrar sesion — invalida JTI y revoca refresh token' })
  @ApiResponse({ status: 200, description: 'Sesion cerrada.' })
  async logout(
    @CurrentUser() user: JwtPayload,
    @Request() req: ExpressRequest,
    @Response({ passthrough: true }) res: ExpressResponse,
  ): Promise<{ data: { message: string } }> {
    const cookies = (req.cookies ?? {}) as Record<string, string>;
    const rawRefreshToken = cookies[tenantRefreshCookieName()];
    const rawPlatformRefreshToken = cookies[platformRefreshCookieName()];

    // Se cierra la sesion del token verificado; la de la otra superficie, que
    // puede compartir navegador e IP, no se revoca ni se borra.
    // Las cookies se borran aunque la revocacion falle (equipo compartido); el error se propaga.
    if (user.type === 'platform') {
      try {
        await this.authService.logout(user, undefined, rawPlatformRefreshToken);
      } finally {
        res.clearCookie(platformRefreshCookieName(), this.refreshCookieOptions());
        res.clearCookie(platformAccessCookieName(), this.accessCookieOptions());
      }
    } else {
      try {
        await this.authService.logout(user, rawRefreshToken, undefined);
      } finally {
        res.clearCookie(tenantRefreshCookieName(), this.refreshCookieOptions());
        res.clearCookie(tenantAccessCookieName(), this.accessCookieOptions());
      }
    }

    return { data: { message: 'Sesion cerrada correctamente.' } };
  }

  /**
   * POST /api/v1/auth/session/close
   * Cierra la sesión del portal solo con su cookie de renovación: sirve con el access vencido y
   * con la empresa suspendida. Responde igual exista o no la sesión.
   */
  @Public()
  @Post('session/close')
  // El servicio audita LOGOUT cuando revoca algo.
  @SkipAudit()
  @Throttle({ global: { ttl: 60000, limit: resolveRouteRateLimit(60) } })
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Cerrar la sesión del portal con su cookie de renovación' })
  @ApiResponse({ status: 204, description: 'No queda sesión en este navegador.' })
  @ApiResponse({ status: 400, description: 'Falta la empresa (X-Tenant-Slug).' })
  @ApiResponse({ status: 403, description: 'Falta la cabecera X-Requested-With.' })
  @ApiResponse({ status: 404, description: 'Empresa no encontrada.' })
  @ApiResponse({ status: 429, description: 'Demasiadas solicitudes.' })
  @ApiResponse({ status: 500, description: 'No se pudo revocar; las cookies se borran.' })
  async closeSession(
    @Request() req: ExpressRequest,
    @Response({ passthrough: true }) res: ExpressResponse,
  ): Promise<void> {
    // `CsrfGuard` exime las rutas públicas: la cabecera se exige aquí, también con Bearer.
    if (!req.headers['x-requested-with']) {
      throw new ForbiddenException(
        'Petición rechazada por protección CSRF: falta la cabecera X-Requested-With.',
      );
    }

    const cookies = (req.cookies ?? {}) as Record<string, string>;
    const rawRefreshToken = cookies[tenantRefreshCookieName()];

    try {
      if (rawRefreshToken) {
        await this.authService.closeTenantSession(rawRefreshToken);
      }
    } finally {
      res.clearCookie(tenantRefreshCookieName(), this.refreshCookieOptions());
      res.clearCookie(tenantAccessCookieName(), this.accessCookieOptions());
    }
  }

  /**
   * GET /api/v1/auth/me
   * Retorna el usuario autenticado a partir del JWT.
   * El payload proviene del JwtStrategy (req.user).
   */
  @Get('me')
  @ApiOperation({ summary: 'Datos del usuario autenticado (desde el JWT)' })
  @ApiResponse({ status: 200, description: 'Payload del JWT, sin la huella de credencial.' })
  async me(
    @CurrentUser() user: JwtPayload,
  ): Promise<{ data: Omit<JwtPayload, 'credentialVersion'> }> {
    const { credentialVersion: _credentialVersion, ...profile } = user;
    return { data: profile };
  }

  // ---------------------------------------------------------------------------
  // MFA TOTP
  // ---------------------------------------------------------------------------

  /**
   * POST /api/v1/auth/mfa/setup
   * Genera secret TOTP + QR code. El usuario debe confirmar con /mfa/verify.
   *
   * RF-AUTH-03
   */
  @Post('platform/mfa/setup')
  @SkipAudit()
  @Header('Cache-Control', 'private, no-store')
  @Throttle({ global: { ttl: 60000, limit: resolveRouteRateLimit(10) } })
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Configurar la verificación en dos pasos de una cuenta de plataforma sin ella',
  })
  @ApiResponse({
    status: 200,
    description: 'Código QR y clave de configuración para la persona titular.',
  })
  @ApiResponse({ status: 503, description: 'Servicio temporalmente no disponible.' })
  @ApiResponse({ status: 403, description: 'La sesión no permite configurar esta cuenta.' })
  async setupPlatformMfa(@CurrentUser() user: JwtPayload): Promise<{ data: MfaSetupResponse }> {
    return { data: await this.authService.setupPlatformMfa(user) };
  }

  @Post('platform/mfa/verify')
  @SkipAudit()
  @Throttle({ global: { ttl: 60000, limit: resolveRouteRateLimit(5) } })
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    summary: 'Activar una cuenta de plataforma al confirmar su verificación en dos pasos',
  })
  @ApiResponse({
    status: 204,
    description: 'Verificación en dos pasos activada. La persona debe iniciar sesión.',
  })
  @ApiResponse({ status: 401, description: 'Código de verificación inválido.' })
  @ApiResponse({ status: 503, description: 'Servicio temporalmente no disponible.' })
  @ApiResponse({ status: 403, description: 'La sesión no permite activar esta cuenta.' })
  async verifyPlatformMfa(
    @CurrentUser() user: JwtPayload,
    @Body() dto: PlatformMfaVerifyDto,
    @Request() req: ExpressRequest,
  ): Promise<void> {
    await this.authService.verifyPlatformMfa(user, dto, {
      ipAddress: req.ip ?? req.socket?.remoteAddress ?? null,
      userAgent: req.headers['user-agent'] ?? null,
    });
  }

  @Post('platform/mfa/self/setup')
  @SkipAudit()
  @Header('Cache-Control', 'private, no-store')
  @Throttle({ global: { ttl: 60000, limit: resolveRouteRateLimit(5) } })
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Preparar la verificación en dos pasos de la cuenta de plataforma activa',
  })
  @ApiResponse({ status: 200, type: PlatformSelfMfaSetupResponseDto })
  @ApiResponse({ status: 401, description: 'Sesión o contraseña incorrecta.' })
  @ApiResponse({ status: 403, description: 'Requiere una sesión de plataforma activa.' })
  @ApiResponse({ status: 409, description: 'La verificación en dos pasos ya está activa.' })
  async setupPlatformSelfMfa(
    @CurrentUser() user: JwtPayload,
    @Body() dto: PlatformSelfMfaSetupDto,
  ): Promise<PlatformSelfMfaSetupResponseDto> {
    return { data: await this.authService.setupPlatformSelfMfa(user, dto.currentPassword) };
  }

  @Post('platform/mfa/self/verify')
  @SkipAudit()
  @Throttle({ global: { ttl: 60000, limit: resolveRouteRateLimit(5) } })
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    summary: 'Activar la verificación en dos pasos de la cuenta de plataforma activa',
  })
  @ApiResponse({ status: 204, description: 'Verificación en dos pasos activada.' })
  @ApiResponse({ status: 400, description: 'Configuración vencida o inválida.' })
  @ApiResponse({ status: 401, description: 'Sesión o código incorrecto.' })
  @ApiResponse({ status: 403, description: 'Requiere una sesión de plataforma activa.' })
  @ApiResponse({ status: 409, description: 'La verificación en dos pasos ya está activa.' })
  async verifyPlatformSelfMfa(
    @CurrentUser() user: JwtPayload,
    @Body() dto: PlatformSelfMfaVerifyDto,
    @Request() req: ExpressRequest,
  ): Promise<void> {
    await this.authService.verifyPlatformSelfMfa(user, dto, {
      ipAddress: req.ip ?? req.socket?.remoteAddress ?? null,
      userAgent: req.headers['user-agent'] ?? null,
    });
  }

  @Post('mfa/setup')
  // La respuesta lleva la semilla TOTP: `otpauthUri` es
  // `otpauth://totp/<email>?secret=<BASE32>` y `qrCodeBase64` es esa misma
  // semilla en imagen. Auditarla permitiría a un ADMIN de tenant leer el
  // segundo factor de sus usuarios en `<schema>.audit_logs` y generar sus
  // códigos. El saneado ya cubre ambas claves, pero un endpoint que devuelve un
  // secreto no debe depender de una sola capa.
  @SkipAudit()
  @Throttle({ global: { ttl: 60000, limit: resolveRouteRateLimit(10) } })
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Genera secret TOTP y QR code para configurar MFA',
    description:
      'Una sesion completa debe enviar `currentPassword`. El token `mfa-setup` del ingreso llama sin body.',
  })
  @ApiBody({ type: MfaSetupDto, required: false })
  @ApiResponse({ status: 200, description: 'QR code y URI de autenticacion.' })
  @ApiResponse({
    status: 400,
    description: 'Body invalido, o falta `currentPassword` en una sesion completa.',
  })
  @ApiResponse({
    status: 401,
    description:
      'Contrasena incorrecta o token de acceso invalido (sin `code`), `AUTH_ACCOUNT_LOCKED` o `AUTH_SESSION_NOT_CURRENT`: la credencial cambio desde que se emitio el token.',
  })
  @ApiResponse({ status: 403, description: 'Solo usuarios de empresa.' })
  @ApiResponse({ status: 409, description: 'MFA ya activo.' })
  @ApiResponse({ status: 429, description: 'Demasiados intentos.' })
  async setupMfa(
    @CurrentUser() user: JwtPayload,
    @Body() dto?: MfaSetupDto,
  ): Promise<{ data: MfaSetupResponse }> {
    const result = await this.authService.setupMfa(user, dto?.currentPassword);
    return { data: result };
  }

  /**
   * POST /api/v1/auth/mfa/verify
   * Activa el MFA verificando el codigo TOTP del authenticator.
   *
   * RF-AUTH-03
   */
  @Post('mfa/verify')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Activa MFA verificando el primer codigo TOTP',
    description:
      'Al activar cierra todas las sesiones del usuario, incluida la actual, y borra sus cookies: hay que iniciar sesion de nuevo.',
  })
  @ApiResponse({ status: 200, description: 'MFA activado y sesiones cerradas.' })
  @ApiResponse({
    status: 401,
    description:
      'Token de acceso invalido (sin `code`), `AUTH_MFA_SETUP_NOT_PENDING`, `AUTH_MFA_CODE_INVALID` o `AUTH_SESSION_NOT_CURRENT`.',
  })
  @ApiResponse({ status: 403, description: 'Solo usuarios de empresa.' })
  @ApiResponse({
    status: 409,
    description:
      'MFA ya activo. Solo con configuracion pendiente y codigo valido; antes de eso responde 401.',
  })
  async verifyMfa(
    @CurrentUser() user: JwtPayload,
    @Body() dto: MfaVerifyDto,
    @Response({ passthrough: true }) res: ExpressResponse,
  ): Promise<{ data: { mfaEnabled: boolean } }> {
    const result = await this.authService.verifyMfaSetup(user, dto);
    // Esas sesiones acaban de revocarse.
    res.clearCookie(tenantAccessCookieName(), this.accessCookieOptions());
    res.clearCookie(tenantRefreshCookieName(), this.refreshCookieOptions());
    return { data: result };
  }

  /**
   * POST /api/v1/auth/mfa/disable
   * Desactiva el MFA. Requiere password actual + codigo TOTP.
   *
   * RF-AUTH-03
   */
  @Post('mfa/disable')
  @Throttle({ global: { ttl: 60000, limit: resolveRouteRateLimit(10) } })
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Desactiva MFA (requiere password + codigo TOTP actual)' })
  @ApiResponse({ status: 200, description: 'MFA desactivado.' })
  @ApiResponse({
    status: 401,
    description:
      'Contrasena incorrecta o token de acceso invalido (sin `code`), `AUTH_MFA_CODE_INVALID` o `AUTH_ACCOUNT_LOCKED`.',
  })
  @ApiResponse({ status: 403, description: 'Solo usuarios de empresa.' })
  @ApiResponse({
    status: 409,
    description: 'MFA no esta activo, o la verificacion es obligatoria.',
  })
  @ApiResponse({ status: 429, description: 'Demasiados intentos.' })
  async disableMfa(
    @CurrentUser() user: JwtPayload,
    @Body() dto: MfaDisableDto,
  ): Promise<{ data: { mfaEnabled: boolean } }> {
    const result = await this.authService.disableMfa(user, dto);
    return { data: result };
  }

  // ---------------------------------------------------------------------------
  // RECUPERACION Y CAMBIO DE CONTRASENA
  // ---------------------------------------------------------------------------

  /**
   * POST /api/v1/auth/forgot-password
   * Inicia flujo de recuperacion. Responde siempre 200 (OWASP).
   *
   * RF-AUTH-07
   */
  @Public()
  @Post('forgot-password')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Solicita link de recuperacion de contrasena (respuesta siempre 200)' })
  @ApiResponse({ status: 200, description: 'Solicitud procesada.' })
  async forgotPassword(@Body() dto: ForgotPasswordDto): Promise<{ data: { message: string } }> {
    await this.authService.forgotPassword(dto);
    return { data: { message: 'Si el email existe, recibiras instrucciones de recuperacion.' } };
  }

  /**
   * POST /api/v1/auth/reset-password
   * Restablece la contrasena con el token de reset.
   *
   * RF-AUTH-08
   */
  @Public()
  @Post('reset-password')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Restablece la contrasena usando el token de recuperacion' })
  @ApiResponse({ status: 200, description: 'Contrasena restablecida.' })
  @ApiResponse({ status: 401, description: 'Token invalido o expirado.' })
  async resetPassword(@Body() dto: ResetPasswordDto): Promise<{ data: { message: string } }> {
    await this.authService.resetPassword(dto);
    return { data: { message: 'Contrasena restablecida correctamente.' } };
  }

  /**
   * POST /api/v1/auth/change-password
   * Cambia la contrasena del usuario autenticado, sea de tenant o de plataforma.
   *
   * Es tambien la unica ruta que alcanza un token con scope='password-change':
   * la salida del primer ingreso con la credencial de arranque.
   *
   * RF-AUTH-09
   */
  @Post('change-password')
  @Throttle({ global: { ttl: 60000, limit: resolveRouteRateLimit(10) } })
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Cambia la contrasena del usuario autenticado' })
  @ApiResponse({ status: 200, description: 'Contrasena actualizada.' })
  @ApiResponse({ status: 401, description: 'Contraseña actual incorrecta o temporal vencida.' })
  @ApiResponse({ status: 409, description: 'La contrasena cambio en paralelo.' })
  @ApiResponse({ status: 429, description: 'Demasiadas solicitudes.' })
  async changePassword(
    @CurrentUser() user: JwtPayload,
    @Body() dto: ChangePasswordDto,
    @Response({ passthrough: true }) res: ExpressResponse,
  ): Promise<{ data: { message: string } }> {
    // Se pasa el payload completo, no solo el sub: el servicio necesita `type`
    // para no resolver a un usuario de plataforma via TenantContext, y `jti`
    // para revocar el token en curso al completar el cambio.
    await this.authService.changePassword(user, dto);
    // P-05: el `jti` en curso quedo en blacklist en el servicio; la cookie de
    // access se limpia para que el navegador no siga presentando un token
    // revocado. El cliente cierra sesion tras el cambio voluntario (C-3, FE).
    res.clearCookie(
      user.type === 'platform' ? platformAccessCookieName() : tenantAccessCookieName(),
      this.accessCookieOptions(),
    );
    return { data: { message: 'Contrasena actualizada correctamente.' } };
  }

  // ---------------------------------------------------------------------------
  // VERIFICACION DE EMAIL
  // ---------------------------------------------------------------------------

  /**
   * POST /api/v1/auth/email/verify
   * Verifica el email del usuario con el token recibido por correo.
   * Ruta publica — el usuario no esta autenticado en este paso.
   *
   * El tenant se resuelve automaticamente via TenantMiddleware (header X-Tenant-Slug).
   */
  @Public()
  @Post('email/verify')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Verifica el email del usuario con el token de verificacion' })
  @ApiResponse({ status: 200, description: 'Email verificado correctamente.' })
  @ApiResponse({ status: 401, description: 'Token invalido o expirado.' })
  async verifyEmail(@Body() dto: EmailVerifyDto): Promise<{ data: { message: string } }> {
    // TenantContext es resuelto por TenantMiddleware desde el header X-Tenant-Slug
    const { schemaName } = TenantContext.getOrThrow();
    await this.authService.verifyEmail(dto, schemaName);
    return { data: { message: 'Email verificado correctamente.' } };
  }

  /**
   * POST /api/v1/auth/email/resend-verification
   * Reenvía el correo de verificacion de email.
   * Ruta publica — responde siempre 200 sin revelar si el email existe (OWASP).
   *
   * El tenant se resuelve automaticamente via TenantMiddleware (header X-Tenant-Slug).
   */
  @Public()
  @Post('email/resend-verification')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Reenvía el correo de verificacion (respuesta siempre 200)' })
  @ApiResponse({ status: 200, description: 'Solicitud procesada.' })
  async resendVerification(
    @Body() dto: ResendVerificationDto,
  ): Promise<{ data: { message: string } }> {
    // TenantContext es resuelto por TenantMiddleware desde el header X-Tenant-Slug
    const { schemaName } = TenantContext.getOrThrow();
    await this.authService.resendVerificationEmail(dto, schemaName);
    return { data: { message: 'Si el email existe y no esta verificado, recibiras un correo.' } };
  }
}
