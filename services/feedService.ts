import { isModerationHidden } from './moderationContract';
import { hasOwnLike, normalizeLikeCount } from '../utils/likes';
import { collectionGroup, getDocs, getDoc, doc } from 'firebase/firestore';
import { getFirestoreDb, getFirebaseAuth } from './firebase';
import type { FeedPost } from '../types';
import { sortVideosByAlgorithm } from './feedAlgorithm';
import { normalizeEngagementCount } from '../utils/engagement';

// Cache pour les infos utilisateur
type UserInfo = { displayName: string; avatarUrl: string };
const userCache = new Map<string, { info: UserInfo; at: number }>();
const USER_CACHE_TTL = 5 * 60_000;
const PLACEHOLDER_AVATAR = "/assets/images/app_launcher_icon.png";

export function normalizeFeedDate(...values: unknown[]): string {
  for (const value of values) {
    try {
      const v = value as any;
      const raw = typeof v?.toDate === "function" ? v.toDate()
        : typeof v?.seconds === "number" ? new Date(v.seconds * 1000)
        : typeof v === "number" && Number.isFinite(v) ? new Date(Math.abs(v) < 1e12 ? v * 1000 : v)
        : typeof v === "string" && v.trim() ? new Date(v) : null;
      if (raw && Number.isFinite(raw.getTime())) return raw.toISOString();
    } catch { /* essayer le champ suivant */ }
  }
  // Une date absente ne doit pas donner artificiellement un bonus de nouveauté.
  return new Date(0).toISOString();
}

const canonicalUser = (path: string, source: string): string | null => {
  const parts = path.split("/");
  return parts.length === 4 && ["users", "user"].includes(parts[0]) && parts[2] === source ? parts[1] : null;
};

const VIDEO_URL_FIELDS = [
  'cloudinaryUrl',
  'cloudinaryVideoUrl',
  'secure_url',
  'secureUrl',
  'videoUrl',
  'video_url',
  'video',
  'postVido',
  'post_vido',
  'postVideo',
  'post_video',
  'mediaUrl',
  'media_url',
  'fileUrl',
  'file_url',
  'url'
];

const THUMBNAIL_FIELDS = [
  'thumbnailUrl',
  'thumbnail_url',
  'thumbnail',
  'posterUrl',
  'poster_url',
  'poster',
  'post_photo'
];

