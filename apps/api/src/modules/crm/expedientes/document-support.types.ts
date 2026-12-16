export const DOCUMENT_SUPPORT_STATUS = {
  PENDING: 'PENDING',
  UPLOADED: 'UPLOADED',
  OBSERVED: 'OBSERVED',
  APPROVED: 'APPROVED',
  REJECTED: 'REJECTED',
} as const;

export type DocumentSupportStatus =
  (typeof DOCUMENT_SUPPORT_STATUS)[keyof typeof DOCUMENT_SUPPORT_STATUS];

export interface StoredDocumentSupportVersion {
  id: string;
  fileName: string;
  storedFileName: string;
  mimeType: string;
  sizeBytes: number;
  uploadedAt: string;
  uploadedByUserId: string;
  uploadedByName: string | null;
  status: DocumentSupportStatus;
  note: string | null;
}

export interface StoredDocumentSupportItem {
  versions: StoredDocumentSupportVersion[];
}

export type StoredDocumentSupportMap = Record<string, StoredDocumentSupportItem>;

export const DOCUMENT_SUPPORT_KEYS = [
  'identity_document',
  'utility_bill',
  'chamber_of_commerce',
  'rut',
  'legal_representative_id',
] as const;

export type DocumentSupportKey = (typeof DOCUMENT_SUPPORT_KEYS)[number];

/** B-17: escaneos de un documento de identidad; exigen `crm.subscribers.document.read` (P5-3). */
export const IDENTITY_DOCUMENT_SUPPORT_KEYS: readonly string[] = [
  'identity_document',
  'legal_representative_id',
];
export type DocumentSupportFlags = Partial<Record<DocumentSupportKey, boolean>>;

export interface DocumentSupportDefinition {
  key: DocumentSupportKey;
  label: string;
  hint: string;
}

export interface ExpedienteDocumentVersionDto {
  id: string;
  /** Null sin `crm.subscribers.document.read` (B-17): el nombre del archivo puede llevar el del titular. */
  fileName: string | null;
  mimeType: string;
  sizeBytes: number;
  uploadedAt: string;
  uploadedBy: string;
  status: DocumentSupportStatus;
  /** Null sin `crm.subscribers.document.read` (B-17). */
  note: string | null;
  downloadUrl: string;
}

export interface ExpedienteDocumentItemDto {
  key: string;
  label: string;
  hint: string;
  versions: ExpedienteDocumentVersionDto[];
  /** B-17: soporte de identidad sin `crm.subscribers.document.read`; las versiones no salen. */
  restricted?: true;
  /** Clave que levanta la restricción; solo viene con `restricted`. */
  requiredPermission?: string;
}

export interface ExpedienteDocumentSummaryDto {
  requiredCount: number;
  uploadedCount: number;
  approvedCount: number;
  blockStatus: 'PENDIENTE' | 'EN_REVISION' | 'OBSERVADO' | 'COMPLETO';
}

export interface ExpedienteDocumentSupportResponseDto {
  personType: string | null;
  items: ExpedienteDocumentItemDto[];
  summary: ExpedienteDocumentSummaryDto;
}

export const NATURAL_PERSON_DOCUMENTS: DocumentSupportDefinition[] = [
  {
    key: 'identity_document',
    label: 'Copia de documento de identidad',
    hint: 'Documento legible por ambas caras, si aplica.',
  },
  {
    key: 'utility_bill',
    label: 'Recibo de servicio público',
    hint: 'Soporte para validar dirección de instalación y estrato.',
  },
];

export const LEGAL_ENTITY_DOCUMENTS: DocumentSupportDefinition[] = [
  {
    key: 'chamber_of_commerce',
    label: 'Cámara de comercio',
    hint: 'Certificado vigente de existencia y representación.',
  },
  {
    key: 'rut',
    label: 'RUT',
    hint: 'Registro tributario vigente de la empresa.',
  },
  {
    key: 'legal_representative_id',
    label: 'Documento del representante legal',
    hint: 'Copia legible del documento de identidad del representante.',
  },
];

function normalizePersonType(value: string | null | undefined): string {
  return String(value ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim()
    .toUpperCase()
    .replace(/\s+/g, '_');
}

export function isLegalEntityPersonType(value: string | null | undefined): boolean {
  const normalized = normalizePersonType(value);
  return (
    normalized === 'PERSONA_JURIDICA' ||
    normalized === 'JURIDICA' ||
    normalized === 'PERSONAJURIDICA' ||
    normalized === 'TIPO_PERSONA_JURIDICA'
  );
}

export function getDocumentDefinitionsByPersonType(
  personType: string | null | undefined,
): DocumentSupportDefinition[] {
  return isLegalEntityPersonType(personType) ? LEGAL_ENTITY_DOCUMENTS : NATURAL_PERSON_DOCUMENTS;
}
