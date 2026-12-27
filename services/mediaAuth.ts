import { Capacitor } from "@capacitor/core";
import { getFirebaseAuth } from "./firebase";

export async function mediaAuthHeaders(expectedUid?: string): Promise<Record<string,string>> {
  const user = getFirebaseAuth().currentUser;
  if (!user || (expectedUid && user.uid !== expectedUid)) throw new Error("Connectez-vous pour continuer.");
  const token = await user.getIdToken();
  if (getFirebaseAuth().currentUser?.uid !== user.uid) throw new Error("Session modifiée.");
  return { Authorization: `Bearer ${token}` };
}

export const PUBLIC_APP_ORIGIN = "https://choosemeapp.gtsarlu.com";
export function isNativeMediaClient(): boolean { return Capacitor.isNativePlatform(); }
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
  if (path !== "/api/cloudinary/sign-upload") throw new Error("Cette opération média serveur n’est pas disponible sur Android.");
  return PUBLIC_APP_ORIGIN + path;
}
export function publicShareUrl(route: string): string {
  if (!/^\/(video|athlete)\/[^/?#]+$/.test(route)) throw new Error("Lien public invalide.");
  return PUBLIC_APP_ORIGIN + "/#" + route;
}
type SignedImageUpload = { cloudName:string;apiKey:string;signature:string;timestamp:number;folder:string;publicId:string;resourceType:"image"|"video" };
export function validateSignedUpload(value: unknown, uid: string, kind: "image"|"video", scope?: "reportage"): boolean {
  const v=value as Partial<SignedImageUpload> | null;
  const folder=scope==="reportage" ? `choose-me/reportages/${uid}` : kind==="video" ? `choose-me/performances/${uid}` : `choose-me/profiles/${uid}`;
  return !!v && v.resourceType===kind && /^[a-zA-Z0-9_-]{1,80}$/.test(v.cloudName||"") &&
    /^\d{5,40}$/.test(v.apiKey||"") && /^[a-fA-F0-9]{40,64}$/.test(v.signature||"") &&
    Number.isInteger(v.timestamp) && Math.abs(Date.now()/1000-Number(v.timestamp))<600 &&
    v.folder===folder && /^[A-Za-z0-9_-]{1,128}$/.test(v.publicId||"");
}
export async function uploadSignedProfileImage(file: File, uid: string): Promise<string> {
  if (!file.type.startsWith("image/") || file.size<1 || file.size>10*1024*1024) throw new Error("Image invalide (maximum 10 Mo).");
  const res = await fetch(mediaApiUrl("/api/cloudinary/sign-upload"), {
    method:"POST",redirect:"error", headers:{"Content-Type":"application/json",...await mediaAuthHeaders(uid)},
    body:JSON.stringify({userId:uid,resourceType:"image"})
  });
  const signed = await res.json().catch(()=>null) as SignedImageUpload|null;
  if (!res.ok || !validateSignedUpload(signed,uid,"image") || !signed) throw new Error("Signature Cloudinary invalide.");
  const data = new FormData();
  data.append("file",file,file.name||"profile.jpg");data.append("api_key",signed.apiKey);
  data.append("timestamp",String(signed.timestamp));data.append("signature",signed.signature);
  data.append("folder",signed.folder);data.append("public_id",signed.publicId);data.append("overwrite","false");
  // Firebase bearer never leaves the allowlisted application API.
  const uploaded = await fetch(`https://api.cloudinary.com/v1_1/${signed.cloudName}/image/upload`,{method:"POST",redirect:"error",body:data});
  const payload = await uploaded.json().catch(()=>null);
  const publicId = `${signed.folder}/${signed.publicId}`;
  if (!uploaded.ok || payload?.resource_type!=="image" || payload?.public_id!==publicId) throw new Error("Image Cloudinary non confirmée.");
  const mediaUrl = new URL(payload.secure_url);
  if (mediaUrl.origin!=="https://res.cloudinary.com" || !mediaUrl.pathname.startsWith(`/${signed.cloudName}/image/upload/`)) throw new Error("URL image invalide.");
  return `https://res.cloudinary.com/${signed.cloudName}/image/upload/w_720,h_720,c_fill,g_auto/q_auto,f_auto/${publicId}`;
}
