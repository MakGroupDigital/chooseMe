import { addDoc, arrayUnion, collection, doc, getDocFromServer, serverTimestamp, updateDoc } from 'firebase/firestore';
import { canonicalReportPath, validReportId, validModerationUid, hasBlockedUid } from './moderationContract';
import { getFirestoreDb, getFirebaseAuth } from './firebase';

export const SUPPORT_EMAIL = 'contact@choosemesport.com';
export const LEGAL_BASE_URL = 'https://www.choosemesport.com';
export const PRIVACY_URL = `${LEGAL_BASE_URL}/confidentialite`;
export const TERMS_URL = `${LEGAL_BASE_URL}/conditions`;
export const ACCOUNT_DELETION_URL = `${LEGAL_BASE_URL}/suppression-compte`;

export const REPORT_REASONS = [
  'Contenu violent ou dangereux',
  'Harcèlement ou discours haineux',
  'Nudité ou contenu sexuel',
  'Arnaque ou fausse offre de recrutement',
  'Usurpation d\'identité',
  'Spam',
  'Autre',
] as const;

const BLOCKED_KEY = 'chooseme:blocked-users';
export const BLOCKED_EVENT = 'chooseme:blocked-users-changed';

export interface ReportInput {
  reporterId: string;
  targetUserId?: string;
  contentId?: string;
  contentPath?: string;
  contentUrl?: string;
  reason: string;
}

/**
 * Rapport réel : aucun message de réussite avant l'accusé d'écriture Firestore.
 * En cas d'échec, l'écran conserve le signalement et propose de réessayer.
 */
export async function submitReport(input: ReportInput): Promise<'saved'> {
  const session = getFirebaseAuth().currentUser;
  if (!session || !validModerationUid(input.reporterId) || session.uid !== input.reporterId
      || !REPORT_REASONS.includes(input.reason as typeof REPORT_REASONS[number])) throw new Error('Signalement non autorisé.');
  const target = input.targetUserId ? validReportId(input.targetUserId) : null;
  const path = input.contentPath ? canonicalReportPath(input.contentPath) : null;
  const content = input.contentId ? validReportId(input.contentId) : null;
  if (input.targetUserId && !target || input.contentPath && !path || input.contentId && !content || !target && !path) {
    throw new Error('Contenu signalé invalide.');
  }
  if (target === session.uid && !path) throw new Error('Signalement non autorisé.');
  // Canonical media paths determine the owner; do not let a caller assign
  // another user's ID to a performance/publication.
  if (path && path.startsWith('user') && path.split('/').length === 4 && target && path.split('/')[1] !== target) throw new Error('Auteur du contenu invalide.');
  // Report URLs are never required; omit tokenized media links altogether.
  if (getFirebaseAuth().currentUser !== session) throw new Error('Session modifiée.');
  await addDoc(collection(getFirestoreDb(), 'reports'), {
    reporter_id: session.uid,
    target_user_id: target,
    content_id: content,
    content_path: path,
    content_url: null,
    reason: input.reason,
    status: 'pending',
    created_at: serverTimestamp(),
  });
  if (getFirebaseAuth().currentUser !== session) throw new Error('Session modifiée.');
  return 'saved';
}

