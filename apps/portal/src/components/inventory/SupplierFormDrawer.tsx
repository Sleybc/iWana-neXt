'use client';

import { useEffect, useMemo, useState, type RefObject } from 'react';
import {
  Alert,
  AlertDescription,
  AlertTitle,
  Badge,
  Button,
  Card,
  CardContent,
  Input,
  OperationalSidePeek,
  Select,
  Stepper,
  Textarea,
  useLeaveGuard,
} from '@iwana/ui';
import {
  calculateNitVerificationDigit,
  DocumentTypeParty,
  IncotermCode,
  NitFormatError,
  PartyContactType,
  PartyType,
  SupplierProfileStatus,
  parseExpedienteNit,
} from '@iwana/shared';
import type {
  CreateSupplierDto,
  SupplierProfileRecord,
  SupplierSummaryRecord,
  UpdateSupplierDto,
} from '@/lib/api-client';
import { purchasingApi } from '@/lib/api-client';
import { openSessionRecovery } from '@/components/auth/SessionRecoveryModal';
import { getSupplierProfileStatusLabel } from './inventory-labels';
import { SupplierSummaryCard } from './SupplierSummaryCard';

type CreateStep = 'identity' | 'commercial';

const SUPPLIER_CREATE_STEPS = [
  { id: 'identity', label: 'Identidad' },
  { id: 'commercial', label: 'Condiciones comerciales' },
] as const satisfies readonly { id: CreateStep; label: string }[];

interface IdentityFormState {
  partyType: PartyType;
  documentType: DocumentTypeParty;
  documentNumber: string;
  displayName: string;
  legalName: string;
  contactEmail: string;
  contactPhone: string;
  address: string;
  coordinates: string;
  city: string;
  department: string;
}

interface CommercialFormState {
  paymentTermsDays: string;
  currency: string;
  incoterm: IncotermCode | '';
  defaultLeadTimeDays: string;
  purchasingContactName: string;
  purchasingContactEmail: string;
  purchasingContactPhone: string;
  notes: string;
}

const DOCUMENT_TYPE_OPTIONS = [
  { value: DocumentTypeParty.NIT, label: 'NIT' },
  { value: DocumentTypeParty.CC, label: 'Cédula de ciudadanía' },
  { value: DocumentTypeParty.CE, label: 'Cédula de extranjería' },
  { value: DocumentTypeParty.PASAPORTE, label: 'Pasaporte' },
  { value: DocumentTypeParty.TI, label: 'Tarjeta de identidad' },
  { value: DocumentTypeParty.RUT, label: 'RUT' },
  { value: DocumentTypeParty.OTHER, label: 'Otro' },
] as const;

const PARTY_TYPE_OPTIONS = [
  { value: PartyType.ORGANIZATION, label: 'Persona jurídica' },
  { value: PartyType.NATURAL, label: 'Persona natural' },
] as const;

const INCOTERM_OPTIONS: { value: IncotermCode; label: string }[] = [
  { value: IncotermCode.EXW, label: 'EXW — En fábrica' },
  { value: IncotermCode.FCA, label: 'FCA — Franco transportista' },
  { value: IncotermCode.CPT, label: 'CPT — Transporte pagado hasta' },
  { value: IncotermCode.CIP, label: 'CIP — Transporte y seguro pagados hasta' },
  { value: IncotermCode.DAP, label: 'DAP — Entregado en lugar de destino' },
  { value: IncotermCode.DPU, label: 'DPU — Entregado y descargado en lugar' },
  { value: IncotermCode.DDP, label: 'DDP — Entregado con derechos pagados' },
  { value: IncotermCode.FAS, label: 'FAS — Franco al costado del buque' },
  { value: IncotermCode.FOB, label: 'FOB — Franco a bordo' },
  { value: IncotermCode.CFR, label: 'CFR — Costo y flete' },
  { value: IncotermCode.CIF, label: 'CIF — Costo, seguro y flete' },
];

