import { useOriginalAudioMonitor } from '../../hooks/useOriginalAudioMonitor';
import { Music2 } from 'lucide-react';
import LocalSoundPanel from '../../components/LocalSoundPanel';
import { useLocalSound } from '../../hooks/useLocalSound';
import { assertLocalVideoCaptureReady, constructLocalVideoRecorder, startLocalVideoRecorder, stopLocalVideoRecorder, cancelLocalVideoRecorder, makeLocalRecordedBlob, validateLocalRecordedBlob, readValidatedLocalVideoInfo } from '../../services/localVideoRecorder';
import { useVisualViewportStyle } from '../../hooks/useVisualViewportStyle';
import React, { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  X,
  Check,
  Loader2,
  Upload,
  Play,
  Volume2,
  VolumeX
} from 'lucide-react';
import { UserType } from '../../types';
import { uploadPerformanceVideo } from '../../services/performanceService';
import { getFirebaseAuth, getFirestoreDb } from '../../services/firebase';
import { doc, getDoc } from 'firebase/firestore';
import { permissionService } from '../../services/permissionService';
import { captureBlob, chooseRecorderMimeType, hasLiveCapture, normalizeVideoFile, stopMediaStream, isTauriMobile } from '../../utils/iosDevice';
import RightSidebar from '../../components/RightSidebar';
import '../../styles/create-studio.css';

