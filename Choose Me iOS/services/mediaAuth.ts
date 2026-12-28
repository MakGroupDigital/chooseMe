import { Capacitor } from "@capacitor/core";
import { getFirebaseAuth } from "./firebase";
import { confirmedCloudinaryMedia, validateSignedUpload, validMediaUid, type MediaKind, type MediaScope, type SignedMediaUpload } from "./mediaUploadContract";
export { validateSignedUpload, confirmedCloudinaryMedia } from "./mediaUploadContract";

export function assertMediaSession(expectedUid: string) {
  const user = getFirebaseAuth().currentUser;
  if (!validMediaUid(expectedUid) || !user || user.uid !== expectedUid) throw new Error("Session média invalide.");
  return user;
}

const isTauriMediaClient = () => typeof window !== "undefined" && Boolean((window as any).__TAURI_INTERNALS__);

export async function mediaAuthHeaders(expectedUid?: string): Promise<Record<string,string>> {
  const user = getFirebaseAuth().currentUser;
  if (!user || (expectedUid && user.uid !== expectedUid)) throw new Error("Connectez-vous pour continuer.");
  const token = await user.getIdToken();
  if (getFirebaseAuth().currentUser !== user) throw new Error("Session modifiée.");
  return { Authorization: `Bearer ${token}` };
}

export const PUBLIC_APP_ORIGIN = "https://choosemeapp.gtsarlu.com";
export function isNativeMediaClient(): boolean { return Capacitor.isNativePlatform() || isTauriMediaClient(); }
export function isLocalMediaBackend(): boolean {
  return !isNativeMediaClient() && typeof window!=="undefined" &&
    ["http://localhost:3001","http://127.0.0.1:3001"].includes(window.location.origin);
}
const WEB_MEDIA_PATHS = new Set(["/api/cloudinary/sign-upload","/api/cloudinary/delete-media","/api/cloudinary/remote-video","/api/performance-media","/api/profile-image","/api/reportage-media"]);
export function mediaApiUrl(path: string): string {
  if (!WEB_MEDIA_PATHS.has(path)) throw new Error("Route média invalide.");
  if (!isNativeMediaClient()) {
    if (path!=="/api/cloudinary/sign-upload" && !isLocalMediaBackend()) throw new Error("Cette opération média serveur n’est pas encore disponible en ligne.");
    return path;
  }
  if (isTauriMediaClient()) throw new Error("Cette opération média n’est pas autorisée sur iOS.");
  if (path !== "/api/cloudinary/sign-upload") throw new Error("Cette opération média serveur n’est pas disponible sur Android.");
  return PUBLIC_APP_ORIGIN + path;
}
export function publicShareUrl(route: string): string {
  if (!/^\/(video|athlete)\/[^/?#]+$/.test(route)) throw new Error("Lien public invalide.");
  return PUBLIC_APP_ORIGIN + "/#" + route;
}
/**
 * Native iOS uses one narrow IPC command (fixed HTTPS production endpoint).
 * The existing Cloudinary direct upload remains separate and never receives
 * the Firebase bearer. Web/Android use the existing standard fetch path.
 */
export async function requestSignedUpload<K extends MediaKind>(
  uid: string, kind: K, scope?: MediaScope
): Promise<SignedMediaUpload<K>> {
  const session = assertMediaSession(uid);
  const token = await session.getIdToken();
  if (getFirebaseAuth().currentUser !== session) throw new Error("Session modifiée.");
  let value: unknown;
  if (isTauriMediaClient()) {
    const { invoke } = await import('@tauri-apps/api/core');
    if (getFirebaseAuth().currentUser !== session) throw new Error("Session modifiée.");
    try {
      value = await invoke('sign_media_upload', { uid, resourceType: kind, scope: scope ?? null, token });
    } catch (error) {
      throw new Error(typeof error === 'string' ? error : 'Connexion média indisponible.');
    }
  } else {
    const res = await fetch(mediaApiUrl("/api/cloudinary/sign-upload"), {
      method: "POST", redirect: "error",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify({ userId: uid, resourceType: kind, ...(scope ? { scope } : {}) })
    });
    if (!res.ok) throw new Error("Impossible de préparer l’envoi du média.");
    value = await res.json().catch(() => null);
  }
  if (getFirebaseAuth().currentUser !== session) throw new Error("Session modifiée.");
  if (!validateSignedUpload(value, uid, kind, scope)) throw new Error("Signature Cloudinary invalide.");
  return value;
}

export async function uploadSignedProfileImage(file: File, uid: string): Promise<string> {
  if (!file.type.startsWith("image/") || file.size<1 || file.size>10*1024*1024) throw new Error("Image invalide (maximum 10 Mo).");
  const session = assertMediaSession(uid);
  const signed = await requestSignedUpload(uid, "image");
  if (getFirebaseAuth().currentUser !== session) throw new Error("Session modifiée.");
  const data = new FormData();
  data.append("file",file,file.name||"profile.jpg");data.append("api_key",signed.apiKey);
  data.append("timestamp",String(signed.timestamp));data.append("signature",signed.signature);
  data.append("folder",signed.folder);data.append("public_id",signed.publicId);data.append("overwrite","false");
  // Firebase bearer never leaves the allowlisted application API.
  const uploaded = await fetch(`https://api.cloudinary.com/v1_1/${signed.cloudName}/image/upload`,{method:"POST",redirect:"error",body:data});
  const payload = await uploaded.json().catch(()=>null);
  const publicId = `${signed.folder}/${signed.publicId}`;
  if (!uploaded.ok || getFirebaseAuth().currentUser !== session) throw new Error("Image Cloudinary non confirmée.");
  confirmedCloudinaryMedia(payload, signed);
  return `https://res.cloudinary.com/${signed.cloudName}/image/upload/w_720,h_720,c_fill,g_auto/q_auto,f_auto/${publicId}`;
}
