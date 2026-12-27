import type { BillingPolicy } from '@iwana/shared';
import { formatBillingMoney, moneyCents } from '@/components/billing/billing-copy';
import type { LiveSentencePart } from './LiveSentence';

export type BillingPolicyDraft = {
  periodTiming: BillingPolicy['periodTiming'];
  generationLeadDays: number | '';
  prorationMethod: BillingPolicy['prorationMethod'];
  firstPeriodMode: BillingPolicy['firstPeriodMode'];
  cutoffMode: BillingPolicy['cutoffMode'];
  paymentTermDays: number | '';
  graceDays: number | '';
  cutoffEnabled: boolean;
  minimumUnpaidForCutoff: string;
  automaticGeneration: boolean;
  approvalMode: BillingPolicy['approvalMode'];
  generationHour: number | '';
  autoApplyCredit: boolean;
  documentPrefix: string;
};

type Field = keyof BillingPolicyDraft;

export const PERIOD_TIMING_OPTIONS = {
  ANTICIPADO: 'Cobro anticipado',
  VENCIDO: 'Cobro al final del periodo',
} as const;
export const PRORATION_OPTIONS = {
  DIAS_REALES: 'Días calendario reales',
  MES_30: 'Mes comercial de 30 días',
} as const;
export const FIRST_PERIOD_OPTIONS = {
  SEPARADO: 'Factura inicial separada',
  JUNTO_AL_SIGUIENTE: 'Unir al siguiente periodo',
} as const;
export const CUTOFF_MODE_OPTIONS = {
  DIA_FIJO_CICLO: 'Corte en día fijo del ciclo',
  VENCIMIENTO_MAS_GRACIA: 'Corte por plazo de pago más gracia',
} as const;
export const APPROVAL_OPTIONS = {
  BORRADOR: 'En borrador (revisión manual obligatoria)',
  AUTOMATICA: 'Aprobación automática (emisión directa)',
} as const;

export const FIELD_LABELS: Record<Field, string> = {
  periodTiming: 'Momento del cobro',
  generationLeadDays: 'Días de anticipación para generar',
  prorationMethod: 'Prorrateo de fracción de mes',
  firstPeriodMode: 'Primer periodo incompleto',
  cutoffMode: 'Modo de fecha de corte',
  paymentTermDays: 'Plazo para pagar',
  graceDays: 'Días de gracia tras vencimiento',
  minimumUnpaidForCutoff: 'Monto mínimo impago para corte',
  cutoffEnabled: 'Habilitar corte programado',
  automaticGeneration: 'Generación automática diaria',
  approvalMode: 'Aprobación de facturas generadas',
  generationHour: 'Hora de ejecución del proceso diario',
  autoApplyCredit: 'Aplicación automática de saldo a favor',
  documentPrefix: 'Prefijo de las facturas',
};

/** Orden de pantalla. */
const FIELD_ORDER = Object.keys(FIELD_LABELS) as Field[];

export const INCOMPATIBLE_CUTOFF_COPY =
  'El corte en día fijo solo es compatible con cobro anticipado, porque en cobro vencido el corte ocurriría antes de emitir la factura. Usa el corte por plazo de pago más gracia.';

const days = (value: number | '') =>
  `${value === '' ? '…' : value} ${value === 1 ? 'día' : 'días'}`;
const hourText = (value: number | '') =>
  value === '' ? '' : `${String(value).padStart(2, '0')}:00`;
const toggle = (value: boolean) => (value ? 'activado' : 'desactivado');

function fieldText(draft: BillingPolicyDraft, field: Field): string {
  switch (field) {
    case 'periodTiming':
      return PERIOD_TIMING_OPTIONS[draft.periodTiming];
    case 'prorationMethod':
      return PRORATION_OPTIONS[draft.prorationMethod];
    case 'firstPeriodMode':
      return FIRST_PERIOD_OPTIONS[draft.firstPeriodMode];
    case 'cutoffMode':
      return CUTOFF_MODE_OPTIONS[draft.cutoffMode];
    case 'approvalMode':
      return APPROVAL_OPTIONS[draft.approvalMode];
    case 'generationLeadDays':
    case 'paymentTermDays':
    case 'graceDays': {
      const value = draft[field];
      return value === '' ? '' : days(value);
    }
    case 'minimumUnpaidForCutoff': {
      const value = draft.minimumUnpaidForCutoff;
      return value.trim() === '' || Number.isNaN(Number(value)) ? value : formatBillingMoney(value);
    }
    case 'generationHour':
      return hourText(draft.generationHour);
    case 'documentPrefix':
      return draft.documentPrefix;
    default:
      return toggle(draft[field]);
  }
}

export function changedFields(draft: BillingPolicyDraft, baseline: BillingPolicyDraft): Field[] {
  return FIELD_ORDER.filter((field) => {
    if (field === 'minimumUnpaidForCutoff') {
      // Por valor: la API responde «0.00» y la persona escribe «0».
      const after = moneyCents(draft[field]);
      if (!Number.isNaN(after)) return after !== moneyCents(baseline[field]);
    }
    return draft[field] !== baseline[field];
  });
}

