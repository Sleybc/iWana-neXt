'use client';

import { useEffect, useRef, useState } from 'react';
import { Controller, useForm } from 'react-hook-form';
import { z } from 'zod';
import {
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  Checkbox,
  FormPageSection,
  FormStatus,
  SegmentedControl,
  Select,
} from '@iwana/ui';
import {
  AccessPermissionKey,
  ConsentChannel,
  CreateSubscriberSchema,
  isRutResponsibilitiesRequired,
  isStratumRequired,
  NitFormatError,
  parseExpedienteNit,
  type CreateSubscriberPayload,
  PersonType,
  type RutResponsibility,
  type UpdateSubscriberPayload,
  UpdateSubscriberSchema,
  type VatResponsibility,
} from '@iwana/shared';
import type { SubscriberRecord } from '@/lib/api-client';
import { ApiError, privacyApi } from '@/lib/api-client';
import { LegalTextContent } from '@/components/privacy/LegalTextContent';
import { LegalTextReferences } from '@/components/privacy/LegalTextReferences';
import { useEnabledPurposes } from '@/components/privacy/use-enabled-purposes';
import { usePermissions } from '@/components/access-control/permissions-context';
import type { DataPurpose, LegalText } from '@iwana/shared';
import Link from 'next/link';
import { JuridicaPersonFields } from './JuridicaPersonFields';
import { NaturalPersonFields, type NaturalDocumentFieldState } from './NaturalPersonFields';
import { PERSON_TYPE_OPTIONS, STRATUM_COMMERCIAL_VALUE } from './subscriber-ui';
import { SharedPersonFields } from './SharedPersonFields';
import { SubscriberFiscalFields } from './SubscriberFiscalFields';
import { filterRutResponsibilities, validateNitVerificationDigit } from './subscriber-fiscal';
import { VatTreatmentBanner } from './VatTreatmentBanner';
import {
  DOCUMENT_RESTRICTED_CREATE_HELP,
  DOCUMENT_RESTRICTED_CREATE_NATURAL_MESSAGE,
  DOCUMENT_RESTRICTED_EDIT_HELP,
  isDocumentNumberRestricted,
  saveForbiddenMessage,
  subscriberPrivacyMessage,
} from './subscriber-document-access';

const CONSENT_CHANNEL_OPTIONS = [
  { value: ConsentChannel.TELEFONO, label: 'Teléfono' },
  { value: ConsentChannel.PRESENCIAL, label: 'Presencial' },
  { value: ConsentChannel.EMAIL, label: 'Correo electrónico' },
  { value: ConsentChannel.MENSAJE_TEXTO, label: 'Mensaje de texto' },
  { value: ConsentChannel.MENSAJERIA_INSTANTANEA, label: 'Mensajería instantánea' },
];

export interface SubscriberFormValues {
  personType: PersonType;
  customerSegment: string;
  documentType: string;
  documentNumber: string;
  firstName: string;
  lastName: string;
  stratum: string;
  birthDate: string;
  nit: string;
  nitVerificationDigit: string;
  businessName: string;
  commercialName: string;
  legalRepresentativeFullName: string;
  legalRepresentativeDocumentType: string;
  legalRepresentativeDocumentNumber: string;
  vatResponsibility: VatResponsibility | '';
  rutResponsibilities: RutResponsibility[];
  email: string;
  phone: string;
  whatsapp: string;
  address: string;
  neighborhood: string;
  city: string;
  department: string;
  postalCode: string;
}

interface SubscriberFormProps {
  initialData?: SubscriberRecord | null;
  onSave: (payload: CreateSubscriberPayload | UpdateSubscriberPayload) => Promise<void>;
  onCancel?: () => void;
}

