// apps/portal/src/components/users/CreateUserModal.tsx
'use client';

import { useEffect, useId, useRef, useState, type RefObject } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { AlertTriangle, CheckCircle2, ChevronDown, Copy, UserPlus } from 'lucide-react';
import {
  type AccessPermissionKey,
  isAccessProfileEffectiveForUser,
  TENANT_ASSIGNABLE_ROLES,
  UserRole,
} from '@iwana/shared';
import {
  Alert,
  AlertDescription,
  AlertTitle,
  Button,
  Card,
  CardContent,
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  FormField,
  FormStatus,
  Input,
  Select,
} from '@iwana/ui';
import type {
  AccessPermissionsCatalog,
  AccessProfileView,
  CreateInternalUserDto,
} from '@/lib/api-client';
import { getDefaultOperationalResource, getPortalUserRoleLabel } from '@/lib/user-labels';
import { findStandardTemplate, swapStandardTemplate } from './standard-template';
import { CompanyRolesAssignmentSection } from './CompanyRolesAssignmentSection';
import { UserProfileFields } from './UserProfileFields';

const createUserSchema = z.object({
  email: z.string().trim().email('Ingresa un correo válido.'),
  role: z.string().min(1, 'Selecciona un rol.'),
  firstName: z.string().trim().max(100, 'Máximo 100 caracteres.').optional().or(z.literal('')),
  lastName: z.string().trim().max(100, 'Máximo 100 caracteres.').optional().or(z.literal('')),
  phone: z.string().max(15, 'Máximo 15 caracteres.').optional().or(z.literal('')),
  jobTitle: z.string().trim().max(150, 'Máximo 150 caracteres.').optional().or(z.literal('')),
  documentType: z.string().optional(),
  documentNumber: z.string().trim().max(20, 'Máximo 20 caracteres.').optional().or(z.literal('')),
  mfaRequired: z.boolean().optional(),
  isOperationalResource: z.boolean().optional(),
});

type CreateUserFormValues = z.infer<typeof createUserSchema>;

interface CreateUserModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSubmit: (dto: CreateInternalUserDto, companyRoleIds: string[]) => Promise<void>;
  isSubmitting: boolean;
  error: string | null;
  accessCatalog: AccessPermissionsCatalog | null;
  availableProfiles: AccessProfileView[];
  tempPassword?: string | null;
  tempPasswordEmail?: string | null;
  onDismissSuccess?: () => void;
  /** Destino del foco al cerrar si el control que abrió el diálogo ya no existe (§3.16). */
  returnFocusFallbackRef?: RefObject<HTMLElement | null>;
}

