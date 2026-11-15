#!/usr/bin/env node
/**
 * Migration Firebase Storage -> Cloudinary des médias de Choose-Me.
 *
 * Parcourt users/{uid}/publication, users/{uid}/performances et reportage.
 * Chaque URL firebasestorage.googleapis.com trouvée (même dans un tableau ou un objet)
 * est envoyée sur Cloudinary, puis le document Firestore est mis à jour avec l'URL Cloudinary.
 * L'ancienne URL est conservée dans `legacyFirebaseStorageUrls` (retour arrière possible).
 *
 * Idempotent : le public_id Cloudinary est dérivé du chemin du fichier Firebase,
 * donc relancer le script réutilise les fichiers déjà envoyés.
 *
 * Usage :
 *   MIGRATION_EMAIL=... MIGRATION_PASSWORD=... node scripts/migrate-storage-to-cloudinary.mjs           # simulation
 *   MIGRATION_EMAIL=... MIGRATION_PASSWORD=... node scripts/migrate-storage-to-cloudinary.mjs --apply   # migration réelle
 * Options : --limit=N (nb max de documents à traiter), --only=publication|performances|reportage
 *
 * Le compte utilisé doit être administrateur (droit d'écriture sur les publications des autres utilisateurs).
 */
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'fs';
import { createHash } from 'crypto';
import { dirname, join } from 'path';
import { fileURLToPath } from 'url';
import { initializeApp } from 'firebase/app';
import { getAuth, signInWithEmailAndPassword } from 'firebase/auth';
import { getFirestore, collection, collectionGroup, getDocs, doc, updateDoc, serverTimestamp } from 'firebase/firestore';
import { v2 as cloudinary } from 'cloudinary';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const APPLY = args.includes('--apply');
const LIMIT = Number((args.find((a) => a.startsWith('--limit=')) || '').split('=')[1]) || Infinity;
const ONLY = (args.find((a) => a.startsWith('--only=')) || '').split('=')[1] || '';
const CONCURRENCY = 3;

// ---------- Configuration ----------
const loadEnv = (file) => {
  const p = join(root, file);
  if (!existsSync(p)) return;
  for (const line of readFileSync(p, 'utf8').split(/\r?\n/)) {
    const t = line.trim();
    if (!t || t.startsWith('#') || !t.includes('=')) continue;
    const i = t.indexOf('=');
    const k = t.slice(0, i).trim();
    if (process.env[k] === undefined) process.env[k] = t.slice(i + 1).trim().replace(/^['"]|['"]$/g, '');
  }
};
loadEnv('.env.local');
loadEnv('.env.production');

const cloudinaryUrl = process.env.CLOUDINARY_URL || '';
const m = cloudinaryUrl.match(/^cloudinary:\/\/<?([^:>]+)>?:<?([^@>]+)>?@(.+)$/);
if (!m) {
  console.error('❌ CLOUDINARY_URL manquant ou invalide (.env.local).');
  process.exit(1);
}
cloudinary.config({ api_key: m[1], api_secret: m[2], cloud_name: m[3], secure: true });

const { MIGRATION_EMAIL, MIGRATION_PASSWORD } = process.env;

const app = initializeApp({
  apiKey: process.env.VITE_FIREBASE_API_KEY,
  authDomain: process.env.VITE_FIREBASE_AUTH_DOMAIN,
  projectId: process.env.VITE_FIREBASE_PROJECT_ID,
  storageBucket: process.env.VITE_FIREBASE_STORAGE_BUCKET,
  messagingSenderId: process.env.VITE_FIREBASE_MESSAGING_SENDER_ID,
  appId: process.env.VITE_FIREBASE_APP_ID,
});
const auth = getAuth(app);
const db = getFirestore(app);

// ---------- Utilitaires ----------
const isFirebaseUrl = (v) => typeof v === 'string' && v.includes('firebasestorage.googleapis.com');
const safe = (v) => String(v || 'unknown').replace(/[^a-zA-Z0-9_-]/g, '_');
const isPlainObject = (v) => v !== null && typeof v === 'object' && Object.getPrototypeOf(v) === Object.prototype;
const VIDEO_FIELDS = new Set(['postVido', 'videoUrl', 'video_url', 'video', 'postVideo', 'mediaUrl']);

const collectFirebaseUrls = (value, out = new Set()) => {
  if (isFirebaseUrl(value)) out.add(value);
  else if (Array.isArray(value)) value.forEach((v) => collectFirebaseUrls(v, out));
  else if (isPlainObject(value)) {
    Object.values(value).forEach((v) => collectFirebaseUrls(v, out));
  }
  return out;
};

const replaceUrls = (value, map) => {
  if (isFirebaseUrl(value)) return map.get(value) || value;
  if (Array.isArray(value)) return value.map((v) => replaceUrls(v, map));
  if (isPlainObject(value)) {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, replaceUrls(v, map)]));
  }
  return value;
};

