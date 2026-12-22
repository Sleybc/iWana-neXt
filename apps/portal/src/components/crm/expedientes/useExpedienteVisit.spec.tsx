import { act, renderHook, waitFor } from '@testing-library/react';
import { AccessPermissionKey } from '@iwana/shared';
import { wfmApi, type ExpedienteRecord } from '@/lib/api-client';
import {
  createCrmVisitRequestAndRoute,
  resolveCrmInstallationFieldWork,
  type CrmInstallationFieldWork,
} from '@/components/scheduling/visit-request-origin-orchestration';
import { clearExpedienteDetailCache } from './expediente-detail-cache';
import { useExpedienteVisit } from './useExpedienteVisit';

const mockPush = jest.fn();
const mockGranted = new Set<string>();
const mockPermissions = {
  status: 'ready',
  hasPermission: (permission: string) => mockGranted.has(permission),
};

jest.mock('next/navigation', () => ({
  useRouter: (() => {
    const router = { push: (...args: unknown[]) => mockPush(...args) };
    return () => router;
  })(),
}));
jest.mock('@/components/access-control/permissions-context', () => ({
  usePermissions: () => mockPermissions,
}));
jest.mock('@/lib/api-client', () => ({
  ApiError: class ApiError extends Error {},
  wfmApi: { eligibleAssignees: { list: jest.fn() } },
}));
jest.mock('@/components/scheduling/visit-request-origin-orchestration', () => ({
  createCrmVisitRequestAndRoute: jest.fn(),
  resolveCrmInstallationFieldWork: jest.fn(),
}));

const resolve = jest.mocked(resolveCrmInstallationFieldWork);
const create = jest.mocked(createCrmVisitRequestAndRoute);
const assignees = jest.mocked(wfmApi.eligibleAssignees.list);

const NONE: CrmInstallationFieldWork = {
  kind: 'none',
  visitRequestId: null,
  scheduleEventId: null,
  activeEventStatus: null,
  scheduledStartAt: null,
  assignedUserId: null,
  href: null,
};
const detail = { id: 'exp-1', fullName: 'Persona de prueba' } as unknown as ExpedienteRecord;
const loadDetail = jest.fn().mockResolvedValue(detail);

function setup(status: 'LISTO_PARA_INSTALACION' | 'INSTALACION_AGENDADA' | 'EN_COTIZACION') {
  return renderHook(() =>
    useExpedienteVisit({
      expedienteId: 'exp-1',
      tenantScope: 'tenant-id:prueba',
      status,
      active: true,
      loadDetail,
    }),
  );
}

