import { render, screen, within } from '@testing-library/react';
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
import { SubscriberHeader } from './SubscriberHeader';

// Encabezado compacto de la ficha (spec 2026-11-10 UISP, CA-7 y §8): todo en pocas filas.

function subscriber(overrides: Partial<SubscriberRecord> = {}): SubscriberRecord {
  return {
    id: 'subscriber-1',
    tenantId: 'tenant-1',
    userId: null,
    personType: PersonType.NATURAL,
    customerSegment: CustomerSegment.RESIDENTIAL,
    documentType: DocumentType.CC,
    documentNumber: '1000000001',
    firstName: 'Titular',
    lastName: 'Sintético',
    stratum: 3,
    birthDate: null,
    nit: null,
    nitVerificationDigit: null,
    businessName: null,
    commercialName: null,
    legalRepresentative: null,
    altContactName: null,
    altContactPhone: null,
    email: 'titular@example.test',
    phone: '3000000001',
    contactPending: false,
    whatsapp: null,
    vatTreatment: VatTreatment.STANDARD,
    taxRegime: 'COMMON',
    vatResponsibility: null,
    rutResponsibilities: [],
    fiscalCompleteness: {
      complete: false,
      missing: ['VAT_RESPONSIBILITY', 'RUT_RESPONSIBILITIES'],
    },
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
    createdAt: '2026-10-17T10:00:00.000Z',
    updatedAt: '2026-10-17T10:00:00.000Z',
    deletedAt: null,
    partyId: null,
    privacyRestricted: false,
    anonymizedAt: null,
    anonymizedRequestId: null,
    privacyMarks: [],
    ...overrides,
  } as SubscriberRecord;
}

const register = [{ id: 'pago' as const, label: 'Pago', onSelect: jest.fn() }];

function renderHeader(overrides: Partial<SubscriberRecord> = {}, onComplete = jest.fn()) {
  return render(
    <SubscriberHeader
      subscriber={subscriber(overrides)}
      onChangeStatus={jest.fn()}
      onAddContact={jest.fn()}
      onCompleteFiscalData={onComplete}
      registerActions={register}
    />,
  );
}

describe('SubscriberHeader compacto', () => {
  it('pone migas, título, estado, tipo de persona y acciones en la cabecera', () => {
    renderHeader();
    // EntityHeader: el nombre es el h1 de la ficha y «Suscriptores» es la miga que vuelve al listado.
    expect(
      screen.getByRole('heading', { level: 1, name: /Titular Sintético/ }),
    ).toBeInTheDocument();
    const header = screen.getByRole('banner');
    expect(within(header).getByRole('link', { name: 'Suscriptores' })).toHaveAttribute(
      'href',
      '/dashboard/crm/subscribers',
    );
    expect(within(header).getByText('Natural · Residencial', { exact: false })).toBeInTheDocument();
    expect(within(header).getByRole('button', { name: 'Registrar' })).toBeInTheDocument();
    expect(within(header).getByRole('button', { name: 'Más acciones' })).toBeInTheDocument();
  });

  it('las etiquetas de la ficha pasan a varias líneas sin recortarse', () => {
    renderHeader({
      tags: [{ id: 'tag-1', name: 'Etiqueta sintética', color: '#2563EB' }],
    } as Partial<SubscriberRecord>);
    const list = screen.getByRole('list', { name: 'Etiquetas' });
    expect(list).toHaveClass('flex-wrap', 'overflow-visible', '[&>li>span]:max-w-full');
    expect(list).not.toHaveClass('flex-nowrap', 'overflow-hidden');
    expect(list.parentElement).toHaveClass('flex-wrap');
  });

  it('no repite el aviso de IVA mientras la franja pide IVA o RUT', () => {
    renderHeader();
    expect(screen.queryByText('Responsabilidad de IVA', { selector: 'dt' })).toBeNull();
  });

  it('resume los datos fiscales en una línea sin perder los términos', () => {
    renderHeader({
      fiscalCompleteness: { complete: false, missing: ['LEGAL_REPRESENTATIVE'] },
    } as Partial<SubscriberRecord>);
    const dl = screen.getByText('Responsabilidad de IVA', { selector: 'dt' }).closest('dl')!;
    expect(dl.className).toContain('flex');
    expect(
      within(dl).getByText('Responsabilidades del RUT', { selector: 'dt' }),
    ).toBeInTheDocument();
  });

  it('el aviso de faltantes es un banner de una línea con detalle plegable y botón', async () => {
    const user = userEvent.setup();
    const onComplete = jest.fn();
    renderHeader({}, onComplete);
    const alert = screen
      .getByText('Faltan datos fiscales para activar o contratar')
      .closest('[role="status"]') as HTMLElement;
    const summary = within(alert).getByText('Ver qué falta (2)');
    expect(summary.tagName).toBe('SUMMARY');
    expect(
      within(alert)
        .getAllByRole('listitem')
        .map((item) => item.textContent),
    ).toEqual(['Responsabilidad de IVA', 'Responsabilidades del RUT']);
    await user.click(within(alert).getByRole('button', { name: 'Completar datos fiscales' }));
    expect(onComplete).toHaveBeenCalledTimes(1);
  });

  it('el motivo de la acción deshabilitada sigue asociado y accesible', () => {
    renderHeader({
      status: SubscriberStatus.ACTIVE,
      fiscalCompleteness: { complete: true, missing: [] },
    });
    const suspend = screen.getByRole('button', { name: 'Suspender servicios' });
    expect(suspend).toBeDisabled();
    expect(suspend).toHaveAccessibleDescription('No hay servicios activos para suspender.');
  });

  it('los controles del encabezado usan el tamaño táctil del Button (44 px en puntero grueso)', () => {
    renderHeader({ contactPending: true, status: SubscriberStatus.LEAD });
    for (const name of ['Registrar', 'Más acciones', 'Agregar contacto', 'Cambiar estado']) {
      expect(screen.getByRole('button', { name })).toHaveClass('pointer-coarse:h-11');
    }
    expect(screen.getByRole('button', { name: 'Completar datos fiscales' })).toHaveClass(
      'pointer-coarse:h-11',
    );
    expect(screen.getByText('Ver qué falta (2)', { exact: false }).className).toContain('min-h-11');
  });

  it('la miga «Suscriptores» declara objetivo táctil de 44 px', () => {
    renderHeader();
    expect(screen.getByRole('link', { name: 'Suscriptores' })).toHaveClass(
      'pointer-coarse:min-h-11',
    );
  });

  it('P1 móvil: las acciones envuelven y «Más acciones» no sale del ancho a 390 px', () => {
    renderHeader({ status: SubscriberStatus.ACTIVE });
    const more = screen.getByRole('button', { name: 'Más acciones' });
    // jsdom no calcula el layout: se verifica la receta de EntityHeader (E3), que la cadena de
    // contenedores hasta las acciones envuelva (`flex-wrap`) en lugar de empujar fuera del viewport.
    let node: HTMLElement | null = more.parentElement;
    let wraps = false;
    while (node && !node.matches('header')) {
      if (node.classList.contains('flex-wrap') && node.classList.contains('shrink-0')) wraps = true;
      node = node.parentElement;
    }
    expect(wraps).toBe(true);
  });
});
