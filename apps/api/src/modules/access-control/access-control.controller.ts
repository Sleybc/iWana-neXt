import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
  Request,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiBody, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import {
  ACCESS_CONTROL_ERROR_CODES,
  ACCESS_PROFILE_SECTION_FIELDS,
  AccessPermissionKey,
  createAccessProfileRequestSchema,
  type CreateAccessProfileRequest,
  updateAccessProfileRequestSchema,
  type UpdateAccessProfileRequest,
  UserRole,
} from '@iwana/shared';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import { Roles } from '../auth/decorators/roles.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { JwtPayload } from '../auth/interfaces/jwt-payload.interface';
import { requireSectionPrecondition } from '../../common/section-precondition';
import { AccessControlService } from './access-control.service';
import { documentRoutePermissions } from './decorators/document-route-permissions';
import { Permissions } from './decorators/permissions.decorator';
import {
  AccessPermissionsCatalogResponseDto,
  AccessProfileResponseDto,
  CreateAccessProfileDto,
  replaceProfilePermissionsSchema,
  replaceUserProfilesSchema,
  ReplaceProfilePermissionsDto,
  ReplaceUserProfilesDto,
  UpdateAccessProfileDto,
} from './dto/access-control.dto';
import { PermissionsGuard } from './guards/permissions.guard';
import { AudienceGuard } from '../auth/guards/audience.guard';
import { TenantAudience } from '../auth/decorators/audience.decorator';

type AuthenticatedRequest = {
  user: JwtPayload;
  effectivePermissions?: readonly AccessPermissionKey[];
  ip: string;
  headers: Record<string, string | string[] | undefined>;
};

function getHeader(
  headers: Record<string, string | string[] | undefined>,
  key: string,
): string | undefined {
  const value = headers[key];
  return Array.isArray(value) ? value[0] : value;
}

function buildAuditContext(req: AuthenticatedRequest) {
  return {
    userId: req.user.sub,
    actorType: req.user.type,
    ipAddress: req.ip,
    userAgent: getHeader(req.headers, 'user-agent') ?? null,
    requestId: getHeader(req.headers, 'x-request-id') ?? null,
  };
}

@ApiTags('access-control')
@ApiBearerAuth('access-token')
@UseGuards(JwtAuthGuard, AudienceGuard, RolesGuard, PermissionsGuard)
@Controller('access-control')
@TenantAudience()
export class AccessControlController {
  constructor(private readonly accessControlService: AccessControlService) {}

  @Get('permissions')
  @Permissions(AccessPermissionKey.ACCESS_PERMISSIONS_READ)
  @ApiOperation({ summary: 'Obtener el catálogo tenant-aware de permisos MOD00_ACCESS_V2' })
  @ApiResponse({
    status: 200,
    description:
      'Catálogo de permisos (envuelto en `data`). Cada permiso declara su disponibilidad (ASSIGNABLE, RESERVED o ADMIN_ONLY), si expone datos personales (`personalData`) y su finalidad (`purpose`).',
    type: AccessPermissionsCatalogResponseDto,
  })
  async listPermissions() {
    const data = await this.accessControlService.listPermissions();
    return { data };
  }

  @Get('profiles')
  @Permissions(AccessPermissionKey.ACCESS_PROFILES_READ)
  @ApiOperation({ summary: 'Listar perfiles de acceso configurables del tenant' })
  @ApiResponse({
    status: 200,
    description: 'Listado de perfiles configurables (envuelto en `data`).',
    type: AccessProfileResponseDto,
    isArray: true,
  })
  async listProfiles(@Request() req: AuthenticatedRequest) {
    const data = await this.accessControlService.listProfiles(buildAuditContext(req));
    return { data };
  }

