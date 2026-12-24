import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ComponentProps } from 'react';
import { commercialApi, crmApi, usersApi } from '@/lib/api-client';
import { CaseFacts, type CaseFollowUp } from './CaseFacts';
import { clearExpedienteDetailCache } from './expediente-detail-cache';

jest.mock('@/lib/api-client', () => ({
  crmApi: {
    updateResponsibility: jest.fn(),
    createAttribution: jest.fn(),
    revokeAttribution: jest.fn(),
  },
  usersApi: { searchForPicker: jest.fn() },
  commercialApi: { getPlanById: jest.fn(), getCatalogItemById: jest.fn() },
  mapPickerSearchResponse: ({ data, total }: { data: unknown[]; total: number }) => ({
    items: data,
    total,
  }),
}));

const attribution = {
  id: 'at-1',
  expedienteId: 'e1',
  attributionRole: 'ORIGINATOR',
  actorRole: 'ADMIN',
  actorName: 'Persona origen',
  acquisitionChannel: 'WEB' as never,
  attributedAt: '2026-08-01T15:00:00.000Z',
  revokedAt: null,
};

function followUp(overrides: Partial<CaseFollowUp> = {}): CaseFollowUp {
  return {
    expedienteId: 'e1',
    tenantScope: 'tenant-id:t1',
    interest: { interestedPlanId: null, additionalProductIds: [], additionalServiceIds: [] },
    responsibleSince: '5 de agosto',
    canManageResponsibility: true,
    canManageAttribution: true,
    editing: null,
    editDisabled: false,
    onEdit: jest.fn(),
    onClose: jest.fn(),
    onDirtyChange: jest.fn(),
    onSaved: jest.fn(),
    ...overrides,
  };
}

function view(value: CaseFollowUp, props: Partial<ComponentProps<typeof CaseFacts>> = {}) {
  return (
    <CaseFacts
      responsibility={{
        currentResponsibleUserId: 'u1',
        currentResponsibleAssignedAt: '2026-08-05T15:00:00.000Z',
        currentResponsible: { userId: 'u1', name: 'Asesora de prueba', role: 'ADMIN' },
        expedienteId: 'e1',
      }}
      attribution={attribution}
      acquisitionChannel="WEB"
      subscriber={null}
      canOpenSubscriber={false}
      authorizations={{ state: 'restricted' } as never}
      onOpenAuthorizations={jest.fn()}
      followUp={value}
      {...props}
    />
  );
}

async function pickPerson() {
  fireEvent.change(screen.getByLabelText('Buscar persona'), { target: { value: 'usu' } });
  fireEvent.click(await screen.findByRole('option', { name: /Usuario de prueba 2/ }));
}

describe('CaseFacts en «Seguimiento»', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    clearExpedienteDetailCache();
    jest.mocked(usersApi.searchForPicker).mockResolvedValue({
      data: [{ id: 'user-2', label: 'Usuario de prueba 2', sublabel: null }],
      total: 1,
    } as never);
    jest.mocked(commercialApi.getPlanById).mockRejectedValue(new Error('404'));
    jest
      .mocked(commercialApi.getCatalogItemById)
      .mockImplementation(
        async (id) => ({ name: id === 'p1' ? 'Router WiFi' : 'TV Box' }) as never,
      );
  });

  it('dice rol y desde cuándo, con la etiqueta amigable', () => {
    render(view(followUp()));
    expect(screen.getByText('Administrador · desde el 5 de agosto')).toBeInTheDocument();
    expect(screen.queryByText('ADMIN')).toBeNull();
  });

  it('muestra plan y adicionales por nombre, nunca el identificador', async () => {
    render(
      view(
        followUp({
          interest: {
            interestedPlanId: 'plan-id-1',
            additionalProductIds: ['p1'],
            additionalServiceIds: ['s1'],
          },
        }),
      ),
    );
    expect(await screen.findByText('Plan no disponible')).toBeInTheDocument();
    expect(await screen.findByText('Router WiFi')).toBeInTheDocument();
    expect(screen.getByText('TV Box')).toBeInTheDocument();
    expect(screen.queryByText('plan-id-1')).toBeNull();
  });

  it('CA-10: cada «Cambiar» sigue a su propio permiso', () => {
    render(view(followUp({ canManageAttribution: false })));
    expect(screen.getByRole('button', { name: 'Cambiar responsable' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Cambiar origen' })).toBeNull();
  });

  it('cambia el responsable con motivo opcional', async () => {
    const value = followUp({ editing: 'responsible' });
    render(view(value));
    await pickPerson();
    fireEvent.click(screen.getByRole('button', { name: 'Guardar' }));
    await waitFor(() => expect(value.onSaved).toHaveBeenCalledWith('Responsable actualizado.'));
    expect(crmApi.updateResponsibility).toHaveBeenCalledWith('e1', {
      responsibleUserId: 'user-2',
    });
  });

  it('cambiar un origen existente exige motivo', async () => {
    const value = followUp({ editing: 'origin' });
    render(view(value));
    await pickPerson();
    fireEvent.click(screen.getByRole('button', { name: 'Guardar' }));
    expect(screen.getByText('Escribe el motivo del cambio.')).toBeInTheDocument();
    expect(crmApi.createAttribution).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText('Motivo'), { target: { value: 'corrección' } });
    fireEvent.click(screen.getByRole('button', { name: 'Guardar' }));
    await waitFor(() => expect(value.onSaved).toHaveBeenCalledWith('Origen actualizado.'));
    expect(crmApi.createAttribution).toHaveBeenCalledWith('e1', {
      actorId: 'user-2',
      acquisitionChannel: 'WEB',
      reattributionReason: 'corrección',
    });
  });

  it('«Quitar origen» conserva la revocación con motivo', async () => {
    const value = followUp({ editing: 'origin' });
    render(view(value));
    fireEvent.click(screen.getByRole('button', { name: 'Quitar origen' }));
    fireEvent.change(screen.getByLabelText('Motivo'), { target: { value: 'error' } });
    fireEvent.click(screen.getByRole('button', { name: 'Quitar origen' }));
    await waitFor(() => expect(value.onSaved).toHaveBeenCalledWith('Se quitó el origen.'));
    expect(crmApi.revokeAttribution).toHaveBeenCalledWith('e1', 'error');
  });
});
