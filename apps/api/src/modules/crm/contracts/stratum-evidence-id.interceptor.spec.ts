import type { CallHandler, ExecutionContext } from '@nestjs/common';
import { lastValueFrom, of } from 'rxjs';
import { AccessPermissionKey } from '@iwana/shared';
import { StratumEvidenceIdInterceptor } from './stratum-evidence-id.interceptor';

const ID = '9b0f1f0e-0d57-4e0e-9a83-1f2c3d4e5f60';

function run(permissions: readonly AccessPermissionKey[] | undefined, body: unknown) {
  const context = {
    switchToHttp: () => ({ getRequest: () => ({ effectivePermissions: permissions }) }),
  } as unknown as ExecutionContext;
  const next = { handle: () => of(body) } as CallHandler;
  return lastValueFrom(new StratumEvidenceIdInterceptor().intercept(context, next));
}

describe('StratumEvidenceIdInterceptor (SECD3-02)', () => {
  const contract = { id: 'c-1', stratumEvidenceMediaId: ID, hasStratumEvidence: true };

  it('sin address.read deja el id en null y conserva hasStratumEvidence, en objeto y en lista', async () => {
    expect(await run([AccessPermissionKey.CRM_CONTRACTS_READ], { data: contract })).toEqual({
      data: { ...contract, stratumEvidenceMediaId: null },
    });
    expect(await run([], { data: [contract], meta: { total: 1 } })).toEqual({
      data: [{ ...contract, stratumEvidenceMediaId: null }],
      meta: { total: 1 },
    });
  });

  it('sin permisos en el request (plataforma) también lo oculta', async () => {
    expect(await run(undefined, { data: contract })).toEqual({
      data: { ...contract, stratumEvidenceMediaId: null },
    });
  });

  it('con address.read lo entrega y no toca respuestas sin data', async () => {
    expect(
      await run([AccessPermissionKey.CRM_SUBSCRIBERS_ADDRESS_READ], { data: contract }),
    ).toEqual({ data: contract });
    expect(await run([], 'texto')).toBe('texto');
    expect(await run([], { data: { id: 'x' } })).toEqual({ data: { id: 'x' } });
  });
});
