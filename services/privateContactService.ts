import { doc, serverTimestamp, setDoc } from 'firebase/firestore';
import { getFirestoreDb } from './firebase';

/**
 * Coordonnées privées (e-mail, téléphone) : stockées dans users/{uid}/private/contact,
 * lisibles uniquement par l'utilisateur et les administrateurs (règles Firestore).
 * Le profil public users/{uid} ne doit plus contenir ces champs.
 */
export const PRIVATE_CONTACT_FIELDS = ['email', 'mail', 'phoneNumber', 'phone_number', 'phone', 'telephone'] as const;

export const privateContactRef = (uid: string) => doc(getFirestoreDb(), 'users', uid, 'private', 'contact');

/** Retire les coordonnées privées d'un objet destiné au profil public. */
export function withoutPrivateContact<T extends Record<string, any>>(data: T): T {
  const copy: Record<string, any> = { ...data };
  PRIVATE_CONTACT_FIELDS.forEach((key) => delete copy[key]);
  return copy as T;
}

/** Enregistre (fusionne) les coordonnées privées de l'utilisateur. Les valeurs vides sont ignorées. */
export async function savePrivateContact(uid: string, contact: { email?: string; phoneNumber?: string }): Promise<void> {
  const payload: Record<string, any> = {};
  if (contact.email?.trim()) payload.email = contact.email.trim();
  if (contact.phoneNumber?.trim()) payload.phoneNumber = contact.phoneNumber.trim();
  if (Object.keys(payload).length === 0) return;
  try {
    await setDoc(privateContactRef(uid), { ...payload, updatedAt: serverTimestamp() }, { merge: true });
  } catch (error) {
    console.warn('Coordonnées privées non enregistrées:', error);
  }
}
