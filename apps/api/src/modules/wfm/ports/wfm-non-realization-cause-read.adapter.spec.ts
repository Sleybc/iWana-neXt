import { Test } from '@nestjs/testing';
import { getDataSourceToken } from '@nestjs/typeorm';
import { IsNull, type EntityManager } from 'typeorm';
import { NonRealizationCause } from '@iwana/db';
import { NON_REALIZATION_CAUSE_READ_PORT } from '../../tasks/ports/non-realization-cause-read.port';
import { WfmNonRealizationCauseReadModule } from '../wfm-non-realization-cause-read.module';
import { WfmNonRealizationCauseReadAdapter } from './wfm-non-realization-cause-read.adapter';

const CAUSE_ID = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';

describe('WfmNonRealizationCauseReadAdapter', () => {
  const findOne = jest.fn();
  const manager = { findOne } as unknown as EntityManager;
  const adapter = new WfmNonRealizationCauseReadAdapter();

  it('busca solo entre las causas activas y no eliminadas de la empresa', async () => {
    findOne.mockResolvedValue(null);
    await expect(
      adapter.findActiveWithManager(manager, 'tenant-001', CAUSE_ID),
    ).resolves.toBeNull();
    expect(findOne).toHaveBeenCalledWith(NonRealizationCause, {
      where: { id: CAUSE_ID, tenantId: 'tenant-001', isActive: true, deletedAt: IsNull() },
    });
  });

  it('publica solo si la causa exige evidencia', async () => {
    findOne.mockResolvedValue({ id: CAUSE_ID, label: 'Cliente ausente', requiresEvidence: true });
    await expect(adapter.findActiveWithManager(manager, 'tenant-001', CAUSE_ID)).resolves.toEqual({
      requiresEvidence: true,
    });
  });

  it('el módulo fino exporta el puerto que declara MOD11', async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [WfmNonRealizationCauseReadModule],
    })
      .useMocker((token) =>
        token === getDataSourceToken()
          ? { getRepository: jest.fn(), entityMetadatas: [], options: { type: 'postgres' } }
          : {},
      )
      .compile();
    expect(moduleRef.get(NON_REALIZATION_CAUSE_READ_PORT)).toBeInstanceOf(
      WfmNonRealizationCauseReadAdapter,
    );
  });
});