const sessionBlocked = new Map<string,Set<string>>();
export function getBlockedUsers(uid = getFirebaseAuth().currentUser?.uid): Set<string> {
  if (!uid || uid !== getFirebaseAuth().currentUser?.uid) return new Set();
  const ids = new Set(sessionBlocked.get(uid) || []);
  try {
    const raw = localStorage.getItem(`${BLOCKED_KEY}:${uid}`);
    const stored = raw ? JSON.parse(raw) : [];
    if (Array.isArray(stored)) stored.filter((v): v is string => typeof v === "string").forEach(id => ids.add(id));
  } catch { /* conserver liste session */ }
  return ids;
}
function saveBlockedUsers(uid: string, ids: Set<string>) {
  sessionBlocked.set(uid, new Set(ids));
  try { localStorage.setItem(`${BLOCKED_KEY}:${uid}`, JSON.stringify([...ids])); } catch {}
  if (getFirebaseAuth().currentUser?.uid === uid) window.dispatchEvent(new CustomEvent(BLOCKED_EVENT, { detail: [...ids] }));
}
/** Blocage local immédiat et persistance authentifiée si possible. */
export async function blockUser(currentUserId: string, targetUserId: string): Promise<"synced"|"local-only"> {
  const session = getFirebaseAuth().currentUser;
  if (!session || session.uid !== currentUserId || !validModerationUid(currentUserId)
      || !validModerationUid(targetUserId) || targetUserId === currentUserId) throw new Error("Blocage non autorisé.");
  const ids = getBlockedUsers(currentUserId);
  ids.add(targetUserId);
  saveBlockedUsers(currentUserId,ids);
  try {
    const db = getFirestoreDb();
    const primary = doc(db, "users", currentUserId);
    const legacy = doc(db, "user", currentUserId);
    const [primarySnap, legacySnap] = await Promise.all([getDocFromServer(primary), getDocFromServer(legacy)]);
    if (getFirebaseAuth().currentUser !== session) throw new Error("Session modifiée.");
    const targets = [primarySnap.exists() ? primary : null, legacySnap.exists() ? legacy : null].filter(Boolean);
    if (!targets.length) return "local-only";
    // Never create an incomplete duplicate profile to save a block.
    await Promise.all(targets.map(ref => updateDoc(ref!, { blockedUsers: arrayUnion(targetUserId) })));
    if (getFirebaseAuth().currentUser !== session) throw new Error("Session modifiée.");
    return "synced";
  } catch { return "local-only"; }
}

/** Before a direct-message mutation, verify both sides' public-profile
 * block list (legacy + canonical) and fail closed if offline/unavailable.
 * Server rule candidate must enforce independently for older clients.
 */
export async function assertMutualChatAllowed(actorUid: string, otherUid: string): Promise<void> {
  const session = getFirebaseAuth().currentUser;
  if (!session || session.uid !== actorUid || !validModerationUid(actorUid)
      || !validModerationUid(otherUid) || actorUid === otherUid || getBlockedUsers().has(otherUid)) {
    throw new Error('Conversation bloquée ou session invalide.');
  }
  const db = getFirestoreDb();
  const [actor,actorLegacy,other,otherLegacy] = await Promise.all([
    getDocFromServer(doc(db,'users',actorUid)), getDocFromServer(doc(db,'user',actorUid)),
    getDocFromServer(doc(db,'users',otherUid)), getDocFromServer(doc(db,'user',otherUid))
  ]);
  if (getFirebaseAuth().currentUser !== session || (!actor.exists() && !actorLegacy.exists())
      || (!other.exists() && !otherLegacy.exists()) ||
      [actor,actorLegacy].some(snap=>hasBlockedUid(snap.data()?.blockedUsers,otherUid))
      || [other,otherLegacy].some(snap=>hasBlockedUid(snap.data()?.blockedUsers,actorUid))
      || getBlockedUsers().has(otherUid)) throw new Error('Conversation indisponible ou bloquée.');
}

export async function syncBlockedUsers(currentUserId: string): Promise<Set<string>> {
  const ids = getBlockedUsers(currentUserId);
  if (!currentUserId || getFirebaseAuth().currentUser?.uid !== currentUserId) return new Set();
  try {
    const db = getFirestoreDb();
    const snapshots = await Promise.all([getDocFromServer(doc(db, "users", currentUserId)), getDocFromServer(doc(db, "user", currentUserId))]);
    if (getFirebaseAuth().currentUser?.uid !== currentUserId) return new Set();
    snapshots.forEach(snap => {
      const remote = snap.data()?.blockedUsers;
      if (Array.isArray(remote)) remote.filter((id): id is string=>typeof id === "string" && validModerationUid(id)).forEach(id=>ids.add(id));
    });
    // Inclure aussi un blocage ajouté localement pendant la lecture.
    getBlockedUsers(currentUserId).forEach(id => ids.add(id));
    saveBlockedUsers(currentUserId,ids);
  } catch {}
  return getFirebaseAuth().currentUser?.uid === currentUserId ? ids : new Set();
}
