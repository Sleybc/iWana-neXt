/**
 * Aviso de recuperación del administrador de una empresa (ADR-120 D-7.4, SR7-06).
 *
 * Se envía al administrador principal y a los ADMIN activos cuando soporte de iWana restablece el
 * acceso del administrador. SEGURIDAD / PII: no lleva credencial, motivo ni correo de nadie: solo
 * el hecho y el momento. Función pura.
 */
interface AdminRecoveryNoticeParams {
  /** Momento de la recuperación en ISO, tal cual. */
  occurredAt: string;
}

export function adminRecoveryNoticeTemplate(params: AdminRecoveryNoticeParams): {
  subject: string;
  html: string;
  text: string;
} {
  const { occurredAt } = params;
  return {
    subject: 'Se restableció el acceso del administrador — iWana neXt',
    html: `<p>Te avisamos que soporte de iWana restableció el acceso del administrador principal de tu empresa el ${occurredAt}.</p>
<p>La cuenta debe cambiar su contraseña y configurar de nuevo la verificación en dos pasos en el próximo ingreso.</p>
<p>Si no esperabas este cambio, contacta de inmediato a soporte iWana.</p>`,
    text: `Soporte de iWana restableció el acceso del administrador principal de tu empresa el ${occurredAt}.\n\nLa cuenta debe cambiar su contraseña y configurar de nuevo la verificación en dos pasos en el próximo ingreso. Si no esperabas este cambio, contacta de inmediato a soporte iWana.`,
  };
}
