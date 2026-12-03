'use client';

import { useState } from 'react';
import { AccessPermissionKey } from '@iwana/shared';
import { Button, SectionAccordion } from '@iwana/ui';
import { FolderOpen } from 'lucide-react';
import type { CompletenessResult, ExpedienteRecord } from '@/lib/api-client';
import { usePermissions } from '@/components/access-control/permissions-context';
import { PortalAlert } from '@/components/shared/portal-ui';
import { privacyDisplayValue } from '@/components/privacy/privacy-display';
import {
  SECTIONS,
  calculateDocumentSupportCompletion,
  calculateSectionCompletion,
  getBackendSectionCompletion,
  getSectionCompletionFields,
  getSectionPayloadFields,
  getSectionRenderFields,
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
  lockedSections: Set<SectionId>;
  onUnlockIdentification: () => void;
  savingSection: SectionId | null;
  actionMessage: string | null;
  actionMessageTone: 'success' | 'error' | 'info';
  onDocumentSupportSaved: () => Promise<void>;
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
  lockedSections,
  onUnlockIdentification,
  savingSection,
  actionMessage,
  actionMessageTone,
  onDocumentSupportSaved,
}: ExpedienteSectionsProps) {
  const { hasPermission } = usePermissions();
  const canReadSupports = hasPermission(AccessPermissionKey.CRM_EXPEDIENTES_SUPPORTS_READ);
  const [leftAccordionOpenIds, setLeftAccordionOpenIds] = useState<Set<string>>(new Set());

  if (expediente.privacyRestricted !== false) {
    return (
      <div
        role="status"
        className="rounded-2xl border border-amber-200 bg-amber-50 p-5 text-sm text-amber-800 dark:border-amber-900/40 dark:bg-amber-900/20 dark:text-amber-200"
      >
        Datos bloqueados
      </div>
    );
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
      <section
        aria-labelledby="expediente-anonymized-data-title"
        className="rounded-2xl border border-gray-100 bg-white p-5 shadow-iwana-soft dark:border-dark-border dark:bg-dark-surface-2"
      >
        <h2
          id="expediente-anonymized-data-title"
          className="text-lg font-semibold text-gray-900 dark:text-white"
        >
          Datos de la oportunidad
        </h2>
        <dl className="mt-4 grid gap-4 sm:grid-cols-2">
          {fields.map((label) => (
            <div key={label}>
              <dt className="text-xs font-medium text-gray-500 dark:text-gray-400">{label}</dt>
              <dd className="mt-1 text-sm text-gray-800 dark:text-gray-200">
                {privacyDisplayValue(null, { anonymizedAt: expediente.anonymizedAt })}
              </dd>
            </div>
          ))}
        </dl>
      </section>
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
      effectivePersonType,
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

  const getSectionPriorityClassName = (priority: string): string => {
    if (priority === 'Pendiente') {
      return 'border-gray-200 bg-gray-50 text-gray-700 dark:border-dark-border dark:bg-dark-surface-3 dark:text-gray-300';
    }
    if (priority === 'En progreso') {
      return 'border-amber-200 bg-amber-50 text-amber-700 dark:border-amber-900/40 dark:bg-amber-900/20 dark:text-amber-300';
    }
    return 'border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-900/40 dark:bg-emerald-900/20 dark:text-emerald-300';
  };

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
      icon: <Icon className="h-5 w-5" />,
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
      <div
        key={sectionId}
        className="rounded-2xl border border-gray-200 bg-white shadow-iwana-soft dark:border-dark-border dark:bg-dark-surface-2"
      >
        <div className="flex items-center gap-3 border-b border-gray-200 px-5 py-4 dark:border-dark-border">
          <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-iwana-secondary/10 text-iwana-secondary-700 dark:bg-iwana-secondary/20 dark:text-iwana-secondary-300">
            <Icon className="h-5 w-5" aria-hidden="true" />
          </span>
          <div className="min-w-0 flex-1">
            <p className="text-base font-bold text-gray-900 dark:text-white">{section.label}</p>
            <p className="mt-1 text-xs leading-5 text-gray-500 dark:text-gray-400">
              {section.description}
            </p>
          </div>
          <div className="flex items-center gap-2">
            <span className="text-xs font-semibold tabular-nums text-iwana-secondary-700 dark:text-iwana-secondary-400">
              {completionPct}%
            </span>
            <span
              className={`rounded-full border px-2.5 py-1 text-xs font-semibold ${getSectionPriorityClassName(priorityLabel)}`}
            >
              {priorityLabel}
            </span>
          </div>
        </div>
        <div className="px-5 py-5">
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
        </div>
      </div>
    );
  };

  return (
    <div className="space-y-6">
      {actionMessage ? (
        <PortalAlert
          variant={actionMessageTone}
          title={actionMessage}
          live={actionMessageTone === 'error' ? 'assertive' : 'polite'}
        />
      ) : null}

      {/* Cabecera de progreso */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-gray-200 bg-white px-6 py-5 shadow-iwana-soft dark:border-dark-border dark:bg-dark-surface-2">
        <div>
          <h2 className="text-lg font-bold text-iwana-primary dark:text-white">
            Secciones de la oportunidad
          </h2>
          <p className="text-sm text-gray-500 dark:text-gray-400">
            Completa cada bloque según avance el caso, incluyendo soportes documentales.
          </p>
        </div>
        <div className="text-right">
          <span className="portal-eyebrow-muted">Progreso</span>
          <p className="text-lg font-bold text-iwana-secondary-700 dark:text-iwana-secondary">
            {completedSections} de {totalSections} completadas
          </p>
          <p className="text-xs text-gray-500 dark:text-gray-400">
            Núcleo: {completedCoreSections} de {SECTIONS.length} + documental
          </p>
        </div>
      </div>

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
        <Button
          type="button"
          variant="ghost"
          className="min-h-11"
          disabled={saving}
          onClick={onDiscard}
        >
          Descartar
        </Button>
      ) : null}
      <Button
        type="button"
        variant="primary"
        className="min-h-11"
        loading={saving}
        disabled={dirty === false || saving}
        onClick={onSave}
      >
        {saving ? 'Guardando sección...' : 'Guardar cambios'}
      </Button>
    </>
  );
}
