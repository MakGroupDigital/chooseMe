import { useCallback, useEffect, useRef, useState } from 'react';
import { canMixLocalMusic, prepareLocalMusic, previewLocalMusic, type LocalMusicClip } from '../services/localMusicService';

/** In-memory route state only; never a provider URL, persistent setting or remote catalogue. */
export interface LocalSoundDraft {
  source: Blob;
  name: string;
  kind: 'audio' | 'video';
  start: number;
  length: number;
  volumeOriginal: number;
  volumeMusic: number;
}
const clamp = (n: number, min: number, max: number) => Math.max(min, Math.min(max, Number.isFinite(n) ? n : min));
const portion = (duration: number, start: number, length: number) => {
  const minimum = Math.min(0.1, duration);
  const nextStart = clamp(start, 0, Math.max(0, duration - minimum));
  return { start: nextStart, length: clamp(length, minimum, duration - nextStart) };
};
const message = (e: unknown) => e instanceof Error && e.message ? e.message : 'Ce son ne peut pas être préparé sur cet appareil.';
const isDraft = (draft?: LocalSoundDraft | null): draft is LocalSoundDraft => Boolean(draft && draft.source instanceof Blob && draft.source.size && typeof draft.name === 'string');
export function useLocalSound(initial?: LocalSoundDraft | null) {
  const seedRef = useRef(isDraft(initial) ? initial : null);
  const [source, setSource] = useState<File | null>(null);
  const [kind, setKind] = useState<'audio' | 'video'>(seedRef.current?.kind === 'video' ? 'video' : 'audio');
  const [clip, setClip] = useState<LocalMusicClip | null>(null);
  const [loading, setLoading] = useState(Boolean(seedRef.current));
  const [error, setError] = useState('');
  const [playing, setPlaying] = useState(false);
  const [start, updateStart] = useState(seedRef.current?.start || 0);
  const [length, updateLength] = useState(seedRef.current?.length || 0);
  const [volumeOriginal, setVolumeOriginalRaw] = useState(clamp(seedRef.current?.volumeOriginal ?? 1, 0, 1));
  const [volumeMusic, setVolumeMusicRaw] = useState(clamp(seedRef.current?.volumeMusic ?? 0.65, 0, 1));
  const [capability, setCapability] = useState<boolean>(() => { try { return canMixLocalMusic(); } catch { return false; } });
  const mounted = useRef(true);
  const prepareCtl = useRef<AbortController | null>(null);
  const playCtl = useRef<AbortController | null>(null);
  const stopRef = useRef<(() => void) | null>(null);
  const timerRef = useRef<number | null>(null);
  const clipRef = useRef<LocalMusicClip | null>(null);
  const configRef = useRef({ start, length, volumeMusic });
  configRef.current = { start, length, volumeMusic };
  const generation = useRef(0);
  const lastOriginal = useRef(volumeOriginal || 1);
  const lastMusic = useRef(volumeMusic || 0.65);

  const stopPreview = useCallback(() => {
    playCtl.current?.abort(); playCtl.current = null;
    stopRef.current?.(); stopRef.current = null;
    if (timerRef.current !== null) { window.clearTimeout(timerRef.current); timerRef.current = null; }
    if (mounted.current) setPlaying(false);
  }, []);

  const prepare = useCallback(async (file: File, nextKind: 'audio' | 'video', restored?: LocalSoundDraft | null) => {
    stopPreview(); prepareCtl.current?.abort();
    const controller = new AbortController(); prepareCtl.current = controller;
    const id = ++generation.current;
    setLoading(true); setError('');
    // Keep the valid previous sound during a replacement; a rejected new file never silently drops it.
    if (!clipRef.current) { setSource(file); setKind(nextKind); }
    try {
      const mime = file.type.toLowerCase();
      if (mime && mime !== 'application/octet-stream' && !mime.startsWith(`${nextKind}/`)) throw new Error(nextKind === 'video' ? 'Sélectionnez un fichier vidéo.' : 'Sélectionnez un fichier audio.');
      const prepared = await prepareLocalMusic(file, controller.signal);
      if (!mounted.current || controller.signal.aborted || id !== generation.current) { prepared.dispose(); return; }
      if (!Number.isFinite(prepared.duration) || prepared.duration <= 0) { prepared.dispose(); throw new Error('La piste audio ne contient pas de durée lisible.'); }
      clipRef.current?.dispose(); clipRef.current = prepared;
      setClip(prepared); setKind(nextKind); setSource(file);
      const seg = portion(prepared.duration, restored?.start ?? 0, restored?.length || Math.min(15, prepared.duration));
      updateStart(seg.start); updateLength(seg.length);
      if (restored) { setVolumeOriginalRaw(clamp(restored.volumeOriginal, 0, 1)); setVolumeMusicRaw(clamp(restored.volumeMusic, 0, 1)); }
      try { setCapability(canMixLocalMusic()); } catch { setCapability(false); }
    } catch (e) {
      if (mounted.current && !controller.signal.aborted && id === generation.current) setError(message(e) + (clipRef.current ? ' Le son précédent est conservé.' : ''));
    } finally {
      if (mounted.current && id === generation.current) setLoading(false);
    }
  }, [stopPreview]);

  useEffect(() => {
    mounted.current = true;
    const seed = seedRef.current;
    if (seed) {
      const file = seed.source instanceof File ? seed.source : new File([seed.source], seed.name, { type: seed.source.type });
      void prepare(file, seed.kind === 'video' ? 'video' : 'audio', seed);
    }
    const hidden = () => { if (document.hidden) stopPreview(); };
    document.addEventListener('visibilitychange', hidden);
    return () => {
      mounted.current = false; generation.current++; prepareCtl.current?.abort(); stopPreview(); clipRef.current?.dispose(); clipRef.current = null;
      document.removeEventListener('visibilitychange', hidden);
    };
  }, [prepare, stopPreview]);

  const playSegment = useCallback(async (offset = 0) => {
    stopPreview(); const current = clipRef.current;
    const config = configRef.current;
    if (!current || config.volumeMusic <= 0) return;
    const elapsed = Math.max(0, Number.isFinite(offset) ? offset : 0);
    if (elapsed >= config.length) return;
    const controller = new AbortController(); playCtl.current = controller;
    const seconds = Math.min(config.length - elapsed, current.duration - config.start - elapsed);
    if (seconds <= 0) return;
    try {
      setError('');
      const stop = await previewLocalMusic(current, { start: config.start + elapsed, length: seconds, volumeMusic: config.volumeMusic, signal: controller.signal });
      if (!mounted.current || controller.signal.aborted || playCtl.current !== controller) { stop(); return; }
      stopRef.current = stop; setPlaying(true);
      timerRef.current = window.setTimeout(stopPreview, seconds * 1000 + 50);
    } catch (e) {
      if (mounted.current && !controller.signal.aborted && playCtl.current === controller) { setPlaying(false); setError(message(e)); }
    }
  }, [stopPreview]);

  const remove = useCallback(() => {
    generation.current++; prepareCtl.current?.abort(); stopPreview(); clipRef.current?.dispose(); clipRef.current = null;
    setSource(null); setClip(null); setLoading(false); setError(''); updateStart(0); updateLength(0); setVolumeOriginalRaw(1); setVolumeMusicRaw(0.65); lastOriginal.current = 1; lastMusic.current = 0.65;
  }, [stopPreview]);
  const setStart = (value: number) => { if (!clip) return; stopPreview(); const seg = portion(clip.duration, value, length); updateStart(seg.start); updateLength(seg.length); };
  const setLength = (value: number) => { if (!clip) return; stopPreview(); updateLength(portion(clip.duration, start, value).length); };
  const setVolumeOriginal = (value: number) => { const n = clamp(value, 0, 1); if (n > 0) lastOriginal.current = n; setVolumeOriginalRaw(n); };
  const setVolumeMusic = (value: number) => { stopPreview(); const n = clamp(value, 0, 1); if (n > 0) lastMusic.current = n; setVolumeMusicRaw(n); };
  const toggleOriginal = () => setVolumeOriginal(volumeOriginal === 0 ? lastOriginal.current || 1 : 0);
  const toggleMusic = () => setVolumeMusic(volumeMusic === 0 ? lastMusic.current || 0.65 : 0);
  const draft: LocalSoundDraft | null = source ? { source, name: source.name, kind, start, length, volumeOriginal, volumeMusic } : null;
  return { source, kind, clip, loading, error, playing, start, length, volumeOriginal, volumeMusic, capability, hasSelection: Boolean(source || loading), ready: Boolean(clip && !loading), draft, prepare, remove, setStart, setLength, setVolumeOriginal, setVolumeMusic, toggleOriginal, toggleMusic, playSegment, stopPreview };
}
export type LocalSoundController = ReturnType<typeof useLocalSound>;
