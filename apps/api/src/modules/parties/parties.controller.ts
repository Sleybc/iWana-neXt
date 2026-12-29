import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiExtraModels,
  ApiOperation,
  ApiResponse,
  ApiTags,
  getSchemaPath,
} from '@nestjs/swagger';
import type { Request } from 'express';
import { AuditOmitResponseFields } from '../audit/decorators/audit-omit-response-fields.decorator';
import { SkipAudit } from '../audit/decorators/skip-audit.decorator';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import type { JwtPayload } from '../auth/interfaces/jwt-payload.interface';
import { RequestPermissions } from '../access-control/decorators/request-permissions.decorator';
import { PartyContactResponseDto } from './dto/party-contact-response.dto';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { Permissions } from '../access-control/decorators/permissions.decorator';
import { documentRoutePermissions } from '../access-control/decorators/document-route-permissions';
import { PermissionsGuard } from '../access-control/guards/permissions.guard';
import { AccessPermissionKey } from '@iwana/shared';
import { PartyService } from './services/party.service';
import { PartyRoleService } from './services/party-role.service';
import { PartyContactService } from './services/party-contact.service';
import { PartyTitularAccessService } from './services/party-titular-access.service';
import { CreatePartyDto } from './dto/create-party.dto';
import { UpdatePartyDto } from './dto/update-party.dto';
import { ListPartiesDto } from './dto/list-parties.dto';
import { AssignRoleDto } from './dto/assign-role.dto';
import { UpsertContactDto } from './dto/upsert-contact.dto';
import { Party } from './entities/party.entity';
import { PartyRole } from './entities/party-role.entity';
import { AudienceGuard } from '../auth/guards/audience.guard';
import { TenantAudience } from '../auth/decorators/audience.decorator';

/**
 * Controlador de gestión de parties (terceros) — MOD08.
 *
 * Todos los endpoints requieren JWT válido y tenant resuelto por TenantMiddleware.
 * Los servicios usan TenantContext internamente — el controller no lo pasa.
 *
 * Accesos (ADR-120 ola 7): `parties.read` en las lecturas y `parties.manage` en las escrituras
 * (altas, ediciones, bajas, roles y contactos); hoy las trae la plantilla ADMIN.
 *
 * Ref: HLD-MOD08-PARTIES-v1.0 §5
 */
const PROTECTED_WRITE_CONFLICT = {
  status: 409,
  description: 'PRIVACY_DATA_BLOCKED o PRIVACY_TITULAR_ANONYMIZED: el titular no admite cambios.',
};
/** La auditoría es de solo escritura: notas, fechas y ubicación del tercero no se copian allí. */
const PARTY_AUDIT_OMITTED = [
  'notes',
  'birthDate',
  'incorporationDate',
  'verificationDigit',
  'address',
  'latitude',
  'longitude',
  'city',
  'department',
] as const;
const PARTY_NOT_FOUND = { status: 404, description: 'Party no encontrado.' };

@ApiExtraModels(PartyContactResponseDto)
@ApiTags('Parties')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, AudienceGuard, RolesGuard, PermissionsGuard)
@Controller('parties')
@TenantAudience()
export class PartiesController {
  constructor(
    private readonly partyService: PartyService,
    private readonly partyRoleService: PartyRoleService,
    private readonly partyContactService: PartyContactService,
    private readonly titularAccess: PartyTitularAccessService,
  ) {}

  private reader(user: JwtPayload, permissions: readonly string[] | undefined) {
    return { userId: user.sub, role: user.role, permissions: permissions ?? [] };
  }

  /**
   * Lista parties con filtros y paginación.
   */
  @Get()
  @Permissions(AccessPermissionKey.PARTIES_READ)
  @ApiOperation({
    summary: 'Listar parties con filtros opcionales',
    description:
      'Sin `privacy.read`, un titular bloqueado sale como fila restringida (`privacyRestricted`: ' +
      'id, estado, tipo de tercero y fechas) y no coincide con `search` ni `documentType`.',
  })
  @ApiResponse({ status: 200, description: 'Listado paginado de parties.' })
  @ApiResponse({
    status: 503,
    description: 'PRIVACY_AUDIT_UNAVAILABLE: no se pudo registrar el acceso protegido.',
  })
  @ApiResponse({ status: 401, description: 'Token inválido o expirado.' })
  @ApiResponse({ status: 403, description: 'Sin permisos suficientes.' })
  async findAll(
    @Query() dto: ListPartiesDto,
    @CurrentUser() user: JwtPayload,
    @RequestPermissions() permissions: readonly string[] | undefined,
  ) {
    return this.partyService.findAll(
      dto,
      this.titularAccess.listGuard(this.reader(user, permissions)),
    );
  }

