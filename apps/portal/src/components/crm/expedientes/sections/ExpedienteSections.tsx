'use client';

import { useEffect, useState } from 'react';
import { AccessPermissionKey } from '@iwana/shared';
import {
  Panel,
  Alert,
  AlertTitle,
  Badge,
  Button,
  Card,
  CardContent,
  CardHeader,
  DescriptionItem,
  DescriptionList,
  SectionAccordion,
  SectionHeader,
} from '@iwana/ui';
import { FolderOpen } from 'lucide-react';
import type { CompletenessResult, ExpedienteRecord } from '@/lib/api-client';
import { usePermissions } from '@/components/access-control/permissions-context';
import { privacyDisplayValue } from '@/components/privacy/privacy-display';
import {
  SECTIONS,
  calculateDocumentSupportCompletion,
  calculateSectionCompletion,
  getBackendSectionCompletion,
  getSectionCompletionFields,
  getSectionPayloadFields,
  getSectionRenderFields,
  isExpedienteStratumRequired,
  getIdentificationRelevantFields,
  getCandidateTechnologiesFromDraft,
  EMPTY_VALUE,
} from './constants';
import type { DraftValues, SectionId } from './types';
import { IdentificationSection } from './IdentificationSection';
import { ContactSection } from './ContactSection';
import { LocationSection } from './LocationSection';
import { CommercialInterestSection } from './CommercialInterestSection';
import { TechnicalFeasibilitySection } from './TechnicalFeasibilitySection';
import { LegalConsentSection } from './LegalConsentSection';
import { DocumentSupportSection } from './DocumentSupportSection';

interface ExpedienteSectionsProps {
  tenantScope?: string;
  expediente: ExpedienteRecord;
  completeness: CompletenessResult | null;
  draftValues: DraftValues;
  onDraftChange: (field: string, value: string) => void;
  onSaveSection: (section: SectionId) => Promise<void>;
  /**
   * Secciones con cambios sin guardar. Si se pasa, «Guardar cambios» solo se habilita en ellas y
   * aparece «Descartar» (mismo patrón que la ficha del suscriptor). Sin él, el botón queda activo.
   */
  dirtySections?: ReadonlySet<SectionId>;
  onDiscardSection?: (section: SectionId) => void;
  onCandidateTechnologyToggle: (technology: string, checked: boolean) => void;
  technicalInvalidFields?: readonly string[];
  lockedSections: Set<SectionId>;
  onUnlockIdentification: () => void;
  savingSection: SectionId | null;
  actionMessage: string | null;
  actionMessageTone: 'success' | 'error' | 'info';
  onDocumentSupportSaved: () => Promise<void>;
  /** Sección a la que llevar al usuario: desplaza, abre el acordeón y enfoca su encabezado. */
  focusSection?: SectionId | 'document_support' | null;
  onSectionFocused?: () => void;
}

