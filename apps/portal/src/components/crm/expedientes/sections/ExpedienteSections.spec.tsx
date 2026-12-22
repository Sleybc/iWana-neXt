import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { CompletenessResult, ExpedienteRecord } from '@/lib/api-client';
import { ExpedienteSections } from './ExpedienteSections';

// Claves que la sección evalúa (ADR-120 ola 5); cada prueba negativa retira la suya.
const mockGranted = new Set<string>(['crm.expedientes.manage', 'crm.expedientes.supports.read']);
const mockPermissions = {
  status: 'ready',
  hasPermission: (permission: string) => mockGranted.has(permission),
};
jest.mock('@/components/access-control/permissions-context', () => ({
  usePermissions: () => mockPermissions,
}));

const mockCommercialInterestMount = jest.fn();

jest.mock('./IdentificationSection', () => ({
  IdentificationSection: () => <div>Mock identificación</div>,
}));

jest.mock('./ContactSection', () => ({
  ContactSection: () => <div>Mock contacto</div>,
}));

jest.mock('./LocationSection', () => ({
  LocationSection: () => <div>Mock ubicación</div>,
}));

jest.mock('./CommercialInterestSection', () => ({
  CommercialInterestSection: () => {
    const React = require('react') as typeof import('react');
    React.useEffect(() => {
      mockCommercialInterestMount();
    }, []);
    return <div>Mock interés comercial</div>;
  },
}));

jest.mock('./TechnicalFeasibilitySection', () => ({
  TechnicalFeasibilitySection: () => <div>Mock viabilidad técnica</div>,
}));

jest.mock('./LegalConsentSection', () => ({
  LegalConsentSection: () => <div>Mock cumplimiento legal</div>,
}));

jest.mock('./DocumentSupportSection', () => ({
  DocumentSupportSection: () => <div>Mock soportes documentales</div>,
}));

