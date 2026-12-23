'use client';

import { AccessPermissionKey } from '@iwana/shared';
import { cn } from '@iwana/ui';
import { usePermissions } from '@/components/access-control/permissions-context';
import { DOCUMENT_RESTRICTED_LABEL } from './subscriber-document-access';

/**
 * Grupos de campos personales del suscriptor por permiso (ADR-120 ola 1, PRD-MOD00 §4.3.5).
 *
 * La API es la autoridad: solo entrega los campos del grupo con permiso. La UI usa este acceso para
 * decir «Restringido por tu rol» en lugar de un vacío ambiguo (dato sin registrar) y para no mostrar
 * ni abrir la edición de un grupo que el usuario no ve. El documento de la ficha sigue su propio
 * indicador (`subscriber-document-access.ts`).
 *
 * Mientras los permisos no están resueltos (carga, degradado o conjunto vacío) no se restringe nada:
 * el portal nunca declara restringido un campo por no saber el permiso.
 */
export interface SubscriberFieldAccess {
  /** Ficha: correo, teléfonos y contacto alterno (`contact.read` o `contact.read_assigned`). */
  contact: boolean;
  /** Listado: teléfono, teléfono alterno y WhatsApp (`contact.list`). */
  contactList: boolean;
  /** Listado: municipio y dirección de oportunidades y contratos (`address.list`). */
  addressList: boolean;
  /** Ficha: dirección, barrio, ciudad, coordenadas y mapa (`address.read` o `address.read_assigned`). */
  address: boolean;
  /** Listado: documento (`document.list`); completo solo con `document.read`. */
  documentList: boolean;
  /** Fecha de nacimiento, motivo de alta manual y notas comerciales (`personal.read`). */
  personal: boolean;
  /** Perfil tributario (`tax.read`). */
  tax: boolean;
}

const FIELD_GROUP_PERMISSIONS: Readonly<
  Record<keyof SubscriberFieldAccess, readonly AccessPermissionKey[]>
> = {
  contact: [
    AccessPermissionKey.CRM_SUBSCRIBERS_CONTACT_READ,
    AccessPermissionKey.CRM_SUBSCRIBERS_CONTACT_READ_ASSIGNED,
  ],
  contactList: [AccessPermissionKey.CRM_SUBSCRIBERS_CONTACT_LIST],
  address: [
    AccessPermissionKey.CRM_SUBSCRIBERS_ADDRESS_READ,
    AccessPermissionKey.CRM_SUBSCRIBERS_ADDRESS_READ_ASSIGNED,
  ],
  addressList: [AccessPermissionKey.CRM_SUBSCRIBERS_ADDRESS_LIST],
  documentList: [AccessPermissionKey.CRM_SUBSCRIBERS_DOCUMENT_LIST],
  personal: [AccessPermissionKey.CRM_SUBSCRIBERS_PERSONAL_READ],
  tax: [AccessPermissionKey.CRM_SUBSCRIBERS_TAX_READ],
};

/** Con permisos sin resolver (carga, degradado, conjunto vacío) no se esconde nada. */
function usePermissionResolver() {
  const { status, effectivePermissions, hasPermission } = usePermissions();
  const resolved = status === 'ready' && effectivePermissions.size > 0;
  return (keys: readonly AccessPermissionKey[]) =>
    !resolved || keys.some((key) => hasPermission(key));
}

export function useSubscriberFieldAccess(): SubscriberFieldAccess {
  const allows = usePermissionResolver();
  const group = (name: keyof SubscriberFieldAccess) => allows(FIELD_GROUP_PERMISSIONS[name]);

  return {
    contact: group('contact'),
    contactList: group('contactList'),
    addressList: group('addressList'),
    address: group('address'),
    documentList: group('documentList'),
    personal: group('personal'),
    tax: group('tax'),
  };
}

/**
 * Grupos que la API entrega en la ficha de una oportunidad: solo las claves `.read`; las
 * `.read_assigned` de la ficha del suscriptor no aplican.
 */
export function useExpedienteFieldAccess(): { contact: boolean; address: boolean } {
  const allows = usePermissionResolver();
  return {
    contact: allows([AccessPermissionKey.CRM_SUBSCRIBERS_CONTACT_READ]),
    address: allows([AccessPermissionKey.CRM_SUBSCRIBERS_ADDRESS_READ]),
  };
}

/**
 * Acciones de escritura de la ficha por permiso (ADR-120 ola 1). La API sigue siendo la autoridad
 * (403); la UI deja de ofrecer lo que el rol no puede hacer.
 */
export interface SubscriberActionAccess {
  /** Editar identificación, contacto, dirección y datos fiscales (`crm.subscribers.create`). */
  edit: boolean;
  /** Estado, suspender, reactivar y cancelar (`crm.subscribers.status.manage`). */
  manageStatus: boolean;
  /** Escrituras del perfil tributario (`crm.subscribers.tax.manage`). */
  manageTax: boolean;
  /** Alta, edición, activación y borrado de borradores de servicios (`crm.contracts.manage`). */
  manageContracts: boolean;
  /** Activación manual y archivado de servicios (`crm.contracts.override`). */
  overrideContracts: boolean;
}

export function useSubscriberActionAccess(): SubscriberActionAccess {
  const allows = usePermissionResolver();
  return {
    edit: allows([AccessPermissionKey.CRM_SUBSCRIBERS_CREATE]),
    manageStatus: allows([AccessPermissionKey.CRM_SUBSCRIBERS_STATUS_MANAGE]),
    manageTax: allows([AccessPermissionKey.CRM_SUBSCRIBERS_TAX_MANAGE]),
    manageContracts: allows([AccessPermissionKey.CRM_CONTRACTS_MANAGE]),
    overrideContracts: allows([AccessPermissionKey.CRM_CONTRACTS_OVERRIDE]),
  };
}

/** Texto de un grupo de campos sin permiso; mismo texto y contraste que el documento restringido. */
export function RestrictedByRole({ className }: { className?: string }) {
  return (
    <span
      className={cn(
        'font-sans text-xs text-iwana-neutral-800 dark:text-iwana-neutral-300',
        className,
      )}
    >
      {DOCUMENT_RESTRICTED_LABEL}
    </span>
  );
}
