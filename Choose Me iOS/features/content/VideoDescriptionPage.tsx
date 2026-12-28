import LocalSoundPanel from '../../components/LocalSoundPanel';
import { useLocalSound, type LocalSoundDraft } from '../../hooks/useLocalSound';
import { mixLocalMusic, type LocalMusicClip } from '../../services/localMusicService';
import { Music2, AudioLines } from 'lucide-react';
import { readFiniteMediaDuration } from '../../utils/mediaDuration';
import { useVisualViewportStyle } from '../../hooks/useVisualViewportStyle';
import React, { useEffect, useRef, useState } from 'react';
import { useNavigate, useLocation } from 'react-router-dom';
import { ChevronLeft, Check, Loader2, Sparkles, Play, Pause, Film, ArrowUpRight, ShieldCheck } from 'lucide-react';
import { UserType } from '../../types';
import { uploadPerformanceVideo } from '../../services/performanceService';
import { getFirebaseAuth, getFirestoreDb } from '../../services/firebase';
import { doc, getDoc } from 'firebase/firestore';
import { isIOSCompliance } from '../../services/complianceService';
import '../../styles/publish-video.css';

interface LocationState { videoBlob: Blob; userType: UserType; draftTitle?: string; draftDescription?: string; soundDraft?: LocalSoundDraft | null; }
const VideoDescriptionPage: React.FC = () => {
  const navigate = useNavigate();
  const viewport = useVisualViewportStyle();
  const location = useLocation();
  const state = location.state as LocationState | null;
  const previewVideoRef = useRef<HTMLVideoElement | null>(null);
  const submitLock = useRef(false);
  const [title, setTitle] = useState(() => (state?.draftTitle || '').slice(0, 100));
  const [description, setDescription] = useState(() => (state?.draftDescription || '').slice(0, 500));
  const [uploading, setUploading] = useState(false);
  const [previewUrl, setPreviewUrl] = useState('');
  const [thumbnail, setThumbnail] = useState('');
  const [duration, setDuration] = useState<number | null>(null);
  const [playing, setPlaying] = useState(false);
  const [previewError, setPreviewError] = useState('');
  const [formError, setFormError] = useState('');
  const sound = useLocalSound(state?.soundDraft);
  const [showSound, setShowSound] = useState(false);
  const [mixing, setMixing] = useState(false);
  const [mixError, setMixError] = useState('');
  const mixController = useRef<AbortController | null>(null);
  const [mixResult, setMixResult] = useState<{ blob: Blob; clip: LocalMusicClip; start: number; length: number; original: number; music: number } | null>(null);
  const verifiedMix = mixResult && mixResult.clip === sound.clip && mixResult.start === sound.start && mixResult.length === sound.length && mixResult.original === sound.volumeOriginal && mixResult.music === sound.volumeMusic && sound.ready ? mixResult.blob : null;

  const isAthlete = state?.userType === UserType.ATHLETE;
  const reviewRequired = isIOSCompliance();
  const validBlob = state?.videoBlob instanceof Blob && state.videoBlob.size > 0;

  useEffect(() => {
    if (!validBlob || !state?.videoBlob) { navigate('/create-content', { replace: true }); return; }
    const url = URL.createObjectURL(verifiedMix || state.videoBlob);
    setThumbnail(''); setDuration(null); setPlaying(false); setPreviewError(''); setPreviewUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [navigate, state?.videoBlob, validBlob, verifiedMix]);

  useEffect(() => {
    mixController.current?.abort(); mixController.current = null; setMixing(false); setMixResult(null); setMixError('');
    return () => { mixController.current?.abort(); mixController.current = null; };
  }, [sound.clip, sound.start, sound.length, sound.volumeOriginal, sound.volumeMusic]);

  const cancelMix = () => {
    mixController.current?.abort(); mixController.current = null; setMixing(false); setMixError('Mix annulé. La vidéo originale est conservée.');
  };
  const prepareMixedVideo = async () => {
    if (uploading || mixing || !validBlob || !state?.videoBlob || !sound.ready || !sound.clip || !sound.capability) return;
    const controller = new AbortController(); mixController.current?.abort(); mixController.current = controller;
    const currentClip = sound.clip, config = { start: sound.start, length: sound.length, volumeOriginal: sound.volumeOriginal, volumeMusic: sound.volumeMusic };
    sound.stopPreview(); previewVideoRef.current?.pause(); setMixing(true); setMixError(''); setFormError(''); setMixResult(null);
    try {
      const output = await mixLocalMusic(state.videoBlob, currentClip, { ...config, signal: controller.signal });
      if (controller.signal.aborted || mixController.current !== controller) return;
      if (!(output instanceof Blob) || !output.size || !output.type.startsWith('video/')) throw new Error('Le mix n’a pas produit de fichier vidéo lisible.');
      setMixResult({ blob: output, clip: currentClip, start: config.start, length: config.length, original: config.volumeOriginal, music: config.volumeMusic });
    } catch (e) {
      if (!controller.signal.aborted && mixController.current === controller) setMixError(e instanceof Error && e.message ? e.message : 'Le rendu local du mix a échoué. Retirez le son ou réessayez.');
    } finally { if (mixController.current === controller) { mixController.current = null; setMixing(false); } }
  };
  const openSound = () => { if (!uploading && !mixing) { previewVideoRef.current?.pause(); setShowSound(true); } };

  const captureThumbnail = () => {
    const video = previewVideoRef.current;
    if (!video || !video.videoWidth || !video.videoHeight || thumbnail) return;
    try {
      const canvas = document.createElement('canvas');
      canvas.width = Math.min(240, video.videoWidth);
      canvas.height = Math.max(1, Math.round(canvas.width * video.videoHeight / video.videoWidth));
      const context = canvas.getContext('2d');
      if (!context) return;
      context.drawImage(video, 0, 0, canvas.width, canvas.height);
      setThumbnail(canvas.toDataURL('image/jpeg', 0.78));
    } catch { /* The native video remains the preview if a local thumbnail cannot be captured. */ }
  };
  const togglePreview = async () => {
    const video = previewVideoRef.current;
    if (!video) return;
    if (!video.paused) { video.pause(); return; }
    try { await video.play(); setPreviewError(''); }
    catch { setPreviewError('Impossible de lire cet aperçu sur cet appareil.'); }
  };
  const durationLabel = duration !== null && Number.isFinite(duration) && duration > 0
    ? `${Math.floor(duration / 60)}:${Math.floor(duration % 60).toString().padStart(2,'0')}` : '';
  const previewBytes = verifiedMix?.size ?? state?.videoBlob?.size ?? 0;
  const sizeLabel = validBlob && previewBytes > 0 ? (previewBytes < 1024 * 1024 ? `${Math.max(1, Math.round(previewBytes / 1024))} Ko` : `${(previewBytes / (1024 * 1024)).toFixed(1)} Mo`) : '';

  const handlePublish = async () => {
    if (submitLock.current || uploading) return;
    if (!validBlob || !state?.videoBlob) { setFormError('La vidéo est indisponible. Revenez à l’aperçu.'); return; }
    if (!title.trim() || !description.trim()) { setFormError('Veuillez remplir le titre et la description.'); return; }
    if (sound.hasSelection && !verifiedMix) { setFormError('Préparez le mix local ou retirez le son avant de publier.'); return; }
    const finalVideo = sound.hasSelection ? verifiedMix : state.videoBlob;
    if (!finalVideo) return;

    submitLock.current = true; setFormError(''); setUploading(true); previewVideoRef.current?.pause();
    try {
      const auth = getFirebaseAuth();
      const db = getFirestoreDb();
      const currentUser = auth.currentUser;
      if (!currentUser) { setFormError('Vous devez être connecté pour envoyer la vidéo.'); return; }
      const userSnap = await getDoc(doc(db, 'users', currentUser.uid));
      const userData = userSnap.data() as any;
      await uploadPerformanceVideo(currentUser.uid, userData?.displayName || currentUser.email || 'Utilisateur', userData?.photoUrl, finalVideo, `${title}\n\n${description}`, '');
      navigate('/profile');
      setTimeout(() => { alert(reviewRequired ? 'Vidéo enregistrée pour revue avant publication.' : 'Vidéo publiée ! Le traitement vidéo peut prendre quelques instants.'); }, 500);
    } catch (e) {
      console.error('Erreur publication:', e);
      setFormError('L’envoi a échoué. Votre vidéo et votre texte sont conservés. Veuillez réessayer.');
    } finally { submitLock.current = false; setUploading(false); }
  };
  const handleBack = () => {
    if (uploading) return;
    previewVideoRef.current?.pause(); sound.stopPreview(); mixController.current?.abort();
    if (!validBlob || !state?.videoBlob) { navigate('/create-content', { replace: true }); return; }
    navigate('/create-content', { replace: true, state: { restoreDraft: true, videoBlob: state.videoBlob, userType: state.userType, draftTitle: title, draftDescription: description, soundDraft: sound.draft } });
  };

  return (
    <div className="cm-publish" ref={viewport.ref} style={viewport.style} data-cm-compact={viewport.compact} data-cm-short={viewport.short} data-cm-mobile={viewport.mobile}>
      <header className="cm-publish-header"><button type="button" className="cm-publish-back" aria-label="Retour à l’aperçu" onClick={handleBack} disabled={uploading}><ChevronLeft size={24} /></button><div className="cm-publish-header-copy"><h1>Nouvelle publication</h1><p>Étape 3 sur 3 · Décrire et envoyer</p></div><span /></header>
      <div className="cm-publish-body"><div className="cm-publish-content">
        <section className="cm-publish-preview-card" aria-label="Aperçu de votre vidéo">
          <div className="cm-publish-thumbnail" data-theme-surface="media">
            {previewUrl ? <video ref={previewVideoRef} src={previewUrl} muted={!verifiedMix} playsInline preload="auto" controls={playing} onLoadedData={captureThumbnail} onSeeked={captureThumbnail} onLoadedMetadata={e => setDuration(readFiniteMediaDuration(e.currentTarget))} onDurationChange={e => setDuration(readFiniteMediaDuration(e.currentTarget))} onProgress={e => {const duration = readFiniteMediaDuration(e.currentTarget);if(duration!==null)setDuration(duration);}} onPlay={() => setPlaying(true)} onPause={() => setPlaying(false)} onEnded={() => setPlaying(false)} onError={() => setPreviewError('Aperçu indisponible sur cet appareil.')} /> : <span className="absolute inset-0 grid place-items-center"><Film size={27}/></span>}
            {!playing && thumbnail && <img className="cm-publish-poster" alt="Image extraite de votre vidéo" src={thumbnail} />}
            {!playing && previewUrl && <button type="button" className="cm-publish-thumbnail-play" onClick={() => void togglePreview()} disabled={uploading} aria-label="Lire l’aperçu"><Play size={20} fill="currentColor" /></button>}
            {durationLabel && <span className="cm-publish-thumb-duration">{durationLabel}</span>}
          </div>
          <div className="cm-publish-preview-info"><span className="cm-publish-tag"><Film size={13} /> Vidéo</span><h2>Votre performance</h2><p>La vidéo reste sur cet appareil tant que vous ne lancez pas l’envoi.</p><div className="cm-publish-meta">{durationLabel && <span>{durationLabel}</span>}{sizeLabel && <span>{sizeLabel}</span>}</div><button type="button" onClick={() => void togglePreview()} disabled={!previewUrl || uploading}>{playing ? <><Pause size={14}/> Pause</> : <><Play size={14}/> Lire l’aperçu</>}</button>{previewError && <p role="status">{previewError}</p>}</div>
        </section>
        <section className="cm-publish-form" aria-label="Détails de publication">
          <h2>Ajouter les détails</h2>
          <div className="cm-publish-field"><div className="cm-publish-field-head"><label htmlFor="publish-title">Titre de la vidéo</label><span className="cm-publish-counter">{title.length}/100</span></div><input id="publish-title" type="text" value={title} onChange={e => { setTitle(e.target.value); setFormError(''); }} placeholder="Ex. Entraînement du jour" maxLength={100} disabled={uploading} required /></div>
          <div className="cm-publish-field"><div className="cm-publish-field-head"><label htmlFor="publish-description">Légende / description</label><span className="cm-publish-counter">{description.length}/500</span></div><textarea id="publish-description" value={description} onChange={e => { setDescription(e.target.value); setFormError(''); }} placeholder="Décrivez votre performance, vos objectifs ou vos points forts…" maxLength={500} rows={4} disabled={uploading} required /></div>
          <section className="cm-publish-sound-card" aria-label="Son de la vidéo">
            <div className="cm-publish-sound-row"><span><Music2 size={19}/></span><div><strong>{sound.clip ? sound.clip.name : sound.hasSelection ? 'Son à préparer' : 'Ajouter un son'}</strong><small>{verifiedMix ? 'Mix local rendu · écoutez le résultat dans l’aperçu' : sound.hasSelection ? 'Volumes et extrait à vérifier avant envoi' : 'Musique ou son extrait d’un fichier local'}</small></div><button type="button" onClick={openSound} disabled={uploading || mixing}>{sound.hasSelection ? 'Modifier' : 'Ajouter'}</button></div>
            {sound.hasSelection && <>
              {mixing ? <div className="cm-publish-sound-row"><div role="status" className="cm-publish-mix-status"><Loader2 size={15} className="animate-spin inline"/> Préparation du mix local… Selon la durée, cela peut prendre un moment.</div><button type="button" onClick={cancelMix}>Annuler</button></div> : !verifiedMix ? <button className="cm-publish-mix-button" type="button" disabled={uploading || !sound.ready || !sound.capability} onClick={() => void prepareMixedVideo()}><AudioLines size={17}/> Préparer le mix</button> : <p role="status" className="cm-publish-mix-status"><Check size={15} className="inline"/> Mix préparé localement. L’aperçu contient le résultat final.</p>}
              {!sound.capability && <p role="alert" className="cm-publish-error">Rendu indisponible sur cet appareil. Retirez le son ou utilisez un appareil compatible avant l’envoi.</p>}
              {sound.loading && <p role="status" className="cm-publish-mix-status">Préparation du fichier audio…</p>}
              {sound.error && <p role="alert" className="cm-publish-error">{sound.error}</p>}
              {mixError && <p role="alert" className="cm-publish-error">{mixError}</p>}
            </>}
          </section>
          {isAthlete && <div className="cm-publish-note"><Sparkles size={17}/><div><strong>Conseil talent</strong>Une description précise aide les recruteurs à comprendre votre performance.</div></div>}
          {reviewRequired && <div className="cm-publish-note"><ShieldCheck size={17}/><div><strong>Vérification avant publication</strong>Votre vidéo sera soumise à revue avant d’apparaître dans le fil.</div></div>}
        </section>
      </div></div>
      {showSound && <LocalSoundPanel sound={sound} forPublication onClose={() => setShowSound(false)} />}
      <footer className="cm-publish-footer"><div className="cm-publish-footer-inner"><div className={formError ? 'cm-publish-error' : 'cm-publish-footer-status'} role={formError ? 'alert' : 'status'} aria-live="polite">{formError || (uploading ? 'Envoi de la vidéo en cours…' : mixing ? 'Préparation du mix local…' : sound.hasSelection && !verifiedMix ? 'Préparez le mix local avant publication.' : !title.trim() || !description.trim() ? 'Le titre et la description sont requis.' : reviewRequired ? 'Prêt à soumettre votre vidéo à revue.' : 'Prêt à publier votre vidéo.')}</div><div className="cm-publish-footer-actions"><button type="button" onClick={handleBack} disabled={uploading}>Retour</button><button type="button" onClick={() => void handlePublish()} disabled={uploading || mixing || (sound.hasSelection && !verifiedMix) || !validBlob || !title.trim() || !description.trim()}>{uploading ? <><Loader2 size={19} className="animate-spin"/> Envoi…</> : <>{reviewRequired ? 'Envoyer pour revue' : 'Publier'} <ArrowUpRight size={19}/></>}</button></div></div></footer>
    </div>
  );
};
export default VideoDescriptionPage;
