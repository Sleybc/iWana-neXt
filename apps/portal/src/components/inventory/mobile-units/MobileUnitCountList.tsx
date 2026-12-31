import { Badge, Input, Panel, SegmentedControl } from '@iwana/ui';
import {
  getInventoryUnitOfMeasureLabelForQuantity,
  type MobileUnitContentLine,
  type MobileUnitDetail,
} from '@iwana/shared';
import { countError, lineName } from './handover-count';
import { contentDetail } from './MobileUnitContents';
import { contentKey, LIST, MUTED, quantityText } from './mobile-unit-utils';

interface Props {
  unit: MobileUnitDetail;
  valueOf: (line: MobileUnitContentLine) => string;
  onChange: (line: MobileUnitContentLine, value: string) => void;
  /** Ya se intentó pedir las confirmaciones: lo que falta se señala. */
  attempted: boolean;
  reviewed: number;
}

/** Conteo de todo lo que hay en la unidad antes de un relevo. */
export function MobileUnitCountList({ unit, valueOf, onChange, attempted, reviewed }: Props) {
  return (
    <Panel
      title={`Revisar lo que hay en ${unit.name}`}
      headingLevel={3}
      description={`${reviewed} de ${unit.contents.length} revisados`}
    >
      <ul className={LIST}>
        {unit.contents.map((line) => {
          const key = contentKey(line);
          const value = valueOf(line);
          const label = lineName(line);
          return (
            <li key={key} className="flex flex-wrap items-center justify-between gap-3 py-3">
              <span className="min-w-0">
                <span className="block text-sm font-medium">{label}</span>
                <span id={`detail-${key}`} className={`block text-xs ${MUTED}`}>
                  {line.isVehicle
                    ? `Placa ${line.serialNumber}`
                    : line.serializedAssetId
                      ? `Serial ${line.serialNumber}`
                      : `Esperado: ${quantityText(line.quantity, line.unitOfMeasure)} · ${contentDetail(line)}`}
                </span>
              </span>
              {line.serializedAssetId ? (
                <span className="flex items-center gap-2">
                  {value ? null : (
                    <Badge id={`unreviewed-${key}`} variant="warning">
                      Sin revisar
                    </Badge>
                  )}
                  <SegmentedControl
                    id={`count-${key}`}
                    aria-label={`${label} ${line.serialNumber}`}
                    aria-invalid={attempted && !value ? true : undefined}
                    aria-describedby={value ? undefined : `unreviewed-${key}`}
                    value={value}
                    wrap="scroll"
                    options={[
                      { value: 'present', label: 'Está' },
                      { value: 'missing', label: 'Falta' },
                    ]}
                    onValueChange={(next) => onChange(line, next)}
                  />
                </span>
              ) : (
                <Input
                  id={`count-${key}`}
                  containerClassName="w-40"
                  label="Contado"
                  aria-label={`Contado de ${label}`}
                  aria-describedby={`detail-${key}`}
                  errorOrigin={countError(line, value) ? 'blur' : 'submit'}
                  inputMode="decimal"
                  autoComplete="off"
                  value={value}
                  helperText={getInventoryUnitOfMeasureLabelForQuantity(
                    Number(line.quantity),
                    line.unitOfMeasure,
                  )}
                  error={
                    countError(line, value) ??
                    (attempted && !value ? 'Escribe lo contado.' : undefined)
                  }
                  onChange={(event) => onChange(line, event.target.value)}
                />
              )}
            </li>
          );
        })}
      </ul>
    </Panel>
  );
}