  /**
   * Crea un nuevo party con validación de unicidad (documentType, documentNumber).
   */
  @Post()
  @Permissions(AccessPermissionKey.PARTIES_MANAGE)
  @HttpCode(HttpStatus.CREATED)
  @AuditOmitResponseFields(...PARTY_AUDIT_OMITTED)
  @ApiOperation({ summary: 'Crear party con validación de unicidad de documento' })
  @ApiResponse({ status: 201, description: 'Party creado exitosamente.' })
  @ApiResponse({ status: 400, description: 'Datos inválidos.' })
  @ApiResponse({ status: 401, description: 'Token inválido o expirado.' })
  @ApiResponse({ status: 403, description: 'Sin permisos suficientes.' })
  @ApiResponse({ status: 409, description: 'Ya existe un party activo con ese documento.' })
  async create(@Body() dto: CreatePartyDto): Promise<{ data: Party }> {
    const data = await this.partyService.create(dto);
    return { data };
  }

  /**
   * Obtiene un party por ID con relaciones (contacts, roles).
   */
  @Get(':id')
  @Permissions(AccessPermissionKey.PARTIES_READ)
  @ApiOperation({ summary: 'Obtener party por ID con relaciones' })
  @ApiResponse({ status: 200, description: 'Party encontrado.' })
  @ApiResponse({ status: 401, description: 'Token inválido o expirado.' })
  @ApiResponse({
    status: 403,
    description: 'Sin permisos suficientes, o PRIVACY_DATA_BLOCKED sin `privacy.read`.',
  })
  @ApiResponse({
    status: 503,
    description: 'PRIVACY_AUDIT_UNAVAILABLE: no se pudo registrar el acceso protegido.',
  })
  @ApiResponse({ status: 404, description: 'Party no encontrado.' })
  async findOne(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user: JwtPayload,
    @RequestPermissions() permissions: readonly string[] | undefined,
  ): Promise<{ data: Party }> {
    const data = await this.titularAccess.readProtected(
      id,
      this.reader(user, permissions),
      'Party',
      async (qr) => this.partyService.findOneWithin(qr.manager, id),
      () => 1,
    );
    return { data };
  }

  /**
   * Actualiza un party existente.
   * No permite cambiar documento si tiene roles activos.
   */
  @Patch(':id')
  @Permissions(AccessPermissionKey.PARTIES_MANAGE)
  @AuditOmitResponseFields(...PARTY_AUDIT_OMITTED)
  @ApiResponse(PROTECTED_WRITE_CONFLICT)
  @ApiOperation({ summary: 'Actualizar party (protege documento si hay roles activos)' })
  @ApiResponse({ status: 200, description: 'Party actualizado exitosamente.' })
  @ApiResponse({ status: 400, description: 'Datos inválidos.' })
  @ApiResponse({ status: 401, description: 'Token inválido o expirado.' })
  @ApiResponse({ status: 403, description: 'Sin permisos o cambio de documento bloqueado.' })
  @ApiResponse({ status: 404, description: 'Party no encontrado.' })
  async update(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdatePartyDto,
  ): Promise<{ data: Party }> {
    const data = await this.partyService.update(id, dto, this.titularAccess.writeGuard(id));
    return { data };
  }

  /**
   * Soft delete de un party (marca deletedAt e inactiva).
   */
  @Delete(':id')
  @Permissions(AccessPermissionKey.PARTIES_MANAGE)
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiResponse(PROTECTED_WRITE_CONFLICT)
  @ApiOperation({ summary: 'Soft delete de party' })
  @ApiResponse({ status: 204, description: 'Party eliminado exitosamente.' })
  @ApiResponse({ status: 401, description: 'Token inválido o expirado.' })
  @ApiResponse({ status: 403, description: 'Sin permisos suficientes.' })
  @ApiResponse({ status: 404, description: 'Party no encontrado.' })
  async softDelete(@Param('id', ParseUUIDPipe) id: string): Promise<void> {
    await this.partyService.softDelete(id, this.titularAccess.writeGuard(id));
  }

  /**
   * Asigna un rol a un party con fechas de vigencia.
   * Idempotente: reactiva roles inactivos en vez de duplicar.
   */
  @Post(':id/roles')
  @Permissions(AccessPermissionKey.PARTIES_MANAGE)
  @HttpCode(HttpStatus.CREATED)
  @ApiResponse(PARTY_NOT_FOUND)
  @ApiOperation({ summary: 'Asignar rol a party (idempotente)' })
  @ApiResponse({ status: 201, description: 'Rol asignado o reactivado exitosamente.' })
  @ApiResponse({ status: 400, description: 'Datos inválidos.' })
  @ApiResponse({ status: 401, description: 'Token inválido o expirado.' })
  @ApiResponse({ status: 403, description: 'Sin permisos suficientes.' })
  @ApiResponse({
    status: 409,
    description:
      'El party ya tiene el rol activo, o PRIVACY_DATA_BLOCKED / PRIVACY_TITULAR_ANONYMIZED.',
  })
  async assignRole(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: AssignRoleDto,
  ): Promise<{ data: PartyRole }> {
    const data = await this.partyRoleService.assign(id, dto, this.titularAccess.writeGuard(id));
    return { data };
  }