function normalizeNitDocumentNumber(value: string): { value: string; invalid: boolean } {
  try {
    return { value: parseExpedienteNit(value)?.nit ?? '', invalid: false };
  } catch (error) {
    if (error instanceof NitFormatError) return { value, invalid: true };
    throw error;
  }
}

function getNitVerificationDigit(nit: string): string | null {
  try {
    return calculateNitVerificationDigit(nit);
  } catch (error) {
    if (error instanceof NitFormatError) return null;
    throw error;
  }
}

function parseCoordinates(raw: string): { latitude: number | null; longitude: number | null } {
  const parts = raw.trim().split(',');
  const [rawLat, rawLng] = parts;
  if (parts.length !== 2 || !rawLat || !rawLng) return { latitude: null, longitude: null };
  const lat = parseFloat(rawLat.trim());
  const lng = parseFloat(rawLng.trim());
  if (Number.isNaN(lat) || Number.isNaN(lng)) return { latitude: null, longitude: null };
  if (lat < -90 || lat > 90 || lng < -180 || lng > 180) return { latitude: null, longitude: null };
  return { latitude: lat, longitude: lng };
}

function defaultIdentityForm(): IdentityFormState {
  return {
    partyType: PartyType.ORGANIZATION,
    documentType: DocumentTypeParty.NIT,
    documentNumber: '',
    displayName: '',
    legalName: '',
    contactEmail: '',
    contactPhone: '',
    address: '',
    coordinates: '',
    city: '',
    department: '',
  };
}

function defaultCommercialForm(): CommercialFormState {
  return {
    paymentTermsDays: '',
    currency: 'COP',
    incoterm: '',
    defaultLeadTimeDays: '',
    purchasingContactName: '',
    purchasingContactEmail: '',
    purchasingContactPhone: '',
    notes: '',
  } satisfies CommercialFormState;
}

function commercialFormFromSupplier(supplier: SupplierProfileRecord): CommercialFormState {
  const rawIncoterm = supplier.incoterm;
  const incoterm =
    rawIncoterm && (Object.values(IncotermCode) as string[]).includes(rawIncoterm)
      ? (rawIncoterm as IncotermCode)
      : '';

  return {
    paymentTermsDays: supplier.paymentTermsDays !== null ? String(supplier.paymentTermsDays) : '',
    currency: supplier.currency ?? 'COP',
    incoterm,
    defaultLeadTimeDays:
      supplier.defaultLeadTimeDays !== null ? String(supplier.defaultLeadTimeDays) : '',
    purchasingContactName: supplier.purchasingContactName ?? '',
    purchasingContactEmail: supplier.purchasingContactEmail ?? '',
    purchasingContactPhone: supplier.purchasingContactPhone ?? '',
    notes: supplier.notes ?? '',
  };
}

/** Con `restricted` no se envían contacto de compras ni notas: la API rechaza hasta un `null`. */
function buildCommercialPayload(form: CommercialFormState, restricted = false): UpdateSupplierDto {
  const paymentTermsDays = form.paymentTermsDays.trim();
  const defaultLeadTimeDays = form.defaultLeadTimeDays.trim();
  const currency = form.currency.trim().toUpperCase();

  return {
    paymentTermsDays: paymentTermsDays ? Number.parseInt(paymentTermsDays, 10) : null,
    currency: currency.length === 3 ? currency : null,
    incoterm: form.incoterm || null,
    defaultLeadTimeDays: defaultLeadTimeDays ? Number.parseInt(defaultLeadTimeDays, 10) : null,
    ...(restricted
      ? {}
      : {
          purchasingContactName: form.purchasingContactName.trim() || null,
          purchasingContactEmail: form.purchasingContactEmail.trim() || null,
          purchasingContactPhone: form.purchasingContactPhone.trim() || null,
          notes: form.notes.trim() || null,
        }),
  };
}

