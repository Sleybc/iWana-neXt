'use client';

import type { ReactNode } from 'react';
import { Badge, Button, DescriptionItem, DescriptionList } from '@iwana/ui';
import { RestrictedByRole } from '@/components/crm/subscribers/subscriber-field-access';
import type { ExpedienteRecord } from '@/lib/api-client';
import {
  EVALUATION_SOURCE_OPTIONS,
  TECHNICAL_CONFIDENCE_OPTIONS,
  TECHNICAL_VIABILITY_RESULT_OPTIONS,
  TECHNOLOGY_OPTION_OPTIONS,
  formatDepartamento,
  formatDocumentType,
  formatMunicipio,
  formatPersonType,
  getLabelByValue,
} from '../expediente-ui';
import {
  CUSTOMER_SEGMENT_OPTIONS,
  buildDraftValues,
  canonicalizeExpedientePersonType,
} from './constants';
import { LocationMap } from './LocationMap';
import { parseCoordinates } from './section-save';
import { useCommercialSelections } from './useCommercialSelections';

/** Lectura de las tarjetas de «Gestión»: datos a la vista y «+ Agregar» en lo que cuenta y falta. */

export interface ReadContext {
  /** Claves de la API de lo que cuenta para el avance y falta. */
  missing: ReadonlySet<string>;
  canManage: boolean;
  /** Otra tarjeta está en edición. */
  disabled: boolean;
  /** Abre la edición; con campo, el foco va a él. */
  onAdd: (field?: string) => void;
}

const MUTED = 'text-sm text-iwana-neutral-700 dark:text-iwana-neutral-400';
const WIDE = '@xs:col-span-2';

function List({ children }: { children: ReactNode }) {
  return (
    <DescriptionList columns={1} className="gap-x-4 gap-y-3 @xs:grid-cols-2">
      {children}
    </DescriptionList>
  );
}

function AddButton({ ctx, field, label }: { ctx: ReadContext; field: string; label: string }) {
  return (
    <Button
      type="button"
      variant="link"
      size="sm"
      disabled={ctx.disabled}
      aria-label={`Agregar ${label.toLocaleLowerCase('es-CO')}`}
      onClick={() => ctx.onAdd(field)}
    >
      + Agregar
    </Button>
  );
}

function Datum({
  ctx,
  label,
  value,
  field,
  missingKey = field,
  restricted = false,
  wide = false,
  numeric = false,
  secondary,
}: {
  ctx: ReadContext;
  label: string;
  value: ReactNode;
  /** Campo del formulario al que lleva «+ Agregar». */
  field?: string;
  missingKey?: string | undefined;
  restricted?: boolean;
  wide?: boolean;
  numeric?: boolean;
  secondary?: ReactNode;
}) {
  const present = value !== null && value !== undefined && value !== '';
  const addable =
    !present && ctx.canManage && missingKey !== undefined && ctx.missing.has(missingKey);
  return (
    <DescriptionItem
      label={label}
      numeric={numeric}
      secondary={secondary}
      empty={!present && !addable && !restricted}
      {...(wide ? { className: WIDE } : {})}
    >
      {present ? (
        value
      ) : addable ? (
        <AddButton ctx={ctx} field={field!} label={label} />
      ) : restricted ? (
        <RestrictedByRole />
      ) : null}
    </DescriptionItem>
  );
}

/** Sección sin ningún dato: una frase y un botón. */
function EmptySection({
  ctx,
  message,
  action,
}: {
  ctx: ReadContext;
  message: string;
  action: string;
}) {
  return (
    <div className="flex flex-col items-start gap-2">
      <p className={MUTED}>{message}</p>
      {ctx.canManage ? (
        <Button
          type="button"
          variant="secondary"
          size="sm"
          disabled={ctx.disabled}
          onClick={() => ctx.onAdd()}
        >
          {action}
        </Button>
      ) : null}
    </div>
  );
}