  /**
   * Desactiva un rol de un party (marca validTo = now).
   */
  @Patch(':id/roles/:roleId')
  @Permissions(AccessPermissionKey.PARTIES_MANAGE)
  // `roleRemovalGuard` deja la constancia en la misma transacción.
  @SkipAudit()
  @ApiOperation({
    summary: 'Desactivar rol de party',
    description:
      'Con el titular bloqueado solo se puede quitar el rol de proveedor vigente; los demás ' +
      'roles responden PRIVACY_DATA_BLOCKED. El retiro queda en la auditoría o no se aplica.',
  })
  @ApiResponse({
    status: 409,
    description:
      'PRIVACY_DATA_BLOCKED: titular bloqueado y el rol no es el de proveedor vigente. ' +
      'PRIVACY_TITULAR_ANONYMIZED: el titular no admite cambios.',
  })
  @ApiResponse({
    status: 503,
    description: 'PRIVACY_AUDIT_UNAVAILABLE: no se pudo registrar el retiro; no se aplicó.',
  })
  @ApiResponse({ status: 200, description: 'Rol desactivado exitosamente.' })
  @ApiResponse({ status: 401, description: 'Token inválido o expirado.' })
  @ApiResponse({ status: 403, description: 'Sin permisos suficientes.' })
  @ApiResponse({ status: 404, description: 'Party o rol no encontrado.' })
  async deactivateRole(
    @Param('id', ParseUUIDPipe) id: string,
    @Param('roleId', ParseUUIDPipe) roleId: string,
    @CurrentUser() user: JwtPayload,
    @Req() request: Request,
  ): Promise<{ data: PartyRole }> {
    const data = await this.partyRoleService.deactivate(
      id,
      roleId,
      this.titularAccess.roleRemovalGuard(id, roleId, user, request),
    );
    return { data };
  }

  /**
   * Crea o actualiza un contacto de un party (upsert por type).
   * Si isPrimary=true, limpia isPrimary de otros contactos del mismo tipo.
   */
  @Post(':id/contacts')
  @Permissions(AccessPermissionKey.PARTIES_MANAGE)
  // El contacto es dato personal y la auditoría es de solo escritura: no se copia allí.
  @AuditOmitResponseFields('value', 'valueEncrypted', 'valueHmac', 'metadata')
  @ApiResponse(PARTY_NOT_FOUND)
  @ApiResponse(PROTECTED_WRITE_CONFLICT)
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Upsert contacto de party por tipo' })
  @ApiResponse({
    status: 201,
    description: 'Contacto creado o actualizado exitosamente.',
    schema: { properties: { data: { $ref: getSchemaPath(PartyContactResponseDto) } } },
  })
  @ApiResponse({ status: 400, description: 'Datos inválidos.' })
  @ApiResponse({ status: 401, description: 'Token inválido o expirado.' })
  @ApiResponse({ status: 403, description: 'Sin permisos suficientes.' })
  async upsertContact(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpsertContactDto,
  ): Promise<{ data: PartyContactResponseDto }> {
    const data = await this.partyContactService.upsert(id, dto);
    return { data };
  }

  /**
   * Lista contactos de un party.
   */
  @Get(':id/contacts')
  @Permissions(AccessPermissionKey.PARTIES_READ)
  @ApiOperation({ summary: 'Listar contactos de party' })
  @ApiResponse({
    status: 200,
    description: 'Listado de contactos.',
    schema: {
      properties: {
        data: { type: 'array', items: { $ref: getSchemaPath(PartyContactResponseDto) } },
      },
    },
  })
  @ApiResponse({ status: 401, description: 'Token inválido o expirado.' })
  @ApiResponse({
    status: 403,
    description: 'Sin permisos suficientes, o PRIVACY_DATA_BLOCKED sin `privacy.read`.',
  })
  @ApiResponse(PARTY_NOT_FOUND)
  @ApiResponse({
    status: 503,
    description: 'PRIVACY_AUDIT_UNAVAILABLE: no se pudo registrar el acceso protegido.',
  })
  async listContacts(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user: JwtPayload,
    @RequestPermissions() permissions: readonly string[] | undefined,
  ): Promise<{ data: PartyContactResponseDto[] }> {
    const data = await this.partyContactService.list(id, this.reader(user, permissions));
    return { data };
  }

  /**
   * Elimina (hard delete) un contacto de un party.
   */
  @Delete(':id/contacts/:contactId')
  @Permissions(AccessPermissionKey.PARTIES_MANAGE)
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Eliminar contacto de party' })
  @ApiResponse({ status: 204, description: 'Contacto eliminado exitosamente.' })
  @ApiResponse({ status: 401, description: 'Token inválido o expirado.' })
  @ApiResponse({ status: 403, description: 'Sin permisos suficientes.' })
  @ApiResponse({ status: 404, description: 'Party o contacto no encontrado.' })
  @ApiResponse(PROTECTED_WRITE_CONFLICT)
  async deleteContact(
    @Param('id', ParseUUIDPipe) id: string,
    @Param('contactId', ParseUUIDPipe) contactId: string,
  ): Promise<void> {
    await this.partyContactService.delete(id, contactId);
  }
}

documentRoutePermissions(PartiesController);
