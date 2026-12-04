import { Archive, PauseCircle, PlayCircle, XCircle } from 'lucide-react';
import type { ContractStatus } from '@/lib/api-client';

/** Fuente única de las acciones de ciclo de vida por estado (tarjeta y detalle del contrato). */
export type TransitionAction = 'activate' | 'suspend' | 'reactivate' | 'terminate' | 'archive';

export interface ContractActionItem {
  label: string;
  action: TransitionAction;
  icon: React.ReactNode;
  /** Suspender advierte y terminar es destructivo (Firma iWana). */
  tone?: 'warning' | 'danger';
}

const ICON_CLASS = 'h-3.5 w-3.5';

const ACTIVATE: ContractActionItem = {
  label: 'Activar',
  action: 'activate',
  icon: <PlayCircle className={ICON_CLASS} aria-hidden />,
};
const SUSPEND: ContractActionItem = {
  label: 'Suspender',
  action: 'suspend',
  tone: 'warning',
  icon: <PauseCircle className={ICON_CLASS} aria-hidden />,
};
const REACTIVATE: ContractActionItem = {
  label: 'Reactivar',
  action: 'reactivate',
  icon: <PlayCircle className={ICON_CLASS} aria-hidden />,
};
const TERMINATE: ContractActionItem = {
  label: 'Terminar',
  action: 'terminate',
  tone: 'danger',
  icon: <XCircle className={ICON_CLASS} aria-hidden />,
};
const ARCHIVE: ContractActionItem = {
  label: 'Archivar',
  action: 'archive',
  icon: <Archive className={ICON_CLASS} aria-hidden />,
};

export const CONTRACT_ACTIONS_BY_STATUS: Record<ContractStatus, ContractActionItem[]> = {
  DRAFT: [ACTIVATE],
  ACTIVE: [SUSPEND, TERMINATE],
  SUSPENDED: [REACTIVATE, TERMINATE, ARCHIVE],
  TERMINATED: [ARCHIVE],
  ARCHIVED: [],
};