function buildCreatePayload(
  identity: IdentityFormState,
  commercial: CommercialFormState,
): CreateSupplierDto {
  const contacts = [
    identity.contactEmail.trim()
      ? {
          type: PartyContactType.EMAIL,
          value: identity.contactEmail.trim(),
          isPrimary: true,
        }
      : null,
    identity.contactPhone.trim()
      ? {
          type: PartyContactType.PHONE,
          value: identity.contactPhone.trim(),
          isPrimary: !identity.contactEmail.trim(),
        }
      : null,
  ].filter((entry): entry is NonNullable<typeof entry> => entry !== null);

  const { latitude, longitude } = parseCoordinates(identity.coordinates);

  return {
    partyType: identity.partyType,
    documentType: identity.documentType,
    documentNumber: identity.documentNumber.trim(),
    displayName: identity.displayName.trim(),
    legalName: identity.legalName.trim() || null,
    address: identity.address.trim() || null,
    latitude,
    longitude,
    city: identity.city.trim() || null,
    department: identity.department.trim() || null,
    ...(contacts.length > 0 ? { contacts } : {}),
    ...buildCommercialPayload(commercial),
  };
}

function mapPartyToSummary(supplier: SupplierProfileRecord): SupplierSummaryRecord | null {
  if (!supplier.party) {
    return null;
  }

  return {
    partyRefId: supplier.party.partyRefId,
    displayName: supplier.party.displayName,
    primaryContact: supplier.party.primaryContact,
    phone: supplier.party.phone,
    email: supplier.party.email,
    city: supplier.party.city,
    status: supplier.party.status,
    privacyRestricted: supplier.party.privacyRestricted,
  };
}

interface SupplierFormDrawerProps {
  open: boolean;
  supplier: SupplierProfileRecord | null;
  isSubmitting: boolean;
  error: string | null;
  /**
   * El error actual es de sesión (401 / sesión expirada): la alerta ofrece
   * recuperación en sitio con CTA «Iniciar sesión» (modal global) además de
   * «Reintentar», útil también tras re-autenticarse.
   */
  isSessionError?: boolean;
  /** Destino del foco al cerrar si la fila que abrió la capa ya no existe (§3.16, req. 4). */
  returnFocusFallbackRef?: RefObject<HTMLElement | null> | undefined;
  onClose: () => void;
  onCreate: (payload: CreateSupplierDto) => Promise<void>;
  onUpdate: (partyRefId: string, payload: UpdateSupplierDto) => Promise<void>;
  onSetStatus: (partyRefId: string, status: SupplierProfileStatus) => Promise<void>;
  /** `inventory.purchasing.manage`: sin él la ficha se consulta, no se cambia (B7). */
  canManage?: boolean | undefined;
}

