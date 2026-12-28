import { isModerationHidden } from './moderationContract';
import { getBlockedUsers } from './moderationService';
import { submitModerationReview } from './moderationQueueService';
import { isIOSCompliance } from './complianceService';
import {
  addDoc,
  collection,
  doc,
  getDoc,
  getDocs,
  orderBy,
  query,
  serverTimestamp,
  updateDoc,
  increment,
  writeBatch,
  runTransaction
} from 'firebase/firestore';
import { getFirestoreDb, getFirebaseAuth } from './firebase';
import type { PostComment, PostCommentReply } from '../types';
import { normalizeEngagementCount } from '../utils/engagement';
import { createAppNotification } from './notificationService';

// Sous-collection de commentaires par publication :
// /users/{userId}/publication/{pubId}/comments/{commentId}
// ou toute autre racine, puisque nous utilisons le chemin complet stocké dans FeedPost.

const getPublicationOwnerId = (data: any, docPath: string): string => {
  const parts = docPath.split("/");
  if (parts.length === 4 && ["users","user"].includes(parts[0])) return parts[1];
  const explicitOwner = data?.reporterId || data?.authorId || data?.userId || data?.ownerId || data?.athleteId || "";
  if (typeof explicitOwner === "string" && explicitOwner.trim()) return explicitOwner.trim();
  return '';
};

const getPublicationLabel = (data: any): string => {
  const kind = String(data?.kind || data?.type || '').toLowerCase();
  if (kind === 'article') return 'article';
  if (kind === 'reportage') return 'reportage';
  return 'publication';
};

export async function fetchComments(docPath: string): Promise<PostComment[]> {
  const db = getFirestoreDb();
  const publicationRef = doc(db, docPath);
  const commentsCol = collection(publicationRef, 'comments');

  const q = query(commentsCol, orderBy('createdAt', 'asc'));
  const snap = await getDocs(q);
  const uid = getFirebaseAuth().currentUser?.uid;

  const blocked = getBlockedUsers(uid);
  const visible = (data: Record<string, unknown>) => !isModerationHidden(data) && (typeof data.userId !== 'string' || !blocked.has(data.userId));
  return Promise.all(snap.docs.filter(d => visible(d.data())).map(async (d) => {
    const data = d.data() as any;
    const createdAt =
      data.createdAt && data.createdAt.toDate
        ? data.createdAt.toDate().toLocaleString()
        : '';

    let replies: PostCommentReply[] = [];
    try {
      const repliesSnap = await getDocs(query(collection(d.ref, 'replies'), orderBy('createdAt', 'asc')));
      replies = repliesSnap.docs.filter(d => visible(d.data())).map((replyDoc) => {
        const replyData = replyDoc.data() as any;
        const replyCreatedAt =
          replyData.createdAt && replyData.createdAt.toDate
            ? replyData.createdAt.toDate().toLocaleString()
            : '';

        return {
          id: replyDoc.id,
          userId: replyData.userId || '',
          userName: replyData.userName || 'Utilisateur',
          userAvatar: replyData.userAvatar || undefined,
          text: replyData.text || '',
          createdAt: replyCreatedAt,
        };
      });
    } catch (error) {
      console.warn('Impossible de charger les réponses du commentaire:', d.id, error);
    }

    let likedByMe = false;
    if (uid) { try { likedByMe = (await getDoc(doc(collection(d.ref, 'likedBy'),uid))).exists() && getFirebaseAuth().currentUser?.uid === uid; } catch {} }
    return {
      id: d.id,
      userId: data.userId || '',
      userName: data.userName || 'Utilisateur',
      userAvatar: data.userAvatar || undefined,
      text: data.text || '',
      createdAt,
      likes: normalizeEngagementCount(data.likes),
      likedByMe,
      replies,
      replyCount: normalizeEngagementCount(data.replyCount ?? replies.length)
    };
  }));
}

