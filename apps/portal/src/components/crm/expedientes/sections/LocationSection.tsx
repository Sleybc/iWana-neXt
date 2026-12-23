'use client';

import { Input, Select } from '@iwana/ui';
import { formatDepartamento } from '@/components/crm/expedientes/expediente-ui';
import { DOCUMENT_RESTRICTED_LABEL } from '../../subscribers/subscriber-document-access';
import {
  DEPARTAMENTO_DEFAULT,
  EMPTY_VALUE,
  FIELD_LABELS,
  FIELD_PLACEHOLDERS,
  getMunicipiosByDepartamento,
  isExpedienteStratumRequired,
  STRATUM_COMMERCIAL_CONFLICT_MESSAGE,
  STRATUM_COMMERCIAL_LABEL,
  STRATUM_COMMERCIAL_VALUE,
} from './constants';
import { LocationMap } from './LocationMap';
import { COORDINATES_MESSAGE, parseCoordinates, type FieldErrors } from './section-save';
import type { DraftValues } from './types';

interface LocationSectionProps {
  draftValues: DraftValues;
  onChange: (field: string, value: string) => void;
  errors?: FieldErrors;
  /**
   * Si el estrato 1–6 es obligatorio según el tipo de persona y de cliente ya guardados (los que
   * evalúa la API). Sin él se deduce del borrador.
   */
  stratumRequired?: boolean;
  /** Sin permiso de dirección las coordenadas no se envían: no se dejan escribir. */
  addressRestricted?: boolean;
}

export function LocationSection({
  draftValues,
  onChange,
  errors = {},
  stratumRequired = isExpedienteStratumRequired(
    draftValues.personType,
    draftValues.customerSegment,
  ),
  addressRestricted = false,
}: LocationSectionProps) {
  const stratum = draftValues.stratum ?? EMPTY_VALUE;
  const commercialChosen = stratum === STRATUM_COMMERCIAL_VALUE;
  const commercialConflict = commercialChosen && stratumRequired;
  // Con uso no residencial, sin estrato guardado el campo ya es la opción 0.
  const showCommercial = !stratumRequired && (stratum === EMPTY_VALUE || commercialChosen);
  const department = draftValues.department || DEPARTAMENTO_DEFAULT;
  const latitude = draftValues.latitude ?? EMPTY_VALUE;
  const longitude = draftValues.longitude ?? EMPTY_VALUE;
  const point = parseCoordinates(latitude, longitude);
  // Se muestra lo tecleado; latitud y longitud se derivan sin reescribirlo.
  const coordinates =
    draftValues.coordinatesText ??
    (latitude || longitude ? `${latitude}${latitude ? ', ' : ''}${longitude}` : EMPTY_VALUE);

  const field = (name: keyof typeof FIELD_PLACEHOLDERS) => ({
    id: `location-${name}`,
    label: FIELD_LABELS[name]!,
    value: draftValues[name] ?? EMPTY_VALUE,
    placeholder: FIELD_PLACEHOLDERS[name],
    error: errors[name],
    onChange: (event: React.ChangeEvent<HTMLInputElement>) => onChange(name, event.target.value),
  });

  const restricted = addressRestricted
    ? { readOnly: true, helperText: DOCUMENT_RESTRICTED_LABEL }
    : {};

  const changeCoordinates = (value: string) => {
    onChange('coordinatesText', value);
    const [first = '', ...rest] = value.trim().split(',');
    onChange('latitude', first.trim());
    onChange('longitude', rest.join(',').trim());
  };

  return (
    <div className="grid gap-3 sm:@xs:grid-cols-2">
      <div className="sm:@xs:col-span-2">
        <Input {...field('address')} {...restricted} />
      </div>
      <Input {...field('neighborhood')} {...restricted} />
      <Select
        id="location-municipality"
        label={FIELD_LABELS.municipality!}
        value={draftValues.municipality ?? EMPTY_VALUE}
        onChange={(event) => onChange('municipality', event.target.value)}
        placeholder="Selecciona el municipio"
        disabled={addressRestricted}
        helperText={
          addressRestricted
            ? DOCUMENT_RESTRICTED_LABEL
            : `Departamento: ${formatDepartamento(department)}`
        }
        {...(errors.municipality ? { error: errors.municipality } : {})}
      >
        {getMunicipiosByDepartamento(department).map((municipality) => (
          <option key={municipality.value} value={municipality.value}>
            {municipality.label}
          </option>
        ))}
      </Select>
      <Select
        id="location-stratum"
        label={FIELD_LABELS.stratum!}
        value={showCommercial ? STRATUM_COMMERCIAL_VALUE : stratum}
        onChange={(event) =>
          // Con cliente residencial se conserva la elección para mostrar el conflicto.
          onChange(
            'stratum',
            event.target.value === STRATUM_COMMERCIAL_VALUE && !stratumRequired
              ? EMPTY_VALUE
              : event.target.value,
          )
        }
        placeholder="Selecciona"
        {...(commercialConflict
          ? { error: STRATUM_COMMERCIAL_CONFLICT_MESSAGE, errorOrigin: 'blur' as const }
          : stratum === '0'
            ? {
                helperText: stratumRequired
                  ? 'El estrato 0 guardado no es válido. Elige de 1 a 6.'
                  : 'Confirma el estrato: elige de 0 a 6 y guarda.',
              }
            : {})}
      >
        <option value={STRATUM_COMMERCIAL_VALUE}>{STRATUM_COMMERCIAL_LABEL}</option>
        {['1', '2', '3', '4', '5', '6'].map((value) => (
          <option key={value} value={value}>
            {value}
          </option>
        ))}
      </Select>
      <Input {...field('postalCode')} {...restricted} maxLength={12} />
      <div className="sm:@xs:col-span-2">
        <Input
          id="location-coordinates"
          label="Ubicación (latitud, longitud)"
          helperText={
            addressRestricted
              ? DOCUMENT_RESTRICTED_LABEL
              : 'Usa grados decimales separados por coma. Ej.: 4.581430, -74.447581'
          }
          placeholder="Latitud, longitud"
          readOnly={addressRestricted}
          value={coordinates}
          onChange={(event) => changeCoordinates(event.target.value)}
          error={
            errors.coordinates ??
            (latitude && longitude && !point ? COORDINATES_MESSAGE : undefined)
          }
        />
      </div>
      {point ? (
        <div className="sm:@xs:col-span-2">
          <LocationMap latitude={point[0]} longitude={point[1]} className="h-44" />
        </div>
      ) : null}
    </div>
  );
}