export function SupplierFormDrawer({
  open,
  supplier,
  isSubmitting,
  error,
  isSessionError = false,
  returnFocusFallbackRef,
  onClose,
  onCreate,
  onUpdate,
  onSetStatus,
  canManage = true,
}: SupplierFormDrawerProps) {
  const isEditing = supplier !== null;
  const restricted = supplier?.party?.privacyRestricted ?? false;

  const [createStep, setCreateStep] = useState<CreateStep>('identity');
  const [identityForm, setIdentityForm] = useState<IdentityFormState>(defaultIdentityForm());
  const [commercialForm, setCommercialForm] =
    useState<CommercialFormState>(defaultCommercialForm());
  const [baselineCommercialForm, setBaselineCommercialForm] = useState<CommercialFormState | null>(
    null,
  );
  const [identityLocked, setIdentityLocked] = useState(false);
  const [identityReuseNotice, setIdentityReuseNotice] = useState<string | null>(null);
  const [reusedPartySummary, setReusedPartySummary] = useState<SupplierSummaryRecord | null>(null);
  const [reusedHasProfile, setReusedHasProfile] = useState(false);
  const [isSearchingDocument, setIsSearchingDocument] = useState(false);
  const [documentSearchError, setDocumentSearchError] = useState<string | null>(null);
  const [validationError, setValidationError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) {
      setBaselineCommercialForm(null);
      return;
    }

    setValidationError(null);
    setDocumentSearchError(null);
    setIdentityReuseNotice(null);
    setReusedPartySummary(null);
    setReusedHasProfile(false);
    setIdentityLocked(false);
    setCreateStep('identity');

    if (supplier) {
      const initialCommercial = commercialFormFromSupplier(supplier);
      setCommercialForm(initialCommercial);
      setBaselineCommercialForm(initialCommercial);
      setIdentityForm(defaultIdentityForm());
      return;
    }

    const initialIdentity = defaultIdentityForm();
    const initialCommercial = defaultCommercialForm();
    setIdentityForm(initialIdentity);
    setCommercialForm(initialCommercial);
    setBaselineCommercialForm(null);
  }, [open, supplier]);

  const isDirty = isEditing
    ? baselineCommercialForm !== null &&
      JSON.stringify(commercialForm) !== JSON.stringify(baselineCommercialForm)
    : JSON.stringify(identityForm) !== JSON.stringify(defaultIdentityForm()) ||
      JSON.stringify(commercialForm) !== JSON.stringify(defaultCommercialForm());

  const { guarded, dialog: discardDialog } = useLeaveGuard(open && isDirty);
  const requestClose = () => guarded(onClose);

  const partySummary = useMemo(() => (supplier ? mapPartyToSummary(supplier) : null), [supplier]);

  function updateIdentity<K extends keyof IdentityFormState>(key: K, value: IdentityFormState[K]) {
    setIdentityForm((current) => ({ ...current, [key]: value }));
  }

  function handleDocumentNumberChange(value: string) {
    if (identityForm.documentType === DocumentTypeParty.NIT) {
      const parsed = normalizeNitDocumentNumber(value);
      updateIdentity('documentNumber', parsed.value);
    } else {
      updateIdentity('documentNumber', value);
    }
    setDocumentSearchError(null);
    setValidationError(null);
  }

  function updateCommercial<K extends keyof CommercialFormState>(
    key: K,
    value: CommercialFormState[K],
  ) {
    setCommercialForm((current) => ({ ...current, [key]: value }));
  }

  async function handleSearchDocument() {
    let documentNumber = identityForm.documentNumber.trim();

    if (!documentNumber) {
      setDocumentSearchError('Ingresa el número de documento para buscar.');
      return;
    }

    if (identityForm.documentType === DocumentTypeParty.NIT) {
      const parsed = normalizeNitDocumentNumber(documentNumber);
      if (parsed.invalid) {
        setDocumentSearchError('Revisa el NIT y su dígito de verificación.');
        return;
      }
      documentNumber = parsed.value;
      updateIdentity('documentNumber', documentNumber);
    }

    setIsSearchingDocument(true);
    setDocumentSearchError(null);
    setIdentityReuseNotice(null);
    setReusedPartySummary(null);
    setReusedHasProfile(false);

    try {
      // Busqueda EXACTA por (tipo, numero) de documento: el backend deduplica identidad
      // por (documentType, documentNumber). Al hallar el tercero sincronizamos su identidad
      // real (no se envia partyRefId; el enlace lo resuelve el backend por documento).
      const result = await purchasingApi.lookupSupplierByDocument({
        documentType: identityForm.documentType,
        documentNumber,
      });

      if (result.match) {
        const { match } = result;
        setIdentityForm((current) => ({
          ...current,
          documentType: match.documentType,
          partyType: match.partyType,
          displayName: match.displayName,
          legalName: match.legalName ?? '',
        }));
        setReusedPartySummary({
          partyRefId: match.summary.partyRefId,
          displayName: match.summary.displayName,
          primaryContact: match.summary.primaryContact,
          phone: match.summary.phone,
          email: match.summary.email,
          city: match.summary.city,
          status: match.summary.status,
          privacyRestricted: match.summary.privacyRestricted,
        });
        setReusedHasProfile(result.hasSupplierProfile);
        setIdentityLocked(true);

        if (result.hasSupplierProfile) {
          setIdentityReuseNotice(
            'Este tercero ya tiene un perfil de proveedor. No es posible crear otro; edítalo desde el listado de proveedores.',
          );
        } else {
          setIdentityReuseNotice(
            'Se reutilizará la identidad de este tercero (verifica la ficha). Su documento y razón social no se modifican desde Compras; solo se agregará el rol de proveedor y el perfil comercial.',
          );
        }
      } else {
        setIdentityLocked(false);
        setIdentityReuseNotice(null);
        setReusedPartySummary(null);
        setDocumentSearchError(
          'No encontramos un tercero con este documento. Completa la identidad para crear uno nuevo.',
        );
      }
    } catch {
      setDocumentSearchError('No fue posible buscar el documento. Intenta nuevamente.');
    } finally {
      setIsSearchingDocument(false);
    }
  }

  function validateIdentityStep(): boolean {
    if (reusedHasProfile) {
      setValidationError(
        'Este tercero ya tiene un perfil de proveedor. Edítalo desde el listado en lugar de crear uno nuevo.',
      );
      return false;
    }

    if (!identityForm.documentNumber.trim()) {
      setValidationError('Completa el número de documento.');
      return false;
    }

    if (identityForm.documentType === DocumentTypeParty.NIT) {
      const parsed = normalizeNitDocumentNumber(identityForm.documentNumber.trim());
      if (parsed.invalid) {
        setValidationError('Revisa el NIT y su dígito de verificación.');
        return false;
      }
      updateIdentity('documentNumber', parsed.value);
    }

    if (!identityForm.displayName.trim()) {
      setValidationError('Completa el nombre del proveedor.');
      return false;
    }

    setValidationError(null);
    return true;
  }

  function handleContinueToCommercial() {
    if (!validateIdentityStep()) {
      return;
    }

    setCreateStep('commercial');
  }

  async function handleSubmit() {
    if (isEditing && supplier) {
      await onUpdate(supplier.partyRefId, buildCommercialPayload(commercialForm, restricted));
      return;
    }

    if (createStep === 'identity') {
      handleContinueToCommercial();
      return;
    }

    if (!validateIdentityStep()) {
      setCreateStep('identity');
      return;
    }

    await onCreate(buildCreatePayload(identityForm, commercialForm));
  }

  async function handleSetStatus(status: SupplierProfileStatus) {
    if (!supplier) {
      return;
    }

    await onSetStatus(supplier.partyRefId, status);
  }

  if (!open) {
    return null;
  }

  const title = !canManage
    ? 'Ficha del proveedor'
    : isEditing
      ? 'Editar proveedor'
      : 'Nuevo proveedor';

  return (
    <>
      <OperationalSidePeek
        open={open}
        onOpenChange={(next) => {
          if (!next) requestClose();
        }}
        size="wide"
        busy={isSubmitting}
        {...(returnFocusFallbackRef ? { returnFocusFallbackRef } : {})}
        eyebrow="Proveedores"
        title={title}
        description={
          <>
            <span className="block">
              {isEditing
                ? `${canManage ? 'Actualiza' : 'Consulta'} ${
                    restricted
                      ? 'las condiciones comerciales.'
                      : 'condiciones comerciales y contacto de compras.'
                  }`
                : 'Registra la identidad del tercero y su perfil comercial de compras.'}
            </span>
            {isEditing && supplier ? (
              <span className="mt-3 flex flex-wrap gap-2">
                <Badge variant="neutral">{supplier.supplierCode}</Badge>
                <Badge variant="primary">{getSupplierProfileStatusLabel(supplier.status)}</Badge>
              </span>
            ) : null}
          </>
        }
        footer={
          canManage ? (
            <div className="flex flex-wrap items-center justify-between gap-3">
              {!isEditing && createStep === 'commercial' ? (
                <Button
                  type="button"
                  variant="secondary"
                  disabled={isSubmitting}
                  onClick={() => setCreateStep('identity')}
                >
                  Volver a identidad
                </Button>
              ) : (
                <span />
              )}

              <div className="flex flex-wrap gap-2">
                <Button
                  type="button"
                  variant="secondary"
                  onClick={requestClose}
                  disabled={isSubmitting}
                >
                  Cancelar
                </Button>
                {!isEditing && createStep === 'identity' ? (
                  <Button
                    type="button"
                    onClick={handleContinueToCommercial}
                    disabled={isSubmitting}
                  >
                    Continuar
                  </Button>
                ) : (
                  <Button type="button" loading={isSubmitting} onClick={() => void handleSubmit()}>
                    {isEditing ? 'Guardar cambios' : 'Crear proveedor'}
                  </Button>
                )}
              </div>
            </div>
          ) : undefined
        }
      >
        <div className="space-y-4">
          {error ? (
            <Alert
              variant="error"
              action={
                isSessionError ? (
                  <div className="flex flex-wrap gap-2">
                    <Button
                      type="button"
                      size="sm"
                      disabled={isSubmitting}
                      onClick={openSessionRecovery}
                    >
                      Iniciar sesión
                    </Button>
                    <Button
                      type="button"
                      variant="secondary"
                      size="sm"
                      disabled={isSubmitting}
                      onClick={() => void handleSubmit()}
                    >
                      Reintentar
                    </Button>
                  </div>
                ) : undefined
              }
            >
              <AlertTitle>No fue posible guardar</AlertTitle>
              <AlertDescription>{error}</AlertDescription>
            </Alert>
          ) : null}
          {validationError ? (
            <Alert variant="warning">
              <AlertTitle>Revisa el formulario</AlertTitle>
              <AlertDescription>{validationError}</AlertDescription>
            </Alert>
          ) : null}

          {isEditing ? (
            <>
              <SupplierSummaryCard summary={partySummary} />
              <fieldset disabled={!canManage} className="min-w-0 space-y-4">
                {renderCommercialFields()}
              </fieldset>
              {canManage ? renderStatusActions() : null}
            </>
          ) : (
            <>
              {!isEditing && createStep === 'identity' ? renderIdentityStep() : null}
              {!isEditing && createStep === 'commercial' ? (
                <>
                  {identityReuseNotice ? (
                    <Alert variant="info">
                      <AlertTitle>Identidad reutilizada</AlertTitle>
                      <AlertDescription>{identityReuseNotice}</AlertDescription>
                    </Alert>
                  ) : null}
                  {reusedPartySummary ? <SupplierSummaryCard summary={reusedPartySummary} /> : null}
                  {renderCommercialFields()}
                </>
              ) : null}
            </>
          )}
        </div>
      </OperationalSidePeek>

      {discardDialog}
    </>
  );

  function renderIdentityStep() {
    const identityDisabled = identityLocked || isSubmitting;

    return (
      <div className="space-y-4">
        <Stepper
          steps={SUPPLIER_CREATE_STEPS}
          current="identity"
          aria-label="Pasos del proveedor"
        />

        {identityReuseNotice ? (
          <Alert variant={reusedHasProfile ? 'warning' : 'info'}>
            <AlertTitle>Tercero existente</AlertTitle>
            <AlertDescription>{identityReuseNotice}</AlertDescription>
          </Alert>
        ) : null}

        {reusedPartySummary ? <SupplierSummaryCard summary={reusedPartySummary} /> : null}

        {documentSearchError ? (
          <Alert variant="warning">
            <AlertTitle>Búsqueda</AlertTitle>
            <AlertDescription>{documentSearchError}</AlertDescription>
          </Alert>
        ) : null}

        <div className="grid gap-4 sm:grid-cols-2">
          <Select
            label="Tipo de documento"
            value={identityForm.documentType}
            disabled={identityDisabled}
            onChange={(event) =>
              updateIdentity('documentType', event.target.value as DocumentTypeParty)
            }
          >
            {DOCUMENT_TYPE_OPTIONS.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </Select>

          {identityForm.documentType === DocumentTypeParty.NIT ? (
            <div className="flex items-end gap-2">
              <Input
                label="Número de NIT"
                containerClassName="flex-1"
                value={identityForm.documentNumber}
                disabled={identityDisabled}
                onChange={(event) => handleDocumentNumberChange(event.target.value)}
              />
              <Input
                label="DV"
                containerClassName="w-16"
                readOnly
                value={getNitVerificationDigit(identityForm.documentNumber) ?? '—'}
              />
            </div>
          ) : (
            <Input
              label="Número de documento"
              value={identityForm.documentNumber}
              disabled={identityDisabled}
              onChange={(event) => handleDocumentNumberChange(event.target.value)}
            />
          )}
        </div>

        <Button
          type="button"
          variant="secondary"
          loading={isSearchingDocument}
          disabled={identityDisabled}
          onClick={() => void handleSearchDocument()}
        >
          Buscar documento
        </Button>

        <Select
          label="Tipo de tercero"
          value={identityForm.partyType}
          disabled={identityDisabled}
          onChange={(event) => updateIdentity('partyType', event.target.value as PartyType)}
        >
          {PARTY_TYPE_OPTIONS.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </Select>

        <Input
          label="Nombre"
          value={identityForm.displayName}
          disabled={identityDisabled}
          onChange={(event) => updateIdentity('displayName', event.target.value)}
        />

        <Input
          label="Razón social"
          value={identityForm.legalName}
          disabled={identityDisabled}
          onChange={(event) => updateIdentity('legalName', event.target.value)}
        />

        <div className="grid gap-4 sm:grid-cols-2">
          <Input
            label="Correo de contacto"
            type="email"
            value={identityForm.contactEmail}
            disabled={identityDisabled}
            onChange={(event) => updateIdentity('contactEmail', event.target.value)}
          />
          <Input
            label="Teléfono de contacto"
            value={identityForm.contactPhone}
            disabled={identityDisabled}
            onChange={(event) => updateIdentity('contactPhone', event.target.value)}
          />
        </div>

        <Input
          label="Dirección"
          value={identityForm.address}
          placeholder="Ej. Cra 15 #93-47, Bogotá"
          disabled={identityDisabled}
          onChange={(event) => updateIdentity('address', event.target.value)}
        />

        <Input
          label="Coordenadas"
          value={identityForm.coordinates}
          placeholder="Ej. 4.7110, -74.0721"
          helperText="Latitud y longitud separadas por coma"
          disabled={identityDisabled}
          onChange={(event) => updateIdentity('coordinates', event.target.value)}
        />

        <div className="grid gap-4 sm:grid-cols-2">
          <Input
            label="Ciudad"
            value={identityForm.city}
            placeholder="Ej. Bogotá"
            disabled={identityDisabled}
            onChange={(event) => updateIdentity('city', event.target.value)}
          />
          <Input
            label="Departamento"
            value={identityForm.department}
            placeholder="Ej. Cundinamarca"
            disabled={identityDisabled}
            onChange={(event) => updateIdentity('department', event.target.value)}
          />
        </div>
      </div>
    );
  }

  function renderCommercialFields() {
    return (
      <div className="space-y-4">
        {!isEditing ? (
          <Stepper
            steps={SUPPLIER_CREATE_STEPS}
            current="commercial"
            aria-label="Pasos del proveedor"
          />
        ) : null}

        <div className="grid gap-4 sm:grid-cols-2">
          <Input
            label="Plazo de pago (días)"
            inputMode="numeric"
            value={commercialForm.paymentTermsDays}
            disabled={isSubmitting}
            onChange={(event) => updateCommercial('paymentTermsDays', event.target.value)}
          />
          <Input
            label="Moneda"
            value={commercialForm.currency}
            maxLength={3}
            disabled={isSubmitting}
            onChange={(event) => updateCommercial('currency', event.target.value.toUpperCase())}
          />
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <Select
            label="Condición de entrega"
            helperText="Términos de entrega internacional (Incoterms 2020)"
            selectedHoverHint="whenTruncated"
            value={commercialForm.incoterm}
            disabled={isSubmitting}
            onChange={(event) =>
              updateCommercial('incoterm', (event.target.value as IncotermCode) || '')
            }
          >
            <option value="">— Sin definir —</option>
            {INCOTERM_OPTIONS.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </Select>
          <Input
            label="Tiempo de entrega (días)"
            inputMode="numeric"
            value={commercialForm.defaultLeadTimeDays}
            disabled={isSubmitting}
            onChange={(event) => updateCommercial('defaultLeadTimeDays', event.target.value)}
          />
        </div>

        {restricted ? (
          <p className="text-sm text-iwana-neutral-700 dark:text-iwana-neutral-400">
            El contacto de compras y las notas no se pueden ver ni editar porque los datos de este
            proveedor están bloqueados.
          </p>
        ) : (
          <>
            <Input
              label="Contacto de compras"
              value={commercialForm.purchasingContactName}
              disabled={isSubmitting}
              onChange={(event) => updateCommercial('purchasingContactName', event.target.value)}
            />

            <div className="grid gap-4 sm:grid-cols-2">
              <Input
                label="Correo de compras"
                type="email"
                value={commercialForm.purchasingContactEmail}
                disabled={isSubmitting}
                onChange={(event) => updateCommercial('purchasingContactEmail', event.target.value)}
              />
              <Input
                label="Teléfono de compras"
                value={commercialForm.purchasingContactPhone}
                disabled={isSubmitting}
                onChange={(event) => updateCommercial('purchasingContactPhone', event.target.value)}
              />
            </div>

            <Textarea
              label="Notas"
              rows={4}
              value={commercialForm.notes}
              disabled={isSubmitting}
              onChange={(event) => updateCommercial('notes', event.target.value)}
            />
          </>
        )}
      </div>
    );
  }

  function renderStatusActions() {
    if (!supplier) {
      return null;
    }

    return (
      <Card density="compact">
        <CardContent className="space-y-3">
          <p className="text-sm font-medium text-iwana-primary dark:text-white/90">
            Estado del proveedor
          </p>
          <div className="flex flex-wrap gap-2">
            {supplier.status !== SupplierProfileStatus.ACTIVE ? (
              <Button
                type="button"
                variant="secondary"
                size="sm"
                loading={isSubmitting}
                onClick={() => void handleSetStatus(SupplierProfileStatus.ACTIVE)}
              >
                Activar
              </Button>
            ) : null}
            {supplier.status !== SupplierProfileStatus.INACTIVE ? (
              <Button
                type="button"
                variant="secondary"
                size="sm"
                loading={isSubmitting}
                onClick={() => void handleSetStatus(SupplierProfileStatus.INACTIVE)}
              >
                Inactivar
              </Button>
            ) : null}
            {supplier.status !== SupplierProfileStatus.BLOCKED ? (
              <Button
                type="button"
                variant="destructive"
                size="sm"
                loading={isSubmitting}
                onClick={() => void handleSetStatus(SupplierProfileStatus.BLOCKED)}
              >
                Bloquear
              </Button>
            ) : null}
          </div>
        </CardContent>
      </Card>
    );
  }
}