function buildDefaults(initialData?: SubscriberRecord | null): SubscriberFormValues {
  return {
    personType: initialData?.personType ?? PersonType.NATURAL,
    customerSegment: initialData?.customerSegment ?? '',
    documentType: initialData?.documentType ?? '',
    documentNumber: initialData?.documentNumber ?? '',
    firstName: initialData?.firstName ?? '',
    lastName: initialData?.lastName ?? '',
    stratum: initialData?.stratum ? String(initialData.stratum) : '',
    birthDate: initialData?.birthDate ?? '',
    nit: initialData?.nit ?? '',
    nitVerificationDigit: initialData?.nitVerificationDigit ?? '',
    businessName: initialData?.businessName ?? '',
    commercialName: initialData?.commercialName ?? '',
    // El documento del representante no viaja en la respuesta: se captura solo para cambiarlo.
    legalRepresentativeFullName: '',
    legalRepresentativeDocumentType: '',
    legalRepresentativeDocumentNumber: '',
    vatResponsibility: initialData?.vatResponsibility ?? '',
    rutResponsibilities: filterRutResponsibilities(initialData?.rutResponsibilities),
    email: initialData?.email ?? '',
    phone: initialData?.phone ?? '',
    whatsapp: initialData?.whatsapp ?? '',
    address: initialData?.address ?? '',
    neighborhood: initialData?.neighborhood ?? '',
    city: initialData?.city ?? '',
    department: initialData?.department ?? '',
    postalCode: initialData?.postalCode ?? '',
  };
}

// Mensajes visibles para los campos cuyo error de Zod no es apto para el usuario final.
const RUT_RESPONSIBILITIES_REQUIRED_MESSAGE = 'Selecciona al menos una responsabilidad del RUT.';

const FIELD_MESSAGES: Partial<Record<keyof SubscriberFormValues, string>> = {
  vatResponsibility: 'Selecciona la responsabilidad de IVA.',
  rutResponsibilities: RUT_RESPONSIBILITIES_REQUIRED_MESSAGE,
  legalRepresentativeFullName: 'Ingresa el nombre completo del representante legal.',
  legalRepresentativeDocumentType: 'Selecciona el tipo de documento del representante legal.',
  legalRepresentativeDocumentNumber: 'Ingresa el número de documento del representante legal.',
};

const STRATUM_RULE_ERROR_TYPE = 'stratum-rule';
const STRATUM_MISSING_MESSAGE = 'Selecciona un estrato de 1 a 6 para un cliente residencial.';
const STRATUM_COMMERCIAL_CONFLICT_MESSAGE =
  'La opción 0 no aplica a un cliente residencial. Cambia primero el Segmento.';

/** Regla del estrato por segmento (misma que la API); `null` si el valor es coherente. */
function getStratumRuleMessage(values: SubscriberFormValues): string | null {
  if (!isStratumRequired(values.personType, values.customerSegment)) return null;
  if (values.stratum === STRATUM_COMMERCIAL_VALUE) return STRATUM_COMMERCIAL_CONFLICT_MESSAGE;
  return values.stratum ? null : STRATUM_MISSING_MESSAGE;
}

const LEGAL_REPRESENTATIVE_FIELDS: Record<string, keyof SubscriberFormValues> = {
  fullName: 'legalRepresentativeFullName',
  documentType: 'legalRepresentativeDocumentType',
  documentNumber: 'legalRepresentativeDocumentNumber',
};

function resolveIssueField(path: readonly PropertyKey[]): keyof SubscriberFormValues | null {
  const [root, child] = path;
  if (root === 'legalRepresentative') {
    return typeof child === 'string'
      ? (LEGAL_REPRESENTATIVE_FIELDS[child] ?? 'legalRepresentativeFullName')
      : 'legalRepresentativeFullName';
  }
  return typeof root === 'string' ? (root as keyof SubscriberFormValues) : null;
}