export function CreateUserModal({
  isOpen,
  onClose,
  onSubmit,
  isSubmitting,
  error,
  accessCatalog,
  availableProfiles,
  tempPassword,
  tempPasswordEmail,
  onDismissSuccess,
  returnFocusFallbackRef,
}: CreateUserModalProps) {
  const formId = useId();
  const [serverError, setServerError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [showSuccess, setShowSuccess] = useState(false);
  const [selectedCompanyRoleIds, setSelectedCompanyRoleIds] = useState<string[]>([]);
  const [secretsSaved, setSecretsSaved] = useState(false);
  const [confirmClose, setConfirmClose] = useState(false);
  /** Categoría cuyo acceso estándar ya se marcó: evita volver a marcarlo si el administrador lo quitó. */
  const appliedTemplateRoleRef = useRef<string | undefined>(undefined);

  const {
    register,
    handleSubmit,
    reset,
    watch,
    setValue,
    formState: { errors, isDirty, dirtyFields },
  } = useForm<CreateUserFormValues>({
    resolver: zodResolver(createUserSchema),
    defaultValues: {
      email: '',
      role: '',
      firstName: '',
      lastName: '',
      phone: '',
      jobTitle: '',
      documentType: '',
      documentNumber: '',
      mfaRequired: false,
      isOperationalResource: false,
    },
  });

  useEffect(() => {
    if (isOpen) {
      reset({
        email: '',
        role: '',
        firstName: '',
        lastName: '',
        phone: '',
        jobTitle: '',
        documentType: '',
        documentNumber: '',
        mfaRequired: false,
        isOperationalResource: false,
      });
      setServerError(null);
      setCopied(false);
      setShowSuccess(false);
      setSelectedCompanyRoleIds([]);
      appliedTemplateRoleRef.current = undefined;
      setSecretsSaved(false);
      setConfirmClose(false);
    }
  }, [isOpen, reset]);

  useEffect(() => {
    if (error) setServerError(error);
  }, [error]);

  useEffect(() => {
    // Mantener el estado de éxito sincronizado con las props evita estados stale
    // cuando el padre limpia la clave temporal al cerrar el flujo.
    const nextShowSuccess = Boolean(tempPassword && tempPasswordEmail);
    setShowSuccess(nextShowSuccess);
    if (!nextShowSuccess) {
      setSecretsSaved(false);
      setConfirmClose(false);
      setCopied(false);
    }
  }, [tempPassword, tempPasswordEmail]);

  const selectedBaseRole = watch('role') as UserRole | '';
  const isOperationalResource = watch('isOperationalResource');
  const documentTypeValue = watch('documentType') ?? '';

  useEffect(() => {
    if (dirtyFields.isOperationalResource) {
      return;
    }

    const suggestedValue = getDefaultOperationalResource(selectedBaseRole);
    if (isOperationalResource === suggestedValue) {
      return;
    }

    setValue('isOperationalResource', suggestedValue, { shouldDirty: false });
  }, [dirtyFields.isOperationalResource, isOperationalResource, selectedBaseRole, setValue]);

  useEffect(() => {
    if (!selectedBaseRole) {
      setSelectedCompanyRoleIds([]);
      return;
    }

    // Guard: si los perfiles aun no cargaron no filtrar la seleccion actual para evitar limpiar
    // una seleccion valida ante un fallo de red transitorio.
    if (availableProfiles.length === 0) return;

    setSelectedCompanyRoleIds((current) =>
      current.filter((profileId) =>
        availableProfiles.some(
          (profile) =>
            profile.id === profileId &&
            isAccessProfileEffectiveForUser({ profile, user: { role: selectedBaseRole } }),
        ),
      ),
    );
  }, [availableProfiles, selectedBaseRole]);

  // RF-ACC-26: el acceso estándar de la categoría elegida llega marcado y se intercambia si
  // cambia la categoría. Si los perfiles cargan después, se marca en cuanto estén.
  useEffect(() => {
    if (!selectedBaseRole) {
      appliedTemplateRoleRef.current = undefined;
      return;
    }

    if (appliedTemplateRoleRef.current === selectedBaseRole) return;
    if (!findStandardTemplate(availableProfiles, selectedBaseRole)) return;

    const previousRole = appliedTemplateRoleRef.current;
    appliedTemplateRoleRef.current = selectedBaseRole;
    setSelectedCompanyRoleIds((current) =>
      swapStandardTemplate(current, availableProfiles, previousRole, selectedBaseRole),
    );
  }, [availableProfiles, selectedBaseRole]);

  const onFormSubmit = async (values: CreateUserFormValues) => {
    setServerError(null);
    const dto: CreateInternalUserDto = {
      email: values.email.trim(),
      role: values.role,
    };
    if (values.firstName?.trim()) dto.firstName = values.firstName.trim();
    if (values.lastName?.trim()) dto.lastName = values.lastName.trim();
    if (values.phone?.trim()) {
      const raw = values.phone.trim().replace(/\s/g, '');
      // Normalizar a E.164 con prefijo Colombia si el usuario no lo incluyó
      dto.phone = raw.startsWith('+') ? raw : `+57${raw}`;
    }
    if (values.jobTitle?.trim()) dto.jobTitle = values.jobTitle.trim();
    if (values.documentType) dto.documentType = values.documentType;
    if (values.documentNumber?.trim()) dto.documentNumber = values.documentNumber.trim();
    if (values.mfaRequired) dto.mfaRequired = values.mfaRequired;
    if (values.isOperationalResource !== undefined) {
      dto.isOperationalResource = values.isOperationalResource;
    }

    await onSubmit(dto, selectedCompanyRoleIds);
  };

  function toggleCompanyRole(profileId: string) {
    setSelectedCompanyRoleIds((current) =>
      current.includes(profileId)
        ? current.filter((item) => item !== profileId)
        : [...current, profileId],
    );
  }

  const handleCopy = async () => {
    if (tempPassword) {
      try {
        await navigator.clipboard.writeText(tempPassword);
        setCopied(true);
        setSecretsSaved(true);
        setConfirmClose(false);
        setTimeout(() => setCopied(false), 2000);
      } catch {
        // Sin feedback de error aquí: el usuario puede seleccionar y copiar manualmente.
      }
    }
  };

  const handleDismiss = () => {
    setConfirmClose(false);
    setShowSuccess(false);
    onDismissSuccess?.();
    onClose();
  };

  const requestClose = () => {
    if (showSuccess && tempPassword && !secretsSaved) {
      setConfirmClose(true);
      return;
    }
    if (showSuccess) {
      handleDismiss();
      return;
    }
    onClose();
  };

  if (!isOpen) return null;

  return (
    <Dialog
      open={isOpen}
      onOpenChange={(open) => {
        if (!open) {
          requestClose();
        }
      }}
    >
      <DialogContent
        size="md"
        busy={isSubmitting}
        {...(showSuccess ? { role: 'alertdialog' } : {})}
        {...(returnFocusFallbackRef ? { returnFocusFallbackRef } : {})}
      >
        <DialogHeader>
          <DialogTitle>{showSuccess ? 'Usuario creado' : 'Crear usuario interno'}</DialogTitle>
          {!showSuccess ? (
            <DialogDescription>
              Registra un nuevo colaborador con su rol, datos base y política inicial de
              verificación en dos pasos.
            </DialogDescription>
          ) : null}
        </DialogHeader>

        <DialogBody>
          {confirmClose && (
            <Alert
              variant="warning"
              className="mb-4"
              action={
                <div className="flex flex-wrap items-center justify-end gap-2">
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    onClick={() => setConfirmClose(false)}
                  >
                    Seguir aquí
                  </Button>
                  <Button type="button" variant="primary" size="sm" onClick={handleDismiss}>
                    Ya la guardé
                  </Button>
                </div>
              }
            >
              <AlertTitle>Contraseña temporal</AlertTitle>
              <AlertDescription>
                ¿Ya guardaste la contraseña temporal? No podrás verla de nuevo.
              </AlertDescription>
            </Alert>
          )}

          {showSuccess && tempPassword ? (
            <div className="space-y-4">
              {serverError ? (
                <Alert variant="error" icon={<AlertTriangle />}>
                  <AlertTitle>Asignación de roles incompleta</AlertTitle>
                  <AlertDescription>{serverError}</AlertDescription>
                </Alert>
              ) : null}
              <Alert variant="success" icon={<CheckCircle2 />}>
                <AlertTitle>Usuario creado</AlertTitle>
                <AlertDescription>
                  Comparte la siguiente clave temporal con <strong>{tempPasswordEmail}</strong>. El
                  usuario deberá cambiarla al primer inicio de sesión.
                </AlertDescription>
              </Alert>

              <Alert variant="warning">
                <AlertTitle>Contraseña de un solo uso</AlertTitle>
                <AlertDescription>
                  Esta contraseña solo se muestra una vez. El usuario deberá cambiarla en el próximo
                  inicio de sesión.
                </AlertDescription>
              </Alert>

              <Card variant="soft">
                <CardContent className="space-y-2">
                  <p className="text-sm font-medium text-iwana-primary dark:text-white/90">
                    Clave temporal
                  </p>
                  <div className="flex items-center gap-2">
                    <code className="min-w-0 flex-1 select-all break-all font-mono text-lg font-bold text-iwana-primary dark:text-white/90">
                      {tempPassword}
                    </code>
                    <Button
                      type="button"
                      variant="secondary"
                      size="sm"
                      onClick={() => void handleCopy()}
                    >
                      {copied ? (
                        <>
                          <CheckCircle2 aria-hidden="true" />
                          Copiado
                        </>
                      ) : (
                        <>
                          <Copy aria-hidden="true" />
                          Copiar
                        </>
                      )}
                    </Button>
                  </div>
                </CardContent>
              </Card>
            </div>
          ) : (
            <form
              id={formId}
              onSubmit={handleSubmit(onFormSubmit)}
              noValidate
              className="space-y-4"
            >
              <Alert variant="neutral" live="off" icon={<UserPlus />}>
                <AlertTitle>Alta controlada</AlertTitle>
                <AlertDescription>
                  Los campos marcados como obligatorios definen identidad de acceso. Los demás
                  enriquecen el perfil operativo del colaborador.
                </AlertDescription>
              </Alert>

              <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                <FormField
                  label="Correo electrónico"
                  required
                  errorOrigin="submit"
                  className="col-span-full"
                  {...(errors.email?.message ? { error: errors.email.message } : {})}
                >
                  <Input
                    id="create-email"
                    type="email"
                    autoComplete="email"
                    disabled={isSubmitting}
                    {...register('email')}
                  />
                </FormField>

                <FormField
                  label="Categoría base"
                  required
                  errorOrigin="submit"
                  className="col-span-full md:col-span-1"
                  {...(errors.role?.message ? { error: errors.role.message } : {})}
                >
                  <Select
                    id="create-role"
                    disabled={isSubmitting}
                    value={selectedBaseRole}
                    {...register('role')}
                  >
                    <option value="">Selecciona una categoría base</option>
                    {TENANT_ASSIGNABLE_ROLES.map((role) => (
                      <option key={role} value={role}>
                        {getPortalUserRoleLabel(role)}
                      </option>
                    ))}
                  </Select>
                </FormField>

                {selectedBaseRole ? (
                  <div className="col-span-full">
                    <CompanyRolesAssignmentSection
                      baseRole={selectedBaseRole}
                      availableProfiles={availableProfiles}
                      selectedProfileIds={selectedCompanyRoleIds}
                      compatibilityMatrix={
                        accessCatalog?.compatibilityMatrix ??
                        ({} as Record<UserRole, AccessPermissionKey[]>)
                      }
                      catalog={accessCatalog}
                      onToggleProfile={toggleCompanyRole}
                    />
                  </div>
                ) : null}

                <Card className="col-span-full" density="compact">
                  <CardContent>
                    <details className="group">
                      <summary className="flex cursor-pointer list-none items-center justify-between gap-3 rounded-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus">
                        <div>
                          <p className="text-sm font-medium text-iwana-primary dark:text-white/90">
                            Datos de perfil (opcional)
                          </p>
                          <p className="mt-1 text-xs text-iwana-neutral-700 dark:text-iwana-neutral-400">
                            Nombre, contacto, documento y preferencias operativas.
                          </p>
                        </div>
                        <ChevronDown
                          className="h-4 w-4 shrink-0 text-iwana-primary transition-transform group-open:rotate-180 dark:text-iwana-primary-300"
                          aria-hidden="true"
                        />
                      </summary>
                      <div className="mt-4 grid grid-cols-1 gap-4 md:grid-cols-2">
                        <UserProfileFields
                          idPrefix="create"
                          register={register}
                          errors={errors}
                          isSubmitting={isSubmitting}
                          documentTypeValue={documentTypeValue}
                          documentNumberFullWidth={true}
                          phonePlaceholder="3001234567"
                          operationalResourceDescription="Si lo activas, esta persona podrá aparecer en agenda diaria, capacidad visible y recomendaciones operativas. Si lo desactivas, seguirá disponible para agenda general."
                        />
                      </div>
                    </details>
                  </CardContent>
                </Card>
              </div>

              <FormStatus
                status={serverError ? 'error' : 'idle'}
                message={
                  serverError ? (
                    <>
                      <span>No se pudo crear el usuario.</span> <span>{serverError}</span>
                    </>
                  ) : undefined
                }
              />
            </form>
          )}
        </DialogBody>

        <DialogFooter>
          {showSuccess && tempPassword ? (
            <Button type="button" variant="primary" onClick={requestClose}>
              Entendido
            </Button>
          ) : (
            <>
              <Button
                type="button"
                variant="secondary"
                onClick={requestClose}
                disabled={isSubmitting}
              >
                Cancelar
              </Button>
              <Button
                type="submit"
                form={formId}
                variant="primary"
                loading={isSubmitting}
                disabled={!isDirty}
              >
                {isSubmitting ? 'Creando...' : 'Crear usuario'}
              </Button>
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
