import {
  where,
  addDoc,
  arrayUnion,
  writeBatch,
  collection,
  doc,
  deleteDoc,
  getDocs,
  getDoc,
  getFirestore,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  runTransaction,
  setDoc,
  Timestamp,
  updateDoc
} from 'firebase/firestore';
import { getFirebaseApp, getFirebaseAuth } from './firebase';
import { deleteObject, getDownloadURL, getStorage, ref, uploadBytes } from 'firebase/storage';
import { createAppNotification } from './notificationService';
import { assertMutualChatAllowed, getBlockedUsers, BLOCKED_EVENT } from './moderationService';

export interface ChatUserMini {
  id: string;
  displayName: string;
  avatarUrl: string;
  type: string;
}

export interface ChatConversationSummary {
  id: string;
  participants: string[];
  otherUserId: string;
  otherUser: ChatUserMini;
  lastMessage: string;
  lastMessageSenderId: string;
  updatedAt: Date | null;
}

export interface ChatMessage {
  id: string;
  type: 'text' | 'audio' | 'video' | 'photo';
  text: string;
  mediaUrl?: string;
  storagePath?: string;
  ephemeral?: boolean;
  ttlSeconds?: number;
  armedBy?: string;
  armedAt?: Date | null;
  expiresAt?: Date | null;
  senderId: string;
  readBy?: string[];
  createdAt: Date | null;
}

function safeDate(value: any): Date | null {
  if (!value) return null;
  if (typeof value?.toDate === 'function') return value.toDate();
  if (value instanceof Date) return value;
  return null;
}

function requireActor(actorId: string) {
  if (!actorId || getFirebaseAuth().currentUser?.uid !== actorId) throw new Error('Session invalide.');
}
async function requireMembership(conversationId: string, actorId: string): Promise<string[]> {
  requireActor(actorId);
  const snap = await getDoc(doc(getFirestore(getFirebaseApp()), 'conversations', conversationId));
  const participants = snap.data()?.participants;
  if (!snap.exists() || !Array.isArray(participants) || !participants.includes(actorId)) throw new Error('Conversation inaccessible.');
  requireActor(actorId);
  return participants;
}

function conversationIdFrom(userA: string, userB: string): string {
  return [userA, userB].sort().join('_');
}

export async function getUserMiniProfile(userId: string): Promise<ChatUserMini> {
  const db = getFirestore(getFirebaseApp());
  const usersRef = doc(db, 'users', userId);
  const userRef = doc(db, 'user', userId);
  const [usersSnap, userSnap] = await Promise.all([getDoc(usersRef), getDoc(userRef)]);
  const profileSnap = usersSnap.exists() ? usersSnap : userSnap;
  const data = profileSnap.exists() ? (profileSnap.data() as any) : {};

  return {
    id: userId,
    displayName:
      data?.displayName ||
      data?.display_name ||
      data?.userName ||
      data?.username ||
      data?.nom ||
      'Utilisateur',
    avatarUrl:
      data?.avatarUrl ||
      data?.photoUrl ||
      data?.photo_url ||
      data?.avatar_url ||
      '/assets/images/app_launcher_icon.png',
    type: String(data?.type || '')
  };
}

export async function getOrCreateConversation(userA: string, userB: string): Promise<string> {
  const db = getFirestore(getFirebaseApp());
  requireActor(userA);
  if (!userB || userA === userB || getBlockedUsers().has(userB)) throw new Error('Destinataire invalide ou bloqué.');
  await assertMutualChatAllowed(userA, userB);
  const conversationId = conversationIdFrom(userA, userB);
  const conversationRef = doc(db, 'conversations', conversationId);
  await runTransaction(db, async transaction => {
    requireActor(userA);
    const snap = await transaction.get(conversationRef);
    if (snap.exists()) {
      const participants = snap.data()?.participants;
      if (!Array.isArray(participants) || participants.length !== 2 || !participants.includes(userA) || !participants.includes(userB)) throw new Error('Conversation inaccessible.');
      return;
    }
    requireActor(userA);
    transaction.set(conversationRef, {
      participants: [userA, userB].sort(),
      lastMessage: '',
      lastMessageSenderId: '',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp()
    });
  });
  return conversationId;
}

