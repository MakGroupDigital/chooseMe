// Read-only Web/Android support classification. No approval, erasure or receipt writer.
export function isAccountDeletionTicket(id, source) {
  return (typeof id === 'string' && id.startsWith('account-deletion-')) || source === 'account-deletion';
}

export function deletionIntakeView(id, raw) {
  const data = raw && typeof raw === 'object' ? raw : {};
  const uid = data.userId;
  const valid = typeof uid === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(uid) && id === 'account-deletion-' + uid && data.source === 'account-deletion';
  const status = typeof data.status === 'string' ? data.status.toLowerCase() : '';
  const state = !valid ? 'attention' : status === 'ouvert' ? 'received' : ['processing', 'en cours'].includes(status) ? 'processing' : 'attention';
  // Even a legacy `deleted` status or client-readable boolean receipts are not
  // trusted here. The private consent and receipt ledger is not web-readable.
  return { id, state };
}

export function combineDeletionIntakes(...groups) {
  const found = new Map();
  for (const group of groups) for (const ticket of group) {
    if (isAccountDeletionTicket(ticket.id, ticket.data?.source)) found.set(ticket.id, deletionIntakeView(ticket.id, ticket.data));
  }
  return [...found.values()];
}
