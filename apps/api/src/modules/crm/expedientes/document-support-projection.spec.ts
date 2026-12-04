import { AccessPermissionKey } from '@iwana/shared';
import type { ExpedienteDocumentSupportResponseDto } from './document-support.types';
import {
  canReadSupportDocuments,
  projectDocumentSupportsForRead,
  reduceDocumentSupportsToStatus,
} from './document-support-projection';

const version = {
  id: 'v-1',
  fileName: 'archivo-con-nombre.pdf',
  mimeType: 'application/pdf',
  sizeBytes: 10,
  uploadedAt: '2026-12-01T00:00:00.000Z',
  uploadedBy: 'Equipo interno',
  status: 'UPLOADED' as const,
  note: 'Observación del revisor',
  downloadUrl: '/api/v1/crm/expedientes/e-1/document-supports/x/v-1/file',
};

function response(): ExpedienteDocumentSupportResponseDto {
  return {
    personType: 'NATURAL',
    items: [
      { key: 'identity_document', label: 'Identidad', hint: '', versions: [version] },
      { key: 'utility_bill', label: 'Recibo', hint: '', versions: [version] },
      { key: 'legal_representative_id', label: 'Representante', hint: '', versions: [version] },
    ],
    summary: { requiredCount: 3, uploadedCount: 3, approvedCount: 0, blockStatus: 'EN_REVISION' },
  };
}

describe('projectDocumentSupportsForRead (B-17)', () => {
  it('con document.read devuelve la respuesta intacta', () => {
    const full = response();
    const keys = [AccessPermissionKey.CRM_SUBSCRIBERS_DOCUMENT_READ];
    expect(canReadSupportDocuments(keys)).toBe(true);
    expect(projectDocumentSupportsForRead(full, keys)).toBe(full);
  });

  it.each([[undefined], [[]], [[AccessPermissionKey.CRM_EXPEDIENTES_SUPPORTS_READ]]])(
    'sin document.read (%j) oculta las versiones de identidad y el nombre y la nota del resto',
    (keys) => {
      const projected = projectDocumentSupportsForRead(
        response(),
        keys as readonly AccessPermissionKey[] | undefined,
      );
      const [identity, utility, representative] = projected.items;

      for (const restricted of [identity, representative]) {
        expect(restricted).toMatchObject({
          versions: [],
          restricted: true,
          requiredPermission: 'crm.subscribers.document.read',
        });
      }
      expect(utility?.restricted).toBeUndefined();
      expect(utility?.versions[0]).toMatchObject({
        id: 'v-1',
        fileName: null,
        note: null,
        status: 'UPLOADED',
      });
      // El resumen cuenta estados, no datos personales.
      expect(projected.summary.uploadedCount).toBe(3);
      expect(JSON.stringify(projected)).not.toContain('archivo-con-nombre');
      expect(JSON.stringify(projected)).not.toContain('Observación del revisor');
    },
  );

  it.each([[undefined], [[AccessPermissionKey.CRM_SUBSCRIBERS_DOCUMENT_READ]]])(
    'SECD3-04: con items que no son lista falla cerrado, incluso con document.read (%j)',
    (keys) => {
      const bad = { items: { x: version } } as unknown as ExpedienteDocumentSupportResponseDto;
      expect(
        projectDocumentSupportsForRead(bad, keys as readonly AccessPermissionKey[] | undefined),
      ).toEqual({ items: [] });
    },
  );
});

describe('reduceDocumentSupportsToStatus (SECD3-01)', () => {
  it('deja solo el estado de cada versión', () => {
    const record = {
      id: 'e-1',
      documentSupports: {
        identity_document: { versions: [{ ...version, storedFileName: 'x', uploadedByName: 'A' }] },
        rut: { versions: [] },
      },
    };
    expect(reduceDocumentSupportsToStatus(record)).toEqual({
      id: 'e-1',
      documentSupports: {
        identity_document: { versions: [{ status: 'UPLOADED' }] },
        rut: { versions: [] },
      },
    });
  });

  it('cierra ante formas inesperadas y no toca un registro sin soportes', () => {
    expect(reduceDocumentSupportsToStatus({ documentSupports: 'texto' })).toEqual({
      documentSupports: null,
    });
    expect(
      reduceDocumentSupportsToStatus({ documentSupports: { a: { versions: 'x' }, b: null } }),
    ).toEqual({
      documentSupports: { a: { versions: [] }, b: { versions: [] } },
    });
    const sin = { id: 'e-2' };
    expect(reduceDocumentSupportsToStatus(sin)).toBe(sin);
    expect(reduceDocumentSupportsToStatus({ documentSupports: null })).toEqual({
      documentSupports: null,
    });
  });
});
