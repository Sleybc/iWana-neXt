'use client';

import { useCallback, useEffect, useLayoutEffect, useState, type ReactNode } from 'react';
import { AccessPermissionKey } from '@iwana/shared';
import { Alert, DescriptionItem, DescriptionList, EditableCard, Panel, cn } from '@iwana/ui';
import { BriefcaseBusiness, MapPin, Phone, UserRound, Wifi, type LucideIcon } from 'lucide-react';
import type { CompletenessResult, ExpedienteRecord } from '@/lib/api-client';
import { usePermissions } from '@/components/access-control/permissions-context';
import { privacyDisplayValue } from '@/components/privacy/privacy-display';
import { useExpedienteFieldAccess } from '@/components/crm/subscribers/subscriber-field-access';
import type { ExpedienteSectionTarget, PendingRow } from '../expediente-overview';
import { SectionStatusBadge } from '../SectionStatusBadge';
import {
  TECHNOLOGY_OPTION_OPTIONS,
  applyIdentificationDerivedDefaults,
  buildDraftValues,
  getCandidateTechnologiesFromDraft,
  isExpedienteStratumRequired,
} from './constants';
import { CommercialInterestSection } from './CommercialInterestSection';
import { ContactSection } from './ContactSection';
import { IdentificationSection } from './IdentificationSection';
import { LocationSection } from './LocationSection';
import { TechnicalFeasibilitySection } from './TechnicalFeasibilitySection';
import {
  ADDRESS_FIELDS,
  CONTACT_FIELDS,
  buildSectionPayload,
  isSectionDirty,
  parseCoordinates,
  validateSection,
  type FieldErrors,
  type SaveContext,
} from './section-save';
import {
  AddressView,
  ContactView,
  FeasibilityView,
  IdentificationView,
  InterestView,
  type ReadContext,
} from './section-views';
import type { DraftValues, SectionId } from './types';

/** `refreshed: false`: se guardó, pero la ficha no se pudo releer (la página ya lo avisa). */
export type SectionSaveResult = { ok: true; refreshed: boolean } | { ok: false; message: string };

const SECTION_META: Record<SectionId, { title: string; icon: LucideIcon; backendKey: string }> = {
  identification: { title: 'Identificación', icon: UserRound, backendKey: 'identification' },
  contact: { title: 'Contacto', icon: Phone, backendKey: 'contact' },
  location: { title: 'Dirección', icon: MapPin, backendKey: 'address' },
  commercial_interest: {
    title: 'Interés del cliente',
    icon: BriefcaseBusiness,
    backendKey: 'customerInterest',
  },
  technical_feasibility: {
    title: 'Viabilidad técnica',
    icon: Wifi,
    backendKey: 'technicalFeasibility',
  },
};

/** Columnas de contenido; en una sola, el orden es el de la spec §2. */
const TWO_COLUMNS: SectionId[][] = [
  ['identification', 'location'],
  ['contact', 'commercial_interest', 'technical_feasibility'],
];
const ONE_COLUMN: SectionId[][] = [
  ['identification', 'contact', 'location', 'commercial_interest', 'technical_feasibility'],
];
/** Ancho del contenedor desde el que caben dos tarjetas de contenido (36rem). */
const TWO_COLUMNS_MIN_WIDTH = 576;

/** Con «No viable» no se piden opciones ni certeza. */
const NOT_ASKED_WHEN_NOT_VIABLE = ['candidateTechnologies', 'technicalConfidence'];

interface Editor {
  section: SectionId;
  base: DraftValues;
  /** Lo guardado al abrir, sin los valores que la base deduce o pone por defecto. */
  stored: DraftValues;
  draft: DraftValues;
  errors: FieldErrors;
  serverError: string | null;
  saving: boolean;
  focusId: string | undefined;
  /** Sube en cada intento con errores: lleva el foco al primero. */
  attempt: number;
}

