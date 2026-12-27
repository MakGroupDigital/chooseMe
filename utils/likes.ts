import { DocumentReference, type Firestore } from 'firebase/firestore';
import { normalizeEngagementCount } from './engagement';

/** Seul un UID exact ou une vraie référence Firestore de profil représente un like. */
export function likeIdentity(value: unknown, db: Firestore): string | null {
  if (typeof value === 'string') return value || null;
  if (!(value instanceof DocumentReference) || value.firestore !== db) return null;
  const parts=value.path.split('/');
  return parts.length===2 && ['user','users'].includes(parts[0]) && parts[1] ? parts[1] : null;
}
export function ownLikeRepresentations(likes: unknown, uid: string, db: Firestore): unknown[] {
  if (!uid || !Array.isArray(likes)) return [];
  return likes.filter(value=>likeIdentity(value,db)===uid);
}
export function hasOwnLike(likes: unknown, uid: string, db: Firestore): boolean {
  return ownLikeRepresentations(likes,uid,db).length>0;
}
export function normalizeLikeCount(likes: unknown, db: Firestore): number {
  if (!Array.isArray(likes)) return normalizeEngagementCount(likes);
  const users=new Set<string>();
  for (const value of likes) {
    const uid=likeIdentity(value,db);
    // Null et références hors profil ne représentent aucune identité de like;
    // les valeurs source restent intégralement préservées lors des écritures.
    if (uid!==null) users.add(uid);
  }
  return users.size;
}