export async function uploadChatMedia(
  conversationId: string,
  senderId: string,
  file: File | Blob,
  kind: 'audio' | 'video' | 'photo'
): Promise<string> {
  const participants = await requireMembership(conversationId, senderId);
  const other = participants.find(uid => uid !== senderId);
  if (!other || participants.length !== 2) throw new Error('Destinataire invalide.');
  await assertMutualChatAllowed(senderId, other);
  const storage = getStorage(getFirebaseApp());
  const blobType = (file as File).type;
  const normalizedMime = blobType?.toLowerCase().split(';')[0];
  // Keep the existing storage-rule filename extensions; the actual contentType
  // is preserved. Apple's MOV/MP4 and M4A/MP4 are ISO-BMFF family containers.
  const mimeMap:Record<string,string> = {
    'video/mp4':'mp4','video/quicktime':'mp4','video/webm':'webm','video/ogg':'ogg',
    'audio/mp4':'mp4','audio/x-m4a':'mp4','audio/webm':'webm','audio/ogg':'ogg','audio/mpeg':'mp3',
    'image/png':'png','image/jpeg':'jpg'
  };
  if (!normalizedMime || !mimeMap[normalizedMime] ||
      (kind==='audio' ? !normalizedMime.startsWith('audio/') : kind==='photo' ? !normalizedMime.startsWith('image/') : !normalizedMime.startsWith('video/'))) {
    throw new Error('Format média non pris en charge.');
  }
  const maxBytes = (kind === 'audio' ? 15 : kind === 'photo' ? 10 : 50) * 1024 * 1024;
  if (file.size < 1 || file.size > maxBytes) throw new Error('Taille média invalide.');
  const ext = mimeMap[normalizedMime];
  const filePath = `chat_media/${conversationId}/${Date.now()}_${senderId}.${ext}`;
  const storageRef = ref(storage, filePath);
  requireActor(senderId);
  await uploadBytes(storageRef, file, { contentType: blobType });
  requireActor(senderId);
  return `${await getDownloadURL(storageRef)}|||${filePath}`;
}

export async function sendMessage(
  conversationId: string,
  senderId: string,
  text: string,
  options?: { type?: 'text' | 'audio' | 'video' | 'photo'; mediaUrl?: string; expiresInSeconds?: number }
): Promise<void> {
  const db = getFirestore(getFirebaseApp());
  const normalized = text.trim();
  const type = options?.type || 'text';
  if (type === 'text' && !normalized) return;
  if (type !== 'text' && !options?.mediaUrl) return;
  const expiresAt =
    options?.expiresInSeconds && options.expiresInSeconds > 0
      ? new Date(Date.now() + options.expiresInSeconds * 1000)
      : null;
  const isEphemeral = Boolean(options?.expiresInSeconds && options.expiresInSeconds > 0);
  const [resolvedMediaUrl, resolvedStoragePath] = (options?.mediaUrl || '').split('|||');

  const participants = await requireMembership(conversationId, senderId);
  const other = participants.find(uid => uid !== senderId);
  if (!other || participants.length !== 2) throw new Error('Destinataire invalide.');
  await assertMutualChatAllowed(senderId, other);
  const messagesRef = collection(db, 'conversations', conversationId, 'messages');
  const batch = writeBatch(db);
  batch.set(doc(messagesRef), {
    type,
    text: normalized,
    mediaUrl: resolvedMediaUrl || '',
    storagePath: resolvedStoragePath || '',
    ephemeral: isEphemeral,
    ttlSeconds: options?.expiresInSeconds || 0,
    armedBy: '',
    armedAt: null,
    expiresAt: isEphemeral ? null : expiresAt,
    senderId,
    readBy: [senderId],
    createdAt: serverTimestamp()
  });

  const conversationRef = doc(db, 'conversations', conversationId);
  const recipientId = participants.find((p) => p !== senderId) || '';
  const lastMessageLabel =
    type === 'text'
      ? normalized
      : type === 'audio'
        ? '🎤 Message vocal'
        : type === 'photo'
          ? '📸 Photo'
          : '🎬 Vidéo';

  batch.update(conversationRef, {
    lastMessage: lastMessageLabel,
    lastMessageSenderId: senderId,
    updatedAt: serverTimestamp()
  });

  requireActor(senderId);
  await batch.commit();
  if (recipientId) {
    await createAppNotification({
      type: 'message',
      recipientId,
      actorId: senderId,
      title: 'Nouveau message',
      body: 'Vous avez reçu un message.',
      data: { conversationId }
    }).catch(error => console.warn('Notification non remise:', error));
  }
}

