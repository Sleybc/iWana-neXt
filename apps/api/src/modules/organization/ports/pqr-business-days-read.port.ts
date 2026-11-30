/** Días hábiles de la PQR que dependen de la empresa (spec 2026-11-29 §3.7). */
export abstract class PqrBusinessDaysReadPort {
  /** El sábado es hábil si el horario de atención de la empresa lo tiene abierto. */
  abstract isSaturdayBusinessDay(input: { tenantId: string; schemaName: string }): Promise<boolean>;
}
