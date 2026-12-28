import { isIOSCompliance } from '../../services/complianceService';

import React, { useEffect, useRef, useState } from 'react';
import { Bell, Search, Heart, MessageCircle, Send, Volume2, VolumeX, Flag, Play, Pause } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { UserType, FeedPost, PostComment, PostCommentReply } from '../../types';
import { fetchVideoFeed } from '../../services/feedService';
import { sortVideosByAlgorithm, getFeedPostKey, recordFeedInterest, type FeedInterestEvent } from '../../services/feedAlgorithm';
import { loadFeedPreferences, saveFeedPreferences, FEED_PREFERENCES_EVENT } from '../../services/feedPreferences';
import { fetchComments, addComment, addCommentReply, likeComment } from '../../services/commentService';
import { followAthlete, unfollowAthlete, isFollowing, getFollowerCount, getFollowing } from '../../services/followService';
import { toggleLikePost } from '../../services/likeService';
import { shareVideoPost } from '../../services/shareService';

import { useAuth, getFirebaseAuth } from '../../services/firebase';
import { getFirestoreDb } from '../../services/firebase';
import { doc, getDoc } from 'firebase/firestore';
import { loadAppSettings, SETTINGS_EVENT, feedMediaPolicy, toggleVisibleVideo } from '../../services/appSettingsService';
import { normalizeEngagementCount } from '../../utils/engagement';
import ReportSheet from '../../components/ReportSheet';
import { BLOCKED_EVENT, getBlockedUsers, syncBlockedUsers } from '../../services/moderationService';
import '../../styles/likeButton.css';
import '../../styles/feed-redesign.css';

const formatFeedCount = (value: unknown) => new Intl.NumberFormat('fr-FR', {
  notation: 'compact', maximumFractionDigits: 1
}).format(normalizeEngagementCount(value));

