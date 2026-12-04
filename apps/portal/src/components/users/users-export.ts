import type { InternalUserExportRow } from '@/lib/api-client';
import {
  getPortalDocumentTypeLabel,
  getPortalUserRoleLabel,
  PORTAL_USER_STATUS_LABELS,
} from '@/lib/user-labels';
import type { UserStatus } from '@iwana/shared';

/**
 * Encabezados de las columnas que la importación masiva también lee, para que
 * un archivo exportado en un entorno se pueda importar en otro.
 */
export const USERS_EXPORT_IMPORTABLE_HEADERS = {
  firstName: 'Nombres',
  lastName: 'Apellidos',
  email: 'Correo',
  phone: 'Teléfono',
  jobTitle: 'Cargo',
  documentType: 'Tipo de documento',
  documentNumber: 'Número de documento',
  role: 'Rol',
  companyRoles: 'Roles de empresa',
  status: 'Estado',
  isOperationalResource: 'Disponible para despacho operativo',
} as const;

const H = USERS_EXPORT_IMPORTABLE_HEADERS;

/**
 * Archivo de exportación del directorio de usuarios: una fila por usuario con
 * todos sus datos, en el vocabulario que ve el administrador. La importación
 * masiva lo acepta tal cual y toma las columnas de `USERS_EXPORT_IMPORTABLE_HEADERS`,
 * incluidos estado, roles de empresa y disponibilidad para despacho; las fechas
 * y el resto de columnas no se importan.
 */
const COLUMNS: ReadonlyArray<{
  header: string;
  value: (user: InternalUserExportRow) => string;
  /** Columna de seguridad: el API solo envía su dato con `users.security.read` (ADR-120 ola 7, D-3). */
  security?: true;
}> = [
  { header: H.firstName, value: (u) => u.firstName ?? '' },
  { header: H.lastName, value: (u) => u.lastName ?? '' },
  { header: H.email, value: (u) => u.email },
  { header: H.phone, value: (u) => u.phone ?? '' },
  { header: H.jobTitle, value: (u) => u.jobTitle ?? '' },
  {
    header: H.documentType,
    value: (u) => (u.documentType ? getPortalDocumentTypeLabel(u.documentType) : ''),
  },
  { header: H.documentNumber, value: (u) => u.documentNumber ?? '' },
  { header: H.role, value: (u) => (u.role ? getPortalUserRoleLabel(u.role) : ''), security: true },
  { header: H.companyRoles, value: (u) => (u.companyRoles ?? []).join('; '), security: true },
  {
    header: H.status,
    value: (u) => PORTAL_USER_STATUS_LABELS[u.status as UserStatus] ?? u.status,
  },
  {
    header: 'Administrador principal',
    value: (u) => yesNo(u.isPrincipalAdmin),
    security: true,
  },
  { header: H.isOperationalResource, value: (u) => yesNo(u.isOperationalResource) },
  { header: 'Verificación en dos pasos activa', value: (u) => yesNo(u.mfaEnabled), security: true },
  {
    header: 'Verificación en dos pasos obligatoria',
    value: (u) => yesNo(u.mfaRequired),
    security: true,
  },
  { header: 'Correo verificado', value: (u) => yesNo(u.emailVerified), security: true },
  {
    header: 'Debe cambiar la contraseña',
    value: (u) => yesNo(u.passwordResetRequired),
    security: true,
  },
  { header: 'Último acceso', value: (u) => formatDateTime(u.lastLoginAt), security: true },
  { header: 'Fecha de creación', value: (u) => formatDateTime(u.createdAt) },
  { header: 'Última actualización', value: (u) => formatDateTime(u.updatedAt) },
  { header: 'Foto de perfil', value: (u) => u.avatarUrl ?? '' },
  { header: 'Identificador', value: (u) => u.id },
];

/** Un dato ausente (sin `users.security.read`) queda vacío: no es «No». */
function yesNo(value: boolean | undefined): string {
  if (value === undefined) return '';
  return value ? 'Sí' : 'No';
}

const DATE_TIME = new Intl.DateTimeFormat('es-CO', {
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
  timeZone: 'America/Bogota',
});

function formatDateTime(value: string | null | undefined): string {
  if (!value) return '';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '' : DATE_TIME.format(date);
}

/**
 * Celda CSV entre comillas. Un valor cuyo primer carácter visible es `=`, `+`,
 * `-` o `@`, o que empieza por tabulador o salto de línea, se antepone con `'`
 * para que la hoja de cálculo no lo ejecute como fórmula (inyección CSV, OWASP).
 */
function escapeCell(raw: string): string {
  const value = /^(\s*[=+\-@]|[\t\r\n])/.test(raw) ? `'${raw}` : raw;
  return `"${value.replace(/"/g, '""')}"`;
}

/**
 * CSV con BOM UTF-8 (Excel respeta tildes) y fin de línea CRLF. Las columnas de seguridad se
 * omiten cuando ninguna fila trae el dato (el rol es su marca): quien exporta sin
 * `users.security.read` no recibe columnas vacías que parezcan «No».
 */
export function buildUsersExportCsv(users: readonly InternalUserExportRow[]): string {
  const withSecurity = users.length === 0 || users.some((user) => user.role !== undefined);
  const columns = COLUMNS.filter((column) => withSecurity || !column.security);
  const lines = [
    columns.map((column) => escapeCell(column.header)).join(','),
    ...users.map((user) => columns.map((column) => escapeCell(column.value(user))).join(',')),
  ];
  return `﻿${lines.join('\r\n')}\r\n`;
}

/** `usuarios-AAAA-MM-DD.csv` con la fecha local de Bogotá. */
export function buildUsersExportFilename(now: Date = new Date()): string {
  const day = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Bogota' }).format(now);
  return `usuarios-${day}.csv`;
}