export function listenUserConversations(
  userId: string,
  callback: (items: ChatConversationSummary[]) => void
): () => void {
  const db = getFirestore(getFirebaseApp());
  // Uniquement les conversations de l'utilisateur (exigé par les règles Firestore).
  const conversationsRef = query(
    collection(db, 'conversations'),
    where('participants', 'array-contains', userId)
  );

  let closed = false;
  let revision = 0;
  let lastItems: ChatConversationSummary[] = [];
  const onBlock = () => { if (!closed && getFirebaseAuth().currentUser?.uid === userId) callback(lastItems.filter(item => !getBlockedUsers(userId).has(item.otherUserId))); };
  window.addEventListener(BLOCKED_EVENT, onBlock);
  const unsub = onSnapshot(
    conversationsRef,
    async (snap) => {
      const revisionAtStart = ++revision;
      const raw = snap.docs
        .map((d) => ({ id: d.id, ...(d.data() as any) }))
        .filter((item) => Array.isArray(item.participants) && item.participants.includes(userId));

      const items = await Promise.all(
        raw.map(async (item) => {
          const otherUserId = (item.participants as string[]).find((p) => p !== userId) || userId;
          const otherUser = await getUserMiniProfile(otherUserId).catch(() => ({id: otherUserId, displayName: 'Utilisateur', avatarUrl: '/assets/images/app_launcher_icon.png', type: ''}));
          return {
            id: item.id,
            participants: item.participants,
            otherUserId,
            otherUser,
            lastMessage: item.lastMessage || '',
            lastMessageSenderId: item.lastMessageSenderId || '',
            updatedAt: safeDate(item.updatedAt)
          } as ChatConversationSummary;
        })
      );

      items.sort((a, b) => (b.updatedAt?.getTime() || 0) - (a.updatedAt?.getTime() || 0));
      if (!closed && revisionAtStart === revision && getFirebaseAuth().currentUser?.uid === userId) {
        lastItems = items;
        callback(items.filter(item => !getBlockedUsers(userId).has(item.otherUserId)));
      }
    },
    () => { ++revision; if (!closed) callback([]); }
  );

  return () => { closed = true; unsub(); window.removeEventListener(BLOCKED_EVENT, onBlock); };
}

export function listenConversationMessages(
  conversationId: string,
  callback: (items: ChatMessage[]) => void
): () => void {
  const db = getFirestore(getFirebaseApp());
  const messagesRef = query(
    collection(db, 'conversations', conversationId, 'messages'),
    orderBy('createdAt', 'asc')
  );

  const unsub = onSnapshot(
    messagesRef,
    (snap) => {
      const items = snap.docs.map((d) => {
        const data = d.data() as any;
        return {
          id: d.id,
          type: data.type || 'text',
          text: data.text || '',
          mediaUrl: data.mediaUrl || '',
          storagePath: data.storagePath || '',
          ephemeral: Boolean(data.ephemeral),
          ttlSeconds: Number(data.ttlSeconds || 0),
          armedBy: data.armedBy || '',
          armedAt: safeDate(data.armedAt),
          expiresAt: safeDate(data.expiresAt),
          senderId: data.senderId || '',
          readBy: Array.isArray(data.readBy) ? data.readBy : [],
          createdAt: safeDate(data.createdAt)
        } as ChatMessage;
      });
      callback(items);
    },
    () => callback([])
  );

  return () => unsub();
}

export async function armEphemeralMessage(
  conversationId: string,
  messageId: string,
  openerId: string
): Promise<void> {
  const db = getFirestore(getFirebaseApp());
  await requireMembership(conversationId, openerId);
  const messageRef = doc(db, 'conversations', conversationId, 'messages', messageId);
  const snap = await getDoc(messageRef);
  if (!snap.exists()) return;
  const data = snap.data() as any;
  if (!data.ephemeral || !data.ttlSeconds || data.ttlSeconds <= 0) return;
  if (data.expiresAt) return;
  if (data.senderId === openerId) return;

  const expireAt = Timestamp.fromMillis(Date.now() + Number(data.ttlSeconds) * 1000);
  await updateDoc(messageRef, {
    armedBy: openerId,
    armedAt: serverTimestamp(),
    expiresAt: expireAt
  });
}