export function IdentificationView({
  expediente,
  ctx,
  contactRestricted,
}: {
  expediente: ExpedienteRecord;
  ctx: ReadContext;
  contactRestricted: boolean;
}) {
  const personType = canonicalizeExpedientePersonType(expediente.personType);
  const name = { ctx, missingKey: 'fullName' };
  const verified = expediente.identityVerified?.toUpperCase() === 'VERIFIED';
  return (
    <List>
      {personType === 'PERSONA_JURIDICA' ? (
        <>
          <Datum
            {...name}
            field="companyName"
            label="Razón social"
            value={expediente.companyName}
            wide
          />
          <Datum
            ctx={ctx}
            label="Nombre del contacto principal"
            value={expediente.primaryContactName}
            restricted={contactRestricted}
          />
          <Datum ctx={ctx} label="Cargo del contacto" value={expediente.primaryContactRole} />
        </>
      ) : (
        <>
          <Datum {...name} field="firstName" label="Nombres" value={expediente.firstName} />
          <Datum {...name} field="lastName" label="Apellidos" value={expediente.lastName} />
        </>
      )}
      <Datum
        ctx={ctx}
        field="documentType"
        label="Tipo de documento"
        value={expediente.documentType ? formatDocumentType(expediente.documentType) : ''}
      />
      <Datum
        ctx={ctx}
        field="documentNumber"
        missingKey="documentNumberEncrypted"
        label="Número de documento"
        value={expediente.documentNumber}
        restricted={expediente.documentNumberRestricted === true}
        numeric
      />
      <Datum
        ctx={ctx}
        field="identityVerified"
        label="Identidad"
        value={
          verified
            ? 'Verificada'
            : ctx.canManage && ctx.missing.has('identityVerified')
              ? ''
              : 'Sin verificar'
        }
      />
      <Datum
        ctx={ctx}
        field="personType"
        label="Tipo de persona"
        value={personType ? formatPersonType(personType) : ''}
      />
    </List>
  );
}

export function ContactView({
  expediente,
  ctx,
  contactRestricted,
}: {
  expediente: ExpedienteRecord;
  ctx: ReadContext;
  contactRestricted: boolean;
}) {
  const restricted = contactRestricted;
  return (
    <List>
      <Datum
        ctx={ctx}
        field="phonePrimary"
        missingKey="phonePrimaryEncrypted"
        label="Teléfono principal"
        value={expediente.phonePrimary}
        restricted={restricted}
        numeric
        wide
      />
      <Datum
        ctx={ctx}
        field="emailPrimary"
        missingKey="emailPrimaryEncrypted"
        label="Correo principal"
        value={expediente.emailPrimary}
        restricted={restricted}
        wide
      />
      <Datum
        ctx={ctx}
        field="altContactName"
        label="Contacto alternativo"
        value={expediente.altContactName}
        restricted={restricted}
      />
      <Datum
        ctx={ctx}
        field="altContactPhone"
        missingKey="altContactPhoneEncrypted"
        label="Teléfono alternativo"
        value={expediente.altContactPhone}
        restricted={restricted}
        numeric
      />
    </List>
  );
}

export function AddressView({
  expediente,
  ctx,
  addressRestricted,
}: {
  expediente: ExpedienteRecord;
  ctx: ReadContext;
  addressRestricted: boolean;
}) {
  const point = addressRestricted
    ? null
    : parseCoordinates(expediente.latitude, expediente.longitude);
  const hasData = [
    expediente.address,
    expediente.neighborhood,
    expediente.municipality,
    expediente.stratum,
    expediente.postalCode,
    point,
  ].some((value) => value !== null && value !== undefined && value !== '');

  if (!hasData && !addressRestricted) {
    return (
      <EmptySection
        ctx={ctx}
        message="Aún no hay dirección de instalación."
        action="Agregar dirección"
      />
    );
  }

  const restricted = addressRestricted;
  return (
    <div className="flex flex-1 flex-col gap-3">
      <List>
        <Datum
          ctx={ctx}
          field="address"
          label="Dirección"
          value={expediente.address}
          restricted={restricted}
          wide
        />
        <Datum
          ctx={ctx}
          field="neighborhood"
          label="Sector o barrio"
          value={expediente.neighborhood}
          restricted={restricted}
        />
        <Datum
          ctx={ctx}
          field="municipality"
          label="Municipio"
          value={expediente.municipality ? formatMunicipio(expediente.municipality) : ''}
          restricted={restricted}
        />
        <Datum
          ctx={ctx}
          field="municipality"
          missingKey="department"
          label="Departamento"
          value={expediente.department ? formatDepartamento(expediente.department) : ''}
          restricted={restricted}
        />
        <Datum
          ctx={ctx}
          field="stratum"
          label="Estrato"
          value={expediente.stratum != null ? String(expediente.stratum) : ''}
        />
        <Datum
          ctx={ctx}
          field="postalCode"
          label="Código postal"
          value={expediente.postalCode}
          restricted={restricted}
        />
        {point ? null : (
          <Datum
            ctx={ctx}
            field="coordinates"
            label="Ubicación en el mapa"
            value=""
            restricted={restricted}
            wide
          />
        )}
      </List>
      {point ? <LocationMap latitude={point[0]} longitude={point[1]} className="flex-1" /> : null}
    </div>
  );
}

