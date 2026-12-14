'use client';

import { Fragment, useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { AlertTriangle, CheckCircle2, Copy, Download, Loader2, Upload } from 'lucide-react';
import {
  Alert,
  AlertDescription,
  AlertTitle,
  Badge,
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
  ProgressMeter,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@iwana/ui';
import {
  formatFullName,
  UserRole,
  type UsersBulkJobResultResponse,
  type UsersBulkJobStatusResponse,
} from '@iwana/shared';
import {
  usersApi,
  type AccessProfileView,
  type BulkCreateInternalUserDto,
  ApiError,
} from '@/lib/api-client';
import { ensureIdempotencyKey } from '@/lib/idempotency-key';
import {
  getPortalUserRoleLabel,
  resolveDocumentTypeFromCsv,
  resolveUserRoleFromCsv,
} from '@/lib/user-labels';
import { readActiveBulkJobId, writeActiveBulkJobId } from './bulk-import-job-storage';
import { parseUsersImportCsv, type ParsedUserImportRow } from './users-import-csv';
import {
  resolveImportCompanyRoles,
  resolveImportOperationalResource,
  resolveImportStatus,
  type CompanyRolesAccess,
} from './users-import-rules';

export type { CompanyRolesAccess } from './users-import-rules';

import { PortalInfoHint } from '@/components/shared/PortalInfoHint';

const MAX_FILE_SIZE_BYTES = 1_048_576; // 1MB
const MAX_USERS = 100;
const POLL_INTERVAL_MS = 2000;

type ParsedRow = ParsedUserImportRow;

interface ValidatedRow extends ParsedRow {
  isValid: boolean;
  errors: string[];
  /** Avisos que no bloquean el envío (spec 2026-11-28 §2.5). */
  notices: string[];
  /** Ausente = nace pendiente de verificación (§2.2). */
  importStatus?: 'INACTIVE';
  /** false si el valor de «Estado» no se puede importar: la columna muestra «—». */
  statusImportable: boolean;
  /** Ids de los roles de empresa que se asignarán (§2.3). */
  profileIds: string[];
  /** Ausente = valor por defecto del servidor (§2.4). */
  operationalResource?: boolean;
}

type SucceededItem = UsersBulkJobResultResponse['succeeded'][number];

/** Fila del resultado que sí trae contraseña temporal: las inactivas no la traen (§2.6). */
type CredentialItem = SucceededItem & { temporaryPassword: string };

/** §2.6: la cuenta inactiva se reconoce por su estado, no por la falta de contraseña. */
function isInactiveItem(item: SucceededItem): boolean {
  return item.status === 'INACTIVE';
}

/**
 * Solo las filas no inactivas con contraseña se copian o descargan. Una pendiente puede
 * llegar sin contraseña (p. ej. tras reintentar el job): se lista con su nota, sin copiarla.
 */
function hasTemporaryPassword(item: SucceededItem): item is CredentialItem {
  return !isInactiveItem(item) && Boolean(item.temporaryPassword);
}

const INACTIVE_ADMIN_NOTICE =
  'Un administrador inactivo no lo puede activar otro administrador de la empresa: solo el soporte de plataforma.';

const PASSWORD_UNAVAILABLE_NOTE = 'Contraseña no disponible: usa “Restablecer contraseña”';

const NO_PROFILES: readonly AccessProfileView[] = [];

/** Columnas de la tabla de vista previa; la fila de avisos las ocupa todas. */
const PREVIEW_COLUMNS = 7;

/** Tono de aviso (par `warning` del DS): se distingue de los errores. */
const NOTICE_TEXT_CLASS =
  'flex items-start gap-1 text-xs font-medium text-warning-700 dark:text-warning-400';

/** Texto de apoyo y de error en línea, con los pares de contraste del DS (§2.8). */
const MUTED_TEXT_CLASS = 'text-iwana-neutral-700 dark:text-iwana-neutral-400';
const STRONG_TEXT_CLASS = 'text-iwana-primary dark:text-white/90';

const COMPANY_ROLES_NOT_IMPORTED: Record<
  Exclude<CompanyRolesAccess, 'assign' | 'loading'>,
  string
> = {
  'no-read': 'Los roles de empresa no se importan: no tienes permiso para verlos.',
  'no-assign': 'Los roles de empresa no se importan: no tienes permiso para asignarlos.',
  unavailable: 'No se pudieron cargar los roles de empresa: no se importarán.',
};

const COMPANY_ROLES_FORBIDDEN =
  'No tienes permiso para asignar roles de empresa. Quita la columna «Roles de empresa» del archivo o pide el permiso.';

const IMPORT_START_FAILED = 'No pudimos iniciar la importación. Intenta de nuevo en unos minutos.';

/** «1 válida» / «2 válidas». */
function plural(count: number, singular: string, pluralForm: string): string {
  return count === 1 ? singular : pluralForm;
}

/**
 * Frase de resultado. Sin filas inactivas conserva el texto previo; con ellas, las
 * menciones a contraseñas cuentan solo las filas que sí la traen (§2.6).
 */
function credentialsSummary(
  partial: boolean,
  summary: UsersBulkJobResultResponse['summary'],
  withPassword: number,
  withoutPassword: number,
): string {
  const created = partial
    ? `Se crearon ${summary.succeeded} de ${summary.total} usuarios`
    : `Se crearon ${summary.succeeded} usuarios`;
  if (withoutPassword === 0) {
    return partial
      ? `${created}. Revisa los que fallaron y guarda las contraseñas de los creados.`
      : `${created}. Guarda las contraseñas temporales ahora; no podrás verlas de nuevo.`;
  }
  if (withPassword === 0) {
    return partial ? `${created}. Revisa los que fallaron.` : `${created}.`;
  }
  const passwords =
    withPassword === 1
      ? '1 tiene contraseña temporal'
      : `${withPassword} tienen contraseña temporal`;
  const save = withPassword === 1 ? 'Guárdala' : 'Guárdalas';
  return partial
    ? `${created}; ${passwords}. Revisa los que fallaron y ${save.toLowerCase()} ahora.`
    : `${created}; ${passwords}. ${save} ahora; no podrás ${withPassword === 1 ? 'verla' : 'verlas'} de nuevo.`;
}

function inactiveUsersLine(count: number): string {
  return count === 1
    ? '1 usuario se creó inactivo y no tiene contraseña: para activarlo, cambia su estado y usa “Restablecer contraseña”.'
    : `${count} usuarios se crearon inactivos y no tienen contraseña: para activarlos, cambia su estado y usa “Restablecer contraseña”.`;
}

interface BulkImportUsersModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSuccess: () => void;
  /** Notifica al listado para mostrar/ocultar el banner de progreso. */
  onActiveJobChange?: (jobId: string | null) => void;
  /** Job en curso al reabrir desde el banner. */
  resumeJobId?: string | null;
  /** Roles de empresa de la empresa, para traducir nombres (spec 2026-11-28 §2.3). */
  availableProfiles?: readonly AccessProfileView[];
  /**
   * 'assign' = puede leer y asignar; 'loading' = aún cargan permisos o roles (no deja
   * importar si el archivo trae roles); 'no-read' / 'no-assign' / 'unavailable' = se avisa
   * y no se envían.
   */
  companyRolesAccess?: CompanyRolesAccess;
}

type Step = 'upload' | 'preview' | 'progress' | 'credentials' | 'failure' | 'claimed';

type ConfirmCloseMode = 'progress' | 'secrets' | null;

function downloadTemplate() {
  const headers =
    'email,role,firstName,lastName,phone,jobTitle,documentType,documentNumber,status,companyRoles,isOperationalResource';
  const example =
    'usuario@ejemplo.com,Administrador,Nombre,Apellido,+573001234567,Analista,CC,123456789,,,';
  const content = `${headers}\n${example}`;

  const blob = new Blob([content], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = 'plantilla_usuarios.csv';
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

function downloadCredentialsCsv(items: readonly CredentialItem[]): void {
  const header = 'email,role,temporaryPassword';
  const lines = items.map((item) => {
    const email = escapeCsv(item.email);
    const role = escapeCsv(getPortalUserRoleLabel(item.role));
    const password = escapeCsv(item.temporaryPassword);
    return `${email},${role},${password}`;
  });
  const content = `${header}\n${lines.join('\n')}`;
  const blob = new Blob([content], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = 'credenciales-temporales-usuarios.csv';
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

function escapeCsv(value: string): string {
  if (/[",\n\r]/.test(value)) {
    return `"${value.replace(/"/g, '""')}"`;
  }
  return value;
}

function validateRow(
  row: ParsedRow,
  profiles: readonly AccessProfileView[],
  access: CompanyRolesAccess,
): ValidatedRow {
  const errors: string[] = [];
  const notices: string[] = [];
  let resolvedRole = row.role;
  let roleIsValid = false;

  if (!row.email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(row.email)) {
    errors.push('Email inválido');
  }
  if (row.email.length > 255) {
    errors.push('Email demasiado largo (max 255)');
  }

  if (!row.role) {
    errors.push('Rol requerido');
  } else {
    const mapped = resolveUserRoleFromCsv(row.role);
    if (!mapped) {
      errors.push(`Rol inválido: "${row.role}"`);
    } else {
      resolvedRole = mapped;
      roleIsValid = true;
    }
  }

  if (row.firstName && row.firstName.length > 100) {
    errors.push('Nombre demasiado largo (max 100)');
  }
  if (row.lastName && row.lastName.length > 100) {
    errors.push('Apellido demasiado largo (max 100)');
  }

  if (row.phone && !/^\+\d{7,15}$/.test(row.phone)) {
    errors.push('Teléfono no está en formato E.164 (ej: +573001234567)');
  }

  if (row.jobTitle && row.jobTitle.length > 150) {
    errors.push('Cargo demasiado largo (max 150)');
  }

  let resolvedDocumentType = row.documentType;
  if (row.documentType) {
    const mapped = resolveDocumentTypeFromCsv(row.documentType);
    if (!mapped) {
      errors.push(`Tipo de documento inválido: "${row.documentType}"`);
    } else {
      resolvedDocumentType = mapped;
    }
  }

  if (row.documentNumber && row.documentNumber.length > 30) {
    errors.push('Número de documento demasiado largo (max 30)');
  }

  // Spec 2026-11-28 §2.2: «Activo» se crea pendiente y solo avisa.
  const status = resolveImportStatus(row.status);
  if ('error' in status) errors.push(status.error);
  if ('notice' in status) notices.push(status.notice);
  // Un ADMIN no puede cambiar el estado ni la contraseña de otro ADMIN (barrera E-01 de
  // UsersService): un administrador que nace inactivo solo lo activa el soporte de plataforma.
  if ('status' in status && roleIsValid && resolvedRole === UserRole.ADMIN) {
    notices.push(INACTIVE_ADMIN_NOTICE);
  }

  const operational = resolveImportOperationalResource(row.isOperationalResource);
  if ('error' in operational) errors.push(operational.error);

  // §2.3: sin permiso no se traduce ni se envía ninguno; el aviso es general, no por fila.
  let profileIds: string[] = [];
  if (access === 'assign' && row.companyRoles && roleIsValid) {
    const companyRoles = resolveImportCompanyRoles(
      row.companyRoles,
      resolvedRole as UserRole,
      profiles,
    );
    profileIds = companyRoles.profileIds;
    notices.push(...companyRoles.warnings);
  }

  const validated: ValidatedRow = {
    ...row,
    role: resolvedRole,
    documentType: resolvedDocumentType,
    isValid: errors.length === 0,
    errors,
    notices,
    profileIds,
    statusImportable: !('error' in status),
  };
  if ('status' in status) validated.importStatus = status.status;
  if ('value' in operational) validated.operationalResource = operational.value;
  return validated;
}

function mapToDto(row: ValidatedRow): BulkCreateInternalUserDto {
  const dto: BulkCreateInternalUserDto = {
    email: row.email.trim().toLowerCase(),
    role: row.role,
  };
  const fn = row.firstName?.trim();
  if (fn) dto.firstName = fn;
  const ln = row.lastName?.trim();
  if (ln) dto.lastName = ln;
  const ph = row.phone?.trim();
  if (ph) dto.phone = ph;
  const jt = row.jobTitle?.trim();
  if (jt) dto.jobTitle = jt;
  const dt = row.documentType?.trim();
  if (dt) dto.documentType = dt;
  const dn = row.documentNumber?.trim();
  if (dn) dto.documentNumber = dn;
  if (row.importStatus) dto.status = row.importStatus;
  if (row.profileIds.length > 0) dto.accessProfileIds = row.profileIds;
  if (row.operationalResource !== undefined) dto.isOperationalResource = row.operationalResource;
  return dto;
}

function clearSecrets(result: UsersBulkJobResultResponse | null): void {
  if (!result) return;
  for (const item of result.succeeded) {
    if ('temporaryPassword' in item) {
      delete item.temporaryPassword;
    }
  }
}

export function BulkImportUsersModal({
  isOpen,
  onClose,
  onSuccess,
  onActiveJobChange,
  resumeJobId = null,
  availableProfiles = NO_PROFILES,
  companyRolesAccess = 'no-read',
}: BulkImportUsersModalProps) {
  const [step, setStep] = useState<Step>('upload');
  /** Filas tal como vienen del archivo: se validan de nuevo si llegan los roles o el permiso. */
  const [parsedRows, setParsedRows] = useState<ParsedRow[]>([]);
  const rows = useMemo(
    () => parsedRows.map((row) => validateRow(row, availableProfiles, companyRolesAccess)),
    [availableProfiles, companyRolesAccess, parsedRows],
  );
  const hasCompanyRoles = rows.some((r) => r.companyRoles);
  /** Con roles en el archivo no se importa hasta saber si se pueden asignar. */
  const companyRolesLoading = hasCompanyRoles && companyRolesAccess === 'loading';
  const [fileError, setFileError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [statusError, setStatusError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [jobId, setJobId] = useState<string | null>(null);
  const [statusSnapshot, setStatusSnapshot] = useState<UsersBulkJobStatusResponse | null>(null);
  const [claimResult, setClaimResult] = useState<UsersBulkJobResultResponse | null>(null);
  const [secretsSaved, setSecretsSaved] = useState(false);
  const [copyFeedback, setCopyFeedback] = useState<'ok' | 'error' | null>(null);
  const [confirmClose, setConfirmClose] = useState<ConfirmCloseMode>(null);
  const [dragOver, setDragOver] = useState(false);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const inputId = useId();
  const previewLabelId = useId();
  const idempotencyKeyRef = useRef<string | null>(null);
  const claimingRef = useRef(false);
  const pollAbortRef = useRef(false);

  const notifyJob = useCallback(
    (id: string | null) => {
      writeActiveBulkJobId(id);
      onActiveJobChange?.(id);
    },
    [onActiveJobChange],
  );

  const resetLocalState = useCallback(() => {
    setStep('upload');
    setParsedRows([]);
    setFileError(null);
    setActionError(null);
    setStatusError(null);
    setIsSubmitting(false);
    setJobId(null);
    setStatusSnapshot(null);
    setClaimResult((prev) => {
      clearSecrets(prev);
      return null;
    });
    setSecretsSaved(false);
    setCopyFeedback(null);
    setConfirmClose(null);
    setDragOver(false);
    idempotencyKeyRef.current = null;
    claimingRef.current = false;
  }, []);

  const finishAndClose = useCallback(() => {
    notifyJob(null);
    resetLocalState();
    onClose();
  }, [notifyJob, onClose, resetLocalState]);

  const requestClose = useCallback(() => {
    if (step === 'progress') {
      // Cerrar la vista no cancela el job: se conserva en sessionStorage + banner.
      setConfirmClose('progress');
      return;
    }
    if (
      step === 'credentials' &&
      claimResult &&
      claimResult.succeeded.some(hasTemporaryPassword) &&
      !secretsSaved
    ) {
      setConfirmClose('secrets');
      return;
    }
    if (step === 'credentials' || step === 'failure' || step === 'claimed') {
      notifyJob(null);
    }
    resetLocalState();
    onClose();
  }, [claimResult, notifyJob, onClose, resetLocalState, secretsSaved, step]);

  const dismissToBackground = useCallback(() => {
    setConfirmClose(null);
    onClose();
  }, [onClose]);

  const handleSettleClaim = useCallback(
    async (status: UsersBulkJobStatusResponse) => {
      if (claimingRef.current) return;
      claimingRef.current = true;
      setStatusSnapshot(status);

      const succeeded = status.summary?.succeeded ?? 0;

      if (status.status === 'failed') {
        setStatusError(
          status.errorMessage?.trim() ||
            'No se importaron usuarios. Revisa los errores y vuelve a intentar.',
        );
        setStep('failure');
        notifyJob(null);
        claimingRef.current = false;
        return;
      }

      if (status.status !== 'completed') {
        claimingRef.current = false;
        return;
      }

      if (succeeded === 0) {
        setStatusSnapshot(status);
        setStep('failure');
        notifyJob(null);
        onSuccess();
        claimingRef.current = false;
        return;
      }

      if (status.credentialsClaimed) {
        setStep('claimed');
        notifyJob(null);
        onSuccess();
        claimingRef.current = false;
        return;
      }

      try {
        const result = await usersApi.claimBulkJobResult(status.jobId);
        setClaimResult(result);
        setStep('credentials');
        notifyJob(null);
        onSuccess();
      } catch (error: unknown) {
        if (error instanceof ApiError && (error.status === 404 || error.status === 400)) {
          // Resultado ya reclamado o no disponible: resumen sin secretos.
          setStep('claimed');
          notifyJob(null);
          onSuccess();
        } else {
          setStatusError('No pudimos consultar el estado. Reintentar.');
          setStep('progress');
          claimingRef.current = false;
          return;
        }
      }
      claimingRef.current = false;
    },
    [notifyJob, onSuccess],
  );

  // Reanudar job al abrir desde banner / sessionStorage.
  useEffect(() => {
    if (!isOpen) return;
    if (step === 'credentials' || step === 'failure' || step === 'claimed' || step === 'preview') {
      return;
    }

    const stored = resumeJobId ?? readActiveBulkJobId();
    if (!stored) return;
    if (jobId === stored && step === 'progress') return;

    setJobId(stored);
    setStep('progress');
    setActionError(null);
    setStatusError(null);
    claimingRef.current = false;
  }, [isOpen, resumeJobId, jobId, step]);

  // Polling de estado mientras el modal está abierto en progreso.
  useEffect(() => {
    if (!isOpen || step !== 'progress' || !jobId) return;

    pollAbortRef.current = false;
    let cancelled = false;

    const tick = async () => {
      try {
        const status = await usersApi.getBulkJobStatus(jobId);
        if (cancelled || pollAbortRef.current) return;
        setStatusError(null);
        setStatusSnapshot(status);

        if (status.status === 'completed' || status.status === 'failed') {
          await handleSettleClaim(status);
        }
      } catch {
        if (cancelled || pollAbortRef.current) return;
        setStatusError('No pudimos consultar el estado. Reintentar.');
      }
    };

    void tick();
    const timer = window.setInterval(() => {
      void tick();
    }, POLL_INTERVAL_MS);

    return () => {
      cancelled = true;
      pollAbortRef.current = true;
      window.clearInterval(timer);
    };
  }, [handleSettleClaim, isOpen, jobId, step]);

  const handleFile = useCallback((file: File) => {
    setFileError(null);

    if (!file.name.endsWith('.csv')) {
      setFileError('El archivo debe ser un archivo CSV (.csv).');
      return;
    }

    if (file.size > MAX_FILE_SIZE_BYTES) {
      setFileError('El archivo supera el límite de 1 MB.');
      return;
    }

    const reader = new FileReader();
    reader.onload = () => {
      try {
        const text = reader.result as string;
        const result = parseUsersImportCsv(text, MAX_USERS);
        if (!result.ok) {
          setFileError(result.error);
          return;
        }
        setParsedRows(result.rows);
        setStep('preview');
      } catch {
        setFileError(
          'No se pudo leer el archivo CSV. Verifica el formato y la codificación (UTF-8).',
        );
      }
    };

    reader.onerror = () => {
      setFileError('Error al leer el archivo.');
    };

    reader.readAsText(file, 'UTF-8');
  }, []);

  const handleDrop = useCallback(
    (e: React.DragEvent) => {
      e.preventDefault();
      setDragOver(false);
      const file = e.dataTransfer.files[0];
      if (file) handleFile(file);
    },
    [handleFile],
  );

  const handleDragOver = (e: React.DragEvent) => {
    e.preventDefault();
    setDragOver(true);
  };

  const handleDragLeave = () => setDragOver(false);

  const handleFileInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) handleFile(file);
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  const handleImport = async () => {
    const validRows = rows.filter((r) => r.isValid);
    if (validRows.length === 0 || companyRolesLoading) return;

    setIsSubmitting(true);
    setActionError(null);
    setStatusError(null);
    const dtos = validRows.map(mapToDto);
    const sendsCompanyRoles = dtos.some((dto) => (dto.accessProfileIds?.length ?? 0) > 0);

    try {
      const key = ensureIdempotencyKey(idempotencyKeyRef);
      const accepted = await usersApi.bulkCreate(dtos, key);
      setJobId(accepted.jobId);
      notifyJob(accepted.jobId);
      setStep('progress');
      claimingRef.current = false;

      if (accepted.status === 'completed') {
        const status = await usersApi.getBulkJobStatus(accepted.jobId);
        await handleSettleClaim(status);
      }
    } catch (error: unknown) {
      setStep('preview');
      if (error instanceof ApiError && error.status === 409) {
        setActionError('Esta importación ya está en curso.');
      } else if (error instanceof ApiError && error.status === 403 && sendsCompanyRoles) {
        // §2.3: el 403 con roles de empresa es casi siempre el permiso de asignarlos.
        setActionError(COMPANY_ROLES_FORBIDDEN);
      } else {
        setActionError(IMPORT_START_FAILED);
      }
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleRetryStatus = () => {
    setStatusError(null);
    // El effect de polling reintentará en el próximo tick; forzamos uno inmediato.
    if (jobId) {
      void usersApi
        .getBulkJobStatus(jobId)
        .then((status) => {
          setStatusSnapshot(status);
          if (status.status === 'completed' || status.status === 'failed') {
            return handleSettleClaim(status);
          }
          return undefined;
        })
        .catch(() => {
          setStatusError('No pudimos consultar el estado. Reintentar.');
        });
    }
  };

  const handleRetryFromFailure = () => {
    notifyJob(null);
    setJobId(null);
    setStatusSnapshot(null);
    clearSecrets(claimResult);
    setClaimResult(null);
    idempotencyKeyRef.current = null;
    setStep('upload');
    setParsedRows([]);
    setActionError(null);
    setStatusError(null);
    setFileError(null);
  };

  const handleCopyAll = async () => {
    if (!claimResult) return;
    const text = claimResult.succeeded
      .filter(hasTemporaryPassword)
      .map(
        (item) => `${item.email}\t${item.temporaryPassword}\t${getPortalUserRoleLabel(item.role)}`,
      )
      .join('\n');
    try {
      await navigator.clipboard.writeText(text);
      setCopyFeedback('ok');
      setSecretsSaved(true);
    } catch {
      setCopyFeedback('error');
    }
  };

  const handleCopyRow = async (password: string) => {
    try {
      await navigator.clipboard.writeText(password);
      setCopyFeedback('ok');
      setSecretsSaved(true);
    } catch {
      setCopyFeedback('error');
    }
  };

  const handleDownloadCredentials = () => {
    if (!claimResult) return;
    downloadCredentialsCsv(claimResult.succeeded.filter(hasTemporaryPassword));
    setSecretsSaved(true);
  };

  const validCount = rows.filter((r) => r.isValid).length;
  const invalidCount = rows.length - validCount;
  const noticeCount = rows.filter((r) => r.isValid && r.notices.length > 0).length;
  const cleanCount = validCount - noticeCount;
  const companyRolesNotImported =
    hasCompanyRoles && companyRolesAccess !== 'assign' && companyRolesAccess !== 'loading'
      ? COMPANY_ROLES_NOT_IMPORTED[companyRolesAccess]
      : null;
  const profileNames = new Map(availableProfiles.map((p) => [p.id, p.name]));

  // §2.6: las inactivas (por su estado) se cuentan aparte y no se listan; el resto se
  // lista, y solo las que traen contraseña se copian o descargan.
  const succeededItems = claimResult ? claimResult.succeeded : [];
  const inactiveItems = succeededItems.filter(isInactiveItem);
  const listedItems = succeededItems.filter((item) => !isInactiveItem(item));
  const credentialItems = listedItems.filter(hasTemporaryPassword);
  const inactiveWithWarning = inactiveItems.filter((item) => item.warning);

  const outcomeKind: 'success' | 'partial' | null = claimResult
    ? claimResult.summary.failed > 0
      ? 'partial'
      : 'success'
    : null;

  return (
    <Dialog
      open={isOpen}
      onOpenChange={(open) => {
        if (!open) requestClose();
      }}
    >
      <DialogContent size="lg">
        <DialogHeader>
          <DialogTitle>Importar usuarios desde CSV</DialogTitle>
          {step === 'upload' || step === 'preview' ? (
            <DialogDescription>
              Carga un archivo CSV con los datos de los usuarios y revísalos antes de confirmar.
            </DialogDescription>
          ) : null}
        </DialogHeader>

        <DialogBody className="space-y-4">
          {confirmClose === 'progress' && (
            <Alert
              variant="primary"
              action={
                <div className="flex flex-wrap gap-2">
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    onClick={() => setConfirmClose(null)}
                  >
                    Seguir aquí
                  </Button>
                  <Button type="button" variant="primary" size="sm" onClick={dismissToBackground}>
                    Entendido
                  </Button>
                </div>
              }
            >
              <AlertTitle>Importación en curso</AlertTitle>
              <AlertDescription>
                La importación sigue en segundo plano. Podrás ver el resultado al volver a este
                panel.
              </AlertDescription>
            </Alert>
          )}

          {confirmClose === 'secrets' && (
            <Alert
              variant="warning"
              action={
                <div className="flex flex-wrap gap-2">
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    onClick={() => setConfirmClose(null)}
                  >
                    Seguir aquí
                  </Button>
                  <Button type="button" variant="primary" size="sm" onClick={finishAndClose}>
                    Ya las guardé
                  </Button>
                </div>
              }
            >
              <AlertTitle>Contraseñas temporales</AlertTitle>
              <AlertDescription>
                ¿Ya guardaste las contraseñas temporales? No podrás verlas de nuevo.
              </AlertDescription>
            </Alert>
          )}

          {actionError && step === 'preview' && (
            <Alert variant="error" icon={<AlertTriangle />}>
              <AlertTitle>Error</AlertTitle>
              <AlertDescription>{actionError}</AlertDescription>
            </Alert>
          )}

          {step === 'upload' && (
            <div className="space-y-4">
              <Button type="button" variant="secondary" size="sm" onClick={downloadTemplate}>
                <Download aria-hidden="true" />
                Descargar plantilla CSV
              </Button>

              <Card
                variant={dragOver ? 'active' : 'soft'}
                onDrop={handleDrop}
                onDragOver={handleDragOver}
                onDragLeave={handleDragLeave}
              >
                <CardContent className="flex flex-col items-center gap-3 text-center">
                  <Upload className={`size-8 ${MUTED_TEXT_CLASS}`} aria-hidden="true" />
                  <div>
                    <p className={`text-sm font-medium ${STRONG_TEXT_CLASS}`}>
                      Arrastra un CSV o selecciona un archivo para importar hasta {MAX_USERS}{' '}
                      usuarios.
                    </p>
                    <p className={`mt-1 text-xs ${MUTED_TEXT_CLASS}`}>
                      Máximo {MAX_USERS} usuarios · 1 MB · columnas requeridas: email y role, o el
                      archivo de «Exportar»
                    </p>
                  </div>
                  <input
                    id={inputId}
                    ref={fileInputRef}
                    type="file"
                    accept=".csv,text/csv"
                    onChange={handleFileInputChange}
                    className="hidden"
                    aria-label="Seleccionar archivo CSV"
                  />
                  <Button
                    type="button"
                    variant="primary"
                    onClick={() => fileInputRef.current?.click()}
                  >
                    <Upload aria-hidden="true" />
                    Seleccionar archivo
                  </Button>
                </CardContent>
              </Card>

              {fileError && (
                <Alert variant="error" icon={<AlertTriangle />}>
                  <AlertTitle>Error con el archivo</AlertTitle>
                  <AlertDescription>{fileError}</AlertDescription>
                </Alert>
              )}
            </div>
          )}

          {step === 'preview' && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
                  <span
                    id={previewLabelId}
                    className="text-iwana-neutral-800 dark:text-iwana-neutral-300"
                  >
                    {rows.length} registros encontrados
                  </span>
                  <span className={`font-medium ${STRONG_TEXT_CLASS}`}>
                    {`${cleanCount} ${plural(cleanCount, 'válida', 'válidas')} · ${noticeCount} con aviso · ${invalidCount} con error`}
                  </span>
                </div>
                <Button type="button" variant="link" onClick={() => setStep('upload')}>
                  Volver atrás
                </Button>
              </div>

              {companyRolesLoading && (
                <Alert variant="primary">
                  <AlertTitle>Roles de empresa</AlertTitle>
                  <AlertDescription>Cargando los roles de empresa…</AlertDescription>
                </Alert>
              )}

              {companyRolesNotImported && (
                <Alert variant="warning" icon={<AlertTriangle />}>
                  <AlertTitle>Roles de empresa</AlertTitle>
                  <AlertDescription>{companyRolesNotImported}</AlertDescription>
                </Alert>
              )}

              {validCount === 0 && (
                <Alert variant="warning" icon={<AlertTriangle />}>
                  <AlertTitle>Sin filas válidas</AlertTitle>
                  <AlertDescription>
                    No hay filas válidas para importar. Corrige el archivo o descarga la plantilla.
                  </AlertDescription>
                </Alert>
              )}

              <Card padding="none" className="overflow-hidden">
                <Table
                  caption="Vista previa de la importación"
                  fixedHead
                  regionLabelledBy={previewLabelId}
                >
                  <TableHeader>
                    <TableRow>
                      <TableHead>Fila</TableHead>
                      <TableHead>Correo electrónico</TableHead>
                      <TableHead>Rol</TableHead>
                      <TableHead>Nombre</TableHead>
                      <TableHead>Estado</TableHead>
                      <TableHead>Roles de empresa</TableHead>
                      <TableHead>Revisión</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {rows.map((row) => {
                      const companyRoleNames = row.profileIds
                        .map((id) => profileNames.get(id))
                        .filter(Boolean)
                        .join(', ');
                      return (
                        <Fragment key={row.rowIndex}>
                          <TableRow>
                            <TableCell mono>
                              <div className="flex items-center gap-1">
                                {row.rowIndex}
                                {!row.isValid && row.errors.length > 0 && (
                                  <PortalInfoHint
                                    label={`Ver errores de la fila ${row.rowIndex}`}
                                    text="Errores"
                                  >
                                    <ul className="list-disc space-y-1 pl-4">
                                      {row.errors.map((error, index) => (
                                        <li key={`${index}-${error}`}>{error}</li>
                                      ))}
                                    </ul>
                                  </PortalInfoHint>
                                )}
                              </div>
                            </TableCell>
                            <TableCell className="max-w-[180px] truncate">
                              {row.email || '—'}
                            </TableCell>
                            <TableCell>
                              <Badge variant={row.isValid ? 'success' : 'error'}>
                                {row.role ? getPortalUserRoleLabel(row.role) : '—'}
                              </Badge>
                            </TableCell>
                            <TableCell className="max-w-[150px] truncate">
                              {formatFullName(row.firstName, row.lastName) || '—'}
                            </TableCell>
                            <TableCell className="whitespace-nowrap">
                              {row.statusImportable
                                ? row.importStatus === 'INACTIVE'
                                  ? 'Inactivo'
                                  : 'Pendiente'
                                : '—'}
                            </TableCell>
                            <TableCell className="max-w-[150px] truncate">
                              {companyRoleNames || '—'}
                            </TableCell>
                            <TableCell>
                              {row.isValid ? (
                                <Badge variant="success">
                                  <CheckCircle2 className="size-3.5" aria-hidden="true" />
                                  Válido
                                </Badge>
                              ) : (
                                <span className="inline-flex items-center gap-1 text-xs font-medium text-error-700 dark:text-error-400">
                                  <AlertTriangle className="size-3.5 shrink-0" aria-hidden="true" />
                                  {row.errors[0]}
                                </span>
                              )}
                            </TableCell>
                          </TableRow>
                          {row.notices.length > 0 && (
                            <TableRow>
                              <TableCell colSpan={PREVIEW_COLUMNS}>
                                <ul className="space-y-0.5">
                                  {row.notices.map((notice, index) => (
                                    <li key={`${index}-${notice}`} className={NOTICE_TEXT_CLASS}>
                                      <AlertTriangle
                                        className="mt-0.5 size-3.5 shrink-0"
                                        aria-hidden="true"
                                      />
                                      <span>{notice}</span>
                                    </li>
                                  ))}
                                </ul>
                              </TableCell>
                            </TableRow>
                          )}
                        </Fragment>
                      );
                    })}
                  </TableBody>
                </Table>
              </Card>
            </div>
          )}

          {step === 'progress' && (
            <div className="space-y-4" role="status" aria-live="polite">
              <div>
                <p className={`text-base font-semibold ${STRONG_TEXT_CLASS}`}>
                  Importación en curso
                </p>
                <p className="mt-1 text-sm text-iwana-neutral-800 dark:text-iwana-neutral-300">
                  Estamos creando los usuarios. Puedes cerrar este panel; te avisaremos cuando
                  termine.
                </p>
              </div>

              <Card variant="soft">
                <CardContent className="space-y-3">
                  <div className="flex items-center gap-2 text-sm text-iwana-neutral-800 dark:text-iwana-neutral-300">
                    <Loader2
                      className="size-4 animate-spin text-iwana-primary dark:text-white/90"
                      aria-hidden="true"
                    />
                    Procesando lote
                    {statusSnapshot?.summary
                      ? ` · ${statusSnapshot.summary.succeeded} de ${statusSnapshot.summary.total}`
                      : null}
                  </div>
                  {statusSnapshot?.summary && statusSnapshot.summary.total > 0 ? (
                    <ProgressMeter
                      compact
                      value={Math.round(
                        (statusSnapshot.summary.succeeded / statusSnapshot.summary.total) * 100,
                      )}
                      ariaLabel="Avance de la importación"
                    />
                  ) : null}
                </CardContent>
              </Card>

              {statusError && (
                <Alert
                  variant="error"
                  live="off"
                  icon={<AlertTriangle />}
                  action={
                    <Button type="button" variant="secondary" size="sm" onClick={handleRetryStatus}>
                      Reintentar
                    </Button>
                  }
                >
                  <AlertTitle>Estado no disponible</AlertTitle>
                  <AlertDescription>{statusError}</AlertDescription>
                </Alert>
              )}
            </div>
          )}

          {step === 'credentials' && claimResult && (
            <div className="space-y-4" role="status" aria-live="polite">
              <Alert
                variant={outcomeKind === 'partial' ? 'warning' : 'success'}
                live="off"
                icon={outcomeKind === 'partial' ? <AlertTriangle /> : <CheckCircle2 />}
              >
                <AlertTitle>
                  {outcomeKind === 'partial' ? 'Importación parcial' : 'Usuarios importados'}
                </AlertTitle>
                <AlertDescription>
                  {credentialsSummary(
                    outcomeKind === 'partial',
                    claimResult.summary,
                    credentialItems.length,
                    succeededItems.length - credentialItems.length,
                  )}
                </AlertDescription>
              </Alert>

              {inactiveItems.length > 0 && (
                <Alert variant="primary" live="off">
                  <AlertTitle>Usuarios inactivos</AlertTitle>
                  <AlertDescription>{inactiveUsersLine(inactiveItems.length)}</AlertDescription>
                </Alert>
              )}

              {inactiveWithWarning.length > 0 && (
                <Card variant="soft" density="compact">
                  <CardContent>
                    <ul aria-label="Usuarios inactivos con aviso" className="space-y-1">
                      {inactiveWithWarning.map((item) => (
                        <li key={item.email} className="text-sm">
                          <span className={`block break-all ${STRONG_TEXT_CLASS}`}>
                            {item.email}
                          </span>
                          <span className={NOTICE_TEXT_CLASS}>
                            <AlertTriangle
                              className="mt-0.5 size-3.5 shrink-0"
                              aria-hidden="true"
                            />
                            <span>{item.warning}</span>
                          </span>
                        </li>
                      ))}
                    </ul>
                  </CardContent>
                </Card>
              )}

              {credentialItems.length > 0 && (
                <Alert variant="warning" live="off">
                  <AlertTitle>Entrega única</AlertTitle>
                  <AlertDescription>
                    Estas contraseñas solo se muestran una vez. El usuario deberá cambiarlas en el
                    próximo inicio de sesión.
                  </AlertDescription>
                </Alert>
              )}

              {listedItems.length > 0 && (
                <div className="space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className={`text-sm font-semibold ${STRONG_TEXT_CLASS}`}>
                      Credenciales temporales ({listedItems.length})
                    </p>
                    {credentialItems.length > 0 && (
                      <div className="flex flex-wrap gap-2">
                        <Button
                          type="button"
                          variant="secondary"
                          size="sm"
                          onClick={() => void handleCopyAll()}
                        >
                          <Copy aria-hidden="true" />
                          Copiar todas
                        </Button>
                        <Button
                          type="button"
                          variant="primary"
                          size="sm"
                          onClick={handleDownloadCredentials}
                        >
                          <Download aria-hidden="true" />
                          Descargar credenciales
                        </Button>
                      </div>
                    )}
                  </div>
                  <p className={`text-xs ${MUTED_TEXT_CLASS}`}>
                    Guárdalo en un lugar seguro. No lo subas al sistema ni lo compartas por canales
                    inseguros.
                  </p>
                  {copyFeedback === 'ok' && (
                    <p className="text-xs font-medium text-success-700 dark:text-success-400">
                      Contraseñas copiadas al portapapeles.
                    </p>
                  )}
                  {copyFeedback === 'error' && (
                    <p className="text-xs font-medium text-error-700 dark:text-error-400">
                      No se pudo copiar. Usa la descarga o selecciona el texto.
                    </p>
                  )}
                  <Card padding="none" className="overflow-hidden">
                    <Table caption="Credenciales temporales">
                      <TableHeader>
                        <TableRow>
                          <TableHead>Correo electrónico</TableHead>
                          <TableHead>Rol</TableHead>
                          <TableHead>Contraseña temporal</TableHead>
                          <TableHead>
                            <span className="sr-only">Acciones</span>
                          </TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {listedItems.map((item) => (
                          <TableRow key={item.email}>
                            <TableCell className="max-w-[200px]">
                              <span className="block truncate">{item.email}</span>
                              {item.warning ? (
                                <span className={`mt-0.5 ${NOTICE_TEXT_CLASS}`}>
                                  <AlertTriangle
                                    className="mt-0.5 size-3.5 shrink-0"
                                    aria-hidden="true"
                                  />
                                  <span>{item.warning}</span>
                                </span>
                              ) : null}
                            </TableCell>
                            <TableCell>{getPortalUserRoleLabel(item.role)}</TableCell>
                            <TableCell mono>
                              {hasTemporaryPassword(item) ? (
                                <code className="select-all break-all">
                                  {item.temporaryPassword}
                                </code>
                              ) : (
                                <span className={NOTICE_TEXT_CLASS}>
                                  <AlertTriangle
                                    className="mt-0.5 size-3.5 shrink-0"
                                    aria-hidden="true"
                                  />
                                  <span>{PASSWORD_UNAVAILABLE_NOTE}</span>
                                </span>
                              )}
                            </TableCell>
                            <TableCell>
                              {hasTemporaryPassword(item) ? (
                                <Button
                                  type="button"
                                  variant="secondary"
                                  size="sm"
                                  aria-label={`Copiar contraseña de ${item.email}`}
                                  onClick={() => void handleCopyRow(item.temporaryPassword)}
                                >
                                  <Copy aria-hidden="true" />
                                  Copiar
                                </Button>
                              ) : null}
                            </TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  </Card>
                </div>
              )}

              {claimResult.failed.length > 0 && <FailedRowsTable failed={claimResult.failed} />}
            </div>
          )}

          {step === 'failure' && (
            <div className="space-y-4" role="status" aria-live="polite">
              <Alert variant="error" live="off" icon={<AlertTriangle />}>
                <AlertTitle>No se importaron usuarios</AlertTitle>
                <AlertDescription>
                  {statusError ?? 'Ningún usuario se creó. Revisa los errores y vuelve a intentar.'}
                </AlertDescription>
              </Alert>

              {(statusSnapshot?.failed?.length ?? 0) > 0 && (
                <FailedRowsTable failed={statusSnapshot!.failed} />
              )}
            </div>
          )}

          {step === 'claimed' && (
            <div className="space-y-4" role="status" aria-live="polite">
              <Alert variant="primary" live="off">
                <AlertTitle>Importación completada</AlertTitle>
                <AlertDescription>
                  Esta importación ya se completó. Las contraseñas temporales no están disponibles.
                </AlertDescription>
              </Alert>
              {(statusSnapshot?.failed?.length ?? 0) > 0 && (
                <FailedRowsTable failed={statusSnapshot!.failed} />
              )}
            </div>
          )}
        </DialogBody>

        {step === 'preview' && (
          <DialogFooter>
            <Button type="button" variant="secondary" onClick={() => setStep('upload')}>
              Cancelar
            </Button>
            <Button
              type="button"
              variant="primary"
              onClick={() => void handleImport()}
              disabled={validCount === 0 || isSubmitting || companyRolesLoading}
            >
              {isSubmitting
                ? 'Enviando…'
                : `Importar ${validCount} usuario${validCount !== 1 ? 's' : ''}`}
            </Button>
          </DialogFooter>
        )}
        {step === 'credentials' && claimResult && (
          <DialogFooter>
            <Button type="button" variant="primary" onClick={requestClose}>
              Entendido
            </Button>
          </DialogFooter>
        )}
        {step === 'failure' && (
          <DialogFooter>
            <Button type="button" variant="primary" onClick={handleRetryFromFailure}>
              Volver a intentar
            </Button>
          </DialogFooter>
        )}
        {step === 'claimed' && (
          <DialogFooter>
            <Button type="button" variant="primary" onClick={finishAndClose}>
              Entendido
            </Button>
          </DialogFooter>
        )}
      </DialogContent>
    </Dialog>
  );
}

function FailedRowsTable({
  failed,
}: {
  failed: Array<{ rowIndex: number; email: string; reason: string }>;
}) {
  return (
    <div className="space-y-2">
      <p className={`text-sm font-semibold ${STRONG_TEXT_CLASS}`}>
        No se pudieron crear ({failed.length})
      </p>
      <Card padding="none" className="overflow-hidden">
        <Table caption="Filas que no se pudieron crear">
          <TableHeader>
            <TableRow>
              <TableHead>Fila</TableHead>
              <TableHead>Correo electrónico</TableHead>
              <TableHead>Causa</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {failed.map((item, i) => (
              <TableRow key={`${item.rowIndex}-${i}`}>
                <TableCell mono>{item.rowIndex}</TableCell>
                <TableCell className="max-w-[180px] truncate">{item.email}</TableCell>
                <TableCell>
                  <span className="text-error-700 dark:text-error-400">{item.reason}</span>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </Card>
    </div>
  );
}
