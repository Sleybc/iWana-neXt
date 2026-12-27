import { ConflictException, NotFoundException } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { runInTenantSchema, TenantContext } from '@iwana/db';
import { ExecutionOrderTemplatePublicationService } from '../services/execution-order-template-publication.service';

jest.mock('@iwana/db', () => ({
  TenantContext: {
    getOrThrow: jest.fn(),
  },
  runInTenantSchema: jest.fn(),
  ExecutionOrderTemplate: class ExecutionOrderTemplate {},
  ExecutionOrderTemplateVersion: class ExecutionOrderTemplateVersion {},
  ExecutionOrderTemplateRequirement: class ExecutionOrderTemplateRequirement {},
}));

const row = (over: Record<string, unknown> = {}) => ({
  key: 'foto',
  label: 'Foto',
  required: true,
  kind: 'EVIDENCE',
  config: { evidenceType: 'PHOTO' },
  sortOrder: 0,
  ...over,
});
const material = row({ key: 'equipo', kind: 'MATERIAL', config: { itemCategory: 'CPE' } });
const field = row({ key: 'dato', kind: 'FIELD', config: { fieldType: 'TEXT' } });

const version = (over: Record<string, unknown> = {}) => ({
  id: 'ver-002',
  templateId: 'tpl-001',
  version: 2,
  label: 'Versión',
  status: 'DRAFT',
  publishedAt: null,
  retiredAt: null,
  requirements: [row()],
  ...over,
});

describe('ExecutionOrderTemplatePublicationService — publicar y retirar', () => {
  const template = { id: 'tpl-001', workType: 'INSTALLATION', status: 'PUBLISHED' };
  const getActiveVersionForWorkType = jest.fn();
  const logWithin = jest.fn();
  const manager = { findOne: jest.fn(), update: jest.fn(), query: jest.fn() };
  const service = new ExecutionOrderTemplatePublicationService(
    {} as DataSource,
    { getActiveVersionForWorkType } as never,
    { logWithin } as never,
  );
  const actor = { userId: 'user-001' };

  /** Las tres lecturas previas al cambio: versión, plantilla y versión bajo bloqueo. */
  const found = (target: ReturnType<typeof version>) =>
    manager.findOne
      .mockResolvedValueOnce(target)
      .mockResolvedValueOnce(template)
      .mockResolvedValueOnce(target);

  beforeEach(() => {
    jest.resetAllMocks();
    (TenantContext.getOrThrow as jest.Mock).mockReturnValue({
      tenantId: 'tenant-001',
      schemaName: 'tenant_001',
    });
    (runInTenantSchema as jest.Mock).mockImplementation(
      async (_ds: unknown, _schema: string, fn: (qr: unknown) => unknown) => fn({ manager }),
    );
  });

  it('publica un borrador y lo audita', async () => {
    found(version());
    await expect(service.publishVersion('ver-002', actor)).resolves.toMatchObject({
      status: 'PUBLISHED',
    });
    expect(logWithin).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'CREATE', oldValue: null }),
      manager,
    );
  });

  it.each([
    ['sin requisitos', []],
    ['sin ningún obligatorio', [row({ required: false })]],
    ['con un dato obligatorio', [row(), field]],
  ])('rechaza publicar un borrador %s', async (_name, requirements) => {
    found(version({ requirements }));
    await expect(service.publishVersion('ver-002', actor)).rejects.toMatchObject({
      response: { code: 'EXECUTION_ORDER_TEMPLATE_INVALID' },
    });
    expect(manager.update).not.toHaveBeenCalled();
  });

  it.each([
    ['quitado', [row()]],
    ['vuelto opcional', [row(), { ...material, required: false }]],
    ['con otra categoría', [row(), { ...material, config: { itemCategory: 'OTRA' } }]],
  ])('rechaza publicar con el material %s', async (_name, requirements) => {
    getActiveVersionForWorkType.mockResolvedValue(version({ requirements: [row(), material] }));
    found(version({ requirements }));
    await expect(service.publishVersion('ver-002', actor)).rejects.toMatchObject({
      response: { code: 'EXECUTION_ORDER_TEMPLATE_REQUIREMENTS_REMOVED' },
    });
    expect(manager.update).not.toHaveBeenCalled();
  });

  it('deja que un dato obligatorio de la versión en uso pase a opcional', async () => {
    getActiveVersionForWorkType.mockResolvedValue(version({ requirements: [row(), field] }));
    found(version({ requirements: [row(), { ...field, required: false }] }));
    await expect(service.publishVersion('ver-002', actor)).resolves.toMatchObject({
      status: 'PUBLISHED',
    });
  });

  it('publicar y retirar son idempotentes y no auditan dos veces', async () => {
    found(version({ status: 'PUBLISHED' }));
    await expect(service.publishVersion('ver-002', actor)).resolves.toMatchObject({
      status: 'PUBLISHED',
    });
    found(version({ status: 'RETIRED' }));
    await expect(service.retireVersion('ver-002', actor)).resolves.toMatchObject({
      status: 'RETIRED',
    });
    expect(manager.update).not.toHaveBeenCalled();
    expect(logWithin).not.toHaveBeenCalled();
  });

  it('no publica una versión retirada ni una que no existe', async () => {
    found(version({ status: 'RETIRED' }));
    await expect(service.publishVersion('ver-002', actor)).rejects.toThrow(ConflictException);
    manager.findOne.mockResolvedValue(null);
    await expect(service.publishVersion('ver-999', actor)).rejects.toThrow(NotFoundException);
    await expect(service.retireVersion('ver-999', actor)).rejects.toThrow(NotFoundException);
  });

  it('retira cuando queda otra versión en uso y audita antes y después', async () => {
    found(version({ status: 'PUBLISHED' }));
    getActiveVersionForWorkType
      .mockResolvedValueOnce(version())
      .mockResolvedValueOnce(version({ id: 'ver-001', version: 1 }));
    await expect(service.retireVersion('ver-002', actor)).resolves.toMatchObject({
      status: 'RETIRED',
    });
    expect(logWithin).toHaveBeenCalledWith(
      expect.objectContaining({
        oldValue: expect.objectContaining({
          inUse: expect.objectContaining({ versionId: 'ver-002' }),
        }),
        newValue: expect.objectContaining({
          inUse: expect.objectContaining({ versionId: 'ver-001' }),
        }),
      }),
      manager,
    );
  });

  it('no retira si el tipo de trabajo quedaría sin plantilla en uso', async () => {
    found(version({ status: 'PUBLISHED' }));
    getActiveVersionForWorkType.mockResolvedValueOnce(version()).mockResolvedValueOnce(null);
    await expect(service.retireVersion('ver-002', actor)).rejects.toMatchObject({
      response: { code: 'EXECUTION_ORDER_TEMPLATE_REQUIRED_IN_USE' },
    });
    expect(logWithin).not.toHaveBeenCalled();
  });
});
