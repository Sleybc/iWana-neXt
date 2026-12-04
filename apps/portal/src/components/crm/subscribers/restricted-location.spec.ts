import type { ExpedienteDocumentItem } from '@/lib/api-client';
import { formatRestrictableLocation } from './subscriber-ui';
import { supportRows } from './SubscriberDocumentsPanel';

describe('formatRestrictableLocation (F-14)', () => {
  it('muestra el municipio cuando llega', () => {
    expect(formatRestrictableLocation('bogota', { addressAllowed: false })).not.toBe('');
  });
  it('distingue anonimizado, datos bloqueados y sin permiso del vacío', () => {
    expect(formatRestrictableLocation(null, { anonymizedAt: '2026-01-01T00:00:00Z' })).toBe(
      'Anonimizado',
    );
    expect(formatRestrictableLocation(null, { privacyRestricted: true })).toBe('Datos bloqueados');
    expect(formatRestrictableLocation(null, { addressAllowed: false })).toBe(
      'Restringido por tus permisos',
    );
  });
  it('con permiso y sin dato queda vacío', () => {
    expect(formatRestrictableLocation(null, { addressAllowed: true })).toBe('');
  });
});

describe('supportRows (B-17)', () => {
  const version = {
    id: 'v1',
    fileName: null,
    mimeType: 'application/pdf',
    sizeBytes: 10,
    uploadedAt: '2026-01-01T00:00:00Z',
    uploadedBy: 'x',
    status: 'UPLOADED' as const,
    note: null,
    downloadUrl: '/api/v1/x',
  };
  it('un soporte restringido sale como fila restringida y no como vacío', () => {
    const items: ExpedienteDocumentItem[] = [
      {
        key: 'identity_document',
        label: 'Documento de identidad',
        hint: '',
        versions: [],
        restricted: true,
        requiredPermission: 'crm.subscribers.document.read',
      },
    ];
    const [row] = supportRows(items);
    expect(row?.version).toBe('Restringido por tus permisos');
    expect(row?.action).toBeUndefined();
  });
  it('fileName null usa el texto de respaldo', () => {
    const [row] = supportRows([{ key: 'k', label: 'Soporte', hint: '', versions: [version] }]);
    expect(row?.fileName).toBe('Nombre no disponible');
  });
});
