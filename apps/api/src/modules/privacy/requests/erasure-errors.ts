import { ConflictException, UnprocessableEntityException } from '@nestjs/common';

/**
 * Errores de dominio de la supresión (Fase 1b, R2 a R5).
 *
 * Todo código cumple `^[A-Z][A-Z0-9_]{2,63}$` (§2.3). Los bloqueos de titular
 * no conciliado y cuenta activa los lanza el puerto dentro de la transacción
 * (implementación B2); se definen aquí para compartir el contrato.
 */
export function erasureNotApplicable(): UnprocessableEntityException {
  return new UnprocessableEntityException({
    code: 'PRIVACY_ERASURE_NOT_APPLICABLE',
    message: 'La anonimización solo aplica al resolver una solicitud de supresión.',
  });
}

export function erasureConfirmationRequired(): UnprocessableEntityException {
  return new UnprocessableEntityException({
    code: 'PRIVACY_ERASURE_CONFIRMATION_REQUIRED',
    message: 'Resolver una supresión exige confirmar la anonimización con sus expedientes.',
  });
}

export function erasureIdentityRequired(): UnprocessableEntityException {
  return new UnprocessableEntityException({
    code: 'PRIVACY_ERASURE_IDENTITY_REQUIRED',
    message: 'Verifica la identidad del solicitante antes de resolver la supresión.',
  });
}

export function requestTitularRequired(): ConflictException {
  return new ConflictException({
    code: 'PRIVACY_REQUEST_TITULAR_REQUIRED',
    message: 'Asigna la ficha del titular antes de resolver la solicitud.',
  });
}

export function requestTitularReviewRequired(): ConflictException {
  return new ConflictException({
    code: 'PRIVACY_REQUEST_TITULAR_REVIEW_REQUIRED',
    message:
      'Hay una ficha con el mismo número de documento, pero está borrada, fusionada o tiene otro ' +
      'tipo de documento. Revisa si es del titular antes de resolver la solicitud.',
  });
}

export function erasureUnreconciledTitular(): ConflictException {
  return new ConflictException({
    code: 'PRIVACY_ERASURE_UNRECONCILED_TITULAR',
    message:
      'Los expedientes no corresponden con certeza a la persona titular. ' +
      'Revisa su ficha y su documento antes de resolver la supresión.',
  });
}

export function erasureActiveAccount(): ConflictException {
  return new ConflictException({
    code: 'PRIVACY_ERASURE_ACTIVE_ACCOUNT',
    message:
      'El titular tiene una cuenta de usuario activa; dala de baja antes de resolver la supresión.',
  });
}

export function erasureCandidatesChanged(): ConflictException {
  return new ConflictException({
    code: 'PRIVACY_ERASURE_CANDIDATES_CHANGED',
    message:
      'Los expedientes del titular cambiaron desde la vista previa; ' +
      'revisa la vista previa antes de resolver la supresión.',
  });
}

export function erasureTooManyCandidates(): ConflictException {
  return new ConflictException({
    code: 'PRIVACY_ERASURE_TOO_MANY_CANDIDATES',
    message:
      'Hay demasiados expedientes para resolver desde la pantalla. ' +
      'Usa el procedimiento de emergencia del Oficial de protección de datos.',
  });
}

export function erasureVerificationFailed(): ConflictException {
  return new ConflictException({
    code: 'PRIVACY_ERASURE_VERIFICATION_FAILED',
    message:
      'La verificación de residuales encontró datos personales sin anonimizar; ' +
      'nada se confirmó.',
  });
}

export function erasureSupplierProfile(): ConflictException {
  return new ConflictException({
    code: 'PRIVACY_ERASURE_SUPPLIER_PROFILE',
    message: 'La persona titular también es proveedor; requiere resolución manual.',
  });
}
