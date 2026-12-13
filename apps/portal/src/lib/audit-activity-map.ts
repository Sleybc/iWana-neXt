import { createElement, type ReactNode } from 'react';
import {
  Building2,
  Clock,
  FileText,
  List,
  Lock,
  LogIn,
  LogOut,
  Pencil,
  Plus,
  RefreshCw,
  ShieldCheck,
  ShieldOff,
  Trash2,
  TriangleAlert,
  type LucideIcon,
} from 'lucide-react';
import type { ActivityTone } from '@iwana/ui';

/**
 * Mapa acción → icono y tono de `ActivityEventRow` (contrato DS §3.26 «Mapa acción → icono y tono»).
 * El icono y el texto dicen el tipo; el color refuerza. Una acción fuera del mapa va `neutral` con
 * reloj; proponer su tono es de prod-ux (riesgo 102).
 */
const ACTIVITY_MAP: Record<string, { tone: ActivityTone; icon: LucideIcon }> = {
  CREATE: { tone: 'primary', icon: Plus },
  UPDATE: { tone: 'primary', icon: Pencil },
  PASSWORD_CHANGED: { tone: 'warning', icon: Lock },
  PASSWORD_RESET_REQUESTED: { tone: 'warning', icon: RefreshCw },
  MFA_ENABLED: { tone: 'warning', icon: ShieldCheck },
  DELETE: { tone: 'error', icon: Trash2 },
  LOGIN_FAILED: { tone: 'error', icon: TriangleAlert },
  ACCOUNT_LOCKED: { tone: 'error', icon: Lock },
  MFA_DISABLED: { tone: 'error', icon: ShieldOff },
  LOGIN: { tone: 'neutral', icon: LogIn },
  LOGOUT: { tone: 'neutral', icon: LogOut },
  RECORD_ACCESS: { tone: 'neutral', icon: FileText },
  LIST_ACCESS: { tone: 'neutral', icon: List },
  // Fuera de la lámina, con el tono que ya tenían en la campana del portal (a confirmar con prod-ux).
  MFA_SETUP_INITIATED: { tone: 'warning', icon: ShieldCheck },
  PASSWORD_RESET_COMPLETED: { tone: 'warning', icon: RefreshCw },
  TENANT_PROVISIONED: { tone: 'warning', icon: Building2 },
  TENANT_SUSPENDED: { tone: 'error', icon: Building2 },
};

export function auditActivityPresentation(action: string): { tone: ActivityTone; icon: ReactNode } {
  const entry = ACTIVITY_MAP[action.trim().toUpperCase()] ?? { tone: 'neutral', icon: Clock };
  return { tone: entry.tone, icon: createElement(entry.icon, { 'aria-hidden': true }) };
}
