import {
  doc,
  setDoc,
  deleteDoc,
  getDoc,
  collection,
  getDocs,
  query,
  where,
  arrayUnion,
  arrayRemove,
  runTransaction
} from 'firebase/firestore';
import { getFirestoreDb, getFirebaseAuth } from './firebase';
import { createAppNotification, getUserIdentity } from './notificationService';

export interface FollowData {
  followerId: string;
  followingId: string;
  followedAt: Date;
}

const asIds = (value: unknown): string[] => Array.isArray(value) ? value.filter((v): v is string => typeof v === "string") : [];
async function changeFollow(followerId: string, athleteId: string, following: boolean): Promise<boolean> {
  if (!followerId || !athleteId || followerId === athleteId || getFirebaseAuth().currentUser?.uid !== followerId) throw new Error("Action non autorisée.");
  const db = getFirestoreDb();
  return runTransaction(db, async transaction => {
    const followerNew = doc(db, "users", followerId);
    const followerOld = doc(db, "user", followerId);
    const athleteNew = doc(db, "users", athleteId);
    const athleteOld = doc(db, "user", athleteId);
    const [fn,fo,an,ao] = await Promise.all([followerNew,followerOld,athleteNew,athleteOld].map(ref=>transaction.get(ref)));
    const actor = fn.exists() ? fn : fo;
    const target = an.exists() ? an : ao;
    if (!actor.exists() || !target.exists() || getFirebaseAuth().currentUser?.uid !== followerId) throw new Error("Profil introuvable ou session modifiée.");
    const wasFollowing = asIds(actor.data()?.following).includes(athleteId);
    const shouldUpdateTarget = asIds(target.data()?.followers).includes(followerId) !== following;
    if (wasFollowing !== following) transaction.update(actor.ref, { following: following ? arrayUnion(athleteId) : arrayRemove(athleteId) });
    if (shouldUpdateTarget) transaction.update(target.ref, { followers: following ? arrayUnion(followerId) : arrayRemove(followerId) });
    return wasFollowing !== following;
  });
}
export async function followAthlete(followerId: string, athleteId: string): Promise<void> {
  const changed = await changeFollow(followerId, athleteId, true);
  if (!changed || getFirebaseAuth().currentUser?.uid !== followerId) return;
  try {
    const follower = await getUserIdentity(followerId);
    await createAppNotification({ type: "follow", recipientId: athleteId, actorId: followerId,
      title: "Nouvel abonné", body: `${follower.name} suit votre profil.`, data: { followerId } });
  } catch (e) { console.warn("Notification abonnement non disponible", e); }
}
export async function unfollowAthlete(followerId: string, athleteId: string): Promise<void> {
  await changeFollow(followerId, athleteId, false);
}
async function fetchProfile(uid: string) {
  const db = getFirestoreDb();
  const current = await getDoc(doc(db,"users",uid));
  return current.exists() ? current : getDoc(doc(db,"user",uid));
}
/**
 * Check if user is following an athlete
 */
export async function isFollowing(followerId: string, athleteId: string): Promise<boolean> {
  const db = getFirestoreDb();

  try {
    const userSnap = await fetchProfile(followerId);

    if (!userSnap.exists()) return false;

    const following = asIds(userSnap.data()?.following);
    return following.includes(athleteId);
  } catch (e) {
    console.error('Erreur lors de la vérification du suivi:', e);
    return false;
  }
}

/**
 * Get list of followers for an athlete
 */
export async function getFollowers(athleteId: string): Promise<string[]> {
  const db = getFirestoreDb();

  try {
    const userSnap = await fetchProfile(athleteId);

    if (!userSnap.exists()) return [];

    return asIds(userSnap.data()?.followers);
  } catch (e) {
    console.error('Erreur lors de la récupération des followers:', e);
    return [];
  }
}

/**
 * Get list of athletes that a user is following
 */
export async function getFollowing(userId: string): Promise<string[]> {
  const db = getFirestoreDb();

  try {
    const userSnap = await fetchProfile(userId);

    if (!userSnap.exists()) return [];

    return asIds(userSnap.data()?.following);
  } catch (e) {
    console.error('Erreur lors de la récupération des suivis:', e);
    return [];
  }
}

/**
 * Get follower count for an athlete
 */
export async function getFollowerCount(athleteId: string): Promise<number> {
  const followers = await getFollowers(athleteId);
  return followers.length;
}
