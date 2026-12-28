export const DELETION_MAX_DELAY_DAYS = 30;
const RECENT_AUTH_MS = 15 * 60 * 1000;
export type DeletionRequestStatus = 'submitted' | 'processing' | 'completed' | 'attention';
const statusMap: Record<string, DeletionRequestStatus> = {
  'ouvert': 'submitted', 'pending': 'submitted',
  'en cours': 'processing', 'processing': 'processing',
  'deleted': 'completed', 'supprimé': 'completed',
  'failed': 'attention', 'refusé': 'attention'
};
export function parseDeletionTicket(data: unknown, ownerUid: string): DeletionRequestStatus {
  if (!data || typeof data !== 'object') throw new Error('Demande de suppression invalide.');
  const d = data as Record<string, unknown>;
  if (d.userId !== ownerUid || d.source !== 'account-deletion') throw new Error('Demande de suppression invalide.');
  // Unknown/closed support status does not prove deletion of account and data.
  const state = typeof d.status === 'string' ? statusMap[d.status] ?? 'attention' : 'attention';
  if (state !== 'completed') return state;
  // Only the privileged worker can add final receipts. A legacy support
  // ticket marked closed/supprimé alone is not proof of erasure.
  return d.erasureVerified === true && d.authDeletionVerified === true && d.completionNoticeVerified === true
      && typeof d.completionReceiptId === 'string' && d.completionReceiptId.length > 0
    ? 'completed' : 'attention';
}
export function isRecentDeletionAuth(authTime: string, now = Date.now()) {
  const t = Date.parse(authTime);
  return Number.isFinite(t) && t <= now + 60_000 && now - t <= RECENT_AUTH_MS;
}
