/** Respuesta de `GET /wfm/agenda-settings` (BZ1, riesgo 39): la zona en que la Agenda pinta y guarda. */
export interface WfmAgendaSettings {
  /** Zona IANA de la empresa, p. ej. `America/Bogota`. */
  timezone: string;
}
