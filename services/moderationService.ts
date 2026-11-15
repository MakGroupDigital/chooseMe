import { addDoc, arrayUnion, collection, doc, getDoc, serverTimestamp, setDoc } from 'firebase/firestore';
import { getFirestoreDb } from './firebase';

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

export function getBlockedUsers(): Set<string> {
  try {
    const raw = localStorage.getItem(BLOCKED_KEY);
    return new Set(raw ? (JSON.parse(raw) as string[]) : []);
  } catch {
    return new Set();
  }
}

function saveBlockedUsers(ids: Set<string>) {
  try {
    localStorage.setItem(BLOCKED_KEY, JSON.stringify([...ids]));
  } catch {
    // stockage indisponible : le blocage reste actif pour la session via l'événement
  }
  window.dispatchEvent(new CustomEvent(BLOCKED_EVENT, { detail: [...ids] }));
}

/** Bloque un utilisateur : ses publications sont masquées du fil. */
export async function blockUser(currentUserId: string, targetUserId: string): Promise<void> {
  if (!targetUserId || targetUserId === currentUserId) return;
  const ids = getBlockedUsers();
  ids.add(targetUserId);
  saveBlockedUsers(ids);

  if (!currentUserId) return;
  try {
    await setDoc(doc(getFirestoreDb(), 'users', currentUserId), { blockedUsers: arrayUnion(targetUserId) }, { merge: true });
  } catch (error) {
    console.error('Erreur sauvegarde blocage:', error);
  }
}

/** Fusionne la liste de blocage stockée dans le profil avec la liste locale. */
export async function syncBlockedUsers(currentUserId: string): Promise<Set<string>> {
  const ids = getBlockedUsers();
  if (!currentUserId) return ids;
  try {
    const snap = await getDoc(doc(getFirestoreDb(), 'users', currentUserId));
    const remote = (snap.data()?.blockedUsers as string[] | undefined) || [];
    remote.forEach((id) => ids.add(id));
    saveBlockedUsers(ids);
  } catch (error) {
    console.error('Erreur lecture blocages:', error);
  }
  return ids;
}
