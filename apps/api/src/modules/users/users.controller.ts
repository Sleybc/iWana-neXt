import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Headers,
  Header,
  HttpCode,
  HttpStatus,
  Param,
  ParseIntPipe,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import type { Request } from 'express';
import { Throttle } from '@nestjs/throttler';
import {
  ApiBearerAuth,
  ApiExtraModels,
  ApiHeader,
  ApiOperation,
  ApiQuery,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import {
  ACCESS_CONTROL_ERROR_CODES,
  PlatformRole,
  AccessPermissionKey,
  UserRole,
  UserStatus,
  type ListResponse,
} from '@iwana/shared';
import { Permissions } from '../access-control/decorators/permissions.decorator';
import { PermissionsGuard } from '../access-control/guards/permissions.guard';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { Roles } from '../auth/decorators/roles.decorator';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { JwtPayload } from '../auth/interfaces/jwt-payload.interface';
import { SkipAudit } from '../audit/decorators/skip-audit.decorator';
import { USER_SORT_FIELDS, UsersService } from './users.service';
import { resolveRouteRateLimit } from '../../common/rate-limit-env';
import {
  AdminChangeUserLoginEmailDto,
  ChangeUserLoginEmailDto,
  CreateUserDto,
  ResetPasswordDto,
  ResetUserPasswordEnvelopeDto,
  UpdateProfileDto,
  UpdateUserDto,
  UserListResponseDto,
  UserResponseDto,
  USERS_EXPORT_MAX_ROWS,
  UsersExportEnvelopeDto,
  UsersExportResult,
  UsersListEnvelopeDto,
} from './dto/user.dto';
import {
  ListMetaDto,
  PickerSearchResponseDto,
  UsersPickerSearchQueryDto,
} from '../../common/pagination';
import { AudienceGuard } from '../auth/guards/audience.guard';
import { TenantAudience } from '../auth/decorators/audience.decorator';

/**
 * Controlador de gestion de usuarios por tenant.
 *
 * Todos los endpoints requieren JWT valido (JwtAuthGuard) y el usuario debe
 * pertenecer al tenant resuelto por TenantMiddleware.
 *
 * Accesos:
 * - CRUD completo: TENANT_ADMIN (role del tenant) + permisos de acceso
 * - GET /me y PATCH /me: cualquier usuario autenticado (perfil propio)
 * - Autorizacion de negocio vive en UsersService (H-08)
 *
 * HLD-MOD01-ARQUITECTURA-v1.0 — Endpoints 11-15
 */
@ApiTags('users')
@ApiBearerAuth('access-token')
@ApiExtraModels(UserListResponseDto, UsersListEnvelopeDto, UsersExportEnvelopeDto, ListMetaDto)
@UseGuards(JwtAuthGuard, AudienceGuard, RolesGuard, PermissionsGuard)
@Controller('users')
@TenantAudience(PlatformRole.SYSTEM_ADMIN)
export class UsersController {
  constructor(private readonly usersService: UsersService) {}

  /**
   * Lista usuarios del tenant con paginacion cursor-based.
   * Solo accesible para administradores del tenant con USERS_READ.
   *
   * Contrato HTTP (H-11): el servicio ya devuelve `{ data, meta }`. El controlador
   * aplica el envelope estándar `{ data: T }` → cuerpo `{ data: { data, meta } }`.
   * Los clientes (portal/web) desenvuelven una sola vez y consumen `{ data, meta }`.
   * No aplanar: es el estándar de facto del módulo users + ApiEnvelope del FE.
   */
  @Get()
  @Roles(UserRole.ADMIN, PlatformRole.SYSTEM_ADMIN)
  @Permissions(AccessPermissionKey.USERS_READ)
  @ApiOperation({ summary: 'Listar usuarios del tenant por página o cursor' })
  @ApiQuery({
    name: 'cursor',
    required: false,
    description: 'Cursor de paginación (UUID del último usuario). Excluyente con page.',
  })
  @ApiQuery({
    name: 'page',
    required: false,
    schema: { type: 'integer', minimum: 1 },
    description: 'Página numerada, desde 1. Excluyente con cursor.',
  })
  @ApiQuery({
    name: 'limit',
    required: false,
    description: 'Cantidad maxima de elementos (entero 1-100; default 50)',
    type: Number,
  })
  @ApiQuery({ name: 'sortBy', required: false, enum: USER_SORT_FIELDS })
  @ApiQuery({ name: 'sortDir', required: false, enum: ['asc', 'desc'] })
  @ApiQuery({
    name: 'status',
    required: false,
    enum: UserStatus,
    description: 'Filtrar por estado',
  })
  @ApiQuery({ name: 'role', required: false, enum: UserRole, description: 'Filtrar por rol' })
  @ApiQuery({
    name: 'search',
    required: false,
    type: String,
    description:
      'Búsqueda en PostgreSQL (pg_trgm + ILIKE) sobre email, first_name, last_name y job_title. ' +
      'total/nextCursor se calculan sobre el conjunto ya filtrado; el cursor aplica después del filtro (ADR-062).',
  })
  @ApiResponse({
    status: 200,
    description: 'Listado paginado de usuarios.',
    type: UsersListEnvelopeDto,
  })
  @ApiResponse({ status: 400, description: 'Parámetros de paginación inválidos o incompatibles.' })
  @ApiResponse({ status: 401, description: 'Token invalido o expirado.' })
  @ApiResponse({ status: 403, description: 'Sin permisos de administrador o USERS_READ.' })
  async findAll(
    @Query('cursor', new ParseUUIDPipe({ optional: true })) cursor?: string,
    @Query('limit', new ParseIntPipe({ optional: true })) limit?: number,
    @Query('status') status?: UserStatus,
    @Query('role') role?: UserRole,
    @Query('search') search?: string,
    @Query('page', new ParseIntPipe({ optional: true })) page?: number,
    @Query('sortBy') sortBy?: string,
    @Query('sortDir') sortDir?: string,
  ): Promise<{ data: ListResponse<UserResponseDto> }> {
    if (page !== undefined && (!Number.isSafeInteger(page) || page < 1 || cursor)) {
      throw new BadRequestException('Indica una página válida o un cursor.');
    }
    if (sortBy !== undefined || sortDir !== undefined) {
      if (
        page === undefined ||
        !sortBy ||
        !USER_SORT_FIELDS.includes(sortBy) ||
        (sortDir !== 'asc' && sortDir !== 'desc')
      ) {
        throw new BadRequestException('Indica una columna y una dirección válidas para ordenar.');
      }
    }
    const params: {
      cursor?: string;
      page?: number;
      limit?: number;
      status?: UserStatus;
      role?: UserRole;
      search?: string;
      sort?: { by: string; dir: 'asc' | 'desc' };
    } = {};
    if (cursor) params.cursor = cursor;
    if (page !== undefined) params.page = page;
    if (limit !== undefined) params.limit = limit;
    if (status) params.status = status;
    if (role) params.role = role;
    if (search) params.search = search;
    if (sortBy && (sortDir === 'asc' || sortDir === 'desc'))
      params.sort = { by: sortBy, dir: sortDir };
    const result = await this.usersService.findAll(params);
    return { data: result };
  }

  /**
   * Lookup typeahead E-4 (pickers). No pagina; máx. 20 resultados.
   * Contrato: `{ data: { id, label, sublabel }[], total }`.
   * Roles: mismos que listado (ADMIN + USERS_READ).
   */
  @Get('search')
  @Roles(UserRole.ADMIN, PlatformRole.SYSTEM_ADMIN)
  @Permissions(AccessPermissionKey.USERS_READ)
  @ApiOperation({
    summary: 'Buscar usuarios para picker (typeahead)',
    description:
      'Lookup E-4: `q` sobre email/nombre/cargo (pg_trgm + ILIKE). ' +
      '`limit` default/máx 20. `total` = coincidencias filtradas (alimenta aviso truncado S6). ' +
      'Label = nombre o email; sublabel = email si hay nombre. Sin documento/teléfono.',
  })
  @ApiResponse({ status: 200, description: 'Resultados typeahead.', type: PickerSearchResponseDto })
  @ApiResponse({ status: 401, description: 'Token inválido o expirado.' })
  @ApiResponse({ status: 403, description: 'Sin permisos USERS_READ.' })
  async searchForPicker(
    @Query() query: UsersPickerSearchQueryDto,
  ): Promise<PickerSearchResponseDto> {
    return this.usersService.searchForPicker({
      ...(query.q !== undefined ? { q: query.q } : {}),
      ...(query.status !== undefined ? { status: query.status } : {}),
      ...(query.limit !== undefined ? { limit: query.limit } : {}),
    });
  }

  /**
   * Exporta el directorio de usuarios con todos sus datos y roles de empresa.
   * Mismos filtros que el listado, sin paginar; tope `USERS_EXPORT_MAX_ROWS`.
   * El portal arma el archivo con sus etiquetas. Deja auditoría LIST_ACCESS.
   * Declarada antes de `:id` para que «export» no se lea como identificador.
   */
  @Get('export')
  @Header('Cache-Control', 'no-store')
  @Header('Pragma', 'no-cache')
  @Roles(UserRole.ADMIN, PlatformRole.SYSTEM_ADMIN)
  @Permissions(AccessPermissionKey.USERS_READ)
  @Throttle({ global: { ttl: 60000, limit: resolveRouteRateLimit(10) } })
  @ApiOperation({
    summary: 'Exportar usuarios del tenant con todos sus datos',
    description:
      'Mismos filtros que el listado (status, role, search), sin paginar. ' +
      `Máximo ${USERS_EXPORT_MAX_ROWS} usuarios; meta.truncated indica si faltan. ` +
      'Incluye los roles de empresa asignados. Registra una auditoría LIST_ACCESS.',
  })
  @ApiQuery({ name: 'status', required: false, enum: UserStatus })
  @ApiQuery({ name: 'role', required: false, enum: UserRole })
  @ApiQuery({ name: 'search', required: false, type: String })
  @ApiResponse({ status: 200, description: 'Usuarios exportados.', type: UsersExportEnvelopeDto })
  @ApiResponse({ status: 401, description: 'Token invalido o expirado.' })
  @ApiResponse({ status: 403, description: 'Sin permisos de administrador o USERS_READ.' })
  async exportUsers(
    @CurrentUser() actor: JwtPayload,
    @Query('status') status?: UserStatus,
    @Query('role') role?: UserRole,
    @Query('search') search?: string,
  ): Promise<{ data: UsersExportResult }> {
    if (status !== undefined && !Object.values(UserStatus).includes(status)) {
      throw new BadRequestException('Indica un estado válido.');
    }
    if (role !== undefined && !Object.values(UserRole).includes(role)) {
      throw new BadRequestException('Indica un rol válido.');
    }
    const result = await this.usersService.exportUsers(
      {
        ...(status ? { status } : {}),
        ...(role ? { role } : {}),
        ...(search ? { search } : {}),
      },
      actor?.sub ?? null,
    );
    return { data: result };
  }

  /**
   * Crea un nuevo usuario en el tenant.
   * El header Idempotency-Key es obligatorio y se usa para deduplicar reintentos.
   * Si no se provee password, se genera uno temporal y se retorna en la respuesta.
   */
  @Post()
  @Roles(UserRole.ADMIN, PlatformRole.SYSTEM_ADMIN)
  @Permissions(AccessPermissionKey.USERS_MANAGE)
  @HttpCode(HttpStatus.CREATED)
  // Audit manual en UsersService — evita PII/temporaryPassword duplicados (SWEEP-01).
  @SkipAudit()
  @ApiOperation({ summary: 'Crear usuario en el tenant' })
  @ApiHeader({
    name: 'Idempotency-Key',
    description: 'Clave de idempotencia obligatoria (max 128 chars)',
    required: true,
  })
  @ApiResponse({ status: 201, description: 'Usuario creado exitosamente.' })
  @ApiResponse({ status: 400, description: 'Datos invalidos o Idempotency-Key faltante.' })
  @ApiResponse({ status: 401, description: 'Token invalido o expirado.' })
  @ApiResponse({
    status: 403,
    description: `Sin permisos de administrador. \`${ACCESS_CONTROL_ERROR_CODES.USER_ROLE_ADMIN_WRITE_FORBIDDEN}\`: solo un ADMIN activo crea un usuario con la categoría ADMIN (ADR-120 RF-ACC-25).`,
  })
  @ApiResponse({
    status: 409,
    description: 'Email duplicado o Idempotency-Key reutilizada con otro payload.',
  })
  async create(
    @Body() createUserDto: CreateUserDto,
    @CurrentUser() actor: JwtPayload,
    @Req() req: Request,
    @Headers('idempotency-key') idempotencyKey?: string,
  ): Promise<{ data: UserResponseDto & { temporaryPassword?: string } }> {
    if (!idempotencyKey?.trim()) {
      throw new BadRequestException('El header Idempotency-Key es obligatorio.');
    }
    if (idempotencyKey.trim().length > 128) {
      throw new BadRequestException('El header Idempotency-Key no puede exceder 128 caracteres.');
    }

    const ipAddress = req.ip ?? req.socket?.remoteAddress;
    const user = await this.usersService.create(
      createUserDto,
      actor.sub,
      ipAddress || 'unknown',
      idempotencyKey.trim(),
      { actorType: actor.type },
    );
    return { data: user };
  }

  @TenantAudience(PlatformRole.SYSTEM_ADMIN, PlatformRole.IWANA_SUPPORT)
  @Get('me')
  @UseGuards(JwtAuthGuard)
  @ApiOperation({ summary: 'Obtener perfil propio' })
  @ApiResponse({
    status: 200,
    description: 'Perfil propio del usuario autenticado.',
    type: UserResponseDto,
  })
  async getMe(@CurrentUser() actor: JwtPayload): Promise<{ data: UserResponseDto }> {
    return { data: await this.usersService.findMe(actor.sub) };
  }

  @TenantAudience(PlatformRole.SYSTEM_ADMIN, PlatformRole.IWANA_SUPPORT)
  @Patch('me')
  @UseGuards(JwtAuthGuard)
  @SkipAudit()
  @ApiOperation({ summary: 'Actualizar perfil propio' })
  @ApiHeader({
    name: 'Idempotency-Key',
    description: 'Clave de idempotencia obligatoria',
    required: true,
  })
  @ApiResponse({ status: 200, description: 'Perfil propio actualizado.', type: UserResponseDto })
  async updateMe(
    @CurrentUser() actor: JwtPayload,
    @Body() dto: UpdateProfileDto,
    @Req() req: Request,
    @Headers('idempotency-key') idempotencyKey?: string,
  ): Promise<{ data: UserResponseDto }> {
    if (!idempotencyKey?.trim()) {
      throw new BadRequestException('El header Idempotency-Key es obligatorio.');
    }

    const ipAddress = req.ip ?? req.socket?.remoteAddress;
    return { data: await this.usersService.updateMe(actor.sub, dto, ipAddress || 'unknown') };
  }

  /**
   * Obtiene un usuario por UUID.
   * Requiere rol ADMIN/SYSTEM_ADMIN y permiso USERS_READ.
   * La autorizacion de negocio adicional vive en el servicio (H-08).
   */
  @Get(':id')
  @Roles(UserRole.ADMIN, PlatformRole.SYSTEM_ADMIN)
  @Permissions(AccessPermissionKey.USERS_READ)
  @ApiOperation({ summary: 'Obtener usuario del tenant por UUID' })
  @ApiResponse({ status: 200, description: 'Usuario encontrado.', type: UserResponseDto })
  @ApiResponse({ status: 401, description: 'Token invalido o expirado.' })
  @ApiResponse({ status: 403, description: 'Sin permisos para ver este usuario.' })
  @ApiResponse({ status: 404, description: 'Usuario no encontrado.' })
  async findOne(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user: JwtPayload,
  ): Promise<{ data: UserResponseDto }> {
    const result = await this.usersService.findOne(id, user.sub, user.role);
    return { data: result };
  }

  /**
   * Actualiza status y/o rol del usuario.
   * El header Idempotency-Key es obligatorio y se usa para deduplicar reintentos.
   */
  @Patch(':id')
  @Roles(UserRole.ADMIN, PlatformRole.SYSTEM_ADMIN)
  @Permissions(AccessPermissionKey.USERS_MANAGE)
  @SkipAudit()
  @ApiOperation({ summary: 'Actualizar estado o rol de un usuario' })
  @ApiHeader({
    name: 'Idempotency-Key',
    description: 'Clave de idempotencia obligatoria',
    required: true,
  })
  @ApiResponse({ status: 200, description: 'Usuario actualizado.', type: UserResponseDto })
  @ApiResponse({ status: 400, description: 'Datos invalidos o Idempotency-Key faltante.' })
  @ApiResponse({ status: 401, description: 'Token invalido o expirado.' })
  @ApiResponse({
    status: 403,
    description: `Sin permisos para modificar este usuario. \`${ACCESS_CONTROL_ERROR_CODES.USER_ROLE_ADMIN_WRITE_FORBIDDEN}\`: nadie cambia su propia categoría y solo un ADMIN activo asigna la categoría ADMIN (ADR-120 RF-ACC-25). \`LAST_ADMIN_ACCESS_LOCKOUT\`: no se quita ni desactiva al último ADMIN activo.`,
  })
  @ApiResponse({ status: 404, description: 'Usuario no encontrado.' })
  @ApiResponse({
    status: 409,
    description: 'Idempotency-Key reutilizada con otro payload.',
  })
  async update(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() updateUserDto: UpdateUserDto,
    @Headers('idempotency-key') idempotencyKey: string | undefined,
    @CurrentUser() actor: JwtPayload,
  ): Promise<{ data: UserResponseDto }> {
    if (!idempotencyKey?.trim()) {
      throw new BadRequestException('El header Idempotency-Key es obligatorio.');
    }
    if (idempotencyKey.trim().length > 128) {
      throw new BadRequestException('El header Idempotency-Key no puede exceder 128 caracteres.');
    }

    const result = await this.usersService.update(
      id,
      updateUserDto,
      actor.sub,
      actor.role,
      idempotencyKey.trim(),
      actor.type,
    );
    return { data: result };
  }

  /**
   * Cambia el email de acceso de un usuario por acción administrativa.
   * Requiere Idempotency-Key para soportar reintentos seguros en la UI.
   */
  @Patch(':id/login-email/admin')
  @Roles(UserRole.ADMIN, PlatformRole.SYSTEM_ADMIN)
  @Permissions(AccessPermissionKey.USERS_MANAGE)
  @SkipAudit()
  @ApiOperation({ summary: 'Cambiar el email de acceso de un usuario (admin)' })
  @ApiHeader({
    name: 'Idempotency-Key',
    description: 'Clave de idempotencia obligatoria',
    required: true,
  })
  @ApiResponse({
    status: 200,
    description: 'Email de acceso actualizado (admin).',
    type: UserResponseDto,
  })
  @ApiResponse({ status: 400, description: 'Datos invalidos o Idempotency-Key faltante.' })
  @ApiResponse({ status: 403, description: 'Sin permisos para modificar este usuario.' })
  @ApiResponse({
    status: 409,
    description: 'El nuevo email ya está en uso o Idempotency-Key reutilizada con otro payload.',
  })
  async changeLoginEmailAsAdmin(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: AdminChangeUserLoginEmailDto,
    @CurrentUser() actor: JwtPayload,
    @Headers('idempotency-key') idempotencyKey?: string,
  ): Promise<{ data: UserResponseDto }> {
    if (!idempotencyKey?.trim()) {
      throw new BadRequestException('El header Idempotency-Key es obligatorio.');
    }
    if (idempotencyKey.trim().length > 128) {
      throw new BadRequestException('El header Idempotency-Key no puede exceder 128 caracteres.');
    }

    const result = await this.usersService.changeLoginEmailAsAdmin(
      id,
      dto,
      actor.sub,
      actor.role,
      idempotencyKey.trim(),
      actor.type,
    );

    return { data: result };
  }

  /**
   * Cambia el email de acceso del propio usuario autenticado.
   * Requiere contraseña actual para evitar cambios no autorizados sobre una sesión abierta.
   * La regla de ownership vive en el servicio (H-08) → 403 si el actor no es el dueño.
   */
  @TenantAudience(PlatformRole.SYSTEM_ADMIN, PlatformRole.IWANA_SUPPORT)
  @Patch(':id/login-email')
  @Throttle({ global: { ttl: 60000, limit: resolveRouteRateLimit(10) } })
  @SkipAudit()
  @ApiOperation({ summary: 'Cambiar el email de acceso del propio usuario' })
  @ApiResponse({
    status: 200,
    description: 'Email de acceso actualizado (propio).',
    type: UserResponseDto,
  })
  @ApiResponse({ status: 400, description: 'Contraseña actual invalida u otros datos invalidos.' })
  @ApiResponse({ status: 403, description: 'Solo puedes cambiar tu propio email de acceso.' })
  @ApiResponse({ status: 409, description: 'El nuevo email ya está en uso.' })
  @ApiResponse({ status: 429, description: 'Demasiadas solicitudes.' })
  async changeLoginEmail(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ChangeUserLoginEmailDto,
    @CurrentUser() actor: JwtPayload,
  ): Promise<{ data: UserResponseDto }> {
    const result = await this.usersService.changeLoginEmail(id, dto, actor.sub);
    return { data: result };
  }

  @Patch(':id/password')
  @Roles(UserRole.ADMIN, PlatformRole.SYSTEM_ADMIN)
  @Permissions(AccessPermissionKey.USERS_MANAGE)
  @SkipAudit()
  @Header('Cache-Control', 'private, no-store')
  @ApiOperation({ summary: 'Reiniciar password de usuario' })
  @ApiHeader({
    name: 'Idempotency-Key',
    description: 'Clave de idempotencia obligatoria',
    required: true,
  })
  @ApiResponse({
    status: 200,
    description: 'Contraseña reiniciada.',
    type: ResetUserPasswordEnvelopeDto,
  })
  @ApiResponse({ status: 400, description: 'Idempotency-Key faltante.' })
  @ApiResponse({ status: 403, description: 'No puedes reiniciar a un SYSTEM_ADMIN.' })
  @ApiResponse({
    status: 409,
    description: 'Idempotency-Key ya usada (la contraseña temporal solo se muestra una vez).',
  })
  async resetPassword(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() actor: JwtPayload,
    @Body() dto: ResetPasswordDto,
    @Req() req: Request,
    @Headers('idempotency-key') idempotencyKey?: string,
  ): Promise<ResetUserPasswordEnvelopeDto> {
    if (!idempotencyKey?.trim()) {
      throw new BadRequestException('El header Idempotency-Key es obligatorio.');
    }
    if (idempotencyKey.trim().length > 128) {
      throw new BadRequestException('El header Idempotency-Key no puede exceder 128 caracteres.');
    }

    const ipAddress = req.ip ?? req.socket?.remoteAddress;
    return {
      data: await this.usersService.resetPassword(
        id,
        actor.sub,
        actor.role,
        ipAddress || 'unknown',
        dto?.password,
        idempotencyKey.trim(),
        actor.type,
      ),
    };
  }

  /**
   * Elimina (soft delete) un usuario del tenant.
   * Solo TENANT_ADMIN puede eliminar. No puede eliminar a otro TENANT_ADMIN (RF-RBAC-04).
   * No puede eliminarse a si mismo.
   *
   * RF-RBAC-04 (formulacion unica):
   * 1. No self-delete → BadRequest.
   * 2. Si target tiene rol de plataforma persistido y el actor no → Forbidden.
   * 3. Si target.role === ADMIN y actorRole !== SYSTEM_ADMIN → Forbidden.
   * 4. SYSTEM_ADMIN (actor) sí puede eliminar ADMIN.
   * 5. ADR-063: si target es el administrador principal designado → Conflict,
   *    sea quien sea el actor. Hay que transferir la designación primero.
   */
  @Delete(':id')
  @Roles(UserRole.ADMIN, PlatformRole.SYSTEM_ADMIN)
  @Permissions(AccessPermissionKey.USERS_MANAGE)
  @HttpCode(HttpStatus.NO_CONTENT)
  @SkipAudit()
  @ApiOperation({ summary: 'Eliminar (soft delete) un usuario del tenant' })
  @ApiResponse({ status: 204, description: 'Usuario eliminado exitosamente.' })
  @ApiResponse({ status: 400, description: 'No puedes eliminar tu propio usuario.' })
  @ApiResponse({ status: 401, description: 'Token invalido o expirado.' })
  @ApiResponse({
    status: 403,
    description: 'No se puede eliminar a otro administrador de la empresa.',
  })
  @ApiResponse({ status: 404, description: 'Usuario no encontrado.' })
  @ApiResponse({
    status: 409,
    description: 'El usuario es el administrador principal; transfiera la designación primero.',
  })
  async remove(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() actor: JwtPayload,
  ): Promise<void> {
    await this.usersService.remove(id, actor.sub, actor.role);
  }

  /**
   * Designa al administrador principal de la empresa (ADR-063).
   *
   * Única vía por la que cambia el principal: operación explícita y auditada,
   * nunca efecto colateral de un borrado.
   */
  @Put(':id/principal-admin')
  @Roles(UserRole.ADMIN, PlatformRole.SYSTEM_ADMIN)
  @Permissions(AccessPermissionKey.USERS_MANAGE)
  @ApiOperation({ summary: 'Designar administrador principal de la empresa' })
  @ApiResponse({
    status: 200,
    description: 'Administrador principal designado.',
    type: UserResponseDto,
  })
  @ApiResponse({
    status: 400,
    description: 'El usuario no está activo o no tiene rol de administrador.',
  })
  @ApiResponse({ status: 401, description: 'Token invalido o expirado.' })
  @ApiResponse({ status: 403, description: 'Sin permisos para designar.' })
  @ApiResponse({ status: 404, description: 'Usuario no encontrado.' })
  async setPrincipalAdmin(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() actor: JwtPayload,
  ): Promise<{ data: UserResponseDto }> {
    return { data: await this.usersService.transferPrincipalAdmin(id, actor.sub) };
  }
}
