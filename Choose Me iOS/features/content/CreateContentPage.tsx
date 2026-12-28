import { useOriginalAudioMonitor } from '../../hooks/useOriginalAudioMonitor';
import { assertLocalVideoCaptureReady, constructLocalVideoRecorder, startLocalVideoRecorder, stopLocalVideoRecorder, cancelLocalVideoRecorder, makeLocalRecordedBlob, validateLocalRecordedBlob, readValidatedLocalVideoInfo } from '../../services/localVideoRecorder';
import { readFiniteMediaDuration } from '../../utils/mediaDuration';
import { useVisualViewportStyle } from '../../hooks/useVisualViewportStyle';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate, useLocation } from 'react-router-dom';
import {
  X,
  FlipHorizontal,
  Check,
  Upload,
  Volume2,
  VolumeX,
  Zap,
  Tv,
  Timer,
  ScanLine,
  Sun,
  Aperture,
  Gauge,
  Lightbulb,
  SlidersHorizontal,
  Palette,
  Play,
  Pause,
  Maximize2,
  Minimize2,
  Camera,
  ChevronLeft,
  Image as GalleryIcon,
  ArrowRight,
  RotateCcw,
  Music2
} from 'lucide-react';
import { UserType } from '../../types';
import '../../styles/create-studio.css';
import LocalSoundPanel from '../../components/LocalSoundPanel';
import { useLocalSound, type LocalSoundDraft } from '../../hooks/useLocalSound';
import { permissionService } from '../../services/permissionService';
import { captureBlob, chooseRecorderMimeType, hasLiveCapture, normalizeVideoFile, stopMediaStream, isTauriMobile } from '../../utils/iosDevice';

