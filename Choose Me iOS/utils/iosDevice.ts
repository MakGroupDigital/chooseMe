/** Helpers for local camera/microphone capture in an iOS WKWebView. */
export const isTauriMobile = () => typeof window !== 'undefined' &&
  Boolean((window as any).__TAURI_INTERNALS__) &&
  (/iPhone|iPod|iPad/.test(navigator.userAgent) ||
    (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1));

export function hasLiveCapture(): boolean {
  return typeof navigator !== 'undefined' && Boolean(navigator.mediaDevices?.getUserMedia) &&
    typeof MediaRecorder !== 'undefined';
}
export function stopMediaStream(stream: MediaStream | null | undefined) {
  stream?.getTracks().forEach(track => track.stop());
}
export function chooseRecorderMimeType(kind: 'video' | 'audio'): string {
  if (typeof MediaRecorder === 'undefined' || typeof MediaRecorder.isTypeSupported !== 'function') return '';
  const mp4 = kind === 'video' ? ['video/mp4', 'video/mp4;codecs=avc1'] : ['audio/mp4', 'audio/mp4;codecs=mp4a.40.2'];
  const webm = kind === 'video' ? ['video/webm;codecs=vp9','video/webm;codecs=vp8','video/webm'] : ['audio/webm;codecs=opus','audio/webm'];
  const formats = isTauriMobile() ? [...mp4, ...webm] : [...webm,...mp4];
  return formats.find(format => MediaRecorder.isTypeSupported(format)) || '';
}
export function captureBlob(chunks: BlobPart[], recorder: Pick<MediaRecorder,'mimeType'>, selectedMime: string): Blob {
  const firstTyped = chunks.find(chunk => chunk instanceof Blob && Boolean(chunk.type)) as Blob | undefined;
  const mime = firstTyped?.type || recorder.mimeType || selectedMime;
  if (!mime) throw new Error("Le format réel de l’enregistrement est inconnu.");
  const blob = new Blob(chunks, {type:mime});
  if (!blob.size) throw new Error("L’enregistrement est vide. Réessayez.");
  return blob;
}
export function normalizeVideoFile(file: File): File | null {
  if (!file.size) return null;
  if (file.type.startsWith('video/')) return file;
  // iOS file picker may omit MIME for MOV, MP4 or M4V; preserve known extension.
  if (file.type && file.type !== 'application/octet-stream') return null;
  const suffix = file.name.match(/\.([a-z0-9]+)$/i)?.[1]?.toLowerCase();
  const allowed:Record<string,string> = {mov:'video/quicktime',mp4:'video/mp4',m4v:'video/mp4',webm:'video/webm'};
  const type = suffix ? allowed[suffix] : undefined;
  return type ? new File([file], file.name, {type, lastModified:file.lastModified}) : null;
}
