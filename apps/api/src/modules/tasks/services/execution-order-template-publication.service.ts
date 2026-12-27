import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, EntityManager } from 'typeorm';
import {
  ExecutionOrderTemplate,
  ExecutionOrderTemplateVersion,
  TenantContext,
  runInTenantSchema,
} from '@iwana/db';
import {
  AuditAction,
  EXECUTION_ORDER_TEMPLATE_EDITABLE_KINDS,
  EXECUTION_ORDER_TEMPLATE_ERROR_CODES,
  WfmWorkType,
  type ExecutionOrderTemplateInUse,
  type ExecutionOrderTemplateInUseVersion,
  type ExecutionOrderTemplateRequirement,
  type PublishExecutionOrderTemplateInput,
  type PublishExecutionOrderTemplateResult,
} from '@iwana/shared';
import { AuditService } from '../../audit/audit.service';
import type { AuditEntryInput } from '../../audit/interfaces/audit-entry.interface';
import {
  ExecutionOrderTemplatesService,
  assertPublishableRequirements,
  lockTemplateWorkType,
  toTemplateRequirement,
} from './execution-order-templates.service';

export type TemplateAuditActor = Pick<AuditEntryInput, 'userId' | 'ipAddress' | 'userAgent'>;

/** Orden de las filas de la pantalla. */
const WORK_TYPES = [
  WfmWorkType.INSTALLATION,
  WfmWorkType.SUPPORT,
  WfmWorkType.TECHNICAL_VISIT,
  WfmWorkType.MAINTENANCE,
  WfmWorkType.RETIREMENT,
];

function toInUseVersion(
  version: ExecutionOrderTemplateVersion,
): ExecutionOrderTemplateInUseVersion {
  return {
    templateId: version.templateId,
    versionId: version.id,
    version: version.version,
    name: version.label,
    publishedAt: version.publishedAt?.toISOString() ?? null,
    requirements: [...(version.requirements ?? [])]
      .sort((a, b) => a.sortOrder - b.sortOrder)
      .map(toTemplateRequirement),
  };
}

/** Lo que queda en el historial, que no se borra: sin texto libre, que ya vive en la versión. */
function auditSnapshot(version: ExecutionOrderTemplateVersion) {
  const { versionId, version: number, requirements } = toInUseVersion(version);
  return {
    versionId,
    version: number,
    requirements: requirements.map(({ key, kind, required }) => ({ key, kind, required })),
  };
}

/** Lo que la pantalla no edita sigue igual; un dato o medición puede pasar a opcional. */
function keepsProtectedRequirements(
  inUse: ExecutionOrderTemplateVersion,
  next: ExecutionOrderTemplateVersion,
): boolean {
  const offered = toInUseVersion(next).requirements;
  return toInUseVersion(inUse)
    .requirements.filter(({ kind }) => !EXECUTION_ORDER_TEMPLATE_EDITABLE_KINDS.includes(kind))
    .every((requirement) => {
      const allowed = ['FIELD', 'MEASUREMENT'].includes(requirement.kind)
        ? [requirement, { ...requirement, required: false }]
        : [requirement];
      return offered.some((candidate) =>
        allowed.some((option) => isDeepStrictEqual(candidate, option)),
      );
    });
}

