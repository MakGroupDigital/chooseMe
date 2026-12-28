export const validModerationUid = (uid: string): boolean => /^[A-Za-z0-9_-]{1,128}$/.test(uid);
const norm = (value: unknown) => typeof value === 'string'
  ? value.trim().toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '') : '';
const HIDDEN = new Set(['masque','a verifier','hidden','removed','rejected','refuse','suspendu','bloque','blocked','deleted','supprime','pending','en attente','brouillon','draft']);
const APPROVED = new Set(['publie','published','approved','approuve','visible','active','actif']);
export function isModerationHidden(data: Record<string, unknown>): boolean {
  const status = norm(data.status);
  const moderationStatus = norm(data.moderationStatus);
  // Missing markers are supported for older migrated content. An explicit
  // moderation marker other than an approved one is not rendered.
  return HIDDEN.has(status) || (!!moderationStatus && !APPROVED.has(moderationStatus))
    || data.deleted === true || data.hidden === true;
}
export function canonicalReportPath(value: unknown): string | null {
  if (typeof value !== 'string' || value.length > 1024) return null;
  const base = '(?:(?:users|user)/[A-Za-z0-9_-]{1,128}/(?:publication|performances)/[A-Za-z0-9_-]{1,128}|reportage/[A-Za-z0-9_-]{1,128})';
  const nested = '(?:/comments/[A-Za-z0-9_-]{1,128}(?:/replies/[A-Za-z0-9_-]{1,128})?)?';
  return new RegExp('^'+base+nested+'$').test(value) ? value : null;
}
export function validReportId(value: unknown): string | null {
  return typeof value === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(value) ? value : null;
}
export function validReportUrl(value: unknown): string | null {
  if (typeof value !== 'string' || value.length > 2048) return null;
  try { const u = new URL(value); return u.protocol === 'https:' && !u.username && !u.password ? u.href : null; }
  catch { return null; }
}
export function hasBlockedUid(values: unknown, uid: string): boolean {
  return Array.isArray(values) && values.some(value => typeof value === 'string' && value === uid);
}
