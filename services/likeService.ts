import { hasOwnLike, ownLikeRepresentations } from '../utils/likes';
import { getFirestoreDb, getFirebaseAuth } from './firebase';
import { doc, updateDoc, arrayUnion, arrayRemove, getDoc, increment, runTransaction } from 'firebase/firestore';
import { createAppNotification, getUserIdentity } from './notificationService';

const validPostPath = (p: string) => /^(users|user)\/[^/]+\/(publication|performances)\/[^/]+$/.test(p) || /^reportage\/[^/]+$/.test(p);
function assertOwnLike(userId: string, path: string): void {
  if (!userId || getFirebaseAuth().currentUser?.uid !== userId || !validPostPath(path)) throw new Error("Like non autorisé.");
}
async function changeLike(postDocPath: string, userId: string, add: boolean): Promise<{changed:boolean;ownerId:string}> {
  assertOwnLike(userId,postDocPath);
  const db=getFirestoreDb();
  return runTransaction(db,async tx=>{
    const postRef=doc(db,postDocPath);
    const snap=await tx.get(postRef);
    assertOwnLike(userId,postDocPath);
    if (!snap.exists()) throw new Error("Publication introuvable.");
    const data=snap.data();
    const likes=data.likes;
    const ownerId=postDocPath.startsWith("reportage/") ? (typeof data.reporterId==="string"?data.reporterId:"") : postDocPath.split("/")[1];
    if (!Array.isArray(likes)) {
      // Les anciens compteurs numériques positifs exigent une migration conservant
      // la valeur historique. ArrayUnion sur un nombre détruirait cette valeur.
      if (likes !== undefined && likes !== 0) throw new Error("Compteur historique en attente de migration; aucun like modifié.");
      if (!add) return {changed:false,ownerId};
    }
    const own=ownLikeRepresentations(likes,userId,db);
    if (Boolean(own.length)===add) return {changed:false,ownerId};
    tx.update(postRef,{likes:add?arrayUnion(userId):arrayRemove(...own)});
    return {changed:true,ownerId};
  });
}
export async function likePost(postDocPath: string, userId: string): Promise<void> {
  const {changed,ownerId}=await changeLike(postDocPath,userId,true);
  if (!changed||!ownerId||ownerId===userId||getFirebaseAuth().currentUser?.uid!==userId) return;
  try {
    const actor=await getUserIdentity(userId);
    await createAppNotification({type:"like",recipientId:ownerId,actorId:userId,title:"Nouveau like",
      body:`${actor.name} a aimé votre contenu.`,data:{postDocPath}});
  } catch(error) {console.warn("Notification like non disponible",error);}
}
export async function unlikePost(postDocPath: string, userId: string): Promise<void> {
  await changeLike(postDocPath,userId,false);
}
/**
 * Toggle like/unlike
 */
export async function toggleLikePost(postDocPath: string, userId: string, isLiked: boolean): Promise<void> {
  if (isLiked) {
    await unlikePost(postDocPath, userId);
  } else {
    await likePost(postDocPath, userId);
  }
}

/**
 * Vérifie si l'utilisateur a liké un post
 */
export async function hasUserLikedPost(postDocPath: string, userId: string): Promise<boolean> {
  if (getFirebaseAuth().currentUser?.uid !== userId || !validPostPath(postDocPath)) return false;
  try {
    const db = getFirestoreDb();
    const postRef = doc(db, postDocPath);
    const postSnap = await getDoc(postRef);
    
    if (!postSnap.exists()) return false;
    
    const data = postSnap.data();
    const likes = data.likes || [];
    
    return hasOwnLike(likes,userId,db);
  } catch (error) {
    console.error('❌ Erreur vérification like:', error);
    return false;
  }
}

/**
 * Récupère les likes d'un utilisateur au chargement
 */
export async function getUserLikedPosts(userId: string, postDocPaths: string[]): Promise<Set<string>> {
  const likedPosts = new Set<string>();
  if (getFirebaseAuth().currentUser?.uid !== userId) return likedPosts;
  
  try {
    const db = getFirestoreDb();
    
    // Vérifier chaque post
    await Promise.all(
      postDocPaths.filter(validPostPath).map(async (docPath) => {
        try {
          const postRef = doc(db, docPath);
          const postSnap = await getDoc(postRef);
          
          if (postSnap.exists()) {
            const data = postSnap.data();
            const likes = data.likes || [];
            
            if (hasOwnLike(likes,userId,db)) {
              likedPosts.add(docPath);
            }
          }
        } catch (err) {
          console.error('Erreur vérification like pour', docPath, err);
        }
      })
    );
  } catch (error) {
    console.error('❌ Erreur récupération likes utilisateur:', error);
  }
  
  return likedPosts;
}
