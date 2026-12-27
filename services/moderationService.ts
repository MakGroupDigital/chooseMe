import { addDoc, arrayUnion, collection, doc, getDoc, serverTimestamp, setDoc } from 'firebase/firestore';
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
 * Enregistre un signalement dans Firestore (collection `reports`).
 * Si l'écriture échoue (règles, réseau), ouvre un e-mail pré-rempli vers le support
 * pour que le signalement ne soit jamais perdu.
 */
export async function submitReport(input: ReportInput): Promise<'saved' | 'email'> {
  if (!input.reporterId || getFirebaseAuth().currentUser?.uid !== input.reporterId || !REPORT_REASONS.includes(input.reason as typeof REPORT_REASONS[number])) throw new Error('Signalement non autorisé.');
  try {
    await addDoc(collection(getFirestoreDb(), 'reports'), {
      reporter_id: input.reporterId || null,
      target_user_id: input.targetUserId || null,
      content_id: input.contentId || null,
      content_path: input.contentPath || null,
      content_url: input.contentUrl || null,
      reason: input.reason,
      status: 'pending',
      created_at: serverTimestamp(),
    });
    return 'saved';
  } catch (error) {
    console.error('Erreur enregistrement signalement:', error);
    const body = [
      `Motif : ${input.reason}`,
      `Contenu : ${input.contentPath || input.contentId || '-'}`,
      `URL : ${input.contentUrl || '-'}`,
      `Utilisateur signalé : ${input.targetUserId || '-'}`,
      `Signalé par : ${input.reporterId || '-'}`,
    ].join('\n');
    window.location.href = `mailto:${SUPPORT_EMAIL}?subject=${encodeURIComponent('Signalement de contenu Choose-Me')}&body=${encodeURIComponent(body)}`;
    return 'email';
  }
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
  if (!currentUserId || currentUserId !== getFirebaseAuth().currentUser?.uid || !targetUserId || targetUserId === currentUserId) throw new Error("Blocage non autorisé.");
  const ids = getBlockedUsers(currentUserId);
  ids.add(targetUserId);
  saveBlockedUsers(currentUserId,ids);
  try {
    await setDoc(doc(getFirestoreDb(), "users", currentUserId), { blockedUsers: arrayUnion(targetUserId) }, { merge: true });
    return "synced";
  } catch { return "local-only"; }
}
export async function syncBlockedUsers(currentUserId: string): Promise<Set<string>> {
  const ids = getBlockedUsers(currentUserId);
  if (!currentUserId || getFirebaseAuth().currentUser?.uid !== currentUserId) return new Set();
  try {
    const snap = await getDoc(doc(getFirestoreDb(), "users", currentUserId));
    if (getFirebaseAuth().currentUser?.uid !== currentUserId) return new Set();
    const remote = snap.data()?.blockedUsers;
    if (Array.isArray(remote)) remote.filter((id): id is string=>typeof id === "string").forEach(id=>ids.add(id));
    // Inclure aussi un blocage ajouté localement pendant la lecture.
    getBlockedUsers(currentUserId).forEach(id => ids.add(id));
    saveBlockedUsers(currentUserId,ids);
  } catch {}
  return getFirebaseAuth().currentUser?.uid === currentUserId ? ids : new Set();
}
