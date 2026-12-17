/** Tope de días (ambos extremos incluidos) que acepta `GET /wfm/calendar-closures`. */
export const WFM_CALENDAR_CLOSURES_MAX_DAYS = 62;

/** Un cierre o festivo de la empresa en una fecha civil `AAAA-MM-DD`. */
export interface WfmCalendarClosure {
  date: string;
  name: string;
}

/** Respuesta de `GET /wfm/calendar-closures`: una fila por fecha con cierre, en orden. */
export interface WfmCalendarClosuresResponse {
  data: WfmCalendarClosure[];
}