const HomeChoosePage: React.FC<{ userType: UserType; profileSport?: string }> = ({ userType, profileSport }) => {
  const navigate = useNavigate();
  const { currentUser } = useAuth();
  const [likedPosts, setLikedPosts] = useState<Set<string>>(new Set());
  const [followingUsers, setFollowingUsers] = useState<Set<string>>(new Set());
  const [followerCounts, setFollowerCounts] = useState<Map<string, number>>(new Map());
  const [feed, setFeed] = useState<FeedPost[]>([]);
  const [visibleIndex, setVisibleIndex] = useState(0);
  const scrollRef = useRef<HTMLDivElement>(null);
  const activeVideoRef = useRef<HTMLVideoElement | null>(null);
  const seenFollowersRef = useRef(new Set<string>());
  const [allVideos, setAllVideos] = useState<FeedPost[]>([]);
  const [activeTab, setActiveTab] = useState<'all' | 'following'>('all');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [isMuted, setIsMuted] = useState(true);
  const [activeCommentsPost, setActiveCommentsPost] = useState<FeedPost | null>(null);
  const [comments, setComments] = useState<PostComment[]>([]);
  const [commentsLoading, setCommentsLoading] = useState(false);
  const commentRequestRef = useRef(0);
  const [newComment, setNewComment] = useState('');
  const [replyingToComment, setReplyingToComment] = useState<PostComment | null>(null);
  const [replyText, setReplyText] = useState('');
  const [sendingReply, setSendingReply] = useState(false);
  const [likedComments, setLikedComments] = useState<Set<string>>(new Set());
  const [followingLoading, setFollowingLoading] = useState<Set<string>>(new Set());
  const [currentUserData, setCurrentUserData] = useState<any>(null);
  const [recentlySeenVideos, setRecentlySeenVideos] = useState<Set<string>>(new Set());
  const [autoplayEnabled, setAutoplayEnabled] = useState(() => loadAppSettings(currentUser?.uid || '').autoplayVideos);
  const [manualPlaying, setManualPlaying] = useState(false);
  const [dataSaverEnabled, setDataSaverEnabled] = useState(() => loadAppSettings(currentUser?.uid || '').dataSaver);
  const [videoErrors, setVideoErrors] = useState<Set<string>>(new Set());
  const [isClearView, setIsClearView] = useState(false);
  const [likedBurstPostId, setLikedBurstPostId] = useState<string | null>(null);
  const likedBurstTimer = useRef<number | null>(null);
  const [reportPost, setReportPost] = useState<FeedPost | null>(null);
  const [reportComment, setReportComment] = useState<{id:string; userId:string; userName:string; docPath:string}|null>(null);
  const [blockedUsers, setBlockedUsers] = useState<Set<string>>(() => getBlockedUsers());

  const userId = currentUser?.uid || '';

  const preferencesRef = useRef(loadFeedPreferences(userId));
  const seedRef = useRef(String(Date.now()) + ':' + Math.random().toString(36).slice(2));
  const dirtyRankRef = useRef(false);
  const feedbackRef = useRef(new Map<string, FeedInterestEvent>());
  const watchRef = useRef<{ key: string; uid: string; startedAt: number; ready: boolean; watched: number; lastTime: number | null; qualified: boolean } | null>(null);

  const recordSignal = (post: FeedPost, event: FeedInterestEvent) => {
    if (!userId || getFirebaseAuth().currentUser?.uid !== userId) return;
    const prefs = preferencesRef.current;
    if (!prefs.enabled || prefs.ownerId !== userId) return;
    const group = event === 'like' || event === 'unlike' ? 'like' : event === 'follow' || event === 'unfollow' ? 'follow' : event === 'qualified-watch' || event === 'skip' ? 'watch' : event;
    const key = group + ':' + (group === 'follow' ? post.userId : getFeedPostKey(post));
    const previous = feedbackRef.current.get(key);
    if (previous === event || (previous === 'qualified-watch' && event === 'skip')) return;
    feedbackRef.current.delete(key);
    feedbackRef.current.set(key, event);
    while (feedbackRef.current.size > 240) {
      const oldest = feedbackRef.current.keys().next().value;
      if (!oldest) break;
      feedbackRef.current.delete(oldest);
    }
    const next = recordFeedInterest(prefs.state, userId, post, event);
    if (next === prefs.state) return;
    preferencesRef.current = { ...prefs, state: next };
    saveFeedPreferences(userId, preferencesRef.current, false);
    dirtyRankRef.current = true;
  };

  const rankPosts = (posts: FeedPost[], follows: ReadonlySet<string>, seen: ReadonlySet<string>, liked: ReadonlySet<string>) => {
    const prefs = preferencesRef.current;
    const enabled = prefs.ownerId === userId && prefs.enabled;
    let learned = prefs.state;
    // Cold start: derive a bounded, ephemeral signal from confirmed existing likes.
    // This seed is never written to the device, so it cannot accumulate on reload.
    if (enabled && learned.sportScores.size === 0) {
      for (const post of posts.filter(p => p.docPath && liked.has(p.docPath)).slice(0, 8)) {
        learned = recordFeedInterest(learned, userId, post, 'like');
      }
    }
    return sortVideosByAlgorithm(posts, {
      userId,
      followingUsers: enabled ? follows : new Set<string>(),
      recentlySeenVideos: seen,
      profileInterests: enabled ? [...(profileSport ? [profileSport] : []), ...prefs.interests] : [],
      profileRole: enabled ? userType : undefined,
      interestState: enabled ? learned : undefined,
      sessionSeed: seedRef.current
    });
  };

  const rankUpcoming = (nextIndex: number) => {
    if (activeTab !== 'all' || !dirtyRankRef.current || nextIndex < 2 || nextIndex % 3 !== 0) return;
    dirtyRankRef.current = false;
    // Never move a viewed, currently visible, or already preloaded adjacent post.
    const locked = feed.slice(0, nextIndex + 2).map(getFeedPostKey);
    const lockedSet = new Set(locked);
    setAllVideos(previous => {
      const byKey = new Map(previous.map(p => [getFeedPostKey(p), p]));
      const prefix = locked.map(k => byKey.get(k)).filter((p): p is FeedPost => Boolean(p));
      const remaining = previous.filter(p => !lockedSet.has(getFeedPostKey(p)));
      return [...prefix, ...rankPosts(remaining, followingUsers, recentlySeenVideos, likedPosts)];
    });
  };

  useEffect(() => {
    const changed = (event: Event) => {
      if ((event as CustomEvent).detail?.ownerId !== userId) return;
      preferencesRef.current = loadFeedPreferences(userId);
      dirtyRankRef.current = true;
    };
    window.addEventListener(FEED_PREFERENCES_EVENT, changed);
    return () => window.removeEventListener(FEED_PREFERENCES_EVENT, changed);
  }, [userId]);


  useEffect(() => {
    return () => {
      if (likedBurstTimer.current) {
        window.clearTimeout(likedBurstTimer.current);
      }
    };
  }, []);

  useEffect(() => {
    window.dispatchEvent(new CustomEvent('chooseme:feed-clear-view', {
      detail: { hidden: isClearView }
    }));
  }, [isClearView]);

  useEffect(() => {
    return () => {
      window.dispatchEvent(new CustomEvent('chooseme:feed-clear-view', {
        detail: { hidden: false }
      }));
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    preferencesRef.current = loadFeedPreferences(userId);
    seedRef.current = String(Date.now()) + ':' + Math.random().toString(36).slice(2);
    feedbackRef.current.clear();
    watchRef.current = null;
    dirtyRankRef.current = false;
    setRecentlySeenVideos(new Set());
    seenFollowersRef.current.clear();
    setError(null);
    setLoading(true);
    setAllVideos([]);
    setFeed([]);
    setLikedPosts(new Set());
    setFollowingUsers(new Set());
    const hydratedProfiles = new Map<string, { displayName: string; avatarUrl: string }>();
    const enrich = (post: FeedPost) => {
      const profile = hydratedProfiles.get(post.userId);
      return profile ? {
        ...post,
        userName: post.userName === 'Talent' ? (profile.displayName || post.userName) : post.userName,
        userAvatar: profile.avatarUrl || post.userAvatar
      } : post;
    };
    const loadVideos = async () => {
      try {
        const followingSet = new Set<string>();
        let snapshotLikes = new Set<string>();
        const followingPromise = (userId ? getFollowing(userId).catch(() => []) : Promise.resolve([])).then(ids => { ids.forEach(id => followingSet.add(id)); return ids; });
        const videosPromise = fetchVideoFeed({
          userId,
          followingUsers: followingSet,
          recentlySeenVideos,
          onLikedPosts: paths => { if (!cancelled) { snapshotLikes = new Set(paths); setLikedPosts(snapshotLikes); } },
          onProfilesHydrated: profiles => {
            if (cancelled) return;
            profiles.forEach((profile, uid) => hydratedProfiles.set(uid, profile));
            setAllVideos(posts => posts.map(enrich));
            setFeed(posts => posts.map(enrich));
          }
        });
        // Le premier écran ne dépend pas de la lecture des abonnements.
        void followingPromise.then(following => {
          if (!cancelled) { setFollowingUsers(new Set(following)); dirtyRankRef.current = true; }
        });
        const videos = await videosPromise;
        if (cancelled) return;
        const enriched = rankPosts(videos.map(enrich), followingSet, new Set<string>(), snapshotLikes);
        setAllVideos(enriched);
        setFeed(enriched);
        setVideoErrors(new Set());
        setLoading(false);
      } catch (e) {
        if (!cancelled) setError('Impossible de charger les vidéos');
      } finally {
        if (!cancelled) setLoading(false);
      }
    };
    void loadVideos();
    return () => { cancelled = true; };
  }, [userId]);

  // Les compteurs ne sont demandés que pour les auteurs proches de l’écran.
  useEffect(() => {
    const ids: string[] = Array.from(new Set<string>(feed.slice(Math.max(0, visibleIndex - 1), visibleIndex + 2).map(p => p.userId))).filter(Boolean);
    ids.forEach(uid => {
      if (seenFollowersRef.current.has(uid)) return;
      seenFollowersRef.current.add(uid);
      void getFollowerCount(uid).then(count => setFollowerCounts(prev => new Map(prev).set(uid, count))).catch(() => seenFollowersRef.current.delete(uid));
    });
  }, [visibleIndex, feed]);

  useEffect(() => {
    setVisibleIndex(0);
    scrollRef.current?.scrollTo({ top: 0, behavior: 'instant' });
  }, [activeTab, userId]);

  useEffect(() => {
    if (visibleIndex >= feed.length) setVisibleIndex(Math.max(0, feed.length - 1));
  }, [visibleIndex, feed.length]);

  useEffect(() => {
    const current = scrollRef.current?.querySelector<HTMLVideoElement>(`#video-${visibleIndex}`);
    if (activeVideoRef.current && activeVideoRef.current !== current) activeVideoRef.current.pause();
    activeVideoRef.current = current || null;
    if (current && autoplayEnabled) void current.play().catch(() => {});
    else { current?.pause(); setManualPlaying(false); }
    const post = feed[visibleIndex];
    if (!post || loading) return;
    const key = getFeedPostKey(post);
    if (watchRef.current?.key !== key || watchRef.current.uid !== userId) {
      watchRef.current = { key, uid: userId, startedAt: performance.now(), ready: Boolean(current && current.readyState >= 2), watched: 0, lastTime: null, qualified: false };
    }
    setRecentlySeenVideos(prev => prev.has(key) ? prev : new Set(prev).add(key));
  }, [visibleIndex, autoplayEnabled, feed[visibleIndex] ? getFeedPostKey(feed[visibleIndex]) : '', loading, userId]);

  useEffect(() => {
    const post = feed[visibleIndex];
    if (!post || post.type !== 'photo' || loading) return;
    const key = getFeedPostKey(post);
    const timer = window.setTimeout(() => {
      const view = watchRef.current;
      const photo = scrollRef.current?.querySelector<HTMLImageElement>(`#photo-${visibleIndex}`);
      if (!view || view.uid !== userId || view.key !== key || view.qualified || !photo?.complete || !photo.naturalWidth || document.visibilityState !== 'visible' || performance.now() - view.startedAt < 4500) return;
      view.ready = true;
      view.qualified = true;
      recordSignal(post, 'qualified-watch');
    }, 4500);
    return () => window.clearTimeout(timer);
  }, [visibleIndex, feed[visibleIndex] ? getFeedPostKey(feed[visibleIndex]) : '', loading, userId]);

  useEffect(() => {
    const reset = () => { if (watchRef.current) { watchRef.current.lastTime = null; watchRef.current.startedAt = performance.now(); } };
    document.addEventListener('visibilitychange', reset);
    return () => document.removeEventListener('visibilitychange', reset);
  }, []);

  const trackVideoProgress = (video: HTMLVideoElement, post: FeedPost, index: number) => {
    const view = watchRef.current;
    if (!view || view.uid !== userId || view.key !== getFeedPostKey(post) || index !== visibleIndex || video.paused || video.readyState < 2 || document.visibilityState !== 'visible') return;
    view.ready = true;
    const now = video.currentTime;
    const delta = view.lastTime === null ? 0 : now - view.lastTime;
    view.lastTime = now;
    // Actual playback progression only; jumps, buffering, background time and seeking do not count.
    if (delta > 0 && delta <= 1.5 && !video.seeking) view.watched += delta;
    const threshold = Number.isFinite(video.duration) && video.duration > 0 ? Math.max(0.5, Math.min(8, video.duration * 0.65)) : 6;
    if (!view.qualified && view.watched >= threshold) {
      view.qualified = true;
      recordSignal(post, 'qualified-watch');
    }
  };

  // Charger les données de l'utilisateur connecté
  useEffect(() => {
    const loadCurrentUser = async () => {
      if (!userId) return;
      
      try {
        const db = getFirestoreDb();
        const userDoc = await getDoc(doc(db, 'users', userId));
        if (userDoc.exists()) {
          setCurrentUserData(userDoc.data());
        }
      } catch (error) {
        console.error('Erreur chargement utilisateur:', error);
      }
    };
    
    loadCurrentUser();
  }, [userId]);

  // Synchroniser la liste des utilisateurs bloqués
  useEffect(() => {
    let cancelled = false;
    const onBlockedChange = () => { if (!cancelled) setBlockedUsers(getBlockedUsers(userId)); };
    onBlockedChange();
    window.addEventListener(BLOCKED_EVENT, onBlockedChange);
    if (userId) void syncBlockedUsers(userId).then(ids => { if (!cancelled) setBlockedUsers(ids); });
    return () => { cancelled = true; window.removeEventListener(BLOCKED_EVENT, onBlockedChange); };
  }, [userId]);

  // Filtrer le feed selon l'onglet actif (et masquer les utilisateurs bloqués)
  useEffect(() => {
    const visibleVideos = allVideos.filter(video => !blockedUsers.has(video.userId) &&
      (activeTab === 'all' || followingUsers.has(video.userId)));
    setFeed(previous => {
      const existing = new Map<string, FeedPost>(previous.map(post => [post.docPath || post.id, post] as [string, FeedPost]));
      return visibleVideos.map(post => {
        const prior = existing.get(post.docPath || post.id);
        return prior ? { ...post, likes: prior.likes, comments: prior.comments, shares: prior.shares } : post;
      });
    });
  }, [activeTab, allVideos, followingUsers, blockedUsers]);

  // Charger les réglages applicatifs qui impactent le feed
  useEffect(() => {
    const applySettings = () => {
      const appSettings = loadAppSettings(userId);
      setAutoplayEnabled(appSettings.autoplayVideos);
      setDataSaverEnabled(appSettings.dataSaver);
      if (appSettings.dataSaver) {
        setIsMuted(true);
      }
    };

    applySettings();
    window.addEventListener(SETTINGS_EVENT, applySettings as EventListener);
    window.addEventListener('storage', applySettings);

    return () => {
      window.removeEventListener(SETTINGS_EVENT, applySettings as EventListener);
      window.removeEventListener('storage', applySettings);
    };
  }, [userId]);

  const toggleLike = async (post: FeedPost) => {
    if (!userId) {
      alert('Veuillez vous connecter pour liker');
      return;
    }
    
    if (!post.docPath) {
      console.warn('Pas de docPath pour ce post');
      return;
    }
    
    const isLiked = likedPosts.has(post.docPath);
    
    // Mise à jour optimiste de l'UI
    const newLiked = new Set(likedPosts);
    if (isLiked) {
      newLiked.delete(post.docPath);
    } else {
      newLiked.add(post.docPath);
      setLikedBurstPostId(post.id);
      if (likedBurstTimer.current) {
        window.clearTimeout(likedBurstTimer.current);
      }
      likedBurstTimer.current = window.setTimeout(() => {
        setLikedBurstPostId(null);
        likedBurstTimer.current = null;
      }, 820);
    }
    setLikedPosts(newLiked);
    
    // Mise à jour optimiste du compteur dans le feed
    setFeed(prevFeed => 
      prevFeed.map(p => 
        p.id === post.id
          ? {
              ...p,
              likes: isLiked
                ? Math.max(0, normalizeEngagementCount(p.likes) - 1)
                : normalizeEngagementCount(p.likes) + 1
            }
          : p
      )
    );
    
    // Envoyer la requête en arrière-plan
    try {
      await toggleLikePost(post.docPath, userId, isLiked);
      recordSignal(post, isLiked ? 'unlike' : 'like');
      console.log('✅ Like mis à jour');
    } catch (error) {
      console.error('❌ Erreur toggle like:', error);
      if (!isLiked) {
        setLikedBurstPostId(null);
      }
      
      // Rollback en cas d'erreur
      const rollbackLiked = new Set(likedPosts);
      if (!isLiked) {
        rollbackLiked.delete(post.docPath);
      } else {
        rollbackLiked.add(post.docPath);
      }
      setLikedPosts(rollbackLiked);
      
      setFeed(prevFeed => 
        prevFeed.map(p => 
          p.id === post.id
            ? {
                ...p,
                likes: isLiked
                  ? normalizeEngagementCount(p.likes) + 1
                  : Math.max(0, normalizeEngagementCount(p.likes) - 1)
              }
            : p
        )
      );
    }
  };

  const getSportFromPost = (post: FeedPost): string => {
    // Essayer d'extraire le sport des hashtags
    if (post.hashtags && post.hashtags.length > 0) {
      const sportTags = ['Football', 'Basketball', 'Tennis', 'Volleyball', 'Cyclisme', 'Athlétisme', 'Natation'];
      const foundSport = post.hashtags.find(tag => 
        sportTags.some(sport => tag.toLowerCase().includes(sport.toLowerCase()))
      );
      if (foundSport) return foundSport;
    }
    return 'Talent';
  };

  const toggleMute = () => {
    setIsMuted((prev) => !prev);
  };

  const handleFollowToggle = async (post: FeedPost) => {
    if (!userId) {
      alert('Veuillez vous connecter pour suivre des athlètes');
      return;
    }

    setFollowingLoading((prev) => new Set(prev).add(post.userId));

    try {
      const isCurrentlyFollowing = followingUsers.has(post.userId);

      // Mise à jour optimiste
      if (isCurrentlyFollowing) {
        setFollowingUsers((prev) => {
          const newSet = new Set(prev);
          newSet.delete(post.userId);
          return newSet;
        });
        
        // Décrémenter le compteur
        setFollowerCounts(prev => {
          const newMap = new Map(prev);
          const currentCount = (newMap.get(post.userId) || 0) as number;
          newMap.set(post.userId, Math.max(0, currentCount - 1));
          return newMap;
        });
        
        await unfollowAthlete(userId, post.userId);
        recordSignal(post, 'unfollow');
      } else {
        setFollowingUsers((prev) => new Set(prev).add(post.userId));
        
        // Incrémenter le compteur
        setFollowerCounts(prev => {
          const newMap = new Map(prev);
          const currentCount = (newMap.get(post.userId) || 0) as number;
          newMap.set(post.userId, currentCount + 1);
          return newMap;
        });
        
        await followAthlete(userId, post.userId);
        recordSignal(post, 'follow');
      }
      
      console.log('✅ Suivi mis à jour');
    } catch (e) {
      console.error('Erreur lors du suivi:', e);
      
      // Rollback en cas d'erreur
      const isCurrentlyFollowing = followingUsers.has(post.userId);
      if (!isCurrentlyFollowing) {
        setFollowingUsers((prev) => {
          const newSet = new Set(prev);
          newSet.delete(post.userId);
          return newSet;
        });
        
        setFollowerCounts(prev => {
          const newMap = new Map(prev);
          const currentCount = (newMap.get(post.userId) || 0) as number;
          newMap.set(post.userId, Math.max(0, currentCount - 1));
          return newMap;
        });
      } else {
        setFollowingUsers((prev) => new Set(prev).add(post.userId));
        
        setFollowerCounts(prev => {
          const newMap = new Map(prev);
          const currentCount = (newMap.get(post.userId) || 0) as number;
          newMap.set(post.userId, currentCount + 1);
          return newMap;
        });
      }
      
      alert('Erreur lors de la mise à jour du suivi');
    } finally {
      setFollowingLoading((prev) => {
        const newSet = new Set(prev);
        newSet.delete(post.userId);
        return newSet;
      });
    }
  };

  const openComments = async (post: FeedPost) => {
    const revision = ++commentRequestRef.current;
    setActiveCommentsPost(post);
    setComments([]);
    setLikedComments(new Set());
    setCommentsLoading(true);
    try {
      if (post.docPath) {
        const list = await fetchComments(post.docPath);
        if (revision !== commentRequestRef.current) return;
        setComments(list);
        setLikedComments(new Set(list.filter(c => c.likedByMe).map(c => c.id)));
      }
    } catch {
      if (revision === commentRequestRef.current) alert("Impossible de charger les commentaires pour le moment.");
    } finally {
      if (revision === commentRequestRef.current) setCommentsLoading(false);
    }
  };

  const closeComments = () => {
    ++commentRequestRef.current;
    setActiveCommentsPost(null);
    setComments([]);
    setLikedComments(new Set());
    setReplyingToComment(null);
    setReplyText('');
  };

  const handleSendComment = async () => {
    if (!activeCommentsPost || !newComment.trim()) return;
    if (!activeCommentsPost.docPath) return;
    if (!userId) {
      navigate('/login');
      return;
    }

    const optimistic: PostComment = {
      id: `local-${Date.now()}`,
      userId,
      userName: currentUserData?.displayName || currentUser?.displayName || 'Utilisateur',
      userAvatar: currentUserData?.avatarUrl || currentUser?.photoURL || '/assets/images/app_launcher_icon.png',
      text: newComment.trim(),
      createdAt: new Date().toLocaleString(),
      likes: 0,
      replies: [],
      replyCount: 0
    };

    setComments((prev) => [...prev, optimistic]);
    setNewComment('');

    try {
      const savedCommentId = await addComment({
        docPath: activeCommentsPost.docPath,
        userId: optimistic.userId,
        userName: optimistic.userName,
        userAvatar: optimistic.userAvatar,
        text: optimistic.text
      });

      if(isIOSCompliance()){setComments(prev=>prev.filter(c=>c.id!==optimistic.id));alert('Commentaire enregistré pour revue.');return;}
      setComments((prev) =>
        prev.map((comment) =>
          comment.id === optimistic.id ? { ...comment, id: savedCommentId } : comment
        )
      );

      recordSignal(activeCommentsPost, 'comment');
      // Met à jour le compteur localement pour le post actif
      setFeed((prev) =>
        prev.map((p) =>
          p.id === activeCommentsPost.id
            ? { ...p, comments: normalizeEngagementCount(p.comments) + 1 }
            : p
        )
      );
    } catch (e) {
      // Si l'envoi échoue, on retire le commentaire optimiste
      setComments((prev) => prev.filter((c) => c.id !== optimistic.id));
      alert("Impossible d'envoyer le commentaire pour le moment.");
    }
  };

  const handleShare = async (post: FeedPost) => {
    try {
      const shared = await shareVideoPost(
        post.docPath || post.id,
        post.userName,
        post.caption,
        post.url,
        post.thumbnail,
        post.hashtags || []
      );
      
      if (!shared || !post.docPath) return;
      const docId = post.docPath.split('/').pop();
      if (!docId) return;
      const { incrementVideoShares } = await import('../../services/performanceService');
      const saved = await incrementVideoShares(post.userId, docId, post.docPath);
      if (!saved) return;
      recordSignal(post, 'share');
      // Le compteur reflète seulement la confirmation serveur.
      setFeed(prevFeed => 
        prevFeed.map(p => 
          p.id === post.id 
            ? { ...p, shares: p.shares + 1 }
            : p
        )
      );
    } catch (error) {
      console.error('Erreur partage:', error);
    }
  };

  const handleLikeComment = async (comment: PostComment) => {
    if (!activeCommentsPost?.docPath) return;
    if (likedComments.has(comment.id)) return; // éviter plusieurs likes locaux sur le même commentaire

    setLikedComments((prev) => new Set(prev).add(comment.id));
    // Optimiste : +1 en local
    setComments((prev) =>
      prev.map((c) => (c.id === comment.id ? { ...c, likes: c.likes + 1 } : c))
    );

    try {
      const added = await likeComment({ docPath: activeCommentsPost.docPath, commentId: comment.id });
      if (!added) setComments(prev => prev.map(c => c.id === comment.id ? { ...c, likes: Math.max(0, c.likes - 1) } : c));
    } catch {
      // rollback si erreur
      setLikedComments((prev) => {
        const copy = new Set(prev);
        copy.delete(comment.id);
        return copy;
      });
      setComments((prev) =>
        prev.map((c) => (c.id === comment.id ? { ...c, likes: Math.max(0, c.likes - 1) } : c))
      );
    }
  };

  const handleSendReply = async (comment: PostComment) => {
    if (!activeCommentsPost?.docPath || !replyText.trim() || sendingReply) return;
    if (!userId) {
      navigate('/login');
      return;
    }

    if (comment.id.startsWith('local-')) {
      alert('Patientez un instant avant de répondre à ce commentaire.');
      return;
    }

    const optimisticReply: PostCommentReply = {
      id: `local-reply-${Date.now()}`,
      userId,
      userName: currentUserData?.displayName || currentUser?.displayName || 'Utilisateur',
      userAvatar: currentUserData?.avatarUrl || currentUser?.photoURL || '/assets/images/app_launcher_icon.png',
      text: replyText.trim(),
      createdAt: new Date().toLocaleString()
    };

    setComments((prev) =>
      prev.map((item) =>
        item.id === comment.id
          ? {
              ...item,
              replies: [...(item.replies || []), optimisticReply],
              replyCount: normalizeEngagementCount(item.replyCount) + 1
            }
          : item
      )
    );
    setReplyText('');
    setReplyingToComment(null);
    setSendingReply(true);

    try {
      const savedReplyId = await addCommentReply({
        docPath: activeCommentsPost.docPath,
        commentId: comment.id,
        userId: optimisticReply.userId,
        userName: optimisticReply.userName,
        userAvatar: optimisticReply.userAvatar,
        text: optimisticReply.text
      });

      if(isIOSCompliance()){setComments(prev=>prev.map(item=>item.id===comment.id?{...item,replies:(item.replies||[]).filter(r=>r.id!==optimisticReply.id),replyCount:Math.max(0,normalizeEngagementCount(item.replyCount)-1)}:item));alert('Réponse enregistrée pour revue.');return;}
      setComments((prev) =>
        prev.map((item) =>
          item.id === comment.id
            ? {
                ...item,
                replies: (item.replies || []).map((reply) =>
                  reply.id === optimisticReply.id ? { ...reply, id: savedReplyId } : reply
                )
              }
            : item
        )
      );

      setFeed((prev) =>
        prev.map((p) =>
          p.id === activeCommentsPost.id
            ? { ...p, comments: normalizeEngagementCount(p.comments) + 1 }
            : p
        )
      );
    } catch (error) {
      console.error('Erreur réponse commentaire:', error);
      setComments((prev) =>
        prev.map((item) =>
          item.id === comment.id
            ? {
                ...item,
                replies: (item.replies || []).filter((reply) => reply.id !== optimisticReply.id),
                replyCount: Math.max(0, normalizeEngagementCount(item.replyCount) - 1)
              }
            : item
        )
      );
      setReplyingToComment(comment);
      setReplyText(optimisticReply.text);
      alert("Impossible d'envoyer la réponse pour le moment.");
    } finally {
      setSendingReply(false);
    }
  };

  const openAthleteProfile = (post: FeedPost) => {
    if (!post.userId) return;
    navigate(`/athlete/${post.userId}`);
  };

  return (
    <div className="choose-feed">
      <header className={`choose-feed-header ${isClearView ? 'choose-feed-hidden' : ''}`}>
        <div className="choose-feed-top">
          <div className="choose-feed-wordmark" aria-label="ChooseMe">Choose<span>Me</span></div>
          <div className="choose-feed-top-actions">
            <button type="button" onClick={() => navigate('/explorer')} aria-label="Rechercher"><Search /></button>
            <button type="button" onClick={() => navigate('/notifications')} aria-label="Notifications"><Bell /></button>
          </div>
        </div>
        <div className="choose-feed-tabs" role="tablist" aria-label="Fil de publications">
          <button type="button" role="tab" aria-selected={activeTab === 'all'} onClick={() => setActiveTab('all')}>Talents</button>
          <span className="choose-feed-tab-divider" aria-hidden="true" />
          <button type="button" role="tab" aria-selected={activeTab === 'following'} onClick={() => setActiveTab('following')}>Abonnements</button>
        </div>
      </header>

      {/* Vertical Performance Feed */}
      <div 
        className="custom-scrollbar choose-feed-scroll"
        ref={scrollRef}
        onScroll={(event) => {
          const container = event.currentTarget;
          if (container.clientHeight > 0 && feed.length) {
            const next = Math.max(0, Math.min(feed.length - 1, Math.round(container.scrollTop / container.clientHeight)));
            if (next !== visibleIndex) {
              const view = watchRef.current;
              const previousPost = feed[visibleIndex];
              if (next > visibleIndex && previousPost && view?.uid === userId && view.key === getFeedPostKey(previousPost) && view.ready && !view.qualified && view.watched > 0 && view.watched < 1.3 && document.visibilityState === 'visible') {
                recordSignal(previousPost, 'skip');
                view.qualified = true;
              }
              rankUpcoming(next);
              setVisibleIndex(next);
            }
          }
        }}
      >
        {loading && (
          <div className="w-full h-screen flex flex-col items-center justify-center bg-[#050505]">
            {/* Logo Choose Me animé en chargement - rogné en cercle */}
            <div className="relative w-32 h-32 mb-6 rounded-full overflow-hidden bg-white/5 border-4 border-[#19DB8A]/30 shadow-2xl">
              <img 
                src="/assets/images/app_launcher_icon.png" 
                alt="Choose Me" 
                className="w-full h-full object-cover animate-pulse"
              />
            </div>
            <p className="text-white/60 text-sm">Chargement des vidéos...</p>
          </div>
        )}
        {!loading && error && (
          <div className="w-full h-screen flex flex-col items-center justify-center p-6">
            <div className="text-center">
              <div className="w-20 h-20 rounded-full bg-white/5 flex items-center justify-center mx-auto mb-4">
                <span className="text-4xl">📹</span>
              </div>
              <p className="text-white/60 text-sm mb-2">{error}</p>
              <p className="text-white/40 text-xs">
                Vérifiez votre connexion ou réessayez plus tard
              </p>
            </div>
          </div>
        )}
        {!loading && !error && feed.length === 0 && (
          <div className="w-full h-screen flex flex-col items-center justify-center p-6">
            <div className="text-center">
              <div className="w-20 h-20 rounded-full bg-white/5 flex items-center justify-center mx-auto mb-4">
                <span className="text-4xl">🎬</span>
              </div>
              <p className="text-white/60 text-sm mb-2">
                {activeTab === 'following' 
                  ? 'Aucune vidéo de vos abonnements' 
                  : 'Aucune vidéo disponible'}
              </p>
              <p className="text-white/40 text-xs">
                {activeTab === 'following'
                  ? 'Suivez des talents pour voir leurs vidéos ici'
                  : 'Les vidéos apparaîtront ici bientôt'}
              </p>
            </div>
          </div>
        )}
        {!loading && !error && feed.map((post, index) => {
          const isPostLiked = Boolean(post.docPath && likedPosts.has(post.docPath));
          const showLikeBurst = likedBurstPostId === post.id;
          const isNear = Math.abs(visibleIndex - index) <= 1;
          const mediaPolicy = feedMediaPolicy(index, visibleIndex, autoplayEnabled, dataSaverEnabled);
          const mountVideo = mediaPolicy.mount;

          return (
          <div
            key={getFeedPostKey(post)}
            className="choose-feed-post"
            aria-label={`Publication ${index + 1} sur ${feed.length}`}
            onClick={() => setIsClearView((prev) => !prev)}
          >
            {!mediaPolicy.mount ? null : post.type === 'photo' ? (
              <img
                id={`photo-${index}`}
                src={post.url}
                alt={post.caption || 'Publication'}
                className="choose-feed-photo"
                loading={visibleIndex === index ? 'eager' : 'lazy'}
              />
            ) : mountVideo ? (
            /* Ne monter que la vidéo active et ses voisines. */
            <video
              id={`video-${index}`}
              src={post.url}
              poster={post.thumbnail || post.userAvatar || '/assets/images/app_launcher_icon.png'}
              className="choose-feed-video"
              autoPlay={mediaPolicy.autoplay}
              muted={isMuted}
              loop
              playsInline
              preload={mediaPolicy.preload}
              onError={(event) => {
                const video = event.currentTarget;
                if (!video.error || video.error.code === 1) return;
                console.warn('Lecture vidéo impossible:', {
                  id: post.id,
                  networkState: video.networkState,
                  readyState: video.readyState,
                  errorCode: video.error?.code,
                  errorMessage: video.error?.message
                });
                setVideoErrors((prev) => new Set(prev).add(post.id));
              }}
              onSeeking={() => { if (watchRef.current?.key === getFeedPostKey(post)) watchRef.current.lastTime = null; }}
              onTimeUpdate={(event) => trackVideoProgress(event.currentTarget, post, index)}
              onCanPlay={() => {
                if (watchRef.current?.key === getFeedPostKey(post) && index === visibleIndex) watchRef.current.ready = true;
                setVideoErrors((prev) => {
                  if (!prev.has(post.id)) return prev;
                  const next = new Set(prev);
                  next.delete(post.id);
                  return next;
                });
              }}
              onPlay={event => {
                if (index !== visibleIndex) { event.currentTarget.pause(); return; }
                if (activeVideoRef.current && activeVideoRef.current !== event.currentTarget) activeVideoRef.current.pause();
                activeVideoRef.current = event.currentTarget;
                setManualPlaying(true);
              }}
              onPause={() => { if (index === visibleIndex) setManualPlaying(false); }}
            />
            ) : null}

            {!autoplayEnabled && index === visibleIndex && post.type !== 'photo' && mountVideo && !videoErrors.has(post.id) && (
              <button type="button" aria-label={manualPlaying ? 'Mettre la vidéo en pause' : 'Lire la vidéo'}
                className="absolute z-20 top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 rounded-full bg-black/65 border border-white/40 p-4 text-white"
                onClick={event => {
                  event.stopPropagation();
                  const video = scrollRef.current?.querySelector<HTMLVideoElement>(`#video-${index}`);
                  if (!video) return;
                  void toggleVisibleVideo(video, index, visibleIndex).then(playing => setManualPlaying(playing));
                }}>{manualPlaying ? <Pause size={24} /> : <Play size={24} />}</button>
            )}

            {isNear && post.type !== 'photo' && videoErrors.has(post.id) && (
              <div className="absolute inset-0 z-10 flex items-center justify-center bg-black/70 px-6 text-center">
                <div className="max-w-xs rounded-3xl border border-white/10 bg-black/55 p-5 backdrop-blur-xl">
                  <div className="mx-auto mb-3 flex h-14 w-14 items-center justify-center rounded-2xl bg-white/10">
                    <span className="text-2xl">📹</span>
                  </div>
                  <p className="text-sm font-bold text-white">Vidéo indisponible</p>
                  <p className="mt-2 text-xs leading-relaxed text-white/60">
                    Le fichier vidéo ne peut pas être chargé depuis le stockage pour le moment.
                  </p>
                </div>
              </div>
            )}

            {isNear && <>
            <div aria-hidden="true" className={`choose-feed-shade ${isClearView ? 'choose-feed-hidden' : ''}`} />

            <div onClick={(event) => event.stopPropagation()} className={`choose-feed-rail ${isClearView ? 'choose-feed-hidden' : ''}`}>
              <button type="button" onClick={() => toggleLike(post)} aria-label={isPostLiked ? 'Retirer le like' : 'Aimer'} aria-pressed={isPostLiked}
                className={`choose-feed-action ${isPostLiked ? 'choose-feed-liked' : ''} ${showLikeBurst ? 'choose-feed-heart-burst' : ''}`}>
                <Heart fill={isPostLiked ? 'currentColor' : 'none'} />
                <span>{formatFeedCount(post.likes)}</span>
              </button>
              <button type="button" className="choose-feed-action" onClick={() => openComments(post)} aria-label="Commentaires">
                <MessageCircle /><span>{formatFeedCount(post.comments)}</span>
              </button>
              <button type="button" className="choose-feed-action" onClick={() => handleShare(post)} aria-label="Partager">
                <Send /><span>{formatFeedCount(post.shares)}</span>
              </button>
              <div className="choose-feed-utility">
                <button type="button" aria-label={isMuted ? 'Activer le son' : 'Couper le son'} onClick={toggleMute}>{isMuted ? <VolumeX /> : <Volume2 />}</button>
                <button type="button" aria-label="Signaler ou bloquer" onClick={() => setReportPost(post)}><Flag /></button>
              </div>
            </div>

            <div onClick={(event) => event.stopPropagation()} className={`choose-feed-info ${isClearView ? 'choose-feed-hidden' : ''}`}>
              <div className="choose-feed-profile-row">
                <button className="choose-feed-avatar" type="button" onClick={() => openAthleteProfile(post)} aria-label={`Profil de ${post.userName}`}>
                  <img src={post.userAvatar || '/assets/images/app_launcher_icon.png'} alt="" onError={(event) => { event.currentTarget.src = '/assets/images/app_launcher_icon.png'; }} />
                </button>
                <button type="button" className="choose-feed-identity" onClick={() => openAthleteProfile(post)}>
                  <strong>{post.userName}</strong>
                  <span>{getSportFromPost(post)}</span>
                </button>
                {post.userId !== userId && <button className={`choose-feed-follow ${followingUsers.has(post.userId) ? 'is-following' : ''}`} type="button"
                  disabled={followingLoading.has(post.userId)} onClick={() => handleFollowToggle(post)} aria-pressed={followingUsers.has(post.userId)}
                  title={followerCounts.has(post.userId) ? `${followerCounts.get(post.userId)} abonnés` : undefined}>
                  {followingUsers.has(post.userId) ? 'Suivi' : 'Suivre'}
                </button>}
              </div>
              {post.caption && <p className="choose-feed-caption">{post.caption}</p>}
              {!!post.hashtags?.length && <div className="choose-feed-tags">{post.hashtags.slice(0, 3).map((tag) =>
                <span key={tag}>#{tag.replace(/^#/, '')}</span>
              )}</div>}
            </div>
            </>}
          </div>
          );
        })}
      </div>

      {/* Overlay commentaires */}
      {activeCommentsPost && (
        <div className="fixed inset-0 z-[140] bg-black/60 flex items-end justify-center">
          {/* On remonte nettement le panneau pour éviter toute superposition avec la bottom bar */}
          <div className="mb-20 max-h-[72dvh] w-full max-w-md rounded-t-3xl border-t border-white/10 bg-[#050505] p-4">
            <div className="flex items-center justify-between mb-3">
              <h4 className="text-white font-semibold text-sm">
                Commentaires sur la vidéo de @{activeCommentsPost.userName}
              </h4>
              <button
                onClick={closeComments}
                className="text-white/60 text-xs px-2 py-1 rounded-full border border-white/20"
              >
                Fermer
              </button>
            </div>
            {/* Liste des commentaires */}
            <div className="mb-4 h-[42dvh] overflow-y-auto custom-scrollbar space-y-4 pr-1">
              {commentsLoading && (
                <p className="text-white/50 text-xs">Chargement des commentaires...</p>
              )}
              {!commentsLoading && comments.length === 0 && (
                <p className="text-white/40 text-xs">
                  Pas encore de commentaires. Soyez le premier à réagir !
                </p>
              )}
              {comments.map((c) => (
                <div key={c.id} className="flex items-start gap-2">
                  <div className="w-8 h-8 rounded-full overflow-hidden bg-white/10 flex-shrink-0">
                    {c.userAvatar ? (
                      <img src={c.userAvatar} alt={c.userName} className="w-full h-full object-cover" />
                    ) : (
                      <div className="w-full h-full flex items-center justify-center text-xs text-white/70">
                        {c.userName.charAt(0).toUpperCase()}
                      </div>
                    )}
                  </div>
                  <div className="flex-1">
                    <div className="flex items-center justify-between">
                      <div className="flex flex-col">
                        <span className="text-white text-xs font-semibold">@{c.userName}</span>
                        <span className="text-white/30 text-[10px]">{c.createdAt}</span>
                      </div>
                      <div className="flex items-center gap-1.5">
                        <button
                          onClick={() => {
                            setReplyingToComment(c);
                            setReplyText('');
                          }}
                          className="rounded-full border border-white/15 px-2 py-0.5 text-[10px] font-semibold text-white/55 transition hover:border-[#19DB8A]/50 hover:text-[#19DB8A]"
                        >
                          Répondre
                        </button>
                        <button
                          onClick={() => handleLikeComment(c)}
                          className={`flex items-center gap-1 px-2 py-0.5 rounded-full border ${
                            likedComments.has(c.id)
                              ? 'border-[#19DB8A] text-[#19DB8A]'
                              : 'border-white/20 text-white/60'
                          } text-[10px]`}
                        >
                          <Heart
                            size={12}
                            className={likedComments.has(c.id) ? 'fill-current' : ''}
                          />
                          <span>{normalizeEngagementCount(c.likes)}</span>
                        </button>
                      </div>
                    </div>
                    <p className="text-white/80 text-xs mt-0.5">{c.text}</p>
                    {userId && c.userId !== userId && activeCommentsPost?.docPath && !c.id.startsWith("local-") && <button type="button" className="text-[10px] text-white/55" onClick={() => setReportComment({...c, docPath:activeCommentsPost.docPath+"/comments/"+c.id})}>Signaler le commentaire</button>}
                    {Boolean(c.replies?.length) && (
                      <div className="mt-2 space-y-2 border-l border-white/10 pl-3">
                        {(c.replies || []).map((reply) => (
                          <div key={reply.id} className="flex gap-2">
                            <div className="h-6 w-6 flex-shrink-0 overflow-hidden rounded-full bg-white/10">
                              {reply.userAvatar ? (
                                <img src={reply.userAvatar} alt={reply.userName} className="h-full w-full object-cover" />
                              ) : (
                                <div className="flex h-full w-full items-center justify-center text-[10px] text-white/60">
                                  {reply.userName.charAt(0).toUpperCase()}
                                </div>
                              )}
                            </div>
                            <div className="min-w-0 flex-1 rounded-2xl bg-white/[0.04] px-3 py-2">
                              <div className="flex items-center gap-2">
                                <span className="truncate text-[11px] font-semibold text-white/90">@{reply.userName}</span>
                                <span className="text-[9px] text-white/28">{reply.createdAt}</span>
                              </div>
                              <p className="mt-0.5 text-[11px] leading-snug text-white/72">{reply.text}</p>
                              {userId && reply.userId !== userId && activeCommentsPost?.docPath && !reply.id.startsWith("local-") && <button type="button" className="text-[10px] text-white/55" onClick={() => setReportComment({...reply, docPath:activeCommentsPost.docPath+"/comments/"+c.id+"/replies/"+reply.id})}>Signaler la réponse</button>}
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                    {replyingToComment?.id === c.id && (
                      <div className="mt-2 rounded-2xl border border-[#19DB8A]/20 bg-[#19DB8A]/[0.05] p-2">
                        <div className="mb-2 flex items-center justify-between">
                          <span className="text-[10px] font-semibold text-[#19DB8A]">Réponse à @{c.userName}</span>
                          <button
                            onClick={() => {
                              setReplyingToComment(null);
                              setReplyText('');
                            }}
                            className="text-[10px] text-white/45"
                          >
                            Annuler
                          </button>
                        </div>
                        <div className="flex items-center gap-2">
                          <input
                            type="text"
                            value={replyText}
                            onChange={(event) => setReplyText(event.target.value)}
                            onKeyDown={(event) => {
                              if (event.key === 'Enter' && replyText.trim()) {
                                handleSendReply(c);
                              }
                            }}
                            placeholder="Écrire une réponse..."
                            className="min-w-0 flex-1 rounded-full border border-white/15 bg-black/40 px-3 py-1.5 text-xs text-white outline-none"
                          />
                          <button
                            onClick={() => handleSendReply(c)}
                            disabled={!replyText.trim() || sendingReply}
                            className="rounded-full bg-[#19DB8A] px-3 py-1.5 text-[11px] font-bold text-black disabled:opacity-40"
                          >
                            Répondre
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              ))}
            </div>
            {/* Champ de saisie bien détaché de la barre de navigation */}
            <div className="flex items-center gap-2 pt-1">
              <input
                type="text"
                value={newComment}
                onChange={(e) => setNewComment(e.target.value)}
                placeholder="Écrire un commentaire..."
                className="flex-1 bg-black/40 border border-white/15 rounded-full px-3 py-1.5 text-xs text-white outline-none"
              />
              <button
                onClick={handleSendComment}
                disabled={!newComment.trim() || !activeCommentsPost?.docPath}
                className="px-3 py-1.5 bg-[#19DB8A] rounded-full text-xs font-semibold text-black disabled:opacity-40"
              >
                Envoyer
              </button>
            </div>
          </div>
        </div>
      )}

      <ReportSheet
        open={!!reportPost || !!reportComment}
        onClose={() => {setReportPost(null);setReportComment(null);const blocked=getBlockedUsers(userId);setComments(prev=>prev.filter(c=>!blocked.has(c.userId)).map(c=>({...c,replies:c.replies?.filter(r=>!blocked.has(r.userId))})));}}
        reporterId={userId}
        targetUserId={reportComment?.userId ?? reportPost?.userId}
        targetUserName={reportComment?.userName ?? reportPost?.userName}
        contentId={reportComment?.id ?? reportPost?.id}
        contentPath={reportComment?.docPath ?? reportPost?.docPath}
        contentUrl={reportPost?.url}
      />
    </div>
  );
};

export default HomeChoosePage;
