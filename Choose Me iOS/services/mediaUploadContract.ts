export type MediaKind = 'image' | 'video';
export type MediaScope = 'reportage';
export type SignedMediaUpload<K extends MediaKind = MediaKind> = {
  cloudName: string;
  apiKey: string;
  signature: string;
  timestamp: number;
  folder: string;
  publicId: string;
  resourceType: K;
};

export const validMediaUid = (uid: string): boolean => /^[A-Za-z0-9_-]{1,128}$/.test(uid);

export function validateSignedUpload<K extends MediaKind>(
  value: unknown,
  uid: string,
  kind: K,
  scope?: MediaScope,
  nowSeconds = Date.now() / 1000
): value is SignedMediaUpload<K> {
  if (!validMediaUid(uid) || !value || typeof value !== 'object') return false;
  const v = value as Partial<SignedMediaUpload>;
  const folder = scope === 'reportage'
    ? `choose-me/reportages/${uid}`
    : kind === 'video' ? `choose-me/performances/${uid}` : `choose-me/profiles/${uid}`;
  return v.resourceType === kind
    && typeof v.cloudName === 'string' && /^[A-Za-z0-9_-]{1,80}$/.test(v.cloudName)
    && typeof v.apiKey === 'string' && /^\d{5,40}$/.test(v.apiKey)
    && typeof v.signature === 'string' && /^[a-fA-F0-9]{40,64}$/.test(v.signature)
    && typeof v.timestamp === 'number' && Number.isSafeInteger(v.timestamp) && Math.abs(nowSeconds - v.timestamp) < 600
    && v.folder === folder
    && typeof v.publicId === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(v.publicId);
}

/**
 * Cloudinary's final direct-upload response must refer to the resource that was
 * requested by the authenticated server. Never substitute an inferred ID.
 */
export function confirmedCloudinaryMedia(
  value: unknown,
  signed: SignedMediaUpload
): { secureUrl: string; publicId: string } {
  const payload = value as {
    secure_url?: unknown;
    public_id?: unknown;
    resource_type?: unknown;
    done?: unknown;
  } | null;
  const publicId = `${signed.folder}/${signed.publicId}`;
  if (!payload || payload.done === false || payload.public_id !== publicId
    || payload.resource_type !== signed.resourceType || typeof payload.secure_url !== 'string') {
    throw new Error('Média Cloudinary non confirmé.');
  }
  let url: URL;
  try {
    url = new URL(payload.secure_url);
  } catch {
    throw new Error('URL du média invalide.');
  }
  const prefix = `/${signed.cloudName}/${signed.resourceType}/upload/`;
  if (url.origin !== 'https://res.cloudinary.com' || url.username || url.password
    || url.search || url.hash || !url.pathname.startsWith(prefix)) {
    throw new Error('URL du média invalide.');
  }
  const path = url.pathname.slice(prefix.length).replace(/^v\d+\//, '');
  const resourcePath = path.slice(0, path.lastIndexOf('.'));
  const extension = path.slice(path.lastIndexOf('.') + 1);
  if (resourcePath !== publicId || !/^[a-zA-Z0-9]{1,12}$/.test(extension)) {
    throw new Error('Media Cloudinary inattendu.');
  }
  return { secureUrl: url.href, publicId };
}