const isPlayableVideoUrl = (value: unknown): value is string => {
  if (typeof value !== 'string') return false;

  const url = value.trim();
  if (!/^https?:\/\//i.test(url)) return false;

  const lowerUrl = url.toLowerCase();
  return (
    lowerUrl.includes('res.cloudinary.com') ||
    lowerUrl.includes('/video/upload/') ||
    lowerUrl.includes('firebasestorage.googleapis.com') ||
    /\.(mp4|webm|mov|m4v|ogg)(\?|#|$)/i.test(lowerUrl)
  );
};

// Ne parcourir que les objets « simples » : les DocumentReference / Timestamp Firestore
// contiennent des références circulaires (boucle infinie => tout le fil plantait).
const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && (Array.isArray(value) || Object.getPrototypeOf(value) === Object.prototype);

const findUrlInValue = (value: unknown, preferCloudinary: boolean, depth = 0): string | null => {
  if (isPlayableVideoUrl(value)) {
    const url = value.trim();
    if (!preferCloudinary || url.includes('res.cloudinary.com')) return url;
  }

  if (!isPlainObject(value) || depth > 4) return null;

  const values = Array.isArray(value) ? value : Object.entries(value)
    .filter(([field]) => !/^(legacyFirebaseStorageUrls|userAvatar|avatarUrl|photoUrl|post_photo|thumbnail|thumbnailUrl|poster|posterUrl)$/i.test(field))
    .map(([, item]) => item);
  const fallbackUrls: string[] = [];

  for (const item of values) {
    if (isPlayableVideoUrl(item)) {
      const url = item.trim();
      if (url.includes('res.cloudinary.com')) return url;
      fallbackUrls.push(url);
      continue;
    }

    if (item && typeof item === 'object') {
      const nested = findUrlInValue(item, preferCloudinary, depth + 1);
      if (nested) return nested;
    }
  }

  return preferCloudinary ? fallbackUrls[0] || null : null;
};

export const getVideoUrl = (data: Record<string, any>): string => {
  const directCandidates = VIDEO_URL_FIELDS
    .map((field) => data[field])
    .filter((value) => typeof value === 'string' && value.trim()) as string[];

  const cloudinaryCandidate = directCandidates.find((url) => url.includes('res.cloudinary.com'));
  if (cloudinaryCandidate && isPlayableVideoUrl(cloudinaryCandidate)) {
    return cloudinaryCandidate.trim();
  }

  for (const value of directCandidates) {
    if (isPlayableVideoUrl(value)) return value.trim();
  }

  // Limiter la récupération historique aux champs média, jamais aux sauvegardes
  // Firebase ou aux avatars qui pourraient être confondus avec une vidéo.
  for (const field of [...VIDEO_URL_FIELDS, "media", "videoData", "attachment"]) {
    const found = findUrlInValue(data[field], true);
    if (found) return found;
  }
  return "";
};

// Anciennes publications photo stockées comme « vidéo » (marquées par la migration Cloudinary).
export const isPhotoPost = (data: Record<string, any>, url: string): boolean =>
  data?.mediaType === 'image' || url.includes('/image/upload/');

// Un document mal formé ne doit jamais vider tout le fil.
const safeGetVideoUrl = (data: Record<string, any>, path: string): string => {
  try {
    return getVideoUrl(data);
  } catch (error) {
    console.warn('Publication ignorée (format invalide):', path, error);
    return '';
  }
};

export const getThumbnailUrl = (data: Record<string, any>, fallback = ''): string => {
  for (const field of THUMBNAIL_FIELDS) {
    const value = data[field];
    if (typeof value === 'string' && value.trim()) return value.trim();
  }

  return fallback;
};

const COMMENT_COUNT_FIELDS = [
  'num_comments',
  'comments',
  'commentCount',
  'comment_count',
  'commentsCount',
  'numComments'
];

const getCommentCount = (data: Record<string, any>): number =>
  Math.max(...COMMENT_COUNT_FIELDS.map((field) => normalizeEngagementCount(data[field])));

/**
 * Récupère les infos utilisateur avec cache
 */
async function getUserInfo(userId: string, db: any): Promise<UserInfo> {
  const cached = userCache.get(userId);
  if (cached && Date.now() - cached.at < USER_CACHE_TTL) return cached.info;
  try {
    const userDoc = await getDoc(doc(db, 'users', userId));
    if (userDoc.exists()) {
      const userData = userDoc.data();
      const info = {
        displayName:
          userData.displayName ||
          userData.display_name ||
          userData.userName ||
          userData.username ||
          userData.nom ||
          userData.nomPoster ||
          userData.name ||
          '',
        avatarUrl:
          userData.avatarUrl ||
          userData.photoUrl ||
          userData.photo_url ||
          userData.avatar_url ||
          userData.post_photo ||
          userData.photo ||
          ''
      };
      userCache.set(userId, { info, at: Date.now() });
      return info;
    }
  } catch (e) {
    console.warn('Erreur récupération utilisateur:', userId);
  }

  const defaultInfo = {
    displayName: '',
    avatarUrl: ''
  };
  // Ne pas mémoriser un échec réseau comme un profil vide.
  return defaultInfo;
}

// Récupère les vidéos depuis deux sources :
// 1. users/{userId}/performances (nouvelle structure)
// 2. users/{userId}/publication (ancienne structure Flutter)
export async function fetchVideoFeed(options?: {
  userId?: string;
  followingUsers?: Set<string>;
  recentlySeenVideos?: Set<string>;
  onProfilesHydrated?: (profiles: ReadonlyMap<string, UserInfo>) => void;
  onLikedPosts?: (paths: ReadonlySet<string>) => void;
}): Promise<FeedPost[]> {
  const db = getFirestoreDb();

  try {
    const allVideos: FeedPost[] = [];
    const likedPaths = new Set<string>();
    const requestUid = options?.onLikedPosts && options.userId && getFirebaseAuth().currentUser?.uid === options.userId
      ? options.userId : undefined;
    const collectOwnLike = (path: string, data: Record<string, any>) => {
      if (requestUid && hasOwnLike(data.likes,requestUid,db)) likedPaths.add(path);
    };
    // Firestore orderBy exclut les publications historiques dont la date est absente.
    // Le classement ci-dessous est déjà local, donc interroger toutes les publications
    // autorisées sans ordre et en parallèle. Chaque source échoue indépendamment.
    const [performancesResult, publicationResult] = await Promise.allSettled([
      getDocs(collectionGroup(db, "performances")),
      getDocs(collectionGroup(db, "publication"))
    ]);
    if (performancesResult.status === "rejected" && publicationResult.status === "rejected") {
      throw new Error("Impossible de lire les publications et les performances.");
    }

    // ========== SOURCE 1 : PERFORMANCES ==========
    console.log('📹 Chargement des vidéos depuis performances...');
    try {
      if (performancesResult.status === "rejected") throw performancesResult.reason;
      const performancesSnap = performancesResult.value;

      for (const docSnap of performancesSnap.docs) {
        const data = docSnap.data() as any;
        if (isModerationHidden(data)) continue;

        const videoUrl = safeGetVideoUrl(data, docSnap.ref.path);
        if (!videoUrl) continue;

        const userId = canonicalUser(docSnap.ref.path, "performances");
        if (!userId) continue;
        collectOwnLike(docSnap.ref.path, data);
        const createdAt = normalizeFeedDate(data.createdAt, data.time_posted, data.created_at, data.date);

        const hashtags: string[] = Array.isArray(data.hashtags) 
          ? data.hashtags.filter((t: unknown) => typeof t === 'string' && (t as string).trim().length > 0)
          : [];

        allVideos.push({
          id: `perf_${docSnap.id}`,
          userId: userId,
          userName:
            data.userName ||
            data.username ||
            data.nomPoster ||
            data.displayName ||
            data.display_name ||
            '',
          userAvatar:
            data.userAvatar ||
            data.avatarUrl ||
            data.photoUrl ||
            data.post_photo ||
            '',
          type: isPhotoPost(data, videoUrl) ? 'photo' : 'video',
          url: videoUrl,
          thumbnail: getThumbnailUrl(data, '/assets/images/app_launcher_icon.png'),
          caption: data.caption || data.description || '',
          likes: normalizeLikeCount(data.likes,db),
          shares: normalizeEngagementCount(data.shares),
          comments: getCommentCount(data),
          createdAt,
          hashtags,
          docPath: docSnap.ref.path
        });
      }

      console.log(`✅ ${performancesSnap.size} vidéos chargées depuis performances`);
    } catch (e) {
      console.warn('⚠️ Erreur chargement performances:', e);
    }

    // ========== SOURCE 2 : PUBLICATION (Flutter) ==========
    console.log('📹 Chargement des vidéos depuis publication...');
    try {
      if (publicationResult.status === "rejected") throw publicationResult.reason;
      const publicationSnap = publicationResult.value;

      for (const docSnap of publicationSnap.docs) {
        const data = docSnap.data() as any;
        if (isModerationHidden(data)) continue;

        const videoUrl = safeGetVideoUrl(data, docSnap.ref.path);
        if (!videoUrl) continue;

        const userId = canonicalUser(docSnap.ref.path, "publication");
        if (!userId) continue;
        collectOwnLike(docSnap.ref.path, data);
        const createdAt = normalizeFeedDate(data.time_posted, data.createdAt, data.created_at, data.date);

        // Hashtags : combiner "ashtag" et "type"
        const hashtags: string[] = [];
        if (typeof data.ashtag === 'string' && data.ashtag.trim()) {
          hashtags.push(
            ...data.ashtag
              .trim()
              .split(/\s+/)
              .filter((t: string) => t.length > 0)
          );
        }
        if (Array.isArray(data.type)) {
          hashtags.push(
            ...data.type.filter((t: unknown) => typeof t === 'string' && (t as string).trim().length > 0)
          );
        }

        allVideos.push({
          id: `pub_${docSnap.id}`,
          userId: userId,
          userName:
            data.nomPoster ||
            data.userName ||
            data.displayName ||
            data.display_name ||
            data.username ||
            '',
          userAvatar:
            data.post_photo ||
            data.userAvatar ||
            data.avatarUrl ||
            data.photoUrl ||
            '',
          type: isPhotoPost(data, videoUrl) ? 'photo' : 'video',
          url: videoUrl,
          thumbnail: getThumbnailUrl(data, data.post_photo || ''),
          caption: data.post_description || '',
          likes: normalizeLikeCount(data.likes,db),
          shares: normalizeEngagementCount(data.num_votes),
          comments: getCommentCount(data),
          createdAt,
          hashtags,
          docPath: docSnap.ref.path
        });
      }

      console.log(`✅ ${publicationSnap.size} vidéos chargées depuis publication`);
    } catch (e) {
      console.warn('⚠️ Erreur chargement publication:', e);
    }

    // Réponse immédiate après les deux scans; les profils publics ne doivent
    // pas retarder le premier écran. Réutiliser les profils déjà en cache.
    const userIds = [...new Set(allVideos.map(video => video.userId))];
    for (const video of allVideos) {
      const cached = userCache.get(video.userId);
      const info = cached && Date.now() - cached.at < USER_CACHE_TTL ? cached.info : undefined;
      video.userName = video.userName || info?.displayName || "Talent";
      video.userAvatar = info?.avatarUrl || video.userAvatar || PLACEHOLDER_AVATAR;
    }

    // Limiter les appels concurrents et mettre à jour uniquement les métadonnées
    // des avatars/profils, sans relancer ni réordonner le fil en cours.
    if (options?.onProfilesHydrated) {
      void (async () => {
        const pending = userIds.slice();
        await Promise.all(Array.from({ length: Math.min(8, pending.length) }, async () => {
          while (pending.length) {
            const uid = pending.shift()!;
            const info = await getUserInfo(uid, db);
            if (info.displayName || info.avatarUrl) {
              options.onProfilesHydrated?.(new Map([[uid, info]]));
            }
          }
        }));
      })().catch(() => {});
    }

    console.log(`✅ TOTAL: ${allVideos.length} vidéos chargées (performances + publication)`);
    
    // Appliquer l'algorithme de tri intelligent
    const sortedVideos = sortVideosByAlgorithm(allVideos, options);
    if (requestUid && getFirebaseAuth().currentUser?.uid === requestUid) {
      const visiblePaths = new Set(sortedVideos.map(video => video.docPath));
      options?.onLikedPosts?.(new Set([...likedPaths].filter(path => visiblePaths.has(path))));
    }
    
    return sortedVideos;
  } catch (e) {
    console.error('❌ Erreur chargement vidéos:', e);
    throw e;
  }
}