export function changeItems(draft: BillingPolicyDraft, baseline: BillingPolicyDraft) {
  return changedFields(draft, baseline).map((field) => ({
    id: field,
    label: FIELD_LABELS[field],
    before: fieldText(baseline, field),
    after: fieldText(draft, field),
  }));
}

/** Efectos de §6, una línea por fila que aplique. */
export function changeEffect(fields: readonly Field[]): string {
  if (fields.length === 1 && fields[0] === 'minimumUnpaidForCutoff') {
    return 'Todavía no se usa: el sistema solo guarda el valor.';
  }
  const lines: string[] = [];
  const process: Field[] = ['automaticGeneration', 'generationHour'];
  const others: Field[] = [...process, 'documentPrefix', 'minimumUnpaidForCutoff'];
  if (fields.some((field) => !others.includes(field))) {
    lines.push(
      'Se aplicará a los periodos que se generen desde ahora. Los borradores y las facturas emitidas conservan sus condiciones, y los contratos con condiciones propias mantienen las suyas.',
    );
  }
  if (fields.some((field) => process.includes(field))) {
    lines.push('Rige el proceso diario desde ahora.');
  }
  if (fields.includes('documentPrefix')) {
    lines.push(
      'El prefijo se usará en las próximas facturas que emitas, incluidos los borradores.',
    );
  }
  return lines.join('\n');
}

const RANGES: Partial<Record<Field, string>> = {
  generationLeadDays: 'escribe un número entero entre 0 y 15.',
  paymentTermDays: 'escribe un número entero entre 0 y 60.',
  graceDays: 'escribe un número entero entre 0 y 30.',
  minimumUnpaidForCutoff: 'escribe un monto válido, con máximo dos decimales.',
  documentPrefix: 'escribe de 1 a 10 caracteres.',
};

/** Mensaje del primer campo que el esquema rechaza. */
export function fieldErrorCopy(field: PropertyKey | undefined): string {
  const range = RANGES[field as Field];
  return range
    ? `${FIELD_LABELS[field as Field]}: ${range}`
    : 'Revisa los valores permitidos antes de guardar.';
}

/** Frase viva de cada panel, con los textos de §6. */
export function billingSentences(
  draft: BillingPolicyDraft,
  baseline: BillingPolicyDraft,
): Record<'period' | 'due' | 'issue', LiveSentencePart[]> {
  const part = (value: string, ...fields: Field[]) => ({
    value,
    changed: fields.some((field) => draft[field] !== baseline[field]),
  });
  const advance = draft.periodTiming === 'ANTICIPADO';

  const period: LiveSentencePart[] = [
    'Cobramos ',
    part(advance ? 'por anticipado' : 'al final del periodo', 'periodTiming'),
    '. Un primer periodo incompleto se calcula por ',
    part(
      draft.prorationMethod === 'DIAS_REALES'
        ? 'días calendario reales'
        : 'mes comercial de 30 días',
      'prorationMethod',
    ),
    ' y ',
    part(
      draft.firstPeriodMode === 'SEPARADO' ? 'va en una factura separada' : 'se une al siguiente',
      'firstPeriodMode',
    ),
    '.',
  ];

  const noCutoff = [part('No se guarda fecha de corte', 'cutoffEnabled'), '.'];
  const due: LiveSentencePart[] =
    draft.cutoffMode === 'DIA_FIJO_CICLO'
      ? [
          'El pago vence ',
          part('el día anterior al corte de cada ciclo', 'cutoffMode'),
          '.',
          ...(draft.cutoffEnabled ? [] : [' ', ...noCutoff]),
        ]
      : [
          'El cliente tiene ',
          part(days(draft.paymentTermDays), 'paymentTermDays', 'cutoffMode'),
          ' para pagar',
          ...(draft.cutoffEnabled
            ? [
                '; la fecha de corte queda ',
                part(
                  days(draft.graceDays === '' ? '' : Math.max(1, draft.graceDays)),
                  'graceDays',
                  'cutoffMode',
                  'cutoffEnabled',
                ),
                ' después.',
              ]
            : ['. ', ...noCutoff]),
        ];

  const issue: LiveSentencePart[] = [
    'Las facturas mensuales ',
    ...(draft.automaticGeneration
      ? [
          part('se generan solas', 'automaticGeneration'),
          ' ',
          part(
            draft.generationLeadDays === 0
              ? 'el día en que empieza'
              : `${days(draft.generationLeadDays)} antes de que empiece`,
            'generationLeadDays',
          ),
          ' ',
          part(advance ? 'el periodo' : 'el siguiente', 'periodTiming'),
          ', a las ',
          part(hourText(draft.generationHour) || '…', 'generationHour'),
        ]
      : [part('se generan a mano', 'automaticGeneration')]),
    ' y ',
    part(
      draft.approvalMode === 'BORRADOR'
        ? 'quedan en borrador'
        : 'se emiten sin revisión, salvo que falten datos del cliente',
      'approvalMode',
    ),
    '. El saldo a favor ',
    part(draft.autoApplyCredit ? 'se aplica solo' : 'no se aplica solo', 'autoApplyCredit'),
    '. Numeración con prefijo ',
    part(draft.documentPrefix || '…', 'documentPrefix'),
    '.',
    ...(draft.automaticGeneration ? [] : [' La primera factura se crea al activar el contrato.']),
  ];

  return { period, due, issue };
}
