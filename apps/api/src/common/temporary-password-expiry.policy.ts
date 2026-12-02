export const TEMPORARY_PASSWORD_TTL_SECONDS = 24 * 60 * 60;

export function buildTemporaryPasswordExpiry(): Date {
  return new Date(Date.now() + TEMPORARY_PASSWORD_TTL_SECONDS * 1000);
}
