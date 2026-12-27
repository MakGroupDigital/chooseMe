import { verify } from "node:crypto";

// Firebase ID tokens are verified against Google public certificates, never
// against client-supplied claims or a caller-supplied project.
const project = process.env.VITE_FIREBASE_PROJECT_ID || process.env.FIREBASE_PROJECT_ID || "choose-me-l1izsi";
const certURL = "https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com";
let cache = { certs: {}, expires: 0 };
let pending;
const validSegment = (s) => typeof s === "string" && /^[A-Za-z0-9_-]{1,128}$/.test(s);
async function certificates() {
  if (Date.now() < cache.expires) return cache.certs;
  if (!pending) pending = (async () => {
    const response = await fetch(certURL, { signal: AbortSignal.timeout(10000) });
    if (!response.ok) throw new Error("Firebase certificate lookup failed");
    const certs = await response.json();
    const ttl = Number((response.headers.get("cache-control") || "").match(/max-age=(\d+)/)?.[1] || 60);
    cache = { certs, expires: Date.now() + Math.max(1, Math.min(ttl, 86400)) * 1000 };
    return certs;
  })().finally(() => pending = undefined);
  return pending;
}
export async function authenticateMediaRequest(req) {
  const value = req.headers?.authorization;
  if (typeof value !== "string" || value.length > 16000 || !value.startsWith("Bearer ")) return null;
  const token = value.slice(7);
  const parts = token.split(".");
  if (parts.length !== 3 || parts.some(p => !/^[A-Za-z0-9_-]+$/.test(p))) return null;
  try {
    const header = JSON.parse(Buffer.from(parts[0], "base64url"));
    const body = JSON.parse(Buffer.from(parts[1], "base64url"));
    const now = Math.floor(Date.now()/1000);
    if (header.alg !== "RS256" || typeof header.kid !== "string" || !validSegment(body.sub) ||
        body.aud !== project || body.iss !== `https://securetoken.google.com/${project}` ||
        !Number.isFinite(body.exp) || body.exp <= now || !Number.isFinite(body.iat) ||
        body.iat > now+60 || !Number.isFinite(body.auth_time) || body.auth_time > now+60 ||
        body.exp <= body.iat) return null;
    const cert = (await certificates())[header.kid];
    if (typeof cert !== "string" || !verify("RSA-SHA256", Buffer.from(parts[0]+"."+parts[1]), cert, Buffer.from(parts[2],"base64url"))) return null;
    return { uid: body.sub, token };
  } catch { return null; }
}
export async function requireMediaAuth(req,res,next) {
  const actor = await authenticateMediaRequest(req);
  if (!actor) return res.status(401).json({error:"Authentication required"});
  req.mediaActor = actor;
  return next();
}
export function mediaOwner(req, value) {
  return !value || value === req.mediaActor?.uid ? req.mediaActor?.uid || null : null;
}
export function ownsMedia(publicId, uid) {
  if (typeof publicId !== "string" || !validSegment(uid) || publicId.length > 512) return false;
  const p = publicId.split("/");
  if (p.some(s=>!validSegment(s))) return false;
  return p[0] === "choose-me" && (
    (p.length === 4 && ["performances","profiles","reportages"].includes(p[1]) && p[2] === uid) ||
    (p.length === 5 && p[1] === "migrated" && ["publication","performances","reportage"].includes(p[2]) && p[3] === uid)
  );
}
export async function isMediaAdmin(actor) {
  if (!actor?.uid || !actor.token) return false;
  try {
    const response = await fetch(`https://firestore.googleapis.com/v1/projects/${encodeURIComponent(project)}/databases/(default)/documents/users/${encodeURIComponent(actor.uid)}`, {
      headers: {Authorization:`Bearer ${actor.token}`}, signal: AbortSignal.timeout(10000)
    });
    if (!response.ok) return false;
    const fields = (await response.json()).fields || {};
    return fields.isAdmin?.booleanValue === true || fields.role?.stringValue === "admin" || fields.type?.stringValue === "admin";
  } catch { return false; }
}
export function validLegacyMediaURL(value) {
  try {
    const u = new URL(value);
    const bucket = u.pathname.match(/^\/v0\/b\/([^/]+)\/o\/.+/)?.[1];
    const expected = process.env.VITE_FIREBASE_STORAGE_BUCKET || `${project}.firebasestorage.app`;
    return u.protocol === "https:" && u.hostname === "firebasestorage.googleapis.com" && !u.port &&
      !u.username && !u.password && [expected,`${project}.appspot.com`].includes(bucket);
  } catch {return false;}
}
