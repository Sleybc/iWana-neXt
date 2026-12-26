import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { TenantContext, runInTenantSchema } from '@iwana/db';
import { CompatibilityRuleType } from '@iwana/shared';
import { CompatibilityRule } from '../entities/compatibility-rule.entity';
import { CreateCompatibilityRuleDto, UpdateCompatibilityRuleDto } from '../dto/compatibility.dto';
import { CommercialListQueryDto } from '../dto/commercial-list-query.dto';
import { isPostgresUniqueViolation } from '../utils/postgres-unique';
import {
  buildDateIdNextCursor,
  clampCommercialLimit,
  CommercialPaginatedResult,
  dateIdDescCursorParams,
  dateIdDescCursorWhere,
} from '../../../common/pagination';
import { declareAuditChanges } from '../../audit/audit-changed-fields';

export interface CompatibilityValidationResult {
  valid: boolean;
  errors: string[];
  warnings: string[];
}

@Injectable()
export class CompatibilityService {
  constructor(@InjectDataSource() private readonly dataSource: DataSource) {}

  /**
   * Lista reglas de compatibilidad activas con paginación cursor (ADR-064 / P1).
   * Orden: createdAt DESC, id DESC.
   */
  async findAll(
    query: CommercialListQueryDto = {},
  ): Promise<CommercialPaginatedResult<CompatibilityRule>> {
    const { schemaName, tenantId } = TenantContext.getOrThrow();
    const limit = clampCommercialLimit(query.limit);
    const { cursor } = query;

    return runInTenantSchema(this.dataSource, schemaName, async (qr) => {
      const qb = qr.manager
        .createQueryBuilder(CompatibilityRule, 'cr')
        .where('cr.tenant_id = :tenantId', { tenantId })
        .andWhere('cr.is_active = true');

      const total = await qb.clone().getCount();

      if (cursor) {
        qb.andWhere(
          dateIdDescCursorWhere('catalog_compatibility_rules', 'cr', 'created_at'),
          dateIdDescCursorParams(cursor),
        );
      }

      const rows = await qb
        .orderBy('cr.created_at', 'DESC')
        .addOrderBy('cr.id', 'DESC')
        .take(limit + 1)
        .getMany();

      const hasNext = rows.length > limit;
      const page = hasNext ? rows.slice(0, limit) : rows;
      const last = page[page.length - 1];

      return {
        data: page,
        meta: {
          nextCursor: buildDateIdNextCursor(
            hasNext,
            last ? { date: last.createdAt, id: last.id } : undefined,
          ),
          total,
        },
      };
    });
  }

  async create(dto: CreateCompatibilityRuleDto): Promise<CompatibilityRule> {
    const { schemaName, tenantId } = TenantContext.getOrThrow();

    if (dto.sourceItemId === dto.targetItemId) {
      throw new BadRequestException('source_item_id y target_item_id deben ser distintos');
    }

    return runInTenantSchema(this.dataSource, schemaName, async (qr) => {
      const entity = qr.manager.create(CompatibilityRule, {
        tenantId,
        ruleType: dto.ruleType,
        sourceItemId: dto.sourceItemId,
        targetItemId: dto.targetItemId,
        description: dto.description ?? null,
        isActive: true,
      });
      try {
        return await qr.manager.save(CompatibilityRule, entity);
      } catch (error) {
        if (isPostgresUniqueViolation(error)) {
          throw new ConflictException('Ya existe una regla de compatibilidad activa equivalente');
        }
        throw error;
      }
    });
  }

  async deactivate(id: string): Promise<void> {
    const { schemaName, tenantId } = TenantContext.getOrThrow();
    await runInTenantSchema(this.dataSource, schemaName, async (qr) => {
      const rule = await qr.manager.findOne(CompatibilityRule, { where: { id, tenantId } });
      if (!rule) throw new NotFoundException(`CompatibilityRule ${id} no encontrada`);
      rule.isActive = false;
      await qr.manager.save(CompatibilityRule, rule);
    });
  }

