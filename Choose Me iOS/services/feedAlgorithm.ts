import type { FeedPost } from '../types';
import { normalizeEngagementCount } from '../utils/engagement';

/**
 * ChooseMe's own sports recommendation model. Uses only explicit interests and
 * bounded, in-memory feedback from the current account and real post metadata.
 * No inferred sensitive attributes, external counters or tracking writes.
 */
export type FeedInterestEvent = 'qualified-watch' | 'skip' | 'like' | 'unlike' | 'follow' | 'unfollow' | 'comment' | 'share';
export interface FeedInterestState {
  readonly ownerId: string;
  readonly sportScores: ReadonlyMap<string, number>;
}
export interface FeedAlgorithmOptions {
  userId?: string;
  followingUsers?: ReadonlySet<string>;
  recentlySeenVideos?: ReadonlySet<string>;
  profileInterests?: readonly string[];
  profileRole?: string;
  interestState?: FeedInterestState;
  sessionSeed?: string | number;
  nowMs?: number;
}
const LIMIT = 12;
const MAX_SIGNALS = 24;
const bounded = (n: number, low: number, high: number) => Number.isFinite(n) ? Math.max(low, Math.min(high, n)) : 0;
const normalizedText = (str: unknown) => String(str ?? '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
const matchPhrase = (text: string, term: string) => !!term && (' ' + text + ' ').includes(' ' + term + ' ');
const SPORTS: ReadonlyArray<readonly [string, readonly string[]]> = [
  ['football',['football','foot','soccer','futsal','football feminin']],
  ['basketball',['basketball','basket','basket ball','3x3','nba','handibasket']],
  ['tennis',['tennis']], ['table tennis',['tennis de table','table tennis','ping pong']],
  ['volleyball',['volleyball','volley','volley ball']],
  ['handball',['handball','hand ball']], ['rugby',['rugby']],
  ['athletisme',['athletisme','athletics','sprint','sprinter','marathon','course a pied']],
  ['natation',['natation','swimming','nage']], ['boxe',['boxe','boxing']],
  ['judo',['judo']], ['karate',['karate']], ['taekwondo',['taekwondo']],
  ['mma',['mma','mixed martial arts']], ['lutte',['lutte','wrestling']],
  ['cyclisme',['cyclisme','cycling','velo']], ['gymnastique',['gymnastique','gymnastics']],
  ['fitness',['fitness','musculation','bodybuilding']], ['golf',['golf']],
  ['escrime',['escrime','fencing']], ['badminton',['badminton']],
  ['cricket',['cricket']], ['hockey',['hockey']], ['baseball',['baseball']],
  ['canoe kayak',['canoe','kayak']], ['esport',['esport','e sport','esports']],
  ['danse sportive',['danse sportive','dance sport']],
];
const allText = (post: FeedPost) => normalizedText([...(post.hashtags || []), post.caption || ''].join(' '));

/** Firestore paths are unique. Older local objects use author + id, not id alone. */
export function getFeedPostKey(post: FeedPost): string {
  return post.docPath?.trim() || ('legacy:' + post.userId + ':' + post.id);
}
export function getFeedPostSports(post: FeedPost): string[] {
  const text = allText(post);
  return SPORTS.filter(([canonical, aliases]) =>
    // Table tennis should not implicitly count as lawn tennis.
    !(canonical === 'tennis' && matchPhrase(text,'tennis de table') && !matchPhrase(text.replace(/tennis de table/g,''),'tennis')) &&
    aliases.some(alias => matchPhrase(text, alias))
  ).map(([canonical]) => canonical);
}
function preferenceTopics(interests: readonly string[]): Set<string> {
  const terms = new Set<string>();
  for (const raw of interests) {
    const term = normalizedText(raw);
    if (!term || term.length > 70) continue;
    terms.add(term);
    for (const [canonical, aliases] of SPORTS) {
      if (aliases.includes(term) || canonical === term) terms.add(canonical);
    }
    if (terms.size >= 32) break;
  }
  return terms;
}
export function createFeedInterestState(ownerId: string): FeedInterestState {
  return { ownerId, sportScores: new Map() };
}
function touchBounded(map: ReadonlyMap<string, number>, key: string, delta: number): Map<string, number> {
  const result = new Map(map);
  const updated = bounded((result.get(key) || 0) + delta, -LIMIT, LIMIT);
  result.delete(key);
  if (updated) result.set(key, updated);
  while (result.size > MAX_SIGNALS) {
    const oldest = result.keys().next().value;
    if (!oldest) break;
    result.delete(oldest);
  }
  return result;
}
/** Persist only whitelisted sports and bounded aggregate scores, never post/author identities. */
export interface SerializedFeedInterests { ownerId: string; topics: Record<string, number>; }
const KNOWN_SPORTS = new Set(SPORTS.map(([sport]) => sport));
export function serializeFeedInterests(state: FeedInterestState): SerializedFeedInterests {
  const topics: Record<string, number> = {};
  for (const [sport, score] of state.sportScores) {
    if (Object.keys(topics).length >= MAX_SIGNALS) break;
    if (KNOWN_SPORTS.has(sport) && typeof score === 'number' && Number.isFinite(score) && score !== 0) {
      topics[sport] = bounded(score,-LIMIT,LIMIT);
    }
  }
  return { ownerId: state.ownerId, topics };
}
export function restoreFeedInterestState(ownerId: string, raw: unknown): FeedInterestState {
  const empty = createFeedInterestState(ownerId);
  if (!ownerId || !raw || typeof raw !== 'object' || Array.isArray(raw)) return empty;
  const data = raw as Partial<SerializedFeedInterests>;
  if (data.ownerId !== ownerId || !data.topics || typeof data.topics !== 'object' || Array.isArray(data.topics)) return empty;
  const result = new Map<string,number>();
  for (const [sport, score] of Object.entries(data.topics)) {
    if (result.size >= MAX_SIGNALS) break;
    if (KNOWN_SPORTS.has(sport) && typeof score === 'number' && Number.isFinite(score) && score !== 0) {
      result.set(sport,bounded(score,-LIMIT,LIMIT));
    }
  }
  return { ownerId, sportScores: result };
}
/**
 * Feed truthful, completed interactions once per view/action (UI controls the
 * event lifecycle). Only sports are accumulated; no raw IDs or viewing times.
 * Unlike/unfollow act as inverse signals when the corresponding UI toggle changes.
 */
export function recordFeedInterest(state: FeedInterestState, ownerId: string, post: FeedPost, event: FeedInterestEvent): FeedInterestState {
  if (!ownerId || ownerId !== state.ownerId) return state;
  const scores: Record<FeedInterestEvent, number> = {
    'qualified-watch': 2, skip: -1.5, like: 4, unlike: -4,
    follow: 5, unfollow: -5, comment: 2.5, share: 2.5
  };
  const delta = scores[event];
  if (!Number.isFinite(delta)) return state;
  const topics = getFeedPostSports(post);
  if (!topics.length) return state;
  let sports = state.sportScores;
  for (const sport of topics) sports = touchBounded(sports, sport, delta);
  return { ownerId: state.ownerId, sportScores: sports };
}
function stableNoise(seed: string, key: string): number {
  let hash = 2166136261;
  const input = seed + ':' + key;
  for (let i=0; i<input.length; i++) hash = Math.imul(hash ^ input.charCodeAt(i), 16777619);
  return (hash >>> 0) / 4294967296;
}
function engagement(post: FeedPost): number {
  const likes = bounded(normalizeEngagementCount(post.likes),0,1e6);
  const comments = bounded(normalizeEngagementCount(post.comments),0,1e6);
  const shares = bounded(normalizeEngagementCount(post.shares),0,1e6);
  return Math.min(18, 3.2 * Math.log1p(likes + 2 * comments + 3 * shares));
}
function freshness(post: FeedPost, now: number): number {
  const then = Date.parse(post.createdAt);
  if (!Number.isFinite(then) || then <= 0 || then > now + 300000) return 0;
  const days = Math.max(0, (now - then) / 86400000);
  return 15 * Math.exp(-days / 8);
}
function roleRelevance(role: string | undefined, text: string): number {
  const r = normalizedText(role);
  const themes = ['recruteur','recruiter','scout','club'].includes(r) ?
    ['recrutement','recruitment','scouting','selection','essai sportif','talent'] :
    ['athlete','talent'].includes(r) ? ['entrainement','training','performance','exercice'] :
    ['presse','press','journaliste','media'].includes(r) ? ['actualite','news','reportage','interview'] : [];
  return themes.some(theme => matchPhrase(text,theme)) ? 4 : 0;
}
interface RankEntry { post: FeedPost; key: string; sports: string[]; score: number; seen: boolean; noise: number; }
const compare = (a: string,b: string) => a < b ? -1 : a > b ? 1 : 0;

/**
 * Rank every unique eligible input post. Ranking does not change visibility.
 * Older/seen posts remain discoverable; only repeated Firestore document paths
 * are deduplicated (legacy records use an author-scoped fallback).
 */
export function sortVideosByAlgorithm(videos: FeedPost[], options: FeedAlgorithmOptions = {}): FeedPost[] {
  const now = options.nowMs !== undefined && Number.isFinite(options.nowMs) ? options.nowMs : Date.now();
  const seed = String(options.sessionSeed ?? 'chooseme-sports-feed-v1');
  const following = options.followingUsers || new Set<string>();
  const seen = options.recentlySeenVideos || new Set<string>();
  const preferences = preferenceTopics(options.profileInterests || []);
  const state = options.userId && options.userId === options.interestState?.ownerId ? options.interestState : undefined;
  const unique = new Map<string, FeedPost>();
  for (const post of videos) if (!unique.has(getFeedPostKey(post))) unique.set(getFeedPostKey(post), post);
  const counts = new Map<string, number>();
  for (const post of unique.values()) counts.set(post.userId, (counts.get(post.userId)||0)+1);
  const entries: RankEntry[] = [...unique].map(([key,post]) => {
    const sports = getFeedPostSports(post);
    const text = allText(post);
    const explicit = [...preferences].some(topic => sports.includes(topic) || matchPhrase(text,topic));
    const noise = stableNoise(seed,key);
    const viewed = seen.has(key) || seen.has(post.id); // compatibility with old callers
    const interest = sports.length ? Math.max(...sports.map(s => bounded(state?.sportScores.get(s) || 0,-LIMIT,LIMIT))) : 0;
    const personalized = bounded(interest * 1.4, -16,16);
    const catalogBoost = (counts.get(post.userId)||1) <= 2 ? 4 : 0;
    const score = engagement(post) + freshness(post,now) +
      (explicit ? 23 : 0) + (following.has(post.userId) ? 24 : 0) +
      roleRelevance(options.profileRole,text) + personalized + catalogBoost +
      noise * 3 - (viewed ? 23 : 0);
    return {post,key,sports,score,seen:viewed,noise};
  });
  const result: RankEntry[] = [];
  const exposed = new Map<string,number>();
  while (entries.length) {
    const recent = result.slice(-7);
    const lastTwo = result.slice(-2);
    const anyAlternate = lastTwo.length === 2 && lastTwo[0].post.userId === lastTwo[1].post.userId &&
      entries.some(entry => entry.post.userId !== lastTwo[1].post.userId);
    let bestIndex = -1, bestScore = -Infinity;
    for (let i=0;i<entries.length;i++) {
      const item = entries[i], author = item.post.userId;
      if (anyAlternate && author === lastTwo[1].post.userId) continue;
      const authorRepeat = recent.filter(p => p.post.userId === author).length;
      const sportRepeat = recent.slice(-3).filter(p => item.sports.some(s => p.sports.includes(s))).length;
      // Limited exploration every seventh item; choose as yet unexposed authors.
      const discovery = (result.length+1)%7===0 && !item.seen && !exposed.has(author) ? 9 + item.noise * 2 : 0;
      const adjusted = item.score - authorRepeat * 11 - sportRepeat * 3 + discovery;
      if (adjusted > bestScore || (adjusted === bestScore && (bestIndex < 0 || compare(item.key,entries[bestIndex].key) < 0))) {
        bestIndex=i;bestScore=adjusted;
      }
    }
    if (bestIndex < 0) bestIndex=0;
    const [item] = entries.splice(bestIndex,1);
    result.push(item);
    exposed.set(item.post.userId,(exposed.get(item.post.userId)||0)+1);
  }
  return result.map(item=>item.post);
}

/** Legacy hook retained for source compatibility; no logging/tracking side effects. */
export function updateVideoScore(_video: FeedPost, _interaction: 'like' | 'comment' | 'share' | 'skip'): void {}