  @Post('profiles')
  @Roles(UserRole.ADMIN)
  @Permissions(AccessPermissionKey.ACCESS_PROFILES_MANAGE)
  @ApiOperation({ summary: 'Crear un rol de empresa; la categoría es opcional e informativa' })
  @ApiBody({ type: CreateAccessProfileDto })
  @ApiResponse({
    status: 201,
    description: 'Perfil creado correctamente (envuelto en `data`).',
    type: AccessProfileResponseDto,
  })
  @ApiResponse({
    status: 400,
    description: `Datos inválidos. \`${ACCESS_CONTROL_ERROR_CODES.PERMISSION_ADMIN_ONLY}\`: el rol de empresa incluye una clave de gobierno. \`${ACCESS_CONTROL_ERROR_CODES.PROFILE_PURPOSE_REQUIRED}\`: incluye un permiso con datos personales y no declara finalidad. \`${ACCESS_CONTROL_ERROR_CODES.PERMISSION_COMPANY_WIDE_ONLY}\`: un rol con sede incluye \`wfm.dispatch.read\` o \`wfm.dispatch.manage\`, que solo se asignan a nivel de empresa.`,
  })
  async createProfile(
    @Body(new ZodValidationPipe(createAccessProfileRequestSchema)) dto: CreateAccessProfileRequest,
    @Request() req: AuthenticatedRequest,
  ) {
    const data = await this.accessControlService.createProfile(dto, buildAuditContext(req));

    return { data };
  }