const PerformanceRecordingPage: React.FC<{ userType: UserType }> = ({ userType }) => {
  const navigate = useNavigate();
  const viewport = useVisualViewportStyle();
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const previewVideoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<BlobPart[]>([]);
  const animationFrameRef = useRef<number | null>(null);

  const [caption, setCaption] = useState('');
  const [uploading, setUploading] = useState(false);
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
  const [recordedBlob, setRecordedBlob] = useState<Blob | null>(null);
  const [cameraFacing, setCameraFacing] = useState<'user' | 'environment'>('user');
  const [showCaptionInput, setShowCaptionInput] = useState(false);
  const [recordingTime, setRecordingTime] = useState(0);
  const [audioEnabled, setAudioEnabled] = useState(true);
  const [previewPlaying, setPreviewPlaying] = useState(true);
  const sound = useLocalSound();
  const [showSound,setShowSound]=useState(false);
  const originalMonitor = useOriginalAudioMonitor(recordedBlob,recordedUrl,previewVideoRef,sound.ready,sound.volumeOriginal);
  const [brightness, setBrightness] = useState(100);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const nativeCameraInputRef = useRef<HTMLInputElement>(null);
  const activeStreamRef = useRef<MediaStream | null>(null);
  const cameraGenerationRef = useRef(0);
  const captureActiveRef = useRef(true);
  const [recordingError,setRecordingError] = useState('');

  const isAthlete = userType === UserType.ATHLETE;

  // Timer pour l'enregistrement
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

  const openSoundPanel = () => { if (!recording && !finalizing) { previewVideoRef.current?.pause();sound.stopPreview();setShowSound(true); } };
  useEffect(()=>{if(recording)setShowSound(false);else sound.stopPreview();return ()=>sound.stopPreview();},[recording]);
  useEffect(()=>{const v=previewVideoRef.current;if(v&&sound.hasSelection&&!originalMonitor.helper.current)try{v.volume=sound.volumeOriginal;v.muted=sound.volumeOriginal===0}catch{}},[recordedUrl,sound.hasSelection,sound.volumeOriginal]);
  const playSoundPreview=async()=>{if(!sound.hasSelection){playRecordedPreview();return;}const v=previewVideoRef.current;if(!v)return;if(v.ended)v.currentTime=0;if(sound.ready)void sound.playSegment(v.currentTime);try{if(originalMonitor.helper.current)await originalMonitor.helper.current.play(sound.volumeOriginal);else await v.play();}catch{sound.stopPreview();}};
  useEffect(() => {
    if (recordedUrl) return () => URL.revokeObjectURL(recordedUrl);
  }, [recordedUrl]);

  useEffect(() => {
    captureActiveRef.current = true;
    return () => {
      captureActiveRef.current = false;
      cameraGenerationRef.current++;
      const recorder = mediaRecorderRef.current;
      if (recorder && recorder.state !== 'inactive') {
        recorder.onstop = null;
        try { recorder.stop(); } catch {}
      }
      stopMediaStream(activeStreamRef.current);
      activeStreamRef.current = null;
      if (animationFrameRef.current !== null) cancelAnimationFrame(animationFrameRef.current);
    };
  }, []);
  useEffect(() => {
    let active=true;
    if (!recordedUrl) void Promise.all([permissionService.canAutomaticallyPreview('camera'),permissionService.canAutomaticallyPreview('microphone')]).then(([camera,mic])=>{if(active&&camera&&mic)void startCamera(false);});
    return () => { active=false; cameraGenerationRef.current++; stopMediaStream(activeStreamRef.current); activeStreamRef.current = null; };
  }, [cameraFacing]);
  useEffect(() => {
    const pauseCapture = () => {
      if (!document.hidden) return;
      cameraGenerationRef.current++;
      const recorder = mediaRecorderRef.current;
      if (recorder?.state === 'recording') {
        recorder.onstop = null;
        try { recorder.stop(); } catch {}
        setRecording(false);
      }
      stopMediaStream(activeStreamRef.current);
      activeStreamRef.current = null;
      setStream(null);
      if (animationFrameRef.current !== null) cancelAnimationFrame(animationFrameRef.current);
    };
    document.addEventListener('visibilitychange', pauseCapture);
    return () => document.removeEventListener('visibilitychange', pauseCapture);
  }, []);

  useEffect(() => {
    if (!recordedUrl) {
      setPreviewPlaying(true);
      return;
    }

    const timeoutId = window.setTimeout(() => {
      const video = previewVideoRef.current;
      if (!video) return;
      // A running camera element can retain a stopped srcObject in WebKit/Chromium.
      // Recorded blob preview must use a clean media element and URL source.
      if (video.srcObject) video.srcObject = null;

      video.currentTime = 0;
      video.muted = sound.hasSelection ? sound.volumeOriginal === 0 : true;
      video.load();
      if(sound.hasSelection){video.pause();setPreviewPlaying(false);return;}
      video.play()
        .then(() => setPreviewPlaying(true))
        .catch(() => setPreviewPlaying(false));
    }, 150);

    return () => window.clearTimeout(timeoutId);
  }, [recordedUrl]);

  const playRecordedPreview = () => {
    const video = previewVideoRef.current;
    if (!video) return;

    video.muted = true;
    video.play()
      .then(() => setPreviewPlaying(true))
      .catch(() => setPreviewPlaying(false));
  };

  const startCamera = async (explicit = true) => {
    const generation = ++cameraGenerationRef.current;
    try {
      stopMediaStream(activeStreamRef.current); activeStreamRef.current = null; setStream(null);
      if (!hasLiveCapture()) { setRecordingError('Capture intégrée indisponible. Utilisez la caméra iPhone ou importez une vidéo.'); return; }

      if(!explicit&&(!await permissionService.canAutomaticallyPreview('camera')||!await permissionService.canAutomaticallyPreview('microphone')))return;
      const cameraGranted = explicit ? await permissionService.requestCamera() : true;
      if (generation !== cameraGenerationRef.current || !captureActiveRef.current) return;
      if (!cameraGranted) { setRecordingError('Caméra indisponible. Vous pouvez importer une vidéo.'); return; }
      const micGranted = explicit ? await permissionService.requestMicrophone() : true;
      if (generation !== cameraGenerationRef.current || !captureActiveRef.current) return;

      // Essayer d'abord avec des contraintes flexibles
      let newStream;
      try {
        newStream = await navigator.mediaDevices.getUserMedia({
          video: {
            facingMode: cameraFacing,
            width: { ideal: 1920 },
            height: { ideal: 1080 },
            aspectRatio: { ideal: 9/16 }
          },
          audio: micGranted
        });
      } catch (e) {
        if (!['OverconstrainedError','ConstraintNotSatisfiedError'].includes(String((e as {name?:string})?.name))) throw e;
        // Si ça échoue, essayer sans contraintes strictes
        console.warn('Contraintes vidéo échouées, essai sans contraintes:', e);
        newStream = await navigator.mediaDevices.getUserMedia({
          video: {
            facingMode: cameraFacing
          },
          audio: micGranted
        });
      }

      if (generation !== cameraGenerationRef.current || !captureActiveRef.current) { stopMediaStream(newStream); return; }
      activeStreamRef.current = newStream;
      newStream.getAudioTracks().forEach(track => { track.enabled = audioEnabled; });
      setRecordingError('');
      setStream(newStream);
      if (videoRef.current) {
        videoRef.current.srcObject = newStream;
        videoRef.current.play().catch(() => {});
      }
    } catch (e) {
      await permissionService.noteCaptureFailure(['camera','microphone'],e);
      console.error('Erreur caméra:', e);
      if (generation === cameraGenerationRef.current && captureActiveRef.current) setRecordingError("Impossible d’accéder à la caméra. Importez une vidéo ou utilisez la caméra iPhone.");
    }
  };

  const toggleAudio = () => {
    if (stream) {
      stream.getAudioTracks().forEach((track) => {
        track.enabled = !audioEnabled;
      });
      setAudioEnabled(!audioEnabled);
    }
  };

  const startRecording = async () => {
    if (!stream) { if (isTauriMobile()) nativeCameraInputRef.current?.click(); else void startCamera(); return; }
    if (!videoRef.current || recording || finalizing || mediaRecorderRef.current) return;
    const generation=cameraGenerationRef.current;
    const owned = () => captureActiveRef.current && generation === cameraGenerationRef.current;
    setRecordingError('');
    const chunks: Blob[] = []; chunksRef.current = chunks;
    let recorder: MediaRecorder;
    try {
      assertLocalVideoCaptureReady(stream,videoRef.current);
      const recordable = new MediaStream([...stream.getVideoTracks(),...stream.getAudioTracks().filter(track=>track.enabled)]);
      recorder = constructLocalVideoRecorder(recordable,{videoBitsPerSecond:4000000});
    } catch (e) { setRecordingError(e instanceof Error ? e.message : 'Caméra ou format vidéo indisponible. Réessayez.'); return; }
    recorder.ondataavailable = e => { if (e.data?.size) chunks.push(e.data); };
    recorder.onstop = async () => {
      if (!owned()) { stream.getTracks().forEach(t=>t.stop()); return; }
      setRecording(false); setFinalizing(true);
      // Final data arrived. Release obsolete camera stream before opening decoder, especially WebKit.
      stopMediaStream(stream); if (activeStreamRef.current === stream) activeStreamRef.current = null; setStream(null);
      if(videoRef.current?.srcObject)videoRef.current.srcObject=null;
      const controller=new AbortController(); validateClipRef.current?.abort();validateClipRef.current=controller;
      try {
        const blob=await validateLocalRecordedBlob(makeLocalRecordedBlob(recorder,chunks),controller.signal);
        if(!owned()||controller.signal.aborted)return;
        stopMediaStream(stream); if (activeStreamRef.current === stream) activeStreamRef.current = null; setStream(null);
        const url=URL.createObjectURL(blob); setRecordedBlob(blob); setRecordedUrl(url); setRecordingError('');
        setShowCaptionInput(true);
      } catch(e) {
        if(owned()&&!controller.signal.aborted){ stopMediaStream(stream); if (activeStreamRef.current === stream) activeStreamRef.current = null; setStream(null); setRecordingError(e instanceof Error?e.message:'Vidéo illisible. Recommencez ou importez une vidéo.'); }
      } finally {
        if(validateClipRef.current===controller)validateClipRef.current=null;
        if(mediaRecorderRef.current===recorder)mediaRecorderRef.current=null;
        if(owned())setFinalizing(false);
      }
    };
    recorder.onerror=()=>{
      cancelLocalVideoRecorder(recorder); if(mediaRecorderRef.current===recorder)mediaRecorderRef.current=null;
      if(owned()){ stopMediaStream(stream); if (activeStreamRef.current === stream) activeStreamRef.current = null; setStream(null);  setRecording(false);setFinalizing(false);setRecordingError('La capture a échoué. Réessayez ou importez une vidéo.'); }
    };
    try {
      startLocalVideoRecorder(recorder);mediaRecorderRef.current=recorder;setRecording(true);if(sound.ready)void sound.playSegment(0);

    } catch(e) {cancelLocalVideoRecorder(recorder);mediaRecorderRef.current=null;setRecordingError(e instanceof Error?e.message:'Impossible de démarrer la capture.');}
  };

  const stopRecording = () => {
    const recorder=mediaRecorderRef.current;
    if(!recorder||recorder.state!=='recording')return;
    setFinalizing(true);setRecording(false);
    try{stopLocalVideoRecorder(recorder);}catch(e){cancelLocalVideoRecorder(recorder);mediaRecorderRef.current=null;setFinalizing(false);setRecordingError(e instanceof Error?e.message:'Impossible de finaliser la vidéo.');}
  };

  const switchCamera = () => {
    if (recording || finalizing) return;
    setCameraFacing((prev) => (prev === 'user' ? 'environment' : 'user'));
  };

  const retakeVideo = () => {
    if (recordedUrl) {
      URL.revokeObjectURL(recordedUrl);
    }
    setRecordedUrl(null);
    setRecordedBlob(null);
    setCaption('');
    setShowCaptionInput(false);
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

    cameraGenerationRef.current++; stopMediaStream(activeStreamRef.current); activeStreamRef.current = null; setStream(null);
    setRecordingError('');
    const url = URL.createObjectURL(file);
    setRecordedBlob(file);
    setRecordedUrl(url);
    setShowCaptionInput(true);
  };

  const goToDescriptionPage = () => {
    if (recordedBlob && (!sound.hasSelection || sound.ready)) {
      sound.stopPreview();
      navigate('/video-description', {
        state: {
          videoBlob: recordedBlob,
          userType: userType,
          soundDraft: sound.ready ? sound.draft : undefined
        }
      });
    }
  };

  const handlePublish = async () => {
    if (!recordedBlob || !caption.trim()) {
      alert('Veuillez ajouter une description');
      return;
    }

    setUploading(true);
    try {
      const auth = getFirebaseAuth();
      const db = getFirestoreDb();
      const currentUser = auth.currentUser;

      if (!currentUser) {
        alert('Vous devez être connecté');
        setUploading(false);
        return;
      }

      const userSnap = await getDoc(doc(db, 'users', currentUser.uid));
      const userData = userSnap.data() as any;

      console.log('📤 Publication de la vidéo de performance...');

      await uploadPerformanceVideo(
        currentUser.uid,
        userData?.displayName || currentUser.email || 'Utilisateur',
        userData?.photoUrl,
        recordedBlob,
        caption,
        'performance'
      );

      console.log('Vidéo enregistrée pour revue');

      navigate('/profile');

      setTimeout(() => {
        alert('Vidéo enregistrée pour revue avant publication.');
      }, 500);
    } catch (e) {
      console.error('❌ Erreur publication:', e);
      alert('Erreur lors de la publication. Veuillez réessayer.');
      setUploading(false);
    }
  };

  const formatTime = (seconds: number) => {
    const mins = Math.floor(seconds / 60);
    const secs = seconds % 60;
    return `${mins}:${secs.toString().padStart(2, '0')}`;
  };

  if (recordedUrl) return (
    <div className="cm-studio" ref={viewport.ref} style={viewport.style} data-cm-compact={viewport.compact} data-cm-short={viewport.short} data-cm-mobile={viewport.mobile}>
      <header className="cm-studio-top"><button type="button" className="cm-studio-icon" aria-label="Retour" onClick={() => navigate(-1)}><X size={22}/></button><div className="cm-studio-top-copy"><h1>Aperçu de la vidéo</h1><p>Étape 2 sur 3 · Vérifier</p><button type="button" className="cm-studio-sound-top" aria-label="Ajouter un son" onClick={openSoundPanel}><Music2 size={14}/><span>{sound.clip?sound.clip.name:'Ajouter un son'}</span></button></div><span /></header>
      <div className="cm-studio-frame-area"><section data-theme-surface="media" className="cm-studio-frame is-preview" aria-label="Aperçu vidéo"><video key="recorded-preview" ref={previewVideoRef} src={recordedUrl} autoPlay={!sound.hasSelection} loop={!sound.hasSelection} muted={sound.hasSelection?originalMonitor.status==='ready'||sound.volumeOriginal===0:true} playsInline controls onPlay={()=>{setPreviewPlaying(true);}} onPause={()=>{setPreviewPlaying(false);sound.stopPreview();}} onEnded={()=>sound.stopPreview()} />{!previewPlaying && <button type="button" onClick={()=>void playSoundPreview()} className="absolute left-1/2 top-1/2 z-30 flex h-16 w-16 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full bg-white/90 text-black shadow-2xl" aria-label="Lire la vidéo enregistrée"><Play size={28} fill="currentColor" /></button>}</section></div>
      <footer className="cm-studio-dock"><p className="cm-studio-preview-note">{sound.hasSelection&&originalMonitor.status==='unavailable'?'Le volume original sera appliqué au montage; préécoute limitée.':'Vérifiez votre vidéo, puis ajoutez sa légende.'}</p><div className="cm-studio-preview-actions"><button type="button" onClick={retakeVideo}>Refaire</button><button type="button" onClick={goToDescriptionPage} disabled={!recordedBlob || (sound.hasSelection && !sound.ready)}><Check size={19}/>Continuer</button></div></footer>
      {showSound && <LocalSoundPanel sound={sound} onClose={()=>setShowSound(false)} />}
    </div>
  );

  return (
    <div ref={viewport.ref} style={viewport.style} data-cm-mobile={viewport.mobile} data-cm-compact={viewport.compact} data-cm-short={viewport.short} data-theme-surface="media" className="cm-legacy-capture fixed inset-0 bg-black z-50 overflow-hidden">
      {/* Vidéo principale - plein écran */}
      <div className="absolute inset-0 w-full h-full bg-black flex items-center justify-center">
        {recordedUrl ? (
          <>
            <video
              key="recorded-preview"
              ref={previewVideoRef}
              src={recordedUrl}
              className="w-full h-full object-cover"
              autoPlay
              loop
              muted
              playsInline
              controls
              onPlay={() => setPreviewPlaying(true)}
              onPause={() => setPreviewPlaying(false)}
            />
            {!previewPlaying && (
              <button
                type="button"
                onClick={playRecordedPreview}
                className="absolute left-1/2 top-1/2 z-30 flex h-16 w-16 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full bg-white/90 text-black shadow-2xl"
                aria-label="Lire la vidéo enregistrée"
              >
                <Play size={28} fill="currentColor" />
              </button>
            )}
          </>
        ) : (
          <video
            key="camera-preview"
            ref={videoRef}
            className="w-full h-full object-cover"
            autoPlay
            muted
            playsInline
            style={{
              transform: cameraFacing === 'user' ? 'scaleX(-1)' : 'none',
              filter: `brightness(${brightness}%)`
            }}
          />
        )}

        <canvas ref={canvasRef} className="hidden" />

        <div className="absolute inset-0 bg-gradient-to-b from-black/30 via-transparent to-black/50 pointer-events-none" />

        {/* Header */}
        <div className="absolute top-0 left-0 right-0 p-4 flex items-center justify-between z-20 safe-area-top">
          <button
            onClick={() => navigate(-1)}
            className="w-10 h-10 rounded-full bg-black/50 backdrop-blur-md flex items-center justify-center text-white hover:bg-black/70 transition-all"
          >
            <X size={24} />
          </button>

          {!recordedUrl && (
            <div className="flex gap-2"><button type="button" className="cm-sound-alternate-top" aria-label="Ajouter un son" disabled={recording||finalizing} onClick={openSoundPanel}><Music2 size={16}/><span>{sound.clip?sound.clip.name:'Ajouter un son'}</span></button></div>
          )}
        </div>

        {/* Timer d'enregistrement */}
        {recording && (
          <div className="absolute capture-indicator-top left-1/2 -translate-x-1/2 z-20">
            <div className="bg-red-500/90 backdrop-blur-md px-4 py-2 rounded-full flex items-center gap-2 shadow-lg">
              <div className="w-3 h-3 bg-white rounded-full animate-pulse" />
              <span className="text-white font-bold text-sm">{formatTime(recordingTime)}</span>
            </div>
          </div>
        )}

        {/* Indicateur de caméra prête */}
        {!recording && !recordedUrl && stream && (
          <div className="absolute capture-indicator-top left-1/2 -translate-x-1/2 z-20">
            <div className="bg-black/60 backdrop-blur-md px-4 py-2 rounded-full">
              <span className="text-white text-sm font-semibold">
                Appuyez pour enregistrer
              </span>
            </div>
          </div>
        )}
      </div>

      {/* Barre de navigation verticale - superposée */}
      <div className="absolute right-0 top-0 bottom-0 z-30">
        <RightSidebar
          onSwitchCamera={switchCamera}
          onToggleFlash={() => {}}
          flashEnabled={false}
        />
      </div>

      {/* Contrôles d'enregistrement */}
      {!recordedUrl && (
        <div className="bg-gradient-to-t from-black via-black/95 to-transparent p-6 safe-area-bottom absolute bottom-0 left-0 right-0">
          <div className="flex justify-center items-center gap-6">
            <button
              onClick={() => fileInputRef.current?.click()}
              className="flex flex-col items-center gap-2 group"
            >
              <div className="w-14 h-14 rounded-full bg-white/10 backdrop-blur-md border-2 border-white/30 flex items-center justify-center group-hover:border-white/50 transition-all">
                <Upload size={24} className="text-white" />
              </div>
              <span className="text-white text-xs font-semibold">Importer</span>
            </button>

            <button
              onClick={recording ? stopRecording : startRecording}
              disabled={finalizing || (!recording && sound.hasSelection && !sound.ready)}
              className="relative group"
              aria-label={recording ? 'Arrêter l’enregistrement' : stream ? 'Enregistrer' : 'Ouvrir la caméra iPhone'}
            >
              {recording ? (
                <div className="w-24 h-24 rounded-full bg-gradient-to-br from-[#19DB8A] to-[#15a86f] shadow-2xl shadow-[#19DB8A]/50 flex items-center justify-center animate-pulse">
                  <div className="w-10 h-10 bg-white rounded-full" />
                </div>
              ) : (
                <div className="w-24 h-24 rounded-full border-4 border-[#19DB8A] flex items-center justify-center group-hover:border-[#19DB8A] group-hover:shadow-lg group-hover:shadow-[#19DB8A]/50 transition-all duration-300">
                  <div className="w-20 h-20 rounded-full bg-gradient-to-br from-[#19DB8A] to-[#15a86f] group-hover:scale-110 transition-all duration-300" />
                </div>
              )}
            </button>

            <div className="w-14" />
          </div>
        </div>
      )}

      {finalizing && <div role="status" className="absolute top-24 left-1/2 -translate-x-1/2 bg-black/80 rounded-full p-3 z-[60] text-white text-xs">Préparation vidéo…</div>}
      {/* Input file caché */}
      {recordingError && <div role="alert" className="absolute bottom-32 left-4 right-4 bg-black/80 rounded-xl p-3 z-[60] text-white text-sm">{recordingError}</div>}
      <input ref={nativeCameraInputRef} type="file" accept="video/*,.mov,.mp4,.m4v" capture={cameraFacing} className="hidden" onChange={handleFileImport} />
      <input
        ref={fileInputRef}
        type="file"
        accept="video/*,.mov,.mp4,.m4v"
        className="hidden"
        onChange={handleFileImport}
      />

      {/* Panneau de légende */}
      {showCaptionInput && recordedUrl && (
        <div className="bg-gradient-to-t from-black via-black/95 to-transparent p-6 safe-area-bottom absolute bottom-0 left-0 right-0">
          <div className="space-y-4">
            <div className="flex gap-3">
              <button
                onClick={retakeVideo}
                className="flex-1 py-4 rounded-full bg-white/10 backdrop-blur-md border border-white/20 text-white font-bold hover:bg-white/20 transition-all"
              >
                Refaire
              </button>
              <button
                onClick={goToDescriptionPage}
                className="flex-1 py-4 rounded-full bg-[#19DB8A] text-black font-bold flex items-center justify-center gap-2 hover:bg-[#19DB8A]/90 transition-all"
              >
                <Check size={20} />
                Continuer
              </button>
            </div>
          </div>
        </div>
      )}
      {showSound && <LocalSoundPanel sound={sound} onClose={()=>setShowSound(false)} />}
    </div>
  );
};

export default PerformanceRecordingPage;