function fieldElementId(section: SectionId, field: string): string {
  if (field === 'candidateTechnologies') {
    return `technical-option-${TECHNOLOGY_OPTION_OPTIONS[0].value}`;
  }
  const prefix = {
    identification: 'identification',
    contact: 'contact',
    location: 'location',
    commercial_interest: 'commercial',
    technical_feasibility: 'technical',
  }[section];
  return `${prefix}-${field}`;
}

interface ExpedienteSectionsProps {
  tenantScope?: string;
  expediente: ExpedienteRecord;
  completeness: CompletenessResult | null;
  /** Filas de «Pendientes»: de ahí sale el aviso de cada tarjeta. */
  pendingRows: readonly PendingRow[];
  onSaveSection: (
    section: SectionId,
    payload: Record<string, unknown>,
  ) => Promise<SectionSaveResult>;
  /** Hay cambios sin guardar: la página protege la salida. */
  onDirtyChange?: (dirty: boolean) => void;
  /** Tarjeta a la que llevar al usuario: desplaza y enfoca su título. */
  focusSection?: ExpedienteSectionTarget | null;
  onSectionFocused?: () => void;
}

export function ExpedienteSections({
  tenantScope,
  expediente,
  completeness,
  pendingRows,
  onSaveSection,
  onDirtyChange,
  focusSection = null,
  onSectionFocused,
}: ExpedienteSectionsProps) {
  const { hasPermission } = usePermissions();
  const canManage = hasPermission(AccessPermissionKey.CRM_EXPEDIENTES_MANAGE);
  const { contact: canReadContact, address: canReadAddress } = useExpedienteFieldAccess();
  // El borrador nace al abrir una tarjeta: releer la ficha no pisa lo escrito.
  const [editor, setEditor] = useState<Editor | null>(null);
  const [savedSection, setSavedSection] = useState<SectionId | null>(null);
  const [grid, setGrid] = useState<HTMLDivElement | null>(null);
  // `null` hasta medir: al repartir en dos columnas algunas tarjetas se vuelven a montar.
  const [wide, setWide] = useState<boolean | null>(null);
  const dirty = editor ? isSectionDirty(editor.section, editor.draft, editor.base) : false;

  useLayoutEffect(() => {
    if (!grid) return;
    if (typeof ResizeObserver === 'undefined') {
      setWide(false);
      return;
    }
    const measure = () => setWide(grid.clientWidth >= TWO_COLUMNS_MIN_WIDTH);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(grid);
    return () => observer.disconnect();
  }, [grid]);

  useEffect(() => {
    onDirtyChange?.(dirty);
  }, [dirty, onDirtyChange]);
  useEffect(() => () => onDirtyChange?.(false), [onDirtyChange]);

  const attempt = editor?.attempt ?? 0;
  useEffect(() => {
    const field = editor ? Object.keys(editor.errors)[0] : undefined;
    if (editor && field) document.getElementById(fieldElementId(editor.section, field))?.focus();
    // Solo al intentar guardar: corregir un campo no mueve el foco.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [attempt]);

  const measured = wide !== null;
  useEffect(() => {
    if (!focusSection || !measured) return;
    const heading = document.querySelector<HTMLElement>(
      `[data-expediente-section="${focusSection}"] h2`,
    );
    if (heading) {
      heading.tabIndex = -1;
      heading.scrollIntoView?.({ block: 'start' });
      heading.focus({ preventScroll: true });
    }
    onSectionFocused?.();
  }, [focusSection, onSectionFocused, measured]);

  const change = useCallback((field: string, value: string) => {
    setEditor((current) => {
      if (!current) return current;
      const draft = { ...current.draft, [field]: value };
      const errors = { ...current.errors };
      delete errors[field];
      if (field === 'latitude' || field === 'longitude') delete errors.coordinates;
      return {
        ...current,
        draft: field === 'personType' ? applyIdentificationDerivedDefaults(draft) : draft,
        errors,
      };
    });
  }, []);

  const toggleTechnology = useCallback((technology: string, checked: boolean) => {
    setEditor((current) => {
      if (!current) return current;
      const selected = new Set(getCandidateTechnologiesFromDraft(current.draft));
      if (checked) selected.add(technology);
      else selected.delete(technology);
      const recommended = current.draft.availableTechnology ?? '';
      const errors = { ...current.errors };
      delete errors.candidateTechnologies;
      return {
        ...current,
        errors,
        draft: {
          ...current.draft,
          candidateTechnologies: [...selected].join(','),
          availableTechnology: selected.has(recommended) ? recommended : '',
        },
      };
    });
  }, []);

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

  const context: SaveContext = {
    savedPersonType: expediente.personType ?? null,
    savedCustomerSegment: expediente.customerSegment ?? null,
    canReadContact,
    canReadAddress,
    documentRestricted: expediente.documentNumberRestricted === true,
  };

  const open = (section: SectionId, field?: string) => {
    const base = buildDraftValues(expediente);
    // Sin nombre completo no hay nombres derivados; y lo que está vacío se ve vacío.
    const stored = {
      ...buildDraftValues({ ...expediente, fullName: '' }),
      department: expediente.department ?? '',
      // El canal por defecto solo se envía si no pisa una fuente ya guardada.
      acquisitionChannel: expediente.acquisitionChannel ?? (expediente.source ? 'OTRO' : ''),
    };
    setSavedSection(null);
    setEditor({
      section,
      base,
      stored,
      draft: base,
      errors: {},
      serverError: null,
      saving: false,
      focusId: field ? fieldElementId(section, field) : undefined,
      attempt: 0,
    });
  };

  const save = async () => {
    if (!editor || editor.saving) return;
    const { section, draft, base, stored } = editor;
    const errors = validateSection(section, draft, base, context, stored);
    if (Object.keys(errors).length > 0) {
      setEditor({ ...editor, errors, serverError: null, attempt: editor.attempt + 1 });
      return;
    }
    setEditor({ ...editor, errors: {}, serverError: null, saving: true });
    const result = await onSaveSection(
      section,
      buildSectionPayload(section, draft, base, context, stored),
    );
    if (result.ok) {
      setEditor(null);
      if (result.refreshed) setSavedSection(section);
    } else {
      setEditor((current) =>
        current ? { ...current, saving: false, serverError: result.message } : current,
      );
    }
  };

  const hidden = new Set([
    ...(expediente.feasibility === 'NOT_VIABLE' ? NOT_ASKED_WHEN_NOT_VIABLE : []),
    // Lo que el rol no ve no se envía: no se pide agregarlo. Las claves del avance llevan sufijo.
    ...(canReadContact
      ? []
      : [
          ...CONTACT_FIELDS,
          'phonePrimaryEncrypted',
          'emailPrimaryEncrypted',
          'altContactPhoneEncrypted',
        ]),
    ...(canReadAddress ? [] : [...ADDRESS_FIELDS, 'coordinates']),
    ...(context.documentRestricted ? ['documentNumber', 'documentNumberEncrypted'] : []),
  ]);
  const showStatus = completeness !== null && expediente.status !== 'DESCARTADO';

  const sectionState = (section: SectionId) => {
    const { backendKey } = SECTION_META[section];
    const rows = pendingRows.filter(
      (row) =>
        row.target.kind === 'section' &&
        row.target.section === section &&
        !(row.fields.length > 0 && row.fields.every((field) => hidden.has(field))),
    );
    const missing = new Set(
      [
        ...(completeness?.missingRequirements ?? [])
          .filter((item) => item.sectionKey === backendKey)
          .map((item) => item.fieldKey),
        ...rows.flatMap((row) => row.fields),
      ].filter((field) => !hidden.has(field)),
    );
    return { rows, missing };
  };

  const renderForm = (current: Editor): ReactNode => {
    const props = { draftValues: current.draft, onChange: change, errors: current.errors };
    switch (current.section) {
      case 'identification':
        return (
          <IdentificationSection
            {...props}
            documentRestricted={context.documentRestricted}
            contactRestricted={!canReadContact}
          />
        );
      case 'contact':
        return <ContactSection {...props} contactRestricted={!canReadContact} />;
      case 'location':
        return (
          <LocationSection
            {...props}
            stratumRequired={isExpedienteStratumRequired(
              expediente.personType,
              expediente.customerSegment,
            )}
            addressRestricted={!canReadAddress}
          />
        );
      case 'commercial_interest':
        return (
          <CommercialInterestSection
            {...(tenantScope ? { tenantScope } : {})}
            draftValues={current.draft}
            onChange={change}
            saving={current.saving}
          />
        );
      case 'technical_feasibility':
        return (
          <TechnicalFeasibilitySection {...props} onCandidateTechnologyToggle={toggleTechnology} />
        );
    }
  };

  const renderView = (section: SectionId, ctx: ReadContext): ReactNode => {
    switch (section) {
      case 'identification':
        return (
          <IdentificationView
            expediente={expediente}
            ctx={ctx}
            contactRestricted={!canReadContact}
          />
        );
      case 'contact':
        return (
          <ContactView expediente={expediente} ctx={ctx} contactRestricted={!canReadContact} />
        );
      case 'location':
        return (
          <AddressView expediente={expediente} ctx={ctx} addressRestricted={!canReadAddress} />
        );
      case 'commercial_interest':
        return <InterestView expediente={expediente} ctx={ctx} tenantScope={tenantScope} />;
      case 'technical_feasibility':
        return <FeasibilityView expediente={expediente} ctx={ctx} />;
    }
  };

  const renderCard = (section: SectionId) => {
    const { title, icon: Icon } = SECTION_META[section];
    const { rows, missing } = sectionState(section);
    const current = editor?.section === section ? editor : null;
    const locked = editor !== null && current === null;
    const errorCount = current ? Object.keys(current.errors).length : 0;
    // En lectura y a dos columnas, el mapa de Dirección iguala el final de ambas.
    // Solo se estira si hay mapa que llene el alto.
    const fill =
      wide === true &&
      !editor &&
      section === 'location' &&
      canReadAddress &&
      parseCoordinates(expediente.latitude, expediente.longitude) !== null;

    return (
      <div
        key={section}
        data-expediente-section={section}
        className={cn('scroll-mt-24', fill && 'flex flex-1 flex-col')}
      >
        <EditableCard
          title={title}
          headingLevel={2}
          density="compact"
          icon={<Icon />}
          fill={fill}
          {...(fill ? { className: 'flex-1' } : {})}
          status={showStatus ? <SectionStatusBadge rows={rows} missing={missing.size} /> : null}
          editable={canManage}
          editing={current !== null}
          editDisabled={locked}
          onEdit={() => open(section)}
          onCancel={() => setEditor(null)}
          onSave={() => void save()}
          dirty={current !== null && dirty}
          saving={current?.saving ?? false}
          error={current?.serverError ? { title: current.serverError } : undefined}
          saved={savedSection === section}
          savedMessage={
            missing.size > 0
              ? 'Guardado. Completa el resto cuando lo tengas.'
              : 'Cambios guardados.'
          }
          onDismissSaved={() => setSavedSection(null)}
          statusMessage={
            errorCount === 0
              ? undefined
              : errorCount === 1
                ? 'Corrige el campo marcado'
                : 'Corrige los campos marcados'
          }
          initialFocusId={current?.focusId}
          fields={current ? <div className="@md:col-span-2">{renderForm(current)}</div> : null}
        >
          {current
            ? null
            : renderView(section, {
                missing,
                canManage,
                disabled: editor !== null,
                onAdd: (field) => open(section, field),
              })}
        </EditableCard>
      </div>
    );
  };

  return (
    <div ref={setGrid} className={cn('grid gap-4', wide && 'grid-cols-2')}>
      {(wide ? TWO_COLUMNS : ONE_COLUMN).map((column) => (
        <div key={column[column.length - 1]} className="flex min-w-0 flex-col gap-4">
          {column.map(renderCard)}
        </div>
      ))}
    </div>
  );
}