  @Patch('profiles/:id')
  @Roles(UserRole.ADMIN)
  @Permissions(AccessPermissionKey.ACCESS_PROFILES_MANAGE)
  @ApiOperation({ summary: 'Editar datos básicos de un perfil de acceso' })
  @ApiBody({ type: UpdateAccessProfileDto })
  @ApiResponse({
    status: 200,
    description: 'Perfil actualizado correctamente (envuelto en `data`).',
    type: AccessProfileResponseDto,
  })
  @ApiResponse({
    status: 400,
    description: `Datos inválidos. \`${ACCESS_CONTROL_ERROR_CODES.PERMISSION_ADMIN_ONLY}\`: el rol de empresa incluye una clave de gobierno. \`${ACCESS_CONTROL_ERROR_CODES.PROFILE_PURPOSE_REQUIRED}\`: incluye un permiso con datos personales y no declara finalidad. \`${ACCESS_CONTROL_ERROR_CODES.PERMISSION_COMPANY_WIDE_ONLY}\`: un rol con sede incluye \`wfm.dispatch.read\` o \`wfm.dispatch.manage\`, que solo se asignan a nivel de empresa. No se envía ningún campo del perfil, o falta en \`expected\` el valor cargado de alguno.`,
  })
  @ApiResponse({
    status: 409,
    description: '`SECTION_CHANGED`: otra persona cambió este perfil después de cargarlo.',
  })
  async updateProfile(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(updateAccessProfileRequestSchema)) dto: UpdateAccessProfileRequest,
    @Request() req: AuthenticatedRequest,
  ) {
    requireSectionPrecondition(ACCESS_PROFILE_SECTION_FIELDS, dto);
    const data = await this.accessControlService.updateProfile(id, dto, buildAuditContext(req));

    return { data };
  }

  @Delete('profiles/:id')
  @Roles(UserRole.ADMIN)
  @Permissions(AccessPermissionKey.ACCESS_PROFILES_MANAGE)
  @ApiOperation({ summary: 'Eliminar lógicamente un perfil de acceso no sistema' })
  @ApiResponse({ status: 200, description: 'Perfil eliminado correctamente.' })
  async removeProfile(
    @Param('id', ParseUUIDPipe) id: string,
    @Request() req: AuthenticatedRequest,
  ) {
    await this.accessControlService.removeProfile(id, buildAuditContext(req));

    return { message: 'Perfil eliminado' };
  }

  @Put('profiles/:id/permissions')
  @Roles(UserRole.ADMIN)
  @Permissions(AccessPermissionKey.ACCESS_PROFILES_MANAGE)
  @ApiOperation({ summary: 'Reemplazar permisos activos de un perfil' })
  @ApiBody({
    schema: {
      type: 'object',
      required: ['permissionKeys', 'expectedPermissionKeys'],
      properties: {
        permissionKeys: {
          type: 'array',
          items: { type: 'string', enum: Object.values(AccessPermissionKey) },
        },
        expectedPermissionKeys: {
          type: 'array',
          items: { type: 'string' },
          description:
            'Claves del perfil tal como se cargaron, en cualquier orden (edición simultánea).',
        },
      },
    },
  })
  @ApiResponse({
    status: 409,
    description: '`SECTION_CHANGED`: otra persona cambió los permisos después de cargarlos.',
  })
  @ApiResponse({
    status: 200,
    description: 'Permisos del perfil actualizados (envuelto en `data`).',
    type: AccessProfileResponseDto,
  })
  @ApiResponse({
    status: 400,
    description: `Datos inválidos. \`${ACCESS_CONTROL_ERROR_CODES.PERMISSION_ADMIN_ONLY}\`: el rol de empresa incluye una clave de gobierno. \`${ACCESS_CONTROL_ERROR_CODES.PROFILE_PURPOSE_REQUIRED}\`: incluye un permiso con datos personales y no declara finalidad. \`${ACCESS_CONTROL_ERROR_CODES.PERMISSION_COMPANY_WIDE_ONLY}\`: un rol con sede incluye \`wfm.dispatch.read\` o \`wfm.dispatch.manage\`, que solo se asignan a nivel de empresa. Falta \`expectedPermissionKeys\`.`,
  })
  async replaceProfilePermissions(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(replaceProfilePermissionsSchema)) dto: ReplaceProfilePermissionsDto,
    @Request() req: AuthenticatedRequest,
  ) {
    const data = await this.accessControlService.replaceProfilePermissions(
      id,
      dto,
      buildAuditContext(req),
    );

    return { data };
  }

  @Put('users/:userId/profiles')
  @Roles(UserRole.ADMIN)
  @Permissions(AccessPermissionKey.ACCESS_ASSIGNMENTS_MANAGE)
  @ApiOperation({ summary: 'Reemplazar perfiles activos de un usuario del tenant' })
  @ApiResponse({ status: 200, description: 'Perfiles de usuario actualizados.' })
  async replaceUserProfiles(
    @Param('userId', ParseUUIDPipe) userId: string,
    @Body(new ZodValidationPipe(replaceUserProfilesSchema)) dto: ReplaceUserProfilesDto,
    @Request() req: AuthenticatedRequest,
  ) {
    const data = await this.accessControlService.replaceUserProfiles(
      userId,
      dto,
      buildAuditContext(req),
    );

    return { data };
  }

  @Get('me/effective-permissions')
  @Roles(
    UserRole.ADMIN,
    UserRole.NOC,
    UserRole.SUPPORT,
    UserRole.SALES,
    UserRole.TECHNICIAN,
    UserRole.ACCOUNTANT,
    UserRole.HR,
    UserRole.AUDITOR,
    UserRole.CONTRACTOR,
    UserRole.WAREHOUSE,
  )
  @ApiOperation({ summary: 'Consultar permisos efectivos del usuario autenticado' })
  @ApiResponse({
    status: 200,
    description: 'Resumen self-service de permisos efectivos del usuario autenticado.',
  })
  async getMyEffectivePermissions(@Request() req: AuthenticatedRequest) {
    const data = await this.accessControlService.getEffectivePermissionsSummary(req.user.sub);

    return { data };
  }

  @Get('users/:userId/effective-permissions')
  @Permissions(AccessPermissionKey.ACCESS_PROFILES_READ)
  @ApiOperation({ summary: 'Consultar permisos efectivos de un usuario del tenant' })
  @ApiResponse({
    status: 200,
    description:
      'Resumen de permisos efectivos. `role` y `profileSources` son campos de seguridad (ADR-120 D-3): ' +
      'solo se emiten con `users.security.read` o desde plataforma; sin esa clave se omiten.',
  })
  async getEffectivePermissions(
    @Param('userId', ParseUUIDPipe) userId: string,
    @Request() req: AuthenticatedRequest,
  ) {
    const { role, profileSources, ...summary } =
      await this.accessControlService.getEffectivePermissionsSummary(userId);
    // SEC7-01: la plataforma no trae permisos efectivos en el token y conserva la lectura completa.
    const mayReadSecurity =
      req.user.type === 'platform' ||
      (req.effectivePermissions ?? []).includes(AccessPermissionKey.USERS_SECURITY_READ);

    return { data: mayReadSecurity ? { ...summary, role, profileSources } : summary };
  }
}

documentRoutePermissions(AccessControlController);
