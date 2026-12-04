import { AccessPermissionKey } from '@iwana/shared';

/**
 * Permisos efectivos con que el `PermissionsGuard` dejó pasar el request (ADR-120 D-1). Ausentes
 * cuentan como ninguno: alcance mínimo, solo lo asignado y solo origen CRM (SR8-08).
 */
export type WfmActorPermissions = readonly string[] | undefined;

/** «Todos» en las lecturas de agenda, órdenes y solicitudes; sin ella, solo lo propio o CRM. */
export const seesAllDispatch = (permissions: WfmActorPermissions): boolean =>
  permissions?.includes(AccessPermissionKey.WFM_DISPATCH_READ) === true;

/** Cambiar el estado de eventos y órdenes ajenos; sin ella, solo los propios. */
export const managesAllDispatch = (permissions: WfmActorPermissions): boolean =>
  permissions?.includes(AccessPermissionKey.WFM_DISPATCH_MANAGE) === true;