describe('useExpedienteVisit', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    clearExpedienteDetailCache();
    mockGranted.clear();
    mockGranted.add(AccessPermissionKey.WFM_SCHEDULE_READ);
    mockGranted.add(AccessPermissionKey.WFM_VISIT_REQUESTS_READ);
    mockGranted.add(AccessPermissionKey.WFM_PLANNING_READ);
    resolve.mockResolvedValue(NONE);
    loadDetail.mockResolvedValue(detail);
    create.mockResolvedValue({ visitRequest: { id: 'vr-1' } as never, href: '/destino' });
  });

  it('sin wfm.schedule.read no consulta la agenda ni los técnicos', async () => {
    mockGranted.delete(AccessPermissionKey.WFM_SCHEDULE_READ);
    const { result } = setup('INSTALACION_AGENDADA');

    expect(result.current.state).toEqual({ state: 'forbidden' });
    expect(resolve).not.toHaveBeenCalled();
    expect(assignees).not.toHaveBeenCalled();
  });

  it('no consulta nada antes de «Listo para instalación»', () => {
    setup('EN_COTIZACION');
    expect(resolve).not.toHaveBeenCalled();
  });

  it('sin permiso de solicitudes pide solo los eventos', async () => {
    mockGranted.delete(AccessPermissionKey.WFM_VISIT_REQUESTS_READ);
    setup('LISTO_PARA_INSTALACION');

    await waitFor(() =>
      expect(resolve).toHaveBeenCalledWith('exp-1', { events: true, visitRequests: false }),
    );
  });

  it('resuelve el nombre del técnico solo con wfm.planning.read', async () => {
    resolve.mockResolvedValue({ ...NONE, kind: 'scheduled', assignedUserId: 'tech-1' });
    assignees.mockResolvedValue([
      { id: 'tech-1', firstName: 'Técnico', lastName: 'Sintético' },
    ] as never);
    const first = setup('INSTALACION_AGENDADA');
    await waitFor(() =>
      expect(first.result.current.state).toMatchObject({ technician: 'Técnico Sintético' }),
    );
    first.unmount();

    jest.clearAllMocks();
    clearExpedienteDetailCache();
    mockGranted.delete(AccessPermissionKey.WFM_PLANNING_READ);
    const second = setup('INSTALACION_AGENDADA');
    await waitFor(() => expect(second.result.current.state.state).toBe('ready'));
    expect(assignees).not.toHaveBeenCalled();
    expect(second.result.current.state).toMatchObject({ technician: null });
  });

  it('un fallo de consulta es un error, no «sin visita», y reintentar lo recupera', async () => {
    resolve.mockResolvedValueOnce({ ...NONE, failed: true });
    const { result } = setup('INSTALACION_AGENDADA');
    await waitFor(() => expect(result.current.state).toEqual({ state: 'error' }));

    act(() => result.current.refresh());

    await waitFor(() => expect(result.current.state.state).toBe('ready'));
  });

  it('tras éxito y fallo, el reintento en curso es «cargando», nunca «sin visita»', async () => {
    const { result } = setup('INSTALACION_AGENDADA');
    await waitFor(() => expect(result.current.state.state).toBe('ready'));

    resolve.mockResolvedValueOnce({ ...NONE, failed: true });
    act(() => result.current.refresh());
    await waitFor(() => expect(result.current.state).toEqual({ state: 'error' }));

    resolve.mockReturnValueOnce(new Promise(() => undefined));
    act(() => result.current.refresh());

    expect(result.current.state).toEqual({ state: 'loading' });
  });

  it('si la consulta falla al coordinar no crea ninguna solicitud', async () => {
    resolve.mockResolvedValue({ ...NONE, failed: true });
    const { result } = setup('LISTO_PARA_INSTALACION');
    await waitFor(() => expect(result.current.state).toEqual({ state: 'error' }));

    await act(() => result.current.coordinate('schedule-now', { canCoordinate: true }));

    expect(create).not.toHaveBeenCalled();
    expect(result.current.coordinationError).not.toBeNull();
  });

  it('con trabajo activo abre el existente sin crear otro', async () => {
    resolve.mockResolvedValue({ ...NONE, kind: 'pending_inbox', href: '/existente' });
    const { result } = setup('LISTO_PARA_INSTALACION');
    await waitFor(() => expect(result.current.hasActiveWork).toBe(true));

    await act(() => result.current.coordinate('schedule-now', { canCoordinate: true }));

    expect(mockPush).toHaveBeenCalledWith('/existente');
    expect(create).not.toHaveBeenCalled();
  });

  it('dos pulsaciones seguidas crean una sola solicitud', async () => {
    const { result } = setup('LISTO_PARA_INSTALACION');
    await waitFor(() => expect(result.current.state.state).toBe('ready'));

    await act(async () => {
      await Promise.all([
        result.current.coordinate('schedule-now', { canCoordinate: true }),
        result.current.coordinate('schedule-now', { canCoordinate: true }),
      ]);
    });

    expect(create).toHaveBeenCalledTimes(1);
    expect(mockPush).toHaveBeenCalledWith('/destino');
  });

  it('sin poder coordinar no hace nada; la visita adicional envía su motivo', async () => {
    const { result } = setup('LISTO_PARA_INSTALACION');
    await waitFor(() => expect(result.current.state.state).toBe('ready'));

    await act(() => result.current.coordinate('schedule-now', { canCoordinate: false }));
    expect(create).not.toHaveBeenCalled();

    await act(() =>
      result.current.coordinate('schedule-now', {
        canCoordinate: false,
        additionalReason: 'Segunda revisión',
      }),
    );
    expect(create).toHaveBeenCalledWith(
      expect.objectContaining({
        expedienteId: 'exp-1',
        isAdditional: true,
        additionalReason: 'Segunda revisión',
        nextAction: 'schedule-now',
      }),
    );
  });
});