@Injectable()
export class ExecutionOrderTemplatePublicationService {
  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly templatesService: ExecutionOrderTemplatesService,
    private readonly auditService: AuditService,
  ) {}

  /** La versión que tomaría hoy una orden nueva de cada tipo de trabajo. */
  async listInUse(): Promise<ExecutionOrderTemplateInUse[]> {
    const { schemaName } = TenantContext.getOrThrow();

    return runInTenantSchema(this.dataSource, schemaName, async (qr) => {
      const rows: ExecutionOrderTemplateInUse[] = [];
      for (const workType of WORK_TYPES) {
        const version = await this.templatesService.getActiveVersionForWorkType(
          qr.manager,
          workType,
        );
        rows.push({ workType, current: version ? toInUseVersion(version) : null });
      }
      return rows;
    });
  }

  async publish(
    input: PublishExecutionOrderTemplateInput,
    actor: TemplateAuditActor,
  ): Promise<PublishExecutionOrderTemplateResult> {
    const { tenantId, schemaName } = TenantContext.getOrThrow();
    const { workType } = input;

    return runInTenantSchema(this.dataSource, schemaName, async (qr) => {
      await lockTemplateWorkType(qr.manager, tenantId, workType);
      const current = await this.templatesService.getActiveVersionForWorkType(qr.manager, workType);
      if ((current?.id ?? null) !== input.basedOnVersionId) {
        throw new ConflictException({
          code: EXECUTION_ORDER_TEMPLATE_ERROR_CODES.CHANGED,
          message: 'Otra persona publicó una versión mientras editabas. No publicamos nada.',
        });
      }

      const previous = current ? toInUseVersion(current) : null;
      const madeOptionalKeys: string[] = [];
      const requirements = input.requirements as ExecutionOrderTemplateRequirement[];
      const merged = [...requirements];
      // Lo no editable se copia en su misma posición.
      previous?.requirements.forEach((requirement, index) => {
        if (EXECUTION_ORDER_TEMPLATE_EDITABLE_KINDS.includes(requirement.kind)) return;
        // Un dato o medición obligatorio heredado bloquearía el cierre: se conserva como opcional.
        const relax = requirement.required && ['FIELD', 'MEASUREMENT'].includes(requirement.kind);
        if (relax) madeOptionalKeys.push(requirement.key);
        merged.splice(index, 0, relax ? { ...requirement, required: false } : requirement);
      });
      assertPublishableRequirements(merged);

      const templateId =
        current?.templateId ?? (await this.findOrCreateTemplate(qr.manager, tenantId, input));
      const draft = await this.templatesService.createVersionInTransaction(
        qr,
        tenantId,
        templateId,
        {
          label: input.name,
          requirements: merged,
          reasonCatalogs: (current?.reasonCatalogs as string[] | null) ?? [],
        },
      );
      const publishedAt = new Date();
      await qr.manager.update(
        ExecutionOrderTemplateVersion,
        { id: draft.id, tenantId },
        { status: 'PUBLISHED', publishedAt },
      );
      await qr.manager.update(
        ExecutionOrderTemplate,
        { id: templateId, tenantId },
        { status: 'PUBLISHED' },
      );
      const published = toInUseVersion({ ...draft, publishedAt });

      await this.auditService.logWithin(
        {
          ...actor,
          action: previous ? AuditAction.UPDATE : AuditAction.CREATE,
          entityType: 'ExecutionOrderTemplates',
          entityId: templateId,
          oldValue: current ? { workType, ...auditSnapshot(current) } : null,
          newValue: { workType, ...auditSnapshot({ ...draft, publishedAt }) },
        },
        qr.manager,
      );
      return { workType, current: published, madeOptionalKeys };
    });
  }

  /** Publica un borrador de las rutas antiguas sin quitar lo que la pantalla no edita. */
  async publishVersion(
    versionId: string,
    actor: TemplateAuditActor,
  ): Promise<ExecutionOrderTemplateVersion> {
    const { tenantId, schemaName } = TenantContext.getOrThrow();

    return runInTenantSchema(this.dataSource, schemaName, async (qr) => {
      const { version, template } = await this.findVersionForStatusChange(
        qr.manager,
        tenantId,
        versionId,
      );
      if (version.status === 'PUBLISHED') return version;
      if (version.status === 'RETIRED') {
        throw new ConflictException({
          code: 'TEMPLATE_VERSION_ALREADY_RETIRED',
          message: 'No se puede publicar una versión retirada.',
        });
      }

      assertPublishableRequirements((version.requirements ?? []).map(toTemplateRequirement));
      const { workType } = template;
      const inUse = await this.templatesService.getActiveVersionForWorkType(qr.manager, workType);
      if (inUse && !keepsProtectedRequirements(inUse, version)) {
        throw new BadRequestException({
          code: EXECUTION_ORDER_TEMPLATE_ERROR_CODES.REQUIREMENTS_REMOVED,
          message: 'La versión quita o cambia requisitos que la plantilla en uso debe conservar.',
        });
      }

      const publishedAt = new Date();
      await qr.manager.update(
        ExecutionOrderTemplateVersion,
        { id: versionId, tenantId },
        { status: 'PUBLISHED', publishedAt },
      );
      await qr.manager.update(
        ExecutionOrderTemplate,
        { id: template.id, tenantId, status: 'DRAFT' },
        { status: 'PUBLISHED' },
      );
      const published = { ...version, status: 'PUBLISHED' as const, publishedAt };

      await this.auditService.logWithin(
        {
          ...actor,
          action: inUse ? AuditAction.UPDATE : AuditAction.CREATE,
          entityType: 'ExecutionOrderTemplates',
          entityId: template.id,
          oldValue: inUse ? { workType, ...auditSnapshot(inUse) } : null,
          newValue: { workType, ...auditSnapshot(published) },
        },
        qr.manager,
      );
      return published;
    });
  }

  /** Retira una versión sin dejar a su tipo de trabajo sin plantilla en uso. */
  async retireVersion(
    versionId: string,
    actor: TemplateAuditActor,
  ): Promise<ExecutionOrderTemplateVersion> {
    const { tenantId, schemaName } = TenantContext.getOrThrow();

    return runInTenantSchema(this.dataSource, schemaName, async (qr) => {
      const { version, template } = await this.findVersionForStatusChange(
        qr.manager,
        tenantId,
        versionId,
      );
      if (version.status === 'RETIRED') return version;

      const { workType } = template;
      const before = await this.templatesService.getActiveVersionForWorkType(qr.manager, workType);
      const retiredAt = new Date();
      await qr.manager.update(
        ExecutionOrderTemplateVersion,
        { id: versionId, tenantId },
        { status: 'RETIRED', retiredAt },
      );
      const after = await this.templatesService.getActiveVersionForWorkType(qr.manager, workType);
      if (before && !after) {
        throw new ConflictException({
          code: EXECUTION_ORDER_TEMPLATE_ERROR_CODES.REQUIRED_IN_USE,
          message: 'El tipo de trabajo quedaría sin plantilla y sus órdenes no se podrían cerrar.',
        });
      }

      const state = (status: string, inUse: ExecutionOrderTemplateVersion | null) => ({
        workType,
        retiredVersionId: versionId,
        status,
        inUse: inUse ? auditSnapshot(inUse) : null,
      });
      await this.auditService.logWithin(
        {
          ...actor,
          action: AuditAction.UPDATE,
          entityType: 'ExecutionOrderTemplates',
          entityId: template.id,
          oldValue: state(version.status, before),
          newValue: state('RETIRED', after),
        },
        qr.manager,
      );
      return { ...version, status: 'RETIRED', retiredAt };
    });
  }

  /** Lee la versión después de tomar el bloqueo de su tipo de trabajo. */
  private async findVersionForStatusChange(
    manager: EntityManager,
    tenantId: string,
    versionId: string,
  ): Promise<{ version: ExecutionOrderTemplateVersion; template: ExecutionOrderTemplate }> {
    const found = await manager.findOne(ExecutionOrderTemplateVersion, {
      where: { id: versionId, tenantId },
    });
    const template =
      found &&
      (await manager.findOne(ExecutionOrderTemplate, {
        where: { id: found.templateId, tenantId },
      }));
    if (template) {
      await lockTemplateWorkType(manager, tenantId, template.workType);
    }
    const version =
      template &&
      (await manager.findOne(ExecutionOrderTemplateVersion, {
        where: { id: versionId, tenantId },
        relations: ['requirements'],
      }));
    if (!template || !version) {
      throw new NotFoundException('Versión de plantilla no encontrada');
    }
    return { version, template };
  }

  /** Primera publicación de un tipo de trabajo: reutiliza su catálogo si ya existe. */
  private async findOrCreateTemplate(
    manager: EntityManager,
    tenantId: string,
    { workType, name }: PublishExecutionOrderTemplateInput,
  ): Promise<string> {
    const existing = await manager.findOne(ExecutionOrderTemplate, {
      where: { tenantId, workType },
      order: { createdAt: 'ASC', id: 'ASC' },
    });
    if (existing) return existing.id;

    let key = `PLANTILLA_${workType}`;
    if (await manager.findOne(ExecutionOrderTemplate, { where: { tenantId, key } })) {
      key = `${key}_${randomUUID().slice(0, 8)}`;
    }
    const created = await manager.save(
      ExecutionOrderTemplate,
      manager.create(ExecutionOrderTemplate, {
        tenantId,
        key,
        label: name,
        workType,
        status: 'DRAFT',
      }),
    );
    return created.id;
  }
}
