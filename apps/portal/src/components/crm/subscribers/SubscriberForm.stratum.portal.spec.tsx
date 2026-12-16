import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import {
  CustomerSegment,
  DocumentType,
  PersonType,
  SubscriberStatus,
  VatResponsibility,
  VatTreatment,
} from '@iwana/shared';
import type { SubscriberRecord } from '@/lib/api-client';
import { SubscriberForm } from './SubscriberForm';

jest.mock('@/components/access-control/permissions-context', () => {
  const actual = jest.requireActual('@/components/access-control/permissions-context');
  const granted = new Set(['crm.subscribers.document.read']);
  return {
    ...actual,
    usePermissions: (() => {
      let ctx: Record<string, unknown> | undefined;
      return () =>
        (ctx ??= {
          ...actual.STATIC_FALLBACK_PERMISSIONS_CONTEXT,
          effectivePermissions: granted,
          hasPermission: (permission: string) => granted.has(permission),
          hasAnyPermission: (permissions: readonly string[]) =>
            permissions.some((permission) => granted.has(permission)),
        });
    })(),
  };
});
jest.mock('next/navigation', () => ({
  useRouter: (() => {
    let router: Record<string, unknown> | undefined;
    return () => (router ??= { push: jest.fn() });
  })(),
}));

function subscriberFixture(overrides: Partial<SubscriberRecord> = {}): SubscriberRecord {
  return {
    id: 'subscriber-1',
    tenantId: 'tenant-1',
    userId: null,
    personType: PersonType.NATURAL,
    customerSegment: CustomerSegment.RESIDENTIAL,
    documentType: DocumentType.CC,
    documentNumber: '123456789',
    firstName: 'Ana',
    lastName: 'Pérez',
    stratum: 3,
    birthDate: null,
    nit: null,
    nitVerificationDigit: null,
    businessName: null,
    commercialName: null,
    legalRepresentative: null,
    altContactName: null,
    altContactPhone: null,
    email: null,
    phone: null,
    contactPending: false,
    whatsapp: null,
    vatTreatment: VatTreatment.STANDARD,
    taxRegime: null,
    vatResponsibility: VatResponsibility.NO_RESPONSABLE,
    rutResponsibilities: ['R-99-PN'],
    fiscalCompleteness: { complete: true, missing: [] },
    address: null,
    neighborhood: null,
    city: null,
    department: null,
    postalCode: null,
    latitude: null,
    longitude: null,
    coverageNodeId: null,
    expedienteId: null,
    convertedAt: null,
    activatedAt: null,
    manualOverrideReason: null,
    status: SubscriberStatus.PROSPECT,
    hasLiveContracts: false,
    externalId: null,
    createdBy: null,
    createdAt: '2026-10-15T10:00:00.000Z',
    updatedAt: '2026-10-15T10:00:00.000Z',
    deletedAt: null,
    partyId: null,
    privacyRestricted: false,
    anonymizedAt: null,
    anonymizedRequestId: null,
    privacyMarks: [],
    ...overrides,
  };
}

const COMMERCIAL = 'Comercial (0 en el recibo)';
const MISSING = 'Selecciona un estrato de 1 a 6 para un cliente residencial.';
const CONFLICT = 'Comercial no aplica a un cliente residencial. Cambia primero el Segmento.';

async function choose(
  user: ReturnType<typeof userEvent.setup>,
  name: RegExp | string,
  option: string,
) {
  await user.click(screen.getByRole('combobox', { name }));
  await user.click(await screen.findByRole('option', { name: option }));
}

describe('SubscriberForm - estrato comercial', () => {
  it('edición no residencial sin estrato: Comercial queda seleccionada y guardar envía stratum null', async () => {
    const user = userEvent.setup();
    const onSave = jest.fn().mockResolvedValue(undefined);
    render(
      <SubscriberForm
        initialData={subscriberFixture({ customerSegment: CustomerSegment.SOHO, stratum: 4 })}
        onSave={onSave}
      />,
    );

    await choose(user, /estrato/i, COMMERCIAL);
    await user.click(screen.getByRole('button', { name: 'Guardar cambios' }));

    await waitFor(() => expect(onSave).toHaveBeenCalled());
    expect(onSave.mock.calls[0]![0]).toHaveProperty('stratum', null);
  });

  it('no residencial sin estrato guardado muestra Comercial seleccionada y envía null', async () => {
    const user = userEvent.setup();
    const onSave = jest.fn().mockResolvedValue(undefined);
    render(
      <SubscriberForm
        initialData={subscriberFixture({ customerSegment: CustomerSegment.PYME, stratum: null })}
        onSave={onSave}
      />,
    );

    expect(screen.getByRole('combobox', { name: /estrato/i })).toHaveTextContent('Comercial');
    await user.click(screen.getByRole('button', { name: 'Guardar cambios' }));

    await waitFor(() => expect(onSave).toHaveBeenCalled());
    expect(onSave.mock.calls[0]![0]).toHaveProperty('stratum', null);
  });

  it('residencial con estrato 1–6 envía el número', async () => {
    const user = userEvent.setup();
    const onSave = jest.fn().mockResolvedValue(undefined);
    render(<SubscriberForm initialData={subscriberFixture()} onSave={onSave} />);

    await choose(user, /estrato/i, 'Estrato 5');
    await user.click(screen.getByRole('button', { name: 'Guardar cambios' }));

    await waitFor(() => expect(onSave).toHaveBeenCalled());
    expect(onSave.mock.calls[0]![0]).toHaveProperty('stratum', 5);
  });

  it('residencial que elige Comercial ve el error en el campo y no guarda', async () => {
    const user = userEvent.setup();
    const onSave = jest.fn();
    render(<SubscriberForm initialData={subscriberFixture()} onSave={onSave} />);

    await choose(user, /estrato/i, COMMERCIAL);
    const field = screen.getByRole('combobox', { name: /estrato/i });
    expect(await screen.findByText(CONFLICT)).toBeInTheDocument();
    expect(field).toHaveAttribute('aria-invalid', 'true');

    await user.click(screen.getByRole('button', { name: 'Guardar cambios' }));
    expect(await screen.findByText(CONFLICT)).toBeInTheDocument();
    expect(onSave).not.toHaveBeenCalled();
  });

  it('al volver a Residencial sin estrato muestra el error en el campo y no guarda', async () => {
    const user = userEvent.setup();
    const onSave = jest.fn();
    render(
      <SubscriberForm
        initialData={subscriberFixture({ customerSegment: CustomerSegment.SOHO, stratum: null })}
        onSave={onSave}
      />,
    );
    expect(screen.queryByText(MISSING)).not.toBeInTheDocument();

    await choose(user, 'Segmento', 'Residencial');
    expect(await screen.findByText(MISSING)).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Guardar cambios' }));
    expect(onSave).not.toHaveBeenCalled();
    expect(screen.getByText(MISSING)).toBeInTheDocument();
  });

  it('el error desaparece al elegir un estrato 1–6', async () => {
    const user = userEvent.setup();
    render(
      <SubscriberForm
        initialData={subscriberFixture({ customerSegment: CustomerSegment.SOHO, stratum: null })}
        onSave={jest.fn()}
      />,
    );
    await choose(user, 'Segmento', 'Residencial');
    expect(await screen.findByText(MISSING)).toBeInTheDocument();

    await choose(user, /estrato/i, 'Estrato 2');
    await waitFor(() => expect(screen.queryByText(MISSING)).not.toBeInTheDocument());
  });
});
