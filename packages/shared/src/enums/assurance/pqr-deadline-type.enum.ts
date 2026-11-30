export enum PqrDeadlineType {
  /** Plazo inicial de respuesta regulatoria (CRC: 15 días hábiles) */
  INITIAL_RESPONSE = 'INITIAL_RESPONSE',
  /** Resolución del recurso (spec §3.5, D-3; plazo pendiente de J-2). */
  FINAL_RESOLUTION = 'FINAL_RESOLUTION',
  /** Plazo de subsanación requerido por el regulador */
  CORRECTION = 'CORRECTION',
}
