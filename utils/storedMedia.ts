const MEDIA_KEYS=['cloudinaryPublicId','publicId','cloudinaryUrl','secure_url','secureUrl','videoUrl','video_url','postVido','post_vido','video','image','imageUrl','image_url','mediaUrl','thumbnailUrl','thumbnail','posterUrl'] as const;
/** Fail closed even if old records have a media URL but no canonical asset ID. */
export function hasStoredMedia(data: Record<string,unknown>|undefined|null): boolean {
  return !!data&&MEDIA_KEYS.some(k=>typeof data[k]==='string'&&String(data[k]).trim().length>0);
}
