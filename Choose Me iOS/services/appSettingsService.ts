export type AppTheme = 'dark' | 'light' | 'system';
export type AppLanguage = 'fr' | 'en';

export interface AppSettings {
  notificationsLikes: boolean;
  notificationsComments: boolean;
  notificationsFollows: boolean;
  profilePublic: boolean;
  showOnlineStatus: boolean;
  autoplayVideos: boolean;
  dataSaver: boolean;
  language: AppLanguage;
  theme: AppTheme;
}

// Preferences are device-local and isolated by the authenticated Firebase UID.
export const SETTINGS_STORAGE_KEY = 'chooseme:app-settings:v2:';
export const SETTINGS_EVENT = 'chooseme:settings-changed';
let activeOwner = '';

export const defaultAppSettings: AppSettings = {
  notificationsLikes: true, notificationsComments: true, notificationsFollows: true,
  profilePublic: true, showOnlineStatus: true,
  autoplayVideos: true, dataSaver: false, language: 'fr', theme: 'dark'
};
const keyFor = (uid: string) => SETTINGS_STORAGE_KEY + encodeURIComponent(uid);
const boolKeys = ['notificationsLikes', 'notificationsComments', 'notificationsFollows', 'autoplayVideos', 'dataSaver'] as const;
export function normalizeAppSettings(input: unknown): AppSettings {
  const next = { ...defaultAppSettings };
  if (!input || typeof input !== 'object') return next;
  const raw = input as Record<string, unknown>;
  for (const key of boolKeys) if (typeof raw[key] === 'boolean') next[key] = raw[key] as boolean;
  if (raw.theme === 'dark' || raw.theme === 'light' || raw.theme === 'system') next.theme = raw.theme;
  // Full application has French strings only. Do not advertise a fake English translation.
  return next;
}
export function loadAppSettings(uid = activeOwner): AppSettings {
  if (!uid) return { ...defaultAppSettings };
  try {
    const raw = JSON.parse(localStorage.getItem(keyFor(uid)) || 'null');
    return raw?.ownerId === uid ? normalizeAppSettings(raw.settings) : { ...defaultAppSettings };
  } catch { return { ...defaultAppSettings }; }
}
function announce(next: AppSettings): void {
  applyTheme(next.theme);
  applyLanguage(next.language);
  window.dispatchEvent(new CustomEvent(SETTINGS_EVENT, { detail: { ownerId: activeOwner, settings: next } }));
}
export function setSettingsOwner(uid: string): void {
  activeOwner = uid || '';
  announce(loadAppSettings());
}
export function saveAppSettings(next: AppSettings, uid = activeOwner): boolean {
  if (!uid || uid !== activeOwner) return false;
  const safe = normalizeAppSettings(next);
  try { localStorage.setItem(keyFor(uid), JSON.stringify({ ownerId: uid, settings: safe })); }
  catch { return false; }
  announce(safe);
  return true;
}
export function notificationEnabled(type: string, settings: AppSettings): boolean {
  if (type === 'like') return settings.notificationsLikes;
  if (type === 'comment' || type === 'reply') return settings.notificationsComments;
  if (type === 'follow') return settings.notificationsFollows;
  return true; // messages and unrecognized essential notices are never filtered by social switches
}
export function applyTheme(theme: AppTheme): void {
  if (typeof document === 'undefined') return;
  const resolvedTheme = theme === 'system'
    ? (window.matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark') : theme;
  document.documentElement.setAttribute('data-theme', resolvedTheme);
  document.documentElement.style.colorScheme = resolvedTheme;
}
export function applyLanguage(_language: AppLanguage): void {
  if (typeof document !== 'undefined') document.documentElement.lang = 'fr';
}

// This policy controls DOM/media requests, not a claimed amount of bandwidth saved.
export function feedMediaPolicy(index: number, visibleIndex: number, autoplay: boolean, dataSaver: boolean) {
  const visible = index === visibleIndex;
  const near = Math.abs(index - visibleIndex) <= 1;
  return {
    mount: near && (!dataSaver || visible),
    autoplay: visible && autoplay,
    preload: (dataSaver || !autoplay) ? (visible ? 'metadata' : 'none') : (visible || index === visibleIndex + 1 ? 'auto' : 'metadata')
  } as const;
}
export async function toggleVisibleVideo(video: Pick<HTMLVideoElement, 'paused' | 'play' | 'pause'>, index: number, visibleIndex: number): Promise<boolean> {
  if (index !== visibleIndex) return false;
  if (!video.paused) { video.pause(); return false; }
  try { await video.play(); return true; } catch { return false; }
}