async function cleanupDeletedMedia(conversationId: string, storagePath: string) {
  if (!storagePath.startsWith(`chat_media/${conversationId}/`) || storagePath.includes('..')) return;
  try {
    await deleteObject(ref(getStorage(getFirebaseApp()), storagePath));
  } catch { /* document is already gone; storage policy can refuse cleanup */ }
}

export async function deleteMessageAndMedia(conversationId: string, message: ChatMessage): Promise<void> {
  const actorId = getFirebaseAuth().currentUser?.uid || '';
  await requireMembership(conversationId, actorId);
  const db = getFirestore(getFirebaseApp());
  const messageRef = doc(db, 'conversations', conversationId, 'messages', message.id);
  const path = await runTransaction(db, async transaction => {
    requireActor(actorId);
    const snap = await transaction.get(messageRef);
    if (!snap.exists()) return '';
    const data = snap.data();
    const expires = safeDate(data.expiresAt);
    if (!data.ephemeral || !expires || expires.getTime() > Date.now()) return '';
    transaction.delete(messageRef);
    return typeof data.storagePath === 'string' ? data.storagePath : '';
  });
  if (path) await cleanupDeletedMedia(conversationId, path);
}

export async function markConversationMessagesRead(
  conversationId: string,
  readerId: string,
  messages: ChatMessage[]
): Promise<void> {
  await requireMembership(conversationId, readerId);
  const unread = messages.filter((m) => m.senderId !== readerId && !(m.readBy || []).includes(readerId));
  if (unread.length === 0) return;

  const db = getFirestore(getFirebaseApp());
  for (let offset = 0; offset < unread.length; offset += 400) {
    requireActor(readerId);
    const batch = writeBatch(db);
    unread.slice(offset, offset + 400).forEach((m) => {
      const refDoc = doc(db, 'conversations', conversationId, 'messages', m.id);
      batch.update(refDoc, { readBy: arrayUnion(readerId) });
    });
    await batch.commit();
  }
}

export async function deleteSentMessageIfUnread(
  conversationId: string,
  messageId: string,
  senderId: string
): Promise<boolean> {
  await requireMembership(conversationId, senderId);
  const db = getFirestore(getFirebaseApp());
  const messageRef = doc(db, 'conversations', conversationId, 'messages', messageId);
  const deleted = await runTransaction(db, async transaction => {
    requireActor(senderId);
    const snap = await transaction.get(messageRef);
    if (!snap.exists()) return null;
    const data = snap.data();
    if (data.senderId !== senderId) return null;
    const readBy = Array.isArray(data.readBy) ? data.readBy : [];
    if (readBy.some((uid: string) => uid && uid !== senderId) || Boolean(data.armedBy) || Boolean(data.expiresAt)) return null;
    transaction.delete(messageRef);
    return { path: typeof data.storagePath === 'string' ? data.storagePath : '' };
  });
  if (!deleted) return false;
  if (deleted.path) await cleanupDeletedMedia(conversationId, deleted.path);

  const messagesSnap = await getDocs(collection(db, 'conversations', conversationId, 'messages'));
  if (messagesSnap.empty) {
    await updateDoc(doc(db, 'conversations', conversationId), {
      lastMessage: '',
      lastMessageSenderId: '',
      updatedAt: serverTimestamp()
    });
    return true;
  }

  const latest = messagesSnap.docs
    .map((d) => ({ id: d.id, ...(d.data() as any) }))
    .sort((a, b) => {
      const ta = safeDate(a.createdAt)?.getTime() || 0;
      const tb = safeDate(b.createdAt)?.getTime() || 0;
      return tb - ta;
    })[0];

  const lastMessageLabel =
    latest.type === 'text'
      ? latest.text || ''
      : latest.type === 'audio'
        ? '🎤 Message vocal'
        : latest.type === 'photo'
          ? '📸 Photo'
          : '🎬 Vidéo';

  await updateDoc(doc(db, 'conversations', conversationId), {
    lastMessage: lastMessageLabel,
    lastMessageSenderId: latest.senderId || '',
    updatedAt: serverTimestamp()
  });

  return true;
}
