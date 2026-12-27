import {
  PublishExecutionOrderTemplateSchema,
  WfmWorkType,
  type ExecutionOrderTemplateInUseVersion,
} from '@iwana/shared';
import {
  isKept,
  newRow,
  rebaseDraft,
  stripVersionSuffix,
  templateChanges,
  templateError,
  toDraft,
  toPublication,
  type EditableRow,
  type TemplateDraft,
} from './work-templates-model';

const current: ExecutionOrderTemplateInUseVersion = {
  templateId: 't-1',
  versionId: '00000000-0000-4000-8000-000000000001',
  version: 3,
  name: 'Instalación estándar v3',
  publishedAt: '2026-12-03T15:00:00.000Z',
  requirements: [
    {
      key: 'ACT',
      label: 'Instalar',
      required: true,
      kind: 'ACTIVITY',
      activityType: 'INSTALLATION',
    },
    { key: 'MAT', label: 'Equipo', required: false, kind: 'MATERIAL', itemCategory: 'ONT' },
    { key: 'DAT', label: 'Potencia', required: true, kind: 'MEASUREMENT', measurement: 'NUMBER' },
    {
      key: 'CUSTOMER_SIGNATURE',
      label: 'Firma',
      required: true,
      kind: 'EVIDENCE',
      evidenceType: 'SIGNATURE',
    },
  ],
};

const edit = (draft: TemplateDraft, key: string, patch: Partial<EditableRow>): TemplateDraft => ({
  ...draft,
  rows: draft.rows.map((row) => (!isKept(row) && row.key === key ? { ...row, ...patch } : row)),
});

describe('plantillas: borrador y publicación', () => {
  it('quita solo un final « v<número>» del nombre', () => {
    expect(stripVersionSuffix('Instalación estándar v3')).toBe('Instalación estándar');
    expect(stripVersionSuffix('Red v2 en sitio')).toBe('Red v2 en sitio');
    expect(stripVersionSuffix('Ruta IPv6')).toBe('Ruta IPv6');
  });

  it('envía solo lo editable, con sus claves, y es válido para el contrato', () => {
    const body = toPublication(
      WfmWorkType.INSTALLATION,
      toDraft(WfmWorkType.INSTALLATION, current),
      current,
    );

    expect(body.requirements.map((item) => item.key)).toEqual(['ACT', 'CUSTOMER_SIGNATURE']);
    expect(body.name).toBe('Instalación estándar');
    expect(body.basedOnVersionId).toBe(current.versionId);
    expect(PublishExecutionOrderTemplateSchema.safeParse(body).success).toBe(true);
  });

  it('cambiar el tipo mantiene una clave válida: firma ↔ foto', () => {
    let draft = toDraft(WfmWorkType.INSTALLATION, current);
    draft = edit(draft, 'CUSTOMER_SIGNATURE', { type: 'EVIDENCE:PHOTO' });
    draft = edit(draft, 'ACT', { type: 'EVIDENCE:SIGNATURE' });
    const body = toPublication(WfmWorkType.INSTALLATION, draft, current);

    expect(body.requirements.map((item) => item.key)).toEqual(['CUSTOMER_SIGNATURE', 'REQ_1']);
    expect(PublishExecutionOrderTemplateSchema.safeParse(body).success).toBe(true);
  });

  it('las claves nuevas no chocan con las conservadas ni con las quitadas', () => {
    const base = {
      ...current,
      requirements: [{ ...current.requirements[1]!, key: 'REQ_1' }, current.requirements[0]!],
    };
    const draft = toDraft(WfmWorkType.INSTALLATION, base);
    const body = toPublication(
      WfmWorkType.INSTALLATION,
      { ...draft, rows: [...draft.rows, { ...newRow('n-1'), label: 'Otra' }] },
      base,
    );

    expect(body.requirements.map((item) => item.key)).toEqual(['ACT', 'REQ_2']);
  });

  it('avisa que un Dato o Medición obligatorio pasa a opcional', () => {
    expect(templateChanges(toDraft(WfmWorkType.INSTALLATION, current), current)).toEqual([
      expect.objectContaining({ before: 'Potencia (medición, obligatorio)', after: 'opcional' }),
    ]);
  });

  it('describe lo quitado, lo nuevo y lo cambiado', () => {
    let draft = toDraft(WfmWorkType.INSTALLATION, current);
    draft = edit(draft, 'ACT', { required: false });
    draft = {
      name: 'Otra',
      rows: [
        ...draft.rows.filter((row) => isKept(row) || row.key !== 'CUSTOMER_SIGNATURE'),
        { ...newRow('n-1'), label: 'Foto final', type: 'EVIDENCE:PHOTO' },
      ],
    };

    expect(templateChanges(draft, current).map((item) => [item.before, item.after])).toEqual([
      ['Instalación estándar', 'Otra'],
      [
        'Instalar (actividad: instalación, obligatorio)',
        'Instalar (actividad: instalación, opcional)',
      ],
      ['Potencia (medición, obligatorio)', 'opcional'],
      ['no estaba', 'Foto final (foto, obligatorio)'],
      ['Firma (firma del cliente, obligatorio)', 'se quita'],
    ]);
  });

  it('valida nombre, un obligatorio y el nombre de cada requisito', () => {
    const draft = toDraft(WfmWorkType.INSTALLATION, current);

    expect(templateError({ ...draft, name: ' ' })).toBe('Escribe el nombre de la plantilla.');
    // La medición obligatoria no cuenta: se publica como opcional.
    const none = edit(edit(draft, 'ACT', { required: false }), 'CUSTOMER_SIGNATURE', {
      required: false,
    });
    expect(templateError(none)).toBe('Deja al menos un requisito obligatorio.');
    expect(templateError(edit(draft, 'ACT', { label: '' }))).toBe(
      'Escribe el nombre de cada requisito.',
    );
  });

  it('al cargar otra versión conserva lo escrito y toma sus conservados', () => {
    const draft = edit(toDraft(WfmWorkType.INSTALLATION, current), 'ACT', { label: 'Mi cambio' });
    const rebased = rebaseDraft(draft, {
      ...current,
      requirements: [
        { key: 'NEW', label: 'Aceptación', required: true, kind: 'COMPLIANCE', policyKey: 'p' },
      ],
    });

    expect(rebased.rows.map((row) => (isKept(row) ? row.kept.key : row.label))).toEqual([
      'NEW',
      'Mi cambio',
      'Firma',
    ]);
  });
});