const CreateContentPage: React.FC<{ userType: UserType }> = ({ userType }) => {
  const navigate = useNavigate();
  const viewport = useVisualViewportStyle();
  const location = useLocation();
  const draft = location.state as { restoreDraft?: boolean; videoBlob?: Blob; draftTitle?: string; draftDescription?: string; soundDraft?: LocalSoundDraft } | null;
  const restoredBlob = draft?.restoreDraft && draft.videoBlob instanceof Blob && draft.videoBlob.size > 0 ? draft.videoBlob : null;
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const previewVideoRef = useRef<HTMLVideoElement | null>(null);
  const chunksRef = useRef<BlobPart[]>([]);
  const animationFrameRef = useRef<number | null>(null);
  
  const [stream, setStream] = useState<MediaStream | null>(null);
  const [recording, setRecording] = useState(false);
  const [finalizing, setFinalizing] = useState(false);
  const validateClipRef = useRef<AbortController | null>(null);
  useEffect(() => {
    const onHidden=()=>{if(document.hidden&&validateClipRef.current){validateClipRef.current.abort();validateClipRef.current=null;setFinalizing(false);setRecordingError('La préparation vidéo a été interrompue. Réessayez.');}};
    document.addEventListener('visibilitychange',onHidden);
    return()=>{document.removeEventListener('visibilitychange',onHidden);validateClipRef.current?.abort();cancelLocalVideoRecorder(mediaRecorderRef.current);};
  }, []);
  const [recordedUrl, setRecordedUrl] = useState<string | null>(null);
  const [recordedBlob, setRecordedBlob] = useState<Blob | null>(() => restoredBlob);
  const [cameraFacing, setCameraFacing] = useState<'user' | 'environment'>('user');
  const [recordingTime, setRecordingTime] = useState(0);
  const [audioEnabled, setAudioEnabled] = useState(true);
  const [brightness, setBrightness] = useState(100);
  const [beautyMode, setBeautyMode] = useState(false);
  const [liveEffect, setLiveEffect] = useState<'none' | 'warm' | 'cold' | 'bw' | 'cinematic'>('none');
  const [countdown, setCountdown] = useState(0);
  const [countdownLeft, setCountdownLeft] = useState<number | null>(null);
  const [maxDuration, setMaxDuration] = useState(15);
  const [speed, setSpeed] = useState(1);
  const [zoom, setZoom] = useState(1);
  const [torchEnabled, setTorchEnabled] = useState(false);
  const [torchAvailable, setTorchAvailable] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const [previewPlaying, setPreviewPlaying] = useState(true);
  const [previewMuted, setPreviewMuted] = useState(true);
  const [previewCurrentTime, setPreviewCurrentTime] = useState(0);
  const [previewDuration, setPreviewDuration] = useState(0);
  const [isFullscreenPreview, setIsFullscreenPreview] = useState(false);
  const [recordingError, setRecordingError] = useState('');
  const fileInputRef = useRef<HTMLInputElement>(null);
  const nativeCameraInputRef = useRef<HTMLInputElement>(null);
  const activeStreamRef = useRef<MediaStream | null>(null);
  const cameraGenerationRef = useRef(0);
  const captureActiveRef = useRef(true);
  const [hdMode, setHdMode] = useState(true);
  const sound = useLocalSound(draft?.restoreDraft ? draft.soundDraft : null);
  const [showSound, setShowSound] = useState(false);
  const originalMonitor = useOriginalAudioMonitor(recordedBlob,recordedUrl,previewVideoRef,sound.ready,sound.volumeOriginal);


  const stopTimeoutRef = useRef<number | null>(null);
  const effectOptions: Array<{ id: 'none' | 'warm' | 'cold' | 'bw' | 'cinematic'; label: string }> = [
    { id: 'none', label: 'Normal' },
    { id: 'warm', label: 'Warm' },
    { id: 'cold', label: 'Cold' },
    { id: 'bw', label: 'N/B' },
    { id: 'cinematic', label: 'Ciné' }
  ];

  const clearActiveStream = useCallback((activeStream?: MediaStream | null) => {
    stopMediaStream(activeStream ?? activeStreamRef.current);
    if (!activeStream || activeStreamRef.current === activeStream) activeStreamRef.current = null;
  }, []);

  const cancelTimers = useCallback(() => {
    if (stopTimeoutRef.current !== null) {
      window.clearTimeout(stopTimeoutRef.current);
      stopTimeoutRef.current = null;
    }
    if (animationFrameRef.current) {
      cancelAnimationFrame(animationFrameRef.current);
      animationFrameRef.current = null;
    }
  }, []);

  // Back from publication restores the in-memory clip, never a persisted or remote URL.
  useEffect(() => {
    if (!restoredBlob) return;
    const url = URL.createObjectURL(restoredBlob);
    setRecordedUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [restoredBlob]);

  // Timer affichage enregistrement
  useEffect(() => {
    let interval: NodeJS.Timeout;
    if (recording) {
      interval = setInterval(() => {
        setRecordingTime((prev) => prev + 1);
      }, 1000);
    } else {
      setRecordingTime(0);
    }
    return () => clearInterval(interval);
  }, [recording]);

  useEffect(() => {
    if (recordedUrl) return () => URL.revokeObjectURL(recordedUrl);
  }, [recordedUrl]);

  // Stop all hardware tracks on exit, camera switch, backgrounding or cancellation.
  useEffect(() => {
    captureActiveRef.current = true;
    return () => {
      captureActiveRef.current = false;
      cameraGenerationRef.current++;
      cancelTimers();
      const recorder = mediaRecorderRef.current;
      if (recorder && recorder.state !== 'inactive') {
        recorder.onstop = null;
        try { recorder.stop(); } catch {}
      }
      clearActiveStream();
    };
  }, []);

  useEffect(() => {
    let active=true;
    if(!recordedUrl&&!recordedBlob)void Promise.all([permissionService.canAutomaticallyPreview('camera'),permissionService.canAutomaticallyPreview('microphone')]).then(([camera,mic])=>{if(active&&camera&&mic)void startCamera(false);});
    return () => {active=false; cameraGenerationRef.current++; cancelTimers(); clearActiveStream(); };
  }, [cameraFacing, hdMode]);

  useEffect(() => {
    const pauseCapture = () => {
      if (!document.hidden) return;
      cameraGenerationRef.current++;
      cancelTimers();
      const recorder = mediaRecorderRef.current;
      if (recorder?.state === 'recording') {
        recorder.onstop = null;
        try { recorder.stop(); } catch {}
        setRecording(false);
      }
      clearActiveStream();
      setStream(null);
    };
    document.addEventListener('visibilitychange', pauseCapture);
    return () => document.removeEventListener('visibilitychange', pauseCapture);
  }, [cancelTimers, clearActiveStream]);

  const startCamera = useCallback(async (explicit=true) => {
    const generation = ++cameraGenerationRef.current;
    try {
      clearActiveStream();
      setStream(null);
      if (!hasLiveCapture()) {
        setRecordingError("La capture intégrée est indisponible. Utilisez la caméra iPhone ou importez une vidéo.");
        return;
      }
      if(!explicit&&(!await permissionService.canAutomaticallyPreview('camera')||!await permissionService.canAutomaticallyPreview('microphone')))return;
      const cameraGranted = explicit?await permissionService.requestCamera():true;
      if (generation !== cameraGenerationRef.current || !captureActiveRef.current) return;
      if (!cameraGranted) { setRecordingError("Accès caméra indisponible. Vous pouvez importer une vidéo ou réessayer avec la caméra iPhone."); return; }
      const micGranted = explicit?await permissionService.requestMicrophone():(await permissionService.canAutomaticallyPreview('microphone'));
      if (generation !== cameraGenerationRef.current || !captureActiveRef.current) return;
      
      // Essayer avec les contraintes HD/4K, sinon fallback à des contraintes plus flexibles
      let newStream;
      try {
        const videoConstraints = hdMode 
          ? {
              facingMode: cameraFacing,
              width: { ideal: 3840, min: 1080 },
              height: { ideal: 2160, min: 1920 },
              aspectRatio: { ideal: 9/16 }
            }
          : {
              facingMode: cameraFacing,
              width: { ideal: 1920, min: 720 },
              height: { ideal: 1080, min: 480 },
              aspectRatio: { ideal: 9/16 }
            };

        newStream = await navigator.mediaDevices.getUserMedia({
          video: videoConstraints,
          audio: micGranted
        });
      } catch (constraintError) {
        if(!['OverconstrainedError','ConstraintNotSatisfiedError'].includes(String((constraintError as {name?:string})?.name)))throw constraintError;
        if(generation!==cameraGenerationRef.current||!captureActiveRef.current)return;
        console.warn('Contraintes strictes échouées, essai avec contraintes flexibles:', constraintError);
        
        // Fallback: contraintes plus flexibles
        newStream = await navigator.mediaDevices.getUserMedia({
          video: {
            facingMode: cameraFacing,
            width: { ideal: 1280 },
            height: { ideal: 720 }
          },
          audio: micGranted
        });
      }

      if (generation !== cameraGenerationRef.current || !captureActiveRef.current) {
        stopMediaStream(newStream); return;
      }
      activeStreamRef.current = newStream;
      setRecordingError('');
      newStream.getAudioTracks().forEach((track) => {
        track.enabled = audioEnabled;
      });

      const mainVideoTrack = newStream.getVideoTracks()[0];
      const capabilities = mainVideoTrack.getCapabilities?.() as MediaTrackCapabilities & { torch?: boolean };
      setTorchAvailable(Boolean(capabilities?.torch));
      setTorchEnabled(false);

      setStream(newStream);
      if (videoRef.current) {
        videoRef.current.srcObject = newStream;
        videoRef.current.play().catch(() => {});
      }
    } catch (e) {
      await permissionService.noteCaptureFailure(['camera','microphone'],e);
      console.error('Erreur caméra:', e);
      if (generation === cameraGenerationRef.current && captureActiveRef.current) setRecordingError("Caméra indisponible. Importez une vidéo ou utilisez la caméra iPhone.");
    }
  }, [audioEnabled, cameraFacing, clearActiveStream, hdMode]);

  const toggleAudio = () => {
    const next = !audioEnabled;
    setAudioEnabled(next);
    if (stream) {
      stream.getAudioTracks().forEach((track) => {
        track.enabled = next;
      });
    }
  };

  const getBestMimeType = () => chooseRecorderMimeType('video');

  const getEffectFilter = () => {
    switch (liveEffect) {
      case 'warm':
        return 'sepia(0.18) saturate(1.18) hue-rotate(-6deg) contrast(1.03)';
      case 'cold':
        return 'saturate(0.9) contrast(1.08) hue-rotate(165deg) brightness(1.03)';
      case 'bw':
        return 'grayscale(1) contrast(1.16) brightness(1.02)';
      case 'cinematic':
        return 'contrast(1.2) saturate(0.78) brightness(0.9) sepia(0.12)';
      default:
        return '';
    }
  };

  const getComposedFilter = () => {
    const parts = [
      `brightness(${brightness}%)`,
      beautyMode ? 'saturate(1.08) contrast(1.04)' : '',
      getEffectFilter()
    ].filter(Boolean);
    return parts.join(' ');
  };

  const beginRecording = async () => {
    if (!stream || !videoRef.current || recording || finalizing || mediaRecorderRef.current) return;
    const generation=cameraGenerationRef.current;
    const owned = () => captureActiveRef.current && generation === cameraGenerationRef.current;
    setRecordingError('');
    const chunks: Blob[] = []; chunksRef.current = chunks;
    let recorder: MediaRecorder;
    try {
      assertLocalVideoCaptureReady(stream,videoRef.current);
      const recordable = new MediaStream([...stream.getVideoTracks(),...stream.getAudioTracks().filter(track=>track.enabled)]);
      recorder = constructLocalVideoRecorder(recordable,{videoBitsPerSecond:hdMode ? 4000000 : 2500000});
    } catch (e) { setRecordingError(e instanceof Error ? e.message : 'Caméra ou format vidéo indisponible. Réessayez.'); return; }
    recorder.ondataavailable = e => { if (e.data?.size) chunks.push(e.data); };
    recorder.onstop = async () => {
      if (!owned()) { stream.getTracks().forEach(t=>t.stop()); return; }
      setRecording(false); setFinalizing(true); cancelTimers();
      // Final data arrived. Release obsolete camera stream before opening decoder, especially WebKit.
      clearActiveStream(stream); setStream(null);
      if(videoRef.current?.srcObject)videoRef.current.srcObject=null;
      const controller=new AbortController(); validateClipRef.current?.abort();validateClipRef.current=controller;
      try {
        const blob=await validateLocalRecordedBlob(makeLocalRecordedBlob(recorder,chunks),controller.signal);
        if(!owned()||controller.signal.aborted)return;
        clearActiveStream(stream); setStream(null);
        const url=URL.createObjectURL(blob); setRecordedBlob(blob); setRecordedUrl(url); setRecordingError('');
        const info = readValidatedLocalVideoInfo(blob);
        if (info?.duration && Number.isFinite(info.duration)) setPreviewDuration(info.duration);
      } catch(e) {
        if(owned()&&!controller.signal.aborted){ clearActiveStream(stream); setStream(null); setRecordingError(e instanceof Error?e.message:'Vidéo illisible. Recommencez ou importez une vidéo.'); }
      } finally {
        if(validateClipRef.current===controller)validateClipRef.current=null;
        if(mediaRecorderRef.current===recorder)mediaRecorderRef.current=null;
        if(owned())setFinalizing(false);
      }
    };
    recorder.onerror=()=>{
      cancelLocalVideoRecorder(recorder); if(mediaRecorderRef.current===recorder)mediaRecorderRef.current=null;
      if(owned()){ clearActiveStream(stream); setStream(null); cancelTimers(); setRecording(false);setFinalizing(false);setRecordingError('La capture a échoué. Réessayez ou importez une vidéo.'); }
    };
    try {
      startLocalVideoRecorder(recorder);mediaRecorderRef.current=recorder;setRecording(true);if(sound.ready)void sound.playSegment(0);setRecordingTime(0);

      const realDurationLimit = Math.max(3, Math.floor(maxDuration / speed));
      stopTimeoutRef.current = window.setTimeout(() => { if (mediaRecorderRef.current?.state === 'recording') stopRecording(); }, realDurationLimit * 1000);
    } catch(e) {cancelLocalVideoRecorder(recorder);mediaRecorderRef.current=null;setRecordingError(e instanceof Error?e.message:'Impossible de démarrer la capture.');}
  };

  const startRecording = async () => {
    if (recording || finalizing || countdownLeft !== null || mediaRecorderRef.current) return;
    if (!stream) { if (isTauriMobile()) nativeCameraInputRef.current?.click(); else void startCamera(); return; }
    setRecordingError('');

    if (countdown > 0) {
      setCountdownLeft(countdown);
      return;
    }
    beginRecording();
  };

  useEffect(() => {
    if (countdownLeft === null) return;
    if (countdownLeft === 0) {
      setCountdownLeft(null);
      beginRecording();
      return;
    }
    const timeout = window.setTimeout(() => {
      setCountdownLeft((prev) => (prev === null ? null : prev - 1));
    }, 1000);
    return () => window.clearTimeout(timeout);
  }, [countdownLeft]);

  const stopRecording = () => {
    const recorder=mediaRecorderRef.current;
    if(!recorder||recorder.state!=='recording')return;
    setFinalizing(true);setRecording(false);cancelTimers();
    try{stopLocalVideoRecorder(recorder);}catch(e){cancelLocalVideoRecorder(recorder);mediaRecorderRef.current=null;setFinalizing(false);setRecordingError(e instanceof Error?e.message:'Impossible de finaliser la vidéo.');}
  };

  const goToDescriptionPage = () => {
    if (recordedBlob && (!sound.hasSelection || sound.ready)) {
      sound.stopPreview();
      navigate('/video-description', {
        state: {
          videoBlob: recordedBlob,
          userType: userType,
          draftTitle: recordedBlob === restoredBlob ? draft?.draftTitle : undefined,
          draftDescription: recordedBlob === restoredBlob ? draft?.draftDescription : undefined,
          soundDraft: sound.ready ? sound.draft : undefined
        }
      });
    }
  };

  const switchCamera = async () => {
    if (recording || finalizing) return;
    setCameraFacing((prev) => (prev === 'user' ? 'environment' : 'user'));
  };

  const toggleHdMode = () => {
    if (recording || finalizing) return;
    setHdMode((prev) => !prev);
  };

  const retakeVideo = () => {
    if (recordedUrl) {
      URL.revokeObjectURL(recordedUrl);
    }
    setRecordedUrl(null);
    setRecordedBlob(null);
    setRecordingError('');
    setCountdownLeft(null);
    cancelTimers();
    startCamera();
  };

  const handleFileImport = (e: React.ChangeEvent<HTMLInputElement>) => {
    const selected = e.target.files?.[0];
    e.target.value = '';
    if (!selected) return;
    const file = normalizeVideoFile(selected);
    if (!file) {
      alert('Veuillez sélectionner un fichier vidéo');
      return;
    }

    // Arrêter une caméra déjà active et invalider les requêtes en attente.
    cameraGenerationRef.current++;
    if (stream) {
      clearActiveStream(stream);
      setStream(null);
    }

    // Créer le blob et l'URL
    const url = URL.createObjectURL(file);
    setRecordedBlob(file);
    setRecordedUrl(url);
    setRecordingError('');
  };

  const formatTime = (seconds: number) => {
    const mins = Math.floor(seconds / 60);
    const secs = seconds % 60;
    return `${mins}:${secs.toString().padStart(2, '0')}`;
  };

  const toggleTorch = async () => {
    if (!stream || !torchAvailable) return;
    const videoTrack = stream.getVideoTracks()[0];
    if (!videoTrack) return;

    const next = !torchEnabled;
    try {
      await videoTrack.applyConstraints({
        advanced: [{ torch: next } as MediaTrackConstraintSet]
      });
      setTorchEnabled(next);
    } catch (error) {
      console.warn('Torch non supportée:', error);
      setTorchEnabled(false);
    }
  };

  const getEffectPreviewClass = (effectId: 'none' | 'warm' | 'cold' | 'bw' | 'cinematic') => {
    if (effectId === 'warm') return 'bg-gradient-to-r from-amber-300/80 via-orange-300/70 to-rose-300/80';
    if (effectId === 'cold') return 'bg-gradient-to-r from-cyan-300/80 via-sky-300/75 to-indigo-300/70';
    if (effectId === 'bw') return 'bg-gradient-to-r from-zinc-200 via-zinc-400 to-zinc-700';
    if (effectId === 'cinematic') return 'bg-gradient-to-r from-amber-800/90 via-slate-700/95 to-zinc-900';
    return 'bg-gradient-to-r from-[#19DB8A] to-[#FF8A3C]';
  };

  const formatPlayerTime = (seconds: number) => {
    if (!Number.isFinite(seconds)) return '--:--';
    const mins = Math.floor(seconds / 60);
    const secs = Math.floor(seconds % 60);
    return `${mins}:${secs.toString().padStart(2, '0')}`;
  };

  const playPreviewVideo = useCallback(() => {
    const video = previewVideoRef.current;
    if (!video) return;

    video.muted = true;
    const playPromise = video.play();
    if (playPromise) {
      playPromise
        .then(() => setPreviewPlaying(true))
        .catch(() => setPreviewPlaying(false));
    } else {
      setPreviewPlaying(true);
    }
  }, []);

  const togglePreviewPlay = () => {
    const video = previewVideoRef.current;
    if (!video) return;

    if (video.paused) {
      playPreviewVideo();
    } else {
      video.pause();
      setPreviewPlaying(false);
    }
  };

  const togglePreviewMute = () => {
    const next = !previewMuted;
    setPreviewMuted(next);
    if (previewVideoRef.current) {
      previewVideoRef.current.muted = next;
    }
  };

  const onPreviewSeek = (e: React.ChangeEvent<HTMLInputElement>) => {
    const nextTime = Number(e.target.value);
    setPreviewCurrentTime(nextTime);
    if (previewVideoRef.current) {
      previewVideoRef.current.currentTime = nextTime;
    }
  };

  const togglePreviewFullscreen = async () => {
    const container = previewVideoRef.current?.parentElement;
    if (!container) return;
    if (!document.fullscreenElement) {
      if (!container.requestFullscreen) {
        const video = previewVideoRef.current as (HTMLVideoElement & { webkitEnterFullscreen?: () => void }) | null;
        try { video?.webkitEnterFullscreen?.(); } catch {}
        return;
      }
      await container.requestFullscreen().catch(() => {});
      setIsFullscreenPreview(Boolean(document.fullscreenElement));
    } else {
      await document.exitFullscreen().catch(() => {});
      setIsFullscreenPreview(false);
    }
  };

  useEffect(() => {
    const onFsChange = () => {
      setIsFullscreenPreview(Boolean(document.fullscreenElement));
    };
    document.addEventListener('fullscreenchange', onFsChange);
    return () => document.removeEventListener('fullscreenchange', onFsChange);
  }, []);

  useEffect(() => {
    if (!recordedUrl) {
      setPreviewCurrentTime(0);
      setPreviewDuration(0);
      setPreviewPlaying(true);
      setPreviewMuted(true);
      return;
    }
    setPreviewCurrentTime(0);
    setPreviewPlaying(false);
    setPreviewMuted(true);

    const timeoutId = window.setTimeout(() => {
      const video = previewVideoRef.current;
      if (!video) return;
      // A running camera element can retain a stopped srcObject in WebKit/Chromium.
      // Recorded blob preview must use a clean media element and URL source.
      if (video.srcObject) video.srcObject = null;
      video.currentTime = 0;
      video.muted = sound.hasSelection ? sound.volumeOriginal === 0 : true;
      video.load();
      if (sound.hasSelection) { video.pause(); setPreviewPlaying(false); return; }
      video.play()
        .then(() => setPreviewPlaying(true))
        .catch(() => setPreviewPlaying(false));
    }, 150);

    return () => window.clearTimeout(timeoutId);
  }, [recordedUrl]);

  const openSound = () => {
    if (recording || finalizing) return;
    previewVideoRef.current?.pause(); sound.stopPreview(); setShowSettings(false); setShowSound(true);
  };
  // Monitor only during an actual recording, after the existing shutter gesture.
  // The original microphone track and permissions are never modified by this monitor.
  useEffect(() => {
    if (recording) { setShowSound(false); }
    else sound.stopPreview();
    return () => sound.stopPreview();
  }, [recording]);
  useEffect(() => {
    const video = previewVideoRef.current;
    if (!video || !sound.hasSelection) return;
    if(originalMonitor.helper.current)return; try { video.volume = sound.volumeOriginal; video.muted = sound.volumeOriginal === 0; } catch { /* Final mix gain still applies on export. */ }
  }, [recordedUrl, sound.hasSelection, sound.volumeOriginal]);
  const togglePreviewWithSound = async () => {
    if (!sound.hasSelection) { togglePreviewPlay(); return; }
    const video = previewVideoRef.current;
    if (!video) return;
    if (!video.paused) { if(originalMonitor.helper.current)originalMonitor.helper.current.pause();else video.pause(); sound.stopPreview(); return; }
    if (video.ended) video.currentTime = 0;
    if(originalMonitor.status==='preparing')return;
    const original=originalMonitor.helper.current;
    if(!original)try { video.volume = sound.volumeOriginal; video.muted = sound.volumeOriginal === 0; } catch {}
    if (sound.ready) void sound.playSegment(video.currentTime);
    try { if(original)await original.play(sound.volumeOriginal);else await video.play(); } catch { sound.stopPreview(); }
  };
  const seekPreviewWithSound = (event: React.ChangeEvent<HTMLInputElement>) => {
    onPreviewSeek(event);
    if (sound.ready && previewVideoRef.current && !previewVideoRef.current.paused) void sound.playSegment(Number(event.target.value));
  };

  return (
    <div className="cm-studio" ref={viewport.ref} style={viewport.style} data-cm-compact={viewport.compact} data-cm-short={viewport.short} data-cm-mobile={viewport.mobile} data-cm-stage={recordedUrl ? 'preview' : 'capture'}>
      <header className="cm-studio-top">
        <button type="button" className="cm-studio-icon" aria-label="Retour" onClick={() => navigate(-1)}><ChevronLeft size={24} /></button>
        <div className="cm-studio-top-copy">
          <h1>{recordedUrl ? 'Aperçu de la vidéo' : 'Créer une vidéo'}</h1>
          <p>{recordedUrl ? 'Étape 2 sur 3 · Vérifier' : 'Étape 1 sur 3 · Capturer ou importer'}</p>
          <button type="button" className="cm-studio-sound-top" aria-label="Ajouter un son" disabled={recording || finalizing} onClick={openSound}><Music2 size={14}/><span>{sound.clip ? sound.clip.name : sound.hasSelection ? 'Son à préparer' : 'Ajouter un son'}</span></button>
        </div>
        {!recordedUrl ? <button type="button" className="cm-studio-icon" aria-label="Réglages de capture" aria-expanded={showSettings} onClick={() => setShowSettings(!showSettings)}><SlidersHorizontal size={21} /></button> : <span />}
      </header>
      <div className="cm-studio-frame-area">
        <section data-theme-surface="media" aria-label={recordedUrl ? 'Aperçu vidéo' : 'Aperçu caméra'} className={`cm-studio-frame ${recordedUrl ? 'is-preview' : ''}`}>
          {recordedUrl ? (
            <>
              <video key="recorded-preview" ref={previewVideoRef} src={recordedUrl} autoPlay={!sound.hasSelection} loop={!sound.hasSelection} muted={sound.hasSelection ? originalMonitor.status==='ready' || sound.volumeOriginal === 0 : previewMuted} playsInline preload="auto" onClick={() => void togglePreviewWithSound()}
                onLoadedMetadata={e => { const duration=readFiniteMediaDuration(e.currentTarget); if(duration!==null)setPreviewDuration(duration); }} onDurationChange={e => { const duration=readFiniteMediaDuration(e.currentTarget); if(duration!==null)setPreviewDuration(duration); }} onProgress={e => { const duration = readFiniteMediaDuration(e.currentTarget); if(duration !== null) setPreviewDuration(duration); }} onTimeUpdate={e => { setPreviewCurrentTime(e.currentTarget.currentTime); const duration=readFiniteMediaDuration(e.currentTarget); if(duration !== null)setPreviewDuration(duration); }} onError={() => setRecordingError('La lecture de cet aperçu est indisponible sur cet appareil. Le fichier reste conservé.') }
                onPlay={() => setPreviewPlaying(true)} onPause={() => { setPreviewPlaying(false); sound.stopPreview(); }} onEnded={() => { setPreviewPlaying(false); sound.stopPreview(); }} />
              {!previewPlaying && <button type="button" onClick={() => void togglePreviewWithSound()} className="absolute left-1/2 top-1/2 z-30 flex h-16 w-16 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full bg-white/90 text-black shadow-2xl" disabled={originalMonitor.status==='preparing'} aria-label="Lire la vidéo enregistrée"><Play size={28} fill="currentColor" /></button>}
              <div className="cm-studio-preview-bar">
                <div className="cm-studio-preview-row">
                  <button type="button" onClick={() => void togglePreviewWithSound()} disabled={originalMonitor.status==='preparing'} aria-label={previewPlaying ? 'Mettre en pause' : 'Lire'}>{previewPlaying ? <Pause size={18} /> : <Play size={18} />}</button>
                  <button type="button" onClick={sound.hasSelection ? sound.toggleOriginal : togglePreviewMute} aria-label={(sound.hasSelection ? sound.volumeOriginal === 0 : previewMuted) ? 'Activer le son original' : 'Couper le son original'}>{(sound.hasSelection ? sound.volumeOriginal === 0 : previewMuted) ? <VolumeX size={18} /> : <Volume2 size={18} />}</button>
                  <button type="button" onClick={togglePreviewFullscreen} aria-label="Plein écran">{isFullscreenPreview ? <Minimize2 size={17} /> : <Maximize2 size={17} />}</button>
                  <small>{formatPlayerTime(previewCurrentTime)} / {previewDuration > 0 ? formatPlayerTime(previewDuration) : '--:--'}</small>
                </div>
                <input type="range" aria-label="Position de lecture" min={0} max={Math.max(0, previewDuration)} disabled={previewDuration<=0} step={0.1} value={Math.min(previewCurrentTime, previewDuration || 0)} onChange={seekPreviewWithSound} className="cm-studio-range" />
              </div>
            </>
          ) : (
            <>
              <video key="camera-preview" ref={videoRef} autoPlay muted playsInline style={{ transform: `${cameraFacing === 'user' ? 'scaleX(-1)' : ''} scale(${zoom})`.trim(), filter: getComposedFilter() }} />
              {!stream && <div className="cm-studio-empty"><span className="cm-studio-empty-icon"><Camera size={30} strokeWidth={1.6} /></span><strong>Aperçu caméra</strong><p>Ouvrez la caméra ou importez une vidéo depuis votre galerie.</p></div>}
              {stream && <div className="cm-studio-shade" />}
              <div className={`cm-studio-status ${recording ? 'is-recording' : ''}`}>
                {recording || stream ? <span className="cm-studio-status-dot" /> : <Camera size={13} />}
                {finalizing ? 'Préparation vidéo…' : recording ? formatTime(recordingTime) : stream ? 'Caméra prête' : 'Vidéo' }
              </div>
              <aside className="cm-studio-rail" aria-label="Outils rapides">
                <button type="button" className="cm-studio-tool" aria-label="Qualité vidéo" aria-pressed={hdMode} onClick={toggleHdMode}><span className="cm-studio-tool-icon">{hdMode ? '4K' : 'HD'}</span><span>Qualité</span></button>
                <button type="button" className="cm-studio-tool" aria-label="Retouche" aria-pressed={beautyMode} onClick={() => setBeautyMode(prev => !prev)}><span className="cm-studio-tool-icon"><Aperture size={20} /></span><span>Retouche</span></button>
                <button type="button" className="cm-studio-tool" aria-label="Éclairage" aria-pressed={torchEnabled} onClick={toggleTorch} disabled={!torchAvailable}><span className="cm-studio-tool-icon"><Lightbulb size={20} /></span><span>Flash</span></button>
                <button type="button" className="cm-studio-tool" aria-label="Audio" aria-pressed={audioEnabled} onClick={toggleAudio}><span className="cm-studio-tool-icon">{audioEnabled ? <Volume2 size={20} /> : <VolumeX size={20} />}</span><span>Audio</span></button>
                <button type="button" className="cm-studio-tool" aria-label="Effets et réglages" aria-expanded={showSettings} onClick={() => setShowSettings(!showSettings)}><span className="cm-studio-tool-icon"><Palette size={20} /></span><span>Effets</span></button>
              </aside>
              {!recording && stream && <div className="cm-studio-hint">{countdown > 0 ? `Départ dans ${countdown}s · ` : ''}{maxDuration}s · {speed}×</div>}
            </>
          )}
          <canvas ref={canvasRef} className="hidden" />
          {countdownLeft !== null && countdownLeft > 0 && !recording && <div className="cm-studio-countdown">{countdownLeft}</div>}
          {recordingError && <div role="alert" className="cm-studio-error">{recordingError}</div>}
          {showSettings && !recordedUrl && (
            <section className="cm-studio-sheet" aria-label="Réglages de capture">
              <header className="cm-studio-sheet-header"><h2>Personnaliser la capture</h2><button type="button" aria-label="Fermer les réglages" onClick={() => setShowSettings(false)}><X size={20} /></button></header>
              <div className="cm-studio-sheet-scroll">
                <div className="cm-studio-setting"><h3 className="cm-studio-setting-title"><Palette size={16} /> Effets</h3><div className="cm-studio-choice-grid">
                  {effectOptions.map(effect => <button type="button" key={effect.id} className="cm-studio-choice cm-studio-effect" aria-pressed={liveEffect === effect.id} onClick={() => setLiveEffect(effect.id)}><span className={`w-3.5 h-3.5 rounded-full ${getEffectPreviewClass(effect.id)}`} />{effect.label}</button>)}
                </div></div>
                <div className="cm-studio-setting"><h3 className="cm-studio-setting-title"><Tv size={16} /> Qualité vidéo</h3><div className="cm-studio-choice-grid"><button type="button" className="cm-studio-choice" aria-pressed={!hdMode} onClick={() => { if (hdMode) toggleHdMode(); }}>HD</button><button type="button" className="cm-studio-choice" aria-pressed={hdMode} onClick={() => { if (!hdMode) toggleHdMode(); }}>4K</button></div></div>
                <div className="cm-studio-setting"><h3 className="cm-studio-setting-title"><Volume2 size={16} /> Audio</h3><div className="cm-studio-choice-grid"><button type="button" className="cm-studio-choice" aria-pressed={!audioEnabled} onClick={() => { if (audioEnabled) toggleAudio(); }}>Muet</button><button type="button" className="cm-studio-choice" aria-pressed={audioEnabled} onClick={() => { if (!audioEnabled) toggleAudio(); }}>Activé</button></div></div>
                <div className="cm-studio-setting"><h3 className="cm-studio-setting-title"><Gauge size={16} /> Vitesse</h3><div className="cm-studio-choice-grid">{[0.5,1,2].map(item => <button type="button" key={item} className="cm-studio-choice" aria-pressed={speed === item} onClick={() => setSpeed(item)}>{item}×</button>)}</div></div>
                <div className="cm-studio-setting"><h3 className="cm-studio-setting-title"><Timer size={16} /> Retardateur</h3><div className="cm-studio-choice-grid">{[0,3,10].map(item => <button type="button" key={item} className="cm-studio-choice" aria-pressed={countdown === item} onClick={() => setCountdown(item)}>{item === 0 ? 'Sans' : `${item}s`}</button>)}</div></div>
                <div className="cm-studio-setting"><label className="cm-studio-setting-title" htmlFor="studio-brightness"><Sun size={16} /> Luminosité</label><input id="studio-brightness" type="range" min="50" max="150" value={brightness} onChange={e => setBrightness(Number(e.target.value))} className="cm-studio-range"/><output className="cm-studio-value">{brightness}%</output></div>
                <div className="cm-studio-setting"><label className="cm-studio-setting-title" htmlFor="studio-zoom"><ScanLine size={16} /> Zoom</label><input id="studio-zoom" type="range" min="1" max="2" step="0.1" value={zoom} onChange={e => setZoom(Number(e.target.value))} className="cm-studio-range"/><output className="cm-studio-value">{zoom.toFixed(1)}×</output></div>
              </div>
            </section>
          )}
        </section>
      </div>
      <footer className="cm-studio-dock">
        {!recordedUrl ? (
          <>
            <div className="cm-studio-duration" role="group" aria-label="Durée de capture">
              {[15,60].map(item => <button type="button" key={item} aria-pressed={maxDuration === item} onClick={() => setMaxDuration(item)}>{item}s</button>)}
            </div>
            <div className="cm-studio-controls">
              <button type="button" className="cm-studio-side" aria-label="Importer depuis la galerie" disabled={recording || finalizing} onClick={() => fileInputRef.current?.click()}><span className="cm-studio-side-icon"><GalleryIcon size={23} strokeWidth={1.8}/></span><span>Galerie</span></button>
              <button type="button" className={`cm-studio-shutter ${recording ? 'is-recording' : ''}`} onClick={recording ? stopRecording : startRecording} disabled={finalizing || countdownLeft !== null || (!recording && sound.hasSelection && !sound.ready)} aria-label={recording ? 'Arrêter l’enregistrement' : stream ? 'Enregistrer' : 'Ouvrir la caméra'}><span className="cm-studio-shutter-ring"><span className="cm-studio-shutter-fill">{recording ? <span className="w-6 h-6 rounded-sm bg-black"/> : <Camera size={27} strokeWidth={1.9}/>}</span></span><span>{finalizing ? 'Traitement…' : recording ? 'Arrêter' : stream ? 'Filmer' : 'Caméra'}</span></button>
              <button type="button" className="cm-studio-side" aria-label="Retourner la caméra" onClick={switchCamera}><span className="cm-studio-side-icon"><FlipHorizontal size={23} strokeWidth={1.8}/></span><span>Retourner</span></button>
            </div>
          </>
        ) : <><p className="cm-studio-preview-note">{sound.hasSelection ? originalMonitor.status==='preparing' ? 'Préparation de l’écoute originale…' : originalMonitor.status==='unavailable' ? 'Le volume original sera appliqué au montage; la préécoute de ce volume est limitée.' : 'Écoutez votre son et réglez le volume avant de continuer.' : 'Vérifiez votre vidéo, puis ajoutez sa légende.'}</p>{sound.hasSelection && !sound.ready && <p className="cm-studio-preview-note" role="status">Terminez ou retirez le son sélectionné.</p>}<div className="cm-studio-preview-actions"><button type="button" onClick={retakeVideo}><RotateCcw size={18} />Refaire</button><button type="button" onClick={goToDescriptionPage} disabled={!recordedBlob || (sound.hasSelection && !sound.ready)}>Continuer <ArrowRight size={19} /></button></div></>}
      </footer>
      {showSound && <LocalSoundPanel sound={sound} onClose={() => setShowSound(false)} />}
      {!showSound && sound.error && <div className="cm-studio-sound-warning" role="status">{sound.error}</div>}
      {/* Camera fallback opens the iPhone picker on a user's tap, never automatically. */}
      <input ref={nativeCameraInputRef} type="file" accept="video/*,.mov,.mp4,.m4v" capture={cameraFacing} className="hidden" onChange={handleFileImport} />
      {/* Input file caché */}
      <input
        ref={fileInputRef}
        type="file"
        accept="video/*,.mov,.mp4,.m4v"
        className="hidden"
        onChange={handleFileImport}
      />
    </div>
  );
};

export default CreateContentPage;