const objectPathOf = (url) => {
  try {
    return decodeURIComponent(new URL(url).pathname.split('/o/')[1] || url);
  } catch {
    return url;
  }
};

const uploadCache = new Map();
async function migrateUrl(url, folder) {
  if (uploadCache.has(url)) return uploadCache.get(url);
  const hash = createHash('sha1').update(objectPathOf(url)).digest('hex').slice(0, 20);
  const options = { folder, public_id: hash, overwrite: false, unique_filename: false, timeout: 600000 };

  // Plan B : certains fichiers « .mp4 » sont en réalité des photos (JPEG/PNG/WebP).
  // Cloudinary les refuse via l'URL ; on télécharge, on détecte le vrai type et on envoie le contenu.
  const uploadBySniffing = async () => {
    const res = await fetch(url);
    if (!res.ok) throw new Error(`Téléchargement impossible : ${res.status}`);
    const buffer = Buffer.from(await res.arrayBuffer());
    const head = buffer.subarray(0, 12);
    const isImage =
      (head[0] === 0xff && head[1] === 0xd8) || // JPEG
      head.subarray(0, 4).toString('hex') === '89504e47' || // PNG
      (head.subarray(0, 4).toString() === 'RIFF' && head.subarray(8, 12).toString() === 'WEBP') ||
      head.subarray(0, 3).toString() === 'GIF';
    return new Promise((resolve, reject) => {
      cloudinary.uploader
        .upload_stream({ ...options, resource_type: isImage ? 'image' : 'video' }, (err, r) => (err ? reject(err) : resolve(r)))
        .end(buffer);
    });
  };

  const promise = cloudinary.uploader
    .upload(url, { ...options, resource_type: 'auto' })
    .catch((error) => {
      const message = error?.message || error?.error?.message || String(error);
      if (/Unsupported file type/i.test(message)) return uploadBySniffing();
      throw error;
    })
    .then((r) => ({
      url: r.secure_url,
      publicId: r.public_id,
      resourceType: r.resource_type,
      thumbnailUrl:
        r.resource_type === 'video'
          ? cloudinary.url(r.public_id, { resource_type: 'video', secure: true, format: 'jpg', transformation: [{ start_offset: '0' }, { width: 720, crop: 'scale' }] })
          : '',
      format: r.format,
      duration: r.duration ?? null,
      width: r.width ?? null,
      height: r.height ?? null,
      bytes: r.bytes ?? null,
    }));
  uploadCache.set(url, promise);
  return promise;
}

// ---------- Programme principal ----------
const report = { startedAt: new Date().toISOString(), apply: APPLY, migrated: [], failed: [], skipped: 0 };