// En zod 4 las ramas de `invalid_union` traen rutas relativas a la unión: se les antepone la suya.
function flattenZodIssues(issues: readonly z.core.$ZodIssue[]): z.core.$ZodIssue[] {
  return issues.flatMap((issue) =>
    issue.code === 'invalid_union'
      ? issue.errors.flatMap((branch) =>
          flattenZodIssues(
            branch.map((inner) => ({ ...inner, path: [...issue.path, ...inner.path] })),
          ),
        )
      : [issue],
  );
}

function buildLegalRepresentative(values: SubscriberFormValues, required: boolean) {
  const fullName = values.legalRepresentativeFullName.trim();
  const documentType = values.legalRepresentativeDocumentType;
  const documentNumber = values.legalRepresentativeDocumentNumber.trim();
  if (!required && !fullName && !documentType && !documentNumber) return undefined;
  return { fullName, documentType, documentNumber };
}

function stripEmptyValues<T extends Record<string, unknown>>(value: T): Partial<T> {
  return Object.fromEntries(
    Object.entries(value).filter(
      ([, current]) => current !== '' && current !== null && current !== undefined,
    ),
  ) as Partial<T>;
}

export function SubscriberForm({ initialData, onSave, onCancel }: SubscriberFormProps) {
  const purposes = useEnabledPurposes();
  const [textError, setTextError] = useState(false);
  const [textRetry, setTextRetry] = useState(0);
  const editing = Boolean(initialData);
  const permissions = usePermissions();
  // Edición: manda lo que dijo la API sobre este registro. Alta: el permiso efectivo.
  const documentPermissionPending = !editing && permissions.status === 'loading';
  const documentRestricted = editing
    ? isDocumentNumberRestricted(initialData)
    : !documentPermissionPending &&
      !permissions.hasPermission(AccessPermissionKey.CRM_SUBSCRIBERS_DOCUMENT_READ);
  const documentWritable = !documentRestricted && !documentPermissionPending;
  const documentField: NaturalDocumentFieldState = documentWritable
    ? { mode: 'editable' }
    : documentPermissionPending
      ? { mode: 'disabled' }
      : editing
        ? { mode: 'readonly', help: DOCUMENT_RESTRICTED_EDIT_HELP }
        : { mode: 'disabled', help: DOCUMENT_RESTRICTED_CREATE_HELP };
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [authorizationText, setAuthorizationText] = useState<LegalText | null>(null);
  const [authorizationTextLoading, setAuthorizationTextLoading] = useState(!initialData);
  const [authorizationChannel, setAuthorizationChannel] = useState<ConsentChannel | ''>('');
  const [authorizationChannelError, setAuthorizationChannelError] = useState<string | null>(null);
  const [authorizationChoices, setAuthorizationChoices] = useState<Record<DataPurpose, boolean>>({
    TRATAMIENTO_CONTRACTUAL: false,
    CONTACTO_COMERCIAL: false,
    REPORTE_CENTRALES_RIESGO: false,
    DATOS_BIOMETRICOS: false,
  });
  const {
    control,
    register,
    handleSubmit,
    setValue,
    reset,
    setError,
    clearErrors,
    watch,
    formState: { errors, isSubmitting },
  } = useForm<SubscriberFormValues>({
    defaultValues: buildDefaults(initialData),
  });

  const personType = watch('personType');
  const emailValue = watch('email');
  const phoneValue = watch('phone');
  const segmentValue = watch('customerSegment');
  const stratumValue = watch('stratum');
  const stratumRequired = isStratumRequired(personType, segmentValue);
  const previousSegment = useRef(segmentValue);

  // El conflicto 0/residencial se avisa al instante; la falta de estrato, al volver a
  // Residencial (en un alta vacía no se marca antes de que la persona intente guardar).
  useEffect(() => {
    const segmentChanged = previousSegment.current !== segmentValue;
    previousSegment.current = segmentValue;
    const message = getStratumRuleMessage({
      personType,
      customerSegment: segmentValue,
      stratum: stratumValue,
    } as SubscriberFormValues);
    if (message === STRATUM_COMMERCIAL_CONFLICT_MESSAGE || (message && segmentChanged)) {
      setError('stratum', { type: STRATUM_RULE_ERROR_TYPE, message });
    } else {
      clearErrors('stratum');
    }
  }, [personType, segmentValue, stratumValue, setError, clearErrors]);

  function handleNitChange(rawValue: string) {
    if (rawValue.includes('-')) {
      try {
        const parsed = parseExpedienteNit(rawValue);
        if (parsed?.verificationDigit) {
          setValue('nit', parsed.nit, { shouldDirty: true });
          setValue('nitVerificationDigit', parsed.verificationDigit, { shouldDirty: true });
          clearErrors(['nit', 'nitVerificationDigit']);
          return;
        }
      } catch (error) {
        if (!(error instanceof NitFormatError)) throw error;
      }
    }

    setValue('nit', rawValue, { shouldDirty: true });
    clearErrors('nit');
  }

  useEffect(() => {
    if (!emailValue?.trim() && !phoneValue?.trim()) return;
    if (errors.email?.type === 'contact-required') clearErrors('email');
    if (errors.phone?.type === 'contact-required') clearErrors('phone');
  }, [clearErrors, emailValue, errors.email?.type, errors.phone?.type, phoneValue]);

  useEffect(() => {
    reset(buildDefaults(initialData));
    setSubmitError(null);
  }, [initialData, reset]);

  useEffect(() => {
    if (initialData) return;
    let active = true;
    void privacyApi
      .getCurrentLegalText('AUTORIZACION')
      .then((text) => {
        if (active) setAuthorizationText(text);
      })
      .catch((failure: unknown) => {
        if (active) {
          setAuthorizationText(null);
          setTextError(!(failure instanceof ApiError && failure.status === 404));
        }
      })
      .finally(() => {
        if (active) setAuthorizationTextLoading(false);
      });
    return () => {
      active = false;
    };
  }, [initialData, textRetry]);

  const onSubmit = async (values: SubscriberFormValues) => {
    clearErrors();
    setSubmitError(null);

    if (!editing && values.personType === PersonType.NATURAL && !documentWritable) {
      // El alta de persona natural exige el documento y este perfil no puede registrarlo.
      setSubmitError(
        documentPermissionPending
          ? 'Estamos comprobando tus accesos. Intenta de nuevo en unos segundos.'
          : DOCUMENT_RESTRICTED_CREATE_NATURAL_MESSAGE,
      );
      return;
    }

    const stratumRuleMessage =
      values.personType === PersonType.NATURAL ? getStratumRuleMessage(values) : null;

    let nit = values.nit.trim();
    let nitVerificationDigit = values.nitVerificationDigit.trim();
    if (values.personType === PersonType.JURIDICA && nit.includes('-')) {
      try {
        const parsed = parseExpedienteNit(nit);
        if (!parsed?.verificationDigit) {
          setError('nit', {
            type: 'manual',
            message: 'Revisa el NIT y su dígito de verificación.',
          });
          return;
        }
        nit = parsed.nit;
        nitVerificationDigit = parsed.verificationDigit;
      } catch (error) {
        if (!(error instanceof NitFormatError)) throw error;
        setError('nit', {
          type: 'manual',
          message: 'Revisa el NIT y su dígito de verificación.',
        });
        return;
      }
    }

    const common = {
      personType: values.personType,
      customerSegment: values.customerSegment,
      vatResponsibility: values.vatResponsibility || undefined,
      rutResponsibilities:
        editing && values.rutResponsibilities.length === 0 ? undefined : values.rutResponsibilities,
      email: values.email.trim(),
      phone: values.phone.trim(),
      whatsapp: values.whatsapp.trim() || undefined,
      address: values.address.trim(),
      neighborhood: values.neighborhood.trim() || undefined,
      city: values.city.trim() || undefined,
      department: values.department.trim() || undefined,
      postalCode: values.postalCode.trim() || undefined,
    };

    const basePayload =
      values.personType === PersonType.JURIDICA
        ? stripEmptyValues({
            ...common,
            personType: PersonType.JURIDICA,
            nit,
            nitVerificationDigit: nitVerificationDigit || undefined,
            businessName: values.businessName.trim(),
            commercialName: values.commercialName.trim() || undefined,
            legalRepresentative: buildLegalRepresentative(values, !editing),
          })
        : {
            ...stripEmptyValues({
              ...common,
              personType: PersonType.NATURAL,
              documentType: values.documentType || undefined,
              // Sin acceso al documento nunca viaja: la API respondería 403.
              ...(documentWritable ? { documentNumber: values.documentNumber.trim() } : {}),
              firstName: values.firstName.trim(),
              lastName: values.lastName.trim(),
              birthDate: values.birthDate.trim() || undefined,
            }),
            // La opción 0 se envía como null: en edición quita el estrato guardado (el 0 no existe).
            stratum: /^[1-6]$/.test(values.stratum) ? Number(values.stratum) : null,
          };

    if (!editing && !purposes.enabled.includes('TRATAMIENTO_CONTRACTUAL')) {
      setSubmitError('No fue posible cargar las finalidades habilitadas.');
      return;
    }
    if (!editing && !authorizationChoices.TRATAMIENTO_CONTRACTUAL) {
      setSubmitError(
        'La autorización para prestar y soportar el servicio es necesaria para crear el suscriptor.',
      );
      return;
    }
    if (!editing && !authorizationText) {
      setSubmitError('Publica un texto de autorización vigente antes de crear un suscriptor.');
      return;
    }
    if (!editing && !authorizationChannel) {
      setAuthorizationChannelError('Selecciona cómo otorgó la persona su autorización.');
      return;
    }
    setAuthorizationChannelError(null);

    const authorizations = (
      ['TRATAMIENTO_CONTRACTUAL', 'CONTACTO_COMERCIAL', 'DATOS_BIOMETRICOS'] as const
    )
      .filter((purpose) => purposes.enabled.includes(purpose) && authorizationChoices[purpose])
      .map((purpose) => ({ purpose, granted: true, legalTextId: authorizationText!.id }));
    const payload = editing
      ? basePayload
      : { ...basePayload, authorizationChannel, authorizations };

    const result = editing
      ? UpdateSubscriberSchema.safeParse(payload)
      : CreateSubscriberSchema.safeParse(payload);

    const digitShouldBeChecked =
      values.personType === PersonType.JURIDICA && (!editing || Boolean(nitVerificationDigit));
    const digitError = digitShouldBeChecked
      ? validateNitVerificationDigit(nit, nitVerificationDigit)
      : null;

    if (!result.success || digitError || stratumRuleMessage) {
      if (stratumRuleMessage) {
        setError('stratum', { type: STRATUM_RULE_ERROR_TYPE, message: stratumRuleMessage });
      }
      if (digitError) setError('nitVerificationDigit', { type: 'manual', message: digitError });
      if (result.success) return;

      const contactMissing = !editing && !common.email?.trim() && !common.phone?.trim();

      if (contactMissing) {
        const message = 'Registra al menos un teléfono o un correo.';
        setError('email', { type: 'contact-required', message });
        setError('phone', { type: 'contact-required', message });
      }

      const issues = flattenZodIssues(result.error.issues);
      issues.forEach((issue) => {
        const field = resolveIssueField(issue.path);
        if (!field || (field === 'nitVerificationDigit' && digitError)) return;
        if (field === 'stratum' && stratumRuleMessage) return;
        setError(field, { type: 'manual', message: FIELD_MESSAGES[field] ?? issue.message });
      });

      const firstFormIssue = issues.find((issue) => issue.path.length === 0 && !contactMissing);
      if (firstFormIssue) {
        setSubmitError(firstFormIssue.message);
      }
      return;
    }

    try {
      await onSave(result.data);
    } catch (error) {
      if (error instanceof z.ZodError) {
        setSubmitError(error.issues[0]?.message ?? 'No fue posible validar el formulario.');
        return;
      }
      setSubmitError(
        saveForbiddenMessage(error) ??
          subscriberPrivacyMessage(error, editing) ??
          'No fue posible guardar el suscriptor.',
      );
    }
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle>{editing ? 'Editar suscriptor' : 'Crear suscriptor'}</CardTitle>
      </CardHeader>
      <CardContent className="space-y-6">
        <form onSubmit={handleSubmit(onSubmit)} className="space-y-6" noValidate>
          <Controller
            name="personType"
            control={control}
            render={({ field: personTypeField }) => (
              <SegmentedControl
                aria-label="Tipo de persona"
                options={PERSON_TYPE_OPTIONS}
                value={personTypeField.value}
                onValueChange={(value) => personTypeField.onChange(value)}
              />
            )}
          />

          {personType === PersonType.JURIDICA ? (
            <JuridicaPersonFields
              register={register}
              errors={errors}
              nitValue={watch('nit')}
              digitValue={watch('nitVerificationDigit')}
              onNitChange={handleNitChange}
            />
          ) : (
            <NaturalPersonFields
              control={control}
              register={register}
              errors={errors}
              documentField={documentField}
              stratumRequired={stratumRequired}
            />
          )}

          <SharedPersonFields register={register} errors={errors} />

          <section aria-labelledby="subscriber-fiscal-data-title" className="space-y-3">
            <h3
              id="subscriber-fiscal-data-title"
              className="text-base font-semibold text-iwana-primary dark:text-white/90"
            >
              Datos fiscales
            </h3>
            <Controller
              name="vatResponsibility"
              control={control}
              render={({ field: vatField }) => (
                <Controller
                  name="rutResponsibilities"
                  control={control}
                  render={({ field: rutField }) => (
                    <SubscriberFiscalFields
                      rutResponsibilitiesRequired={isRutResponsibilitiesRequired({
                        personType,
                        vatResponsibility: vatField.value || undefined,
                      })}
                      vatResponsibility={vatField.value}
                      rutResponsibilities={rutField.value}
                      onVatResponsibilityChange={(value) => {
                        vatField.onChange(value);
                        clearErrors('vatResponsibility');
                        if (
                          isRutResponsibilitiesRequired({
                            personType,
                            vatResponsibility: value,
                          }) &&
                          rutField.value.length === 0
                        ) {
                          setError('rutResponsibilities', {
                            type: 'conditional-required',
                            message: RUT_RESPONSIBILITIES_REQUIRED_MESSAGE,
                          });
                        } else {
                          clearErrors('rutResponsibilities');
                        }
                      }}
                      onRutResponsibilitiesChange={(value) => {
                        rutField.onChange(value);
                        clearErrors('rutResponsibilities');
                      }}
                      vatError={errors.vatResponsibility?.message}
                      rutError={errors.rutResponsibilities?.message}
                    />
                  )}
                />
              )}
            />
          </section>

          {!editing ? (
            <FormPageSection title="Autorizaciones para el tratamiento de datos">
              <div className="space-y-3 md:col-span-2">
                {authorizationTextLoading ? (
                  <p
                    role="status"
                    className="text-sm text-iwana-neutral-800 dark:text-iwana-neutral-300"
                  >
                    Cargando el texto vigente…
                  </p>
                ) : authorizationText ? (
                  <>
                    <Card variant="soft" density="compact">
                      <CardContent>
                        <p className="text-sm font-semibold">
                          Texto vigente · versión {authorizationText.version}
                        </p>
                        <LegalTextContent
                          content={authorizationText.content}
                          format={authorizationText.format}
                        />
                        <LegalTextReferences />
                      </CardContent>
                    </Card>
                    <Select
                      id="subscriber-authorization-channel"
                      label="Medio por el que la persona otorgó la autorización"
                      value={authorizationChannel}
                      options={CONSENT_CHANNEL_OPTIONS}
                      placeholder="Selecciona un medio"
                      onChange={(event) => {
                        setAuthorizationChannel(event.target.value as ConsentChannel | '');
                        setAuthorizationChannelError(null);
                      }}
                      {...(authorizationChannelError ? { error: authorizationChannelError } : {})}
                      required
                      aria-required="true"
                    />
                    {purposes.enabled.includes('TRATAMIENTO_CONTRACTUAL') ? (
                      <Checkbox
                        checked={authorizationChoices.TRATAMIENTO_CONTRACTUAL}
                        onChange={(event) =>
                          setAuthorizationChoices((current) => ({
                            ...current,
                            TRATAMIENTO_CONTRACTUAL: event.target.checked,
                          }))
                        }
                        label="Autorizo el uso de mis datos para prestar, facturar y dar soporte al servicio. Es necesaria para crear el suscriptor."
                      />
                    ) : null}
                    {purposes.enabled.includes('CONTACTO_COMERCIAL') ? (
                      <Checkbox
                        checked={authorizationChoices.CONTACTO_COMERCIAL}
                        onChange={(event) =>
                          setAuthorizationChoices((current) => ({
                            ...current,
                            CONTACTO_COMERCIAL: event.target.checked,
                          }))
                        }
                        label="Autorizo recibir ofertas y novedades (opcional)."
                      />
                    ) : null}
                    {purposes.enabled.includes('DATOS_BIOMETRICOS') ? (
                      <Checkbox
                        checked={authorizationChoices.DATOS_BIOMETRICOS}
                        onChange={(event) =>
                          setAuthorizationChoices((current) => ({
                            ...current,
                            DATOS_BIOMETRICOS: event.target.checked,
                          }))
                        }
                        label="Autorizo el uso de datos biométricos (opcional, cuando aplique)."
                      />
                    ) : null}
                    {purposes.failed ? (
                      <p className="text-sm">
                        No fue posible cargar las finalidades.{' '}
                        <Button
                          type="button"
                          variant="link"
                          size="sm"
                          inline
                          onClick={purposes.retry}
                        >
                          Reintentar
                        </Button>
                      </p>
                    ) : null}
                  </>
                ) : textError ? (
                  <p className="text-sm">
                    No fue posible cargar el texto vigente.{' '}
                    <Button
                      type="button"
                      variant="link"
                      size="sm"
                      inline
                      onClick={() => {
                        setAuthorizationTextLoading(true);
                        setTextError(false);
                        setTextRetry((value) => value + 1);
                      }}
                    >
                      Reintentar
                    </Button>
                  </p>
                ) : (
                  <div className="space-y-2 text-sm">
                    <p>
                      No hay un texto de autorización vigente. La captura está bloqueada hasta
                      publicar uno.
                    </p>
                    <Button asChild variant="link" size="sm" inline>
                      <Link href="/dashboard/privacy?view=legal">Administrar textos legales</Link>
                    </Button>
                  </div>
                )}
              </div>
            </FormPageSection>
          ) : null}

          <FormStatus status={submitError ? 'error' : 'idle'} message={submitError ?? undefined} />

          {initialData && (
            <VatTreatmentBanner
              personType={initialData.personType}
              vatResponsibility={initialData.vatResponsibility}
              rutResponsibilities={filterRutResponsibilities(initialData.rutResponsibilities)}
            />
          )}

          <div className="flex flex-wrap justify-end gap-3">
            {onCancel && (
              <Button type="button" variant="secondary" onClick={onCancel}>
                Cancelar
              </Button>
            )}
            <Button type="submit" disabled={isSubmitting}>
              {isSubmitting ? 'Guardando...' : editing ? 'Guardar cambios' : 'Crear suscriptor'}
            </Button>
          </div>
        </form>
      </CardContent>
    </Card>
  );
}