describe('ExpedienteSections', () => {
  const expediente = {
    id: 'expediente-1',
    documentSupports: {},
    privacyRestricted: false,
  } as unknown as ExpedienteRecord;

  const completeness: CompletenessResult = {
    commercial: 50,
    legal: 100,
    technical: 100,
    operational: 30,
    overall: 60,
    sectionCompleteness: [
      {
        key: 'identification',
        label: 'Identificación',
        percentage: 0,
        completedFields: 0,
        totalFields: 4,
        missingFields: [],
      },
      {
        key: 'contact',
        label: 'Contacto',
        percentage: 60,
        completedFields: 3,
        totalFields: 5,
        missingFields: [],
      },
      {
        key: 'address',
        label: 'Dirección',
        percentage: 100,
        completedFields: 5,
        totalFields: 5,
        missingFields: [],
      },
      {
        key: 'customerInterest',
        label: 'Interés del cliente',
        percentage: 50,
        completedFields: 2,
        totalFields: 4,
        missingFields: [],
      },
      {
        key: 'technicalFeasibility',
        label: 'Viabilidad técnica',
        percentage: 100,
        completedFields: 5,
        totalFields: 5,
        missingFields: [],
      },
      {
        key: 'legalCompliance',
        label: 'Cumplimiento legal',
        percentage: 100,
        completedFields: 3,
        totalFields: 3,
        missingFields: [],
      },
      {
        key: 'documentSupport',
        label: 'Soportes documentales',
        percentage: 0,
        completedFields: 0,
        totalFields: 2,
        missingFields: [],
      },
    ],
  };

  beforeEach(() => {
    mockCommercialInterestMount.mockClear();
    mockGranted.add('crm.expedientes.manage');
    mockGranted.add('crm.expedientes.supports.read');
  });

  const renderSections = () =>
    render(
      <ExpedienteSections
        expediente={expediente}
        completeness={completeness}
        draftValues={{}}
        onDraftChange={jest.fn()}
        onSaveSection={jest.fn()}
        onCandidateTechnologyToggle={jest.fn()}
        lockedSections={new Set()}
        onUnlockIdentification={jest.fn()}
        savingSection={null}
        actionMessage={null}
        actionMessageTone="info"
        onDocumentSupportSaved={jest.fn()}
      />,
    );

  it.each(['contact', 'legal_consent', 'document_support'] as const)(
    'al pedir la sección %s enfoca su encabezado y avisa',
    async (section) => {
      const onSectionFocused = jest.fn();
      render(
        <ExpedienteSections
          expediente={expediente}
          completeness={completeness}
          draftValues={{}}
          onDraftChange={jest.fn()}
          onSaveSection={jest.fn()}
          onCandidateTechnologyToggle={jest.fn()}
          lockedSections={new Set()}
          onUnlockIdentification={jest.fn()}
          savingSection={null}
          actionMessage={null}
          actionMessageTone="info"
          onDocumentSupportSaved={jest.fn()}
          focusSection={section}
          onSectionFocused={onSectionFocused}
        />,
      );

      await waitFor(() => expect(onSectionFocused).toHaveBeenCalled());
      if (section === 'contact') {
        expect(document.activeElement?.closest('[data-expediente-section]')).toHaveAttribute(
          'data-expediente-section',
          'contact',
        );
        expect(document.activeElement?.tagName).toBe('H3');
      } else {
        expect(document.activeElement).toHaveAttribute('id', `section-header-${section}`);
        expect(document.activeElement).toHaveAttribute('aria-expanded', 'true');
      }
    },
  );

  it('sin crm.expedientes.supports.read no muestra la sección de soportes documentales', () => {
    mockGranted.delete('crm.expedientes.supports.read');
    renderSections();

    expect(screen.queryByRole('button', { name: /Soportes documentales/ })).toBeNull();
    expect(screen.getByRole('button', { name: /Cumplimiento legal/ })).toBeInTheDocument();
  });

  it('con crm.expedientes.supports.read muestra la sección de soportes documentales', () => {
    renderSections();

    expect(screen.getByRole('button', { name: /Soportes documentales/ })).toBeInTheDocument();
  });

  it('sin crm.expedientes.manage no ofrece guardar cambios', () => {
    mockGranted.delete('crm.expedientes.manage');
    renderSections();

    expect(screen.queryByRole('button', { name: /Guardar/ })).toBeNull();
  });

  it('should mostrar prioridad visual por sección según el avance', () => {
    render(
      <ExpedienteSections
        expediente={expediente}
        completeness={completeness}
        draftValues={{}}
        onDraftChange={jest.fn()}
        onSaveSection={jest.fn(async () => undefined)}
        onCandidateTechnologyToggle={jest.fn()}
        lockedSections={new Set()}
        onUnlockIdentification={jest.fn()}
        savingSection={null}
        actionMessage={null}
        actionMessageTone="info"
        onDocumentSupportSaved={jest.fn(async () => undefined)}
      />,
    );

    expect(screen.getByText('Pendiente')).toBeInTheDocument();
    expect(screen.getByText('En progreso')).toBeInTheDocument();
    expect(screen.getAllByText('Completa').length).toBeGreaterThan(0);
  });

  it('muestra soportes cargados aunque estén pendientes de aprobación', () => {
    render(
      <ExpedienteSections
        expediente={{
          ...expediente,
          documentSupports: {
            identity_document: { versions: [{ status: 'UPLOADED' }] },
            utility_bill: { versions: [{ status: 'UPLOADED' }] },
          },
        }}
        completeness={completeness}
        draftValues={{}}
        onDraftChange={jest.fn()}
        onSaveSection={jest.fn()}
        onCandidateTechnologyToggle={jest.fn()}
        lockedSections={new Set()}
        onUnlockIdentification={jest.fn()}
        savingSection={null}
        actionMessage={null}
        actionMessageTone="info"
        onDocumentSupportSaved={jest.fn()}
      />,
    );

    expect(screen.getByRole('button', { name: /Soportes documentales/ })).toHaveTextContent('100%');
    expect(screen.getByText('4 de 7 completadas')).toBeInTheDocument();
  });

  it('usa tokens iWana en el shell y en el guardado de las secciones', () => {
    render(
      <ExpedienteSections
        expediente={expediente}
        completeness={completeness}
        draftValues={{}}
        onDraftChange={jest.fn()}
        onSaveSection={jest.fn(async () => undefined)}
        onCandidateTechnologyToggle={jest.fn()}
        lockedSections={new Set()}
        onUnlockIdentification={jest.fn()}
        savingSection={null}
        actionMessage={null}
        actionMessageTone="info"
        onDocumentSupportSaved={jest.fn(async () => undefined)}
      />,
    );

    const sectionShell = screen.getByText('Mock identificación').closest('div.rounded-2xl');
    const saveButton = screen.getAllByRole('button', { name: 'Guardar cambios' })[0];

    expect(sectionShell).not.toBeNull();
    expect(sectionShell).toHaveClass('border-line');
    // v2.53 (§2.3, §3.3): la tarjeta en reposo lleva `soft`
    expect(sectionShell).toHaveClass('shadow-iwana-soft');
    expect(saveButton).toHaveClass('bg-iwana-primary');
    // v2.53 (§3.1, «Suave»): el botón vuelve a ser píldora (`rounded-xl` → `rounded-full`)
    expect(saveButton).toHaveClass('rounded-full');
    expect(saveButton).not.toHaveClass('rounded-xl');
  });

  it('habilita «Guardar cambios» solo en la sección con cambios y ofrece «Descartar»', () => {
    const onDiscard = jest.fn();
    render(
      <ExpedienteSections
        expediente={expediente}
        completeness={completeness}
        draftValues={{}}
        onDraftChange={jest.fn()}
        onSaveSection={jest.fn(async () => undefined)}
        dirtySections={new Set(['contact'])}
        onDiscardSection={onDiscard}
        onCandidateTechnologyToggle={jest.fn()}
        lockedSections={new Set()}
        onUnlockIdentification={jest.fn()}
        savingSection={null}
        actionMessage={null}
        actionMessageTone="info"
        onDocumentSupportSaved={jest.fn(async () => undefined)}
      />,
    );

    const saves = screen.getAllByRole('button', { name: 'Guardar cambios' });
    expect(saves.filter((button) => !(button as HTMLButtonElement).disabled)).toHaveLength(1);
    const discard = screen.getAllByRole('button', { name: 'Descartar' });
    expect(discard).toHaveLength(1);
    fireEvent.click(discard[0]!);
    expect(onDiscard).toHaveBeenCalledWith('contact');
  });

  it('conserva montada la sección de interés al cerrarla y reabrirla', async () => {
    render(
      <ExpedienteSections
        expediente={expediente}
        completeness={completeness}
        draftValues={{}}
        onDraftChange={jest.fn()}
        onSaveSection={jest.fn(async () => undefined)}
        onCandidateTechnologyToggle={jest.fn()}
        lockedSections={new Set()}
        onUnlockIdentification={jest.fn()}
        savingSection={null}
        actionMessage={null}
        actionMessageTone="info"
        onDocumentSupportSaved={jest.fn(async () => undefined)}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: /Interés del cliente 50%/ }));
    await waitFor(() => expect(mockCommercialInterestMount).toHaveBeenCalledTimes(1));

    fireEvent.click(screen.getByRole('button', { name: 'Contraer sección Interés del cliente' }));
    await waitFor(() => {
      expect(screen.getByRole('button', { name: /Interés del cliente 50%/ })).toBeInTheDocument();
    });
    fireEvent.click(screen.getByRole('button', { name: /Interés del cliente 50%/ }));

    expect(mockCommercialInterestMount).toHaveBeenCalledTimes(1);
  });

  it('no monta controles ni datos personales cuando la oportunidad está bloqueada', () => {
    render(
      <ExpedienteSections
        expediente={{ ...expediente, privacyRestricted: true } as ExpedienteRecord}
        completeness={completeness}
        draftValues={{}}
        onDraftChange={jest.fn()}
        onSaveSection={jest.fn(async () => undefined)}
        onCandidateTechnologyToggle={jest.fn()}
        lockedSections={new Set()}
        onUnlockIdentification={jest.fn()}
        savingSection={null}
        actionMessage={null}
        actionMessageTone="info"
        onDocumentSupportSaved={jest.fn(async () => undefined)}
      />,
    );

    expect(screen.getByRole('status')).toHaveTextContent('Datos bloqueados');
    expect(screen.queryByRole('button', { name: 'Guardar cambios' })).not.toBeInTheDocument();
    expect(screen.queryByText('Mock identificación')).not.toBeInTheDocument();
  });

  it('restringe la sección cuando falta el indicador de privacidad', () => {
    const expedienteSinIndicador = {
      id: expediente.id,
      documentSupports: expediente.documentSupports,
    } as unknown as ExpedienteRecord;

    render(
      <ExpedienteSections
        expediente={expedienteSinIndicador}
        completeness={completeness}
        draftValues={{}}
        onDraftChange={jest.fn()}
        onSaveSection={jest.fn(async () => undefined)}
        onCandidateTechnologyToggle={jest.fn()}
        lockedSections={new Set()}
        onUnlockIdentification={jest.fn()}
        savingSection={null}
        actionMessage={null}
        actionMessageTone="info"
        onDocumentSupportSaved={jest.fn(async () => undefined)}
      />,
    );

    expect(screen.getByRole('status')).toHaveTextContent('Datos bloqueados');
    expect(screen.queryByRole('button', { name: 'Guardar cambios' })).not.toBeInTheDocument();
    expect(screen.queryByText('Mock identificación')).not.toBeInTheDocument();
  });

  it('muestra marcadores de anonimización en lugar de formularios editables', () => {
    render(
      <ExpedienteSections
        expediente={
          {
            ...expediente,
            privacyRestricted: false,
            anonymizedAt: '2026-10-01T12:00:00.000Z',
            anonymizedRequestId: 'request-1',
          } as ExpedienteRecord
        }
        completeness={completeness}
        draftValues={{}}
        onDraftChange={jest.fn()}
        onSaveSection={jest.fn(async () => undefined)}
        onCandidateTechnologyToggle={jest.fn()}
        lockedSections={new Set()}
        onUnlockIdentification={jest.fn()}
        savingSection={null}
        actionMessage={null}
        actionMessageTone="info"
        onDocumentSupportSaved={jest.fn(async () => undefined)}
      />,
    );

    expect(screen.getByRole('heading', { name: 'Datos de la oportunidad' })).toBeInTheDocument();
    expect(screen.getAllByText('Anonimizado')).toHaveLength(10);
    expect(screen.queryByText('Mock identificación')).not.toBeInTheDocument();
  });
});