export async function addComment(options: {
  docPath: string;
  userId: string;
  userName: string;
  userAvatar?: string;
  text: string;
}): Promise<string> {
  if(isIOSCompliance())return submitModerationReview(options.userId,{category:'comment',caption:options.text,target:options.docPath});
  const db = getFirestoreDb();
  const publicationRef = doc(db, options.docPath);
  const commentsCol = collection(publicationRef, 'comments');

  if (getFirebaseAuth().currentUser?.uid !== options.userId || !options.text.trim() || options.text.trim().length > 2000) throw new Error("Commentaire non autorisé.");
  const commentRef = doc(commentsCol);
  const batch = writeBatch(db);
  batch.set(commentRef, {
    userId: options.userId, userName: options.userName, userAvatar: options.userAvatar ?? null,
    text: options.text.trim(), createdAt: serverTimestamp(), likes: 0, replyCount: 0
  });
  batch.update(publicationRef, { comments: increment(1), num_comments: increment(1) });
  await batch.commit();

  try {
    const publicationSnap = await getDoc(publicationRef);
    const publicationData = publicationSnap.exists() ? publicationSnap.data() : {};
    const ownerId = getPublicationOwnerId(publicationData, options.docPath);
    const label = getPublicationLabel(publicationData);

    await createAppNotification({
      type: 'comment',
      recipientId: ownerId,
      actorId: options.userId,
      title: 'Nouveau commentaire',
      body: `${options.userName} a commenté votre ${label}.`,
      data: {
        docPath: options.docPath,
        commentId: commentRef.id
      }
    });
  } catch (e) {
    console.warn('Impossible de créer la notification de commentaire:', e);
  }

  return commentRef.id;
}

export async function addCommentReply(options: {
  docPath: string;
  commentId: string;
  userId: string;
  userName: string;
  userAvatar?: string;
  text: string;
}): Promise<string> {
  if(isIOSCompliance())return submitModerationReview(options.userId,{category:'reply',caption:options.text,target:options.docPath,parent:options.commentId});
  const db = getFirestoreDb();
  const publicationRef = doc(db, options.docPath);
  const commentRef = doc(db, `${options.docPath}/comments/${options.commentId}`);
  const repliesCol = collection(commentRef, 'replies');

  if (getFirebaseAuth().currentUser?.uid !== options.userId || !options.text.trim() || options.text.trim().length > 2000) throw new Error("Réponse non autorisée.");
  const replyRef = doc(repliesCol);
  const batch = writeBatch(db);
  batch.set(replyRef, {
    userId: options.userId, userName: options.userName, userAvatar: options.userAvatar ?? null,
    text: options.text.trim(), createdAt: serverTimestamp()
  });
  batch.update(commentRef, { replyCount: increment(1) });
  batch.update(publicationRef, { comments: increment(1), num_comments: increment(1) });
  await batch.commit();

  try {
    const commentSnap = await getDoc(commentRef);
    const parentComment = commentSnap.exists() ? commentSnap.data() as any : {};
    const recipientId = typeof parentComment?.userId === 'string' ? parentComment.userId : '';

    await createAppNotification({
      type: 'reply',
      recipientId,
      actorId: options.userId,
      title: 'Nouvelle réponse',
      body: `${options.userName} a répondu à votre commentaire.`,
      data: {
        docPath: options.docPath,
        commentId: options.commentId,
        replyId: replyRef.id
      }
    });
  } catch (e) {
    console.warn('Impossible de créer la notification de réponse:', e);
  }

  return replyRef.id;
}

export async function likeComment(options: { docPath: string; commentId: string }): Promise<boolean> {
  const uid = getFirebaseAuth().currentUser?.uid;
  if (!uid) throw new Error("Connexion requise.");
  const db = getFirestoreDb();
  const commentRef = doc(db, `${options.docPath}/comments/${options.commentId}`);
  const receiptRef = doc(collection(commentRef, "likedBy"), uid);
  return runTransaction(db, async transaction => {
    const [comment, receipt] = await Promise.all([transaction.get(commentRef), transaction.get(receiptRef)]);
    if (!comment.exists() || uid !== getFirebaseAuth().currentUser?.uid) throw new Error("Commentaire indisponible.");
    if (receipt.exists()) return false;
    transaction.set(receiptRef, { userId: uid, createdAt: serverTimestamp() });
    transaction.update(commentRef, { likes: normalizeEngagementCount(comment.data().likes) + 1 });
    return true;
  });
}