async function processDoc(source, snap) {
  const data = snap.data();
  const fields = Object.entries(data).filter(([k, v]) => k !== 'legacyFirebaseStorageUrls' && collectFirebaseUrls(v).size > 0);
  if (fields.length === 0) {
    report.skipped += 1;
    return;
  }

  const ownerId = safe(data.userId || data.ownerId || data.reporterId || snap.ref.parent.parent?.id);
  const folder = `choose-me/migrated/${source}/${ownerId}`;
  const urls = [...new Set(fields.flatMap(([, v]) => [...collectFirebaseUrls(v)]))];

  if (!APPLY) {
    report.migrated.push({ path: snap.ref.path, fields: fields.map(([k]) => k), urls: urls.length });
    console.log(`🔎 ${snap.ref.path}  → ${fields.map(([k]) => k).join(', ')} (${urls.length} fichier(s))`);
    return;
  }

  try {
    const map = new Map();
    const media = new Map();
    for (const url of urls) {
      const res = await migrateUrl(url, folder);
      map.set(url, res.url);
      media.set(url, res);
    }

    const update = {};
    const legacy = {};
    for (const [key, value] of fields) {
      update[key] = replaceUrls(value, map);
      legacy[key] = value;
    }

    // Champs standard pour la vidéo principale (lecteur + miniature)
    const mainVideoField = fields.map(([k]) => k).find((k) => VIDEO_FIELDS.has(k) && isFirebaseUrl(data[k]));
    if (mainVideoField) {
      const v = media.get(data[mainVideoField]);
      Object.assign(update, {
        videoUrl: v.url,
        secure_url: v.url,
        cloudinaryUrl: v.url,
        cloudinaryPublicId: v.publicId,
        storageProvider: 'cloudinary',
      });
      if (v.resourceType === 'image') {
        // Publication photo stockée à tort comme vidéo
        update.mediaType = 'image';
        if (!data.thumbnailUrl) update.thumbnailUrl = v.url;
      }
      if (!data.thumbnailUrl && v.thumbnailUrl) update.thumbnailUrl = v.thumbnailUrl;
      if (!data.duration && v.duration) update.duration = v.duration;
      if (!data.width && v.width) update.width = v.width;
      if (!data.height && v.height) update.height = v.height;
    }

    update.legacyFirebaseStorageUrls = { ...(data.legacyFirebaseStorageUrls || {}), ...legacy };
    update.migratedFromFirebaseStorageAt = serverTimestamp();

    await updateDoc(doc(db, snap.ref.path), update);
    report.migrated.push({ path: snap.ref.path, fields: Object.keys(legacy), urls: urls.map((u) => map.get(u)) });
    console.log(`✅ ${snap.ref.path}  (${Object.keys(legacy).join(', ')})`);
  } catch (error) {
    const message = error?.message || error?.error?.message || String(error);
    report.failed.push({ path: snap.ref.path, error: message });
    console.log(`❌ ${snap.ref.path}  ${message}`);
    if (/permission|insufficient/i.test(message)) {
      throw new Error('Permission refusée par Firestore : relancez avec MIGRATION_EMAIL et MIGRATION_PASSWORD (compte administrateur).');
    }
  }
}

async function run() {
  console.log(APPLY ? '🚀 MIGRATION RÉELLE (--apply)' : '🧪 SIMULATION (ajoutez --apply pour migrer)');
  if (MIGRATION_EMAIL && MIGRATION_PASSWORD) {
    await signInWithEmailAndPassword(auth, MIGRATION_EMAIL, MIGRATION_PASSWORD);
    console.log('🔐 Connecté à Firebase.');
  } else {
    console.log('ℹ️  Sans connexion Firebase (MIGRATION_EMAIL / MIGRATION_PASSWORD non définis).');
  }

  const sources = [
    ['publication', () => getDocs(collectionGroup(db, 'publication'))],
    ['performances', () => getDocs(collectionGroup(db, 'performances'))],
    ['reportage', () => getDocs(collection(db, 'reportage'))],
  ].filter(([name]) => !ONLY || ONLY === name);

  const queue = [];
  for (const [name, load] of sources) {
    const snap = await load();
    console.log(`📂 ${name} : ${snap.size} documents`);
    snap.docs.forEach((d) => queue.push([name, d]));
  }

  const todo = queue.filter(([, d]) => Object.entries(d.data()).some(([k, v]) => k !== 'legacyFirebaseStorageUrls' && collectFirebaseUrls(v).size > 0));
  report.skipped += queue.length - todo.length;
  const batch = todo.slice(0, LIMIT);
  console.log(`🎯 ${todo.length} document(s) avec des fichiers Firebase Storage, ${batch.length} traité(s) maintenant.\n`);

  let index = 0;
  const workers = Array.from({ length: CONCURRENCY }, async () => {
    while (index < batch.length) {
      const [name, d] = batch[index++];
      await processDoc(name, d);
    }
  });
  await Promise.all(workers);
}

try {
  await run();
} catch (error) {
  console.error('\n⛔', error?.message || error);
  report.fatal = error?.message || String(error);
}

report.finishedAt = new Date().toISOString();
const outDir = join(root, 'scripts', 'migration-reports');
mkdirSync(outDir, { recursive: true });
const outFile = join(outDir, `migration-${APPLY ? 'apply' : 'dry'}-${Date.now()}.json`);
writeFileSync(outFile, JSON.stringify(report, null, 2));
console.log(`\n📊 Résultat : ${report.migrated.length} migré(s)${APPLY ? '' : ' (simulation)'}, ${report.failed.length} échec(s), ${report.skipped} sans fichier Firebase.`);
console.log(`📝 Rapport : ${outFile}`);
process.exit(report.failed.length || report.fatal ? 1 : 0);
