import { TaskRecipientType } from '@iwana/shared';
import { getTaskRecipientLabel } from './task-recipient-label';

const label = (task: Parameters<typeof getTaskRecipientLabel>[0]) => getTaskRecipientLabel(task);

describe('getTaskRecipientLabel', () => {
  it('una tarea antigua guardada con «NOC» se ve como «Monitoreo operativo»', () => {
    expect(
      label({
        recipientType: TaskRecipientType.INTERNAL_AREA,
        recipientRefId: 'noc-area',
        recipientLabel: 'NOC',
      }),
    ).toBe('Monitoreo operativo');
  });

  it('un área con la etiqueta nula (visita creada desde la agenda) muestra el nombre del área', () => {
    expect(
      label({
        recipientType: TaskRecipientType.INTERNAL_AREA,
        recipientRefId: 'operations-area',
        recipientLabel: null,
      }),
    ).toBe('Operaciones');
  });

  it('un tercero externo escrito a mano como «NOC» no se cambia', () => {
    expect(
      label({
        recipientType: TaskRecipientType.CONTRACTOR,
        recipientRefId: 'noc-area',
        recipientLabel: 'NOC',
      }),
    ).toBe('NOC');
  });

  it('sin datos del destinatario muestra «—»', () => {
    expect(
      label({
        recipientType: TaskRecipientType.CONTRACTOR,
        recipientRefId: null,
        recipientLabel: null,
      }),
    ).toBe('—');
    expect(
      label({
        recipientType: TaskRecipientType.INTERNAL_AREA,
        recipientRefId: 'area-desconocida',
        recipientLabel: null,
      }),
    ).toBe('—');
  });
});