export function InterestView({
  expediente,
  ctx,
  tenantScope,
}: {
  expediente: ExpedienteRecord;
  ctx: ReadContext;
  tenantScope?: string | undefined;
}) {
  const values = buildDraftValues(expediente);
  const { planId, selectedPlanItem, selectedProducts, selectedServices } = useCommercialSelections(
    tenantScope,
    values,
  );
  const hasProducts = (expediente.additionalProductIds?.length ?? 0) > 0;
  const hasServices = (expediente.additionalServiceIds?.length ?? 0) > 0;

  if (!planId && !expediente.customerSegment && !hasProducts && !hasServices) {
    return (
      <EmptySection
        ctx={ctx}
        message="Aún no se sabe qué plan le interesa."
        action="Agregar interés"
      />
    );
  }

  const names = (items: { label: string }[]) => items.map((item) => item.label).join(', ');
  return (
    <List>
      <Datum
        ctx={ctx}
        field="interestedPlanId"
        label="Plan de interés"
        value={planId ? (selectedPlanItem?.label ?? 'Consultando el plan…') : ''}
        wide
      />
      <Datum
        ctx={ctx}
        label="Tipo de cliente"
        value={
          expediente.customerSegment
            ? getLabelByValue(CUSTOMER_SEGMENT_OPTIONS, expediente.customerSegment)
            : ''
        }
      />
      <Datum ctx={ctx} label="Productos adicionales" value={names(selectedProducts)} />
      <Datum ctx={ctx} label="Servicios adicionales" value={names(selectedServices)} />
    </List>
  );
}

export function FeasibilityView({
  expediente,
  ctx,
}: {
  expediente: ExpedienteRecord;
  ctx: ReadContext;
}) {
  const options = expediente.candidateTechnologies ?? [];
  const recommended = expediente.availableTechnology ?? '';
  const source = expediente.evaluationSource
    ? getLabelByValue(EVALUATION_SOURCE_OPTIONS, expediente.evaluationSource)
    : '';
  const hasData = [
    expediente.feasibility,
    recommended,
    expediente.technicalConfidence,
    expediente.evaluationSource,
    expediente.technicalObservations,
    expediente.coverageResult,
    options.length,
  ].some(Boolean);

  if (!hasData) {
    return (
      <EmptySection
        ctx={ctx}
        message="Aún no se ha evaluado si se puede instalar."
        action="Registrar viabilidad"
      />
    );
  }

  const technology = (value: string) => getLabelByValue(TECHNOLOGY_OPTION_OPTIONS, value);
  const others = options.filter((value) => value !== recommended).map(technology);
  return (
    <List>
      <Datum
        ctx={ctx}
        field="feasibility"
        label="Resultado"
        value={
          expediente.feasibility ? (
            <Badge variant={expediente.feasibility === 'VIABLE' ? 'success' : 'warning'}>
              {getLabelByValue(TECHNICAL_VIABILITY_RESULT_OPTIONS, expediente.feasibility)}
            </Badge>
          ) : (
            ''
          )
        }
      />
      <Datum
        ctx={ctx}
        field="technicalConfidence"
        label="Nivel de certeza"
        value={
          expediente.technicalConfidence
            ? getLabelByValue(TECHNICAL_CONFIDENCE_OPTIONS, expediente.technicalConfidence)
            : ''
        }
        secondary={
          source ? (
            `Según ${source.toLocaleLowerCase('es-CO')}`
          ) : ctx.canManage && ctx.missing.has('evaluationSource') ? (
            <AddButton ctx={ctx} field="evaluationSource" label="Fuente de evaluación" />
          ) : undefined
        }
      />
      <Datum
        ctx={ctx}
        field="candidateTechnologies"
        label="Opción recomendada"
        value={recommended ? technology(recommended) : ''}
      />
      <Datum ctx={ctx} label="Otras opciones viables" value={others.join(', ') || 'Ninguna'} />
      <Datum
        ctx={ctx}
        label="Justificación técnica"
        value={expediente.technicalObservations}
        wide
      />
      {expediente.coverageResult ? (
        <Datum ctx={ctx} label="Resultado de cobertura" value={expediente.coverageResult} wide />
      ) : null}
    </List>
  );
}