export function ExpedienteSections({
  tenantScope,
  expediente,
  completeness,
  draftValues,
  onDraftChange,
  onSaveSection,
  dirtySections,
  onDiscardSection,
  onCandidateTechnologyToggle,
  technicalInvalidFields,
  lockedSections,
  onUnlockIdentification,
  savingSection,
  actionMessage,
  actionMessageTone,
  onDocumentSupportSaved,
  focusSection = null,
  onSectionFocused,
}: ExpedienteSectionsProps) {
  const { hasPermission } = usePermissions();
  const canReadSupports = hasPermission(AccessPermissionKey.CRM_EXPEDIENTES_SUPPORTS_READ);
  const [leftAccordionOpenIds, setLeftAccordionOpenIds] = useState<Set<string>>(new Set());

  useEffect(() => {
    if (!focusSection) return;
    const accordion = ['commercial_interest', 'legal_consent', 'document_support'].includes(
      focusSection,
    );
    if (accordion && !leftAccordionOpenIds.has(focusSection)) {
      setLeftAccordionOpenIds((current) => new Set(current).add(focusSection));
      return;
    }
    // La tarjeta se enfoca por su título; en el acordeón, por su botón de cabecera.
    const heading = accordion
      ? document.getElementById(`section-header-${focusSection}`)
      : document.querySelector<HTMLElement>(`[data-expediente-section="${focusSection}"] h3`);
    if (heading) {
      if (!heading.matches('button')) heading.tabIndex = -1;
      heading.scrollIntoView?.({ block: 'start' });
      heading.focus({ preventScroll: true });
    }
    onSectionFocused?.();
  }, [focusSection, leftAccordionOpenIds, onSectionFocused]);

  if (expediente.privacyRestricted !== false) {
    return <Alert variant="warning">Datos bloqueados</Alert>;
  }

  if (expediente.anonymizedAt) {
    const fields = [
      'Nombre o razón social',
      'Documento',
      'Contacto principal',
      'Teléfono principal',
      'Correo principal',
      'Dirección',
      'Municipio',
      'Departamento',
      'Código postal',
      'Coordenadas',
    ];

    return (
      <Panel title="Datos de la oportunidad">
        <div className="@container">
          <DescriptionList>
            {fields.map((label) => (
              <DescriptionItem key={label} label={label}>
                {privacyDisplayValue(null, { anonymizedAt: expediente.anonymizedAt })}
              </DescriptionItem>
            ))}
          </DescriptionList>
        </div>
      </Panel>
    );
  }

  const effectivePersonType = draftValues.personType || null;

  const sectionCompletionById = SECTIONS.reduce<Record<string, number>>((accumulator, section) => {
    const backendCompletion = getBackendSectionCompletion(
      completeness?.sectionCompleteness,
      section.id as SectionId,
    );

    if (backendCompletion !== null) {
      accumulator[section.id] = backendCompletion;
      return accumulator;
    }

    const completionFields = getSectionCompletionFields(
      section.id as SectionId,
      expediente.personType,
      expediente.customerSegment,
    );
    accumulator[section.id] = calculateSectionCompletion(completionFields, draftValues);
    return accumulator;
  }, {});

  const documentUploadProgress = calculateDocumentSupportCompletion(
    effectivePersonType,
    expediente.documentSupports,
  );
  const completedSections = [...SECTIONS.map((section) => section.id), 'document_support'].filter(
    (sectionId) =>
      (sectionId === 'document_support'
        ? documentUploadProgress
        : (sectionCompletionById[sectionId] ?? 0)) >= 100,
  ).length;

  const totalSections = SECTIONS.length + 1;

  const completedCoreSections = SECTIONS.filter(
    (s) => (sectionCompletionById[s.id] ?? 0) >= 100,
  ).length;

  const getSectionPriorityLabel = (completionPct: number): string => {
    if (completionPct >= 100) return 'Completa';
    if (completionPct === 0) return 'Pendiente';
    return 'En progreso';
  };

  const getSectionPriorityVariant = (priority: string) =>
    priority === 'Pendiente' ? 'neutral' : priority === 'En progreso' ? 'warning' : 'success';

  const renderSectionContent = (sectionId: SectionId) => {
    switch (sectionId) {
      case 'identification':
        return (
          <IdentificationSection
            draftValues={draftValues}
            onChange={onDraftChange}
            saving={savingSection === 'identification'}
            onSave={() => onSaveSection('identification')}
            documentRestricted={expediente.documentNumberRestricted === true}
          />
        );
      case 'contact':
        return (
          <ContactSection
            draftValues={draftValues}
            onChange={onDraftChange}
            saving={savingSection === 'contact'}
            onSave={() => onSaveSection('contact')}
          />
        );
      case 'location':
        return (
          <LocationSection
            draftValues={draftValues}
            onChange={onDraftChange}
            saving={savingSection === 'location'}
            onSave={() => onSaveSection('location')}
            stratumRequired={isExpedienteStratumRequired(
              expediente.personType,
              expediente.customerSegment,
            )}
          />
        );
      case 'commercial_interest':
        return (
          <CommercialInterestSection
            {...(tenantScope ? { tenantScope } : {})}
            draftValues={draftValues}
            onChange={onDraftChange}
            saving={savingSection === 'commercial_interest'}
            onSave={() => onSaveSection('commercial_interest')}
          />
        );
      case 'technical_feasibility':
        return (
          <TechnicalFeasibilitySection
            draftValues={draftValues}
            onChange={onDraftChange}
            onCandidateTechnologyToggle={onCandidateTechnologyToggle}
            invalidFields={technicalInvalidFields ?? []}
            saving={savingSection === 'technical_feasibility'}
            onSave={() => onSaveSection('technical_feasibility')}
          />
        );
      case 'legal_consent':
        return (
          <LegalConsentSection
            draftValues={draftValues}
            onChange={onDraftChange}
            saving={savingSection === 'legal_consent'}
            onSave={() => onSaveSection('legal_consent')}
          />
        );
      default:
        return null;
    }
  };

  const buildSectionItem = (sectionId: SectionId) => {
    const section = SECTIONS.find((s) => s.id === sectionId)!;
    const Icon = section.icon;
    const sectionContent = renderSectionContent(sectionId);

    const progressValue = sectionCompletionById[section.id];
    const completionPct = progressValue != null ? progressValue : 0;

    return {
      id: section.id,
      label: section.label,
      description: `${section.description} · Prioridad: ${getSectionPriorityLabel(completionPct)}`,
      icon: <Icon className="size-5" />,
      progress: completionPct,
      children: (
        <>
          {sectionContent}
          {sectionId !== 'identification' || !lockedSections.has('identification') ? (
            <div className="mt-4 flex flex-wrap justify-end gap-2">
              <SectionSaveActions
                sectionId={sectionId}
                saving={savingSection === sectionId}
                dirty={dirtySections ? dirtySections.has(sectionId) : undefined}
                onSave={() => onSaveSection(sectionId)}
                onDiscard={onDiscardSection ? () => onDiscardSection(sectionId) : undefined}
              />
            </div>
          ) : null}
        </>
      ),
    };
  };

  const leftAccordionItems = [
    ...['commercial_interest', 'legal_consent'].map((id) => buildSectionItem(id as SectionId)),
    // Los soportes incluyen escaneos de identidad: solo con `crm.expedientes.supports.read`.
    ...(canReadSupports
      ? [
          {
            id: 'document_support',
            label: 'Soportes documentales',
            description: 'Avance de carga de las evidencias requeridas para la oportunidad.',
            icon: <FolderOpen className="h-5 w-5" />,
            progress: documentUploadProgress,
            children: (
              <DocumentSupportSection
                expedienteId={expediente.id}
                personType={effectivePersonType}
                onSaved={onDocumentSupportSaved}
              />
            ),
          },
        ]
      : []),
  ];

  const renderSectionCard = (sectionId: SectionId) => {
    const section = SECTIONS.find((s) => s.id === sectionId)!;
    const Icon = section.icon;
    const completionPct = sectionCompletionById[section.id] ?? 0;
    const priorityLabel = getSectionPriorityLabel(completionPct);
    const sectionContent = renderSectionContent(sectionId);
    const showSaveButton = true;

    return (
      <Card key={sectionId} data-expediente-section={sectionId} className="scroll-mt-24">
        <CardHeader className="items-center">
          <SectionHeader
            className="min-w-0 flex-1"
            icon={Icon}
            title={section.label}
            description={section.description}
            headingLevel={3}
            size="sm"
            tone="secondary"
          />
          <div className="flex items-center gap-2">
            <span className="text-xs font-semibold tabular-nums text-iwana-secondary-700 dark:text-iwana-secondary-400">
              {completionPct}%
            </span>
            <Badge variant={getSectionPriorityVariant(priorityLabel)}>{priorityLabel}</Badge>
          </div>
        </CardHeader>
        <CardContent>
          {sectionContent}
          {showSaveButton && (
            <div className="mt-4 flex flex-wrap justify-end gap-2">
              <SectionSaveActions
                sectionId={sectionId}
                saving={savingSection === sectionId}
                dirty={dirtySections ? dirtySections.has(sectionId) : undefined}
                onSave={() => onSaveSection(sectionId)}
                onDiscard={onDiscardSection ? () => onDiscardSection(sectionId) : undefined}
              />
            </div>
          )}
        </CardContent>
      </Card>
    );
  };

  return (
    <div className="space-y-6">
      {actionMessage ? (
        <Alert
          variant={actionMessageTone}
          live={actionMessageTone === 'error' ? 'assertive' : 'polite'}
        >
          <AlertTitle>{actionMessage}</AlertTitle>
        </Alert>
      ) : null}

      {/* Cabecera de progreso */}
      <Card>
        <CardContent className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-lg font-semibold text-iwana-primary dark:text-white/90">
              Secciones de la oportunidad
            </h2>
            <p className="text-sm text-iwana-neutral-700 dark:text-iwana-neutral-400">
              Completa cada bloque según avance el caso, incluyendo soportes documentales.
            </p>
          </div>
          <div className="text-right">
            <span className="text-xs font-medium text-iwana-neutral-700 dark:text-iwana-neutral-400">
              Progreso
            </span>
            <p className="text-lg font-semibold text-iwana-secondary-700 dark:text-iwana-secondary">
              {completedSections} de {totalSections} completadas
            </p>
            <p className="text-xs text-iwana-neutral-700 dark:text-iwana-neutral-400">
              Núcleo: {completedCoreSections} de {SECTIONS.length} + documental
            </p>
          </div>
        </CardContent>
      </Card>

      {/* Grid 2 columnas */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Columna izquierda: Identificación + Contacto + acordeón comercial/legal */}
        <div className="space-y-4">
          {renderSectionCard('identification')}
          {renderSectionCard('contact')}
          <SectionAccordion
            variant="card"
            keepMounted
            items={leftAccordionItems}
            openIds={leftAccordionOpenIds}
            onOpenIdsChange={(ids) => setLeftAccordionOpenIds(new Set(ids))}
          />
        </div>

        {/* Columna derecha: Dirección + Viabilidad técnica como tarjetas */}
        <div className="space-y-4">
          {renderSectionCard('location')}
          {renderSectionCard('technical_feasibility')}
        </div>
      </div>
    </div>
  );
}

/** «Descartar» (con cambios) y «Guardar cambios», habilitado solo con cambios pendientes. */
function SectionSaveActions({
  saving,
  dirty,
  onSave,
  onDiscard,
}: {
  sectionId: SectionId;
  saving: boolean;
  /** Ausente: el botón queda siempre habilitado (comportamiento previo). */
  dirty: boolean | undefined;
  onSave: () => void;
  onDiscard: (() => void) | undefined;
}) {
  // Guardar una sección exige `crm.expedientes.manage`; sin ella la sección queda de solo lectura.
  const canManage = usePermissions().hasPermission(AccessPermissionKey.CRM_EXPEDIENTES_MANAGE);
  if (!canManage) return null;
  return (
    <>
      {dirty && onDiscard ? (
        <Button type="button" variant="ghost" disabled={saving} onClick={onDiscard}>
          Descartar
        </Button>
      ) : null}
      <Button
        type="button"
        variant="primary"
        loading={saving}
        disabled={dirty === false || saving}
        onClick={onSave}
      >
        {saving ? 'Guardando sección...' : 'Guardar cambios'}
      </Button>
    </>
  );
}
