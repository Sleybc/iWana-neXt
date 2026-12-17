import { TaskRecipientType } from '@iwana/shared';
import type { OperationalTaskRecord } from '@/lib/api-client';
import { INTERNAL_AREA_OPTIONS } from './task-intake-schema';

/**
 * Nombre del destinatario para mostrarlo. Un área interna conocida se ve con la etiqueta vigente
 * (las tareas guardadas con «NOC» muestran «Monitoreo operativo»; las de la agenda, que guardan la
 * etiqueta vacía, muestran su área); lo demás usa el texto guardado, sin tocar el de un tercero.
 */
export function getTaskRecipientLabel(
  task: Pick<OperationalTaskRecord, 'recipientType' | 'recipientRefId' | 'recipientLabel'>,
): string {
  if (task.recipientType === TaskRecipientType.INTERNAL_AREA) {
    const area = INTERNAL_AREA_OPTIONS.find((option) => option.value === task.recipientRefId);
    if (area) return area.label;
  }
  return task.recipientLabel?.trim() || '—';
}
