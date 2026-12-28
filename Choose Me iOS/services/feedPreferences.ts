import { createFeedInterestState, restoreFeedInterestState, serializeFeedInterests, type FeedInterestState } from './feedAlgorithm';

export const FEED_PREFERENCES_EVENT = 'chooseme:feed-preferences';
export const FEED_SPORT_CHOICES = [
  { key: 'football', label: 'Football' }, { key: 'basketball', label: 'Basketball' },
  { key: 'athletisme', label: 'Athlétisme' }, { key: 'tennis', label: 'Tennis' },
  { key: 'volleyball', label: 'Volleyball' }, { key: 'natation', label: 'Natation' },
  { key: 'boxe', label: 'Boxe' }, { key: 'cyclisme', label: 'Cyclisme' },
  { key: 'handball', label: 'Handball' }, { key: 'rugby', label: 'Rugby' },
  { key: 'fitness', label: 'Fitness' }, { key: 'judo', label: 'Judo' }
] as const;
const topics = new Set<string>(FEED_SPORT_CHOICES.map(item => item.key));
export interface FeedPreferences {
  ownerId: string;
  enabled: boolean;
  interests: string[];
  state: FeedInterestState;
}
const blank = (uid: string): FeedPreferences => ({
  ownerId: uid, enabled: true, interests: [], state: createFeedInterestState(uid)
});
const keyFor = (uid: string) => 'chooseme:local-feed:v1:' + encodeURIComponent(uid);
const cleanTopics = (input: unknown) => Array.isArray(input)
  ? [...new Set<string>(input.filter((x): x is string => typeof x === 'string' && topics.has(x)))].slice(0, 8)
  : [];
export function loadFeedPreferences(uid: string): FeedPreferences {
  if (!uid) return blank('');
  try {
    const raw = JSON.parse(localStorage.getItem(keyFor(uid)) || 'null');
    if (!raw || raw.ownerId !== uid) return blank(uid);
    return { ownerId: uid, enabled: raw.enabled !== false,
      interests: cleanTopics(raw.interests),
      state: raw.enabled === false ? createFeedInterestState(uid) : restoreFeedInterestState(uid, raw.learned) };
  } catch { return blank(uid); }
}
// Persist only explicit sports and bounded aggregated sports interests, never view logs,
// content IDs, captions, author IDs, contact information or data for another account.
export function saveFeedPreferences(uid: string, prefs: FeedPreferences, notify = true): boolean {
  if (!uid || prefs.ownerId !== uid || prefs.state.ownerId !== uid) return false;
  try {
    const safe = { ownerId: uid, enabled: prefs.enabled === true, interests: cleanTopics(prefs.interests),
      learned: serializeFeedInterests(prefs.enabled ? prefs.state : createFeedInterestState(uid)) };
    localStorage.setItem(keyFor(uid), JSON.stringify(safe));
    if (notify) window.dispatchEvent(new CustomEvent(FEED_PREFERENCES_EVENT, { detail: { ownerId: uid } }));
    return true;
  } catch { return false; }
}
export function resetFeedPreferences(uid: string): FeedPreferences {
  const next = blank(uid);
  saveFeedPreferences(uid, next);
  return next;
}