  /**
   * Valida una combinación de ítems contra las reglas activas del tenant.
   *
   * - REQUIRES: si source está en la lista y target no → error
   * - EXCLUDES: si source y target están ambos en la lista → error
   * - REPLACES: si source y target están ambos en la lista → warning
   */
  async validateCombination(itemIds: string[]): Promise<CompatibilityValidationResult> {
    const { schemaName, tenantId } = TenantContext.getOrThrow();
    const idSet = new Set(itemIds);

    const rules = await runInTenantSchema(this.dataSource, schemaName, async (qr) => {
      // Cargar solo las reglas donde source o target están entre los ítems dados
      return qr.manager
        .createQueryBuilder(CompatibilityRule, 'cr')
        .where('cr.tenant_id = :tenantId', { tenantId })
        .andWhere('cr.is_active = true')
        .andWhere('(cr.source_item_id = ANY(:ids) OR cr.target_item_id = ANY(:ids))', {
          ids: itemIds,
        })
        .getMany();
    });

    const errors: string[] = [];
    const warnings: string[] = [];

    for (const rule of rules) {
      const sourcePresent = idSet.has(rule.sourceItemId);
      const targetPresent = idSet.has(rule.targetItemId);

      if (rule.ruleType === CompatibilityRuleType.REQUIRES) {
        if (sourcePresent && !targetPresent) {
          errors.push(
            `El ítem ${rule.sourceItemId} requiere ${rule.targetItemId}${rule.description ? ` (${rule.description})` : ''}`,
          );
        }
      } else if (rule.ruleType === CompatibilityRuleType.EXCLUDES) {
        if (sourcePresent && targetPresent) {
          errors.push(
            `Los ítems ${rule.sourceItemId} y ${rule.targetItemId} son incompatibles${rule.description ? ` (${rule.description})` : ''}`,
          );
        }
      } else if (rule.ruleType === CompatibilityRuleType.REPLACES) {
        if (sourcePresent && targetPresent) {
          warnings.push(
            `El ítem ${rule.sourceItemId} reemplaza a ${rule.targetItemId}; considera eliminar el ítem anterior`,
          );
        }
      }
    }

    return { valid: errors.length === 0, errors, warnings };
  }

  /**
   * Actualiza nota, vigencia o estado activo de una regla de compatibilidad.
   */
  async update(id: string, dto: UpdateCompatibilityRuleDto): Promise<CompatibilityRule> {
    const { schemaName, tenantId } = TenantContext.getOrThrow();
    return runInTenantSchema(this.dataSource, schemaName, async (qr) => {
      const rule = await qr.manager.findOne(CompatibilityRule, { where: { id, tenantId } });
      if (!rule) throw new NotFoundException(`CompatibilityRule ${id} no encontrada`);
      const before = { ...rule };
      if (dto.note !== undefined) rule.note = dto.note ?? null;
      if (dto.effectiveFrom !== undefined)
        rule.effectiveFrom = dto.effectiveFrom ? new Date(dto.effectiveFrom) : null;
      if (dto.isActive !== undefined) rule.isActive = dto.isActive;
      // Columna `date`: se lee como texto y se asigna como `Date`; se compara por día.
      const day = (value: unknown) =>
        value instanceof Date ? value.toISOString().slice(0, 10) : value;
      return declareAuditChanges(
        await qr.manager.save(CompatibilityRule, rule),
        { ...before, effectiveFrom: day(before.effectiveFrom) },
        { ...rule, effectiveFrom: day(rule.effectiveFrom) },
      );
    });
  }

  /**
   * Puerto de lectura: retorna el sucesor activo de un ítem obsoleto (tipo REPLACES).
   * CRM lo consume para mostrar el banner de sustitución al cotizar.
   */
  async getReplacementFor(sourceItemId: string): Promise<{
    targetItemId: string;
    targetItemName: string;
    effectiveFrom: Date | null;
    note: string | null;
  } | null> {
    const { schemaName, tenantId } = TenantContext.getOrThrow();
    return runInTenantSchema(this.dataSource, schemaName, async (qr) => {
      const rule = await qr.manager
        .createQueryBuilder(CompatibilityRule, 'cr')
        .leftJoinAndSelect('cr.targetItem', 'target')
        .where('cr.tenantId = :tenantId', { tenantId })
        .andWhere('cr.sourceItemId = :sourceItemId', { sourceItemId })
        .andWhere('cr.ruleType = :type', { type: 'REPLACES' })
        .andWhere('cr.isActive = true')
        .getOne();
      if (!rule) return null;
      return {
        targetItemId: rule.targetItemId,
        targetItemName: rule.targetItem?.name ?? rule.targetItemId,
        effectiveFrom: rule.effectiveFrom ?? null,
        note: rule.note ?? null,
      };
    });
  }
}
