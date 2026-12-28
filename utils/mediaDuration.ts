/** Never invent a total duration. Some recorded WebM/MP4 streams expose Infinity
 * initially and update duration or the seekable range asynchronously. */
export function readFiniteMediaDuration(media: HTMLMediaElement): number | null {
  if (Number.isFinite(media.duration) && media.duration > 0) return media.duration;
  try {
    if (media.seekable.length) {
      const end = media.seekable.end(media.seekable.length - 1);
      if (Number.isFinite(end) && end > 0) return end;
    }
  } catch { /* Pending metadata. */ }
  return null;
}
