
import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import Button from '../../components/Button';
import AppleAuthButton, { IOS_SOCIAL_AUTH_DIMENSIONS } from '../../components/AppleAuthButton';
import { Mail, Lock, LogIn, ChevronLeft, Eye, EyeOff } from 'lucide-react';
import { sendPasswordResetEmail, signInWithEmailAndPassword } from 'firebase/auth';
import { getFirebaseAuth } from '../../services/firebase';
import { startGoogleAuth, startAppleAuth, isTauriIOS, getNativeAuthStatus, safeProviderMessage } from '../../services/googleAuthService';
import { FIREBASE_NETWORK_ERROR_MESSAGE, isFirebaseNetworkError } from '../../utils/authErrors';

const LoginPage: React.FC<{ onLogin: () => void }> = ({ onLogin }) => {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const ios = isTauriIOS();
  const [nativeStatus, setNativeStatus] = useState({google: false, apple: false});
  useEffect(() => {
    let active = true;
    if (ios) void getNativeAuthStatus().then(status => { if (active) setNativeStatus(status); });
    return () => { active = false; };
  }, [ios]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [showPassword, setShowPassword] = useState(false);
  const navigate = useNavigate();

  useEffect(() => {
    const googleError = sessionStorage.getItem('chooseMe.googleAuthError');
    if (!googleError) return;
    sessionStorage.removeItem('chooseMe.googleAuthError');
    setError(googleError);
  }, []);

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError(null);
    setInfo(null);
    try {
      const auth = getFirebaseAuth();
      await signInWithEmailAndPassword(auth, email.trim(), password);
      onLogin();
    } catch (err: any) {
      const message =
        isFirebaseNetworkError(err)
          ? FIREBASE_NETWORK_ERROR_MESSAGE
          : err?.code === 'auth/invalid-credential' || err?.code === 'auth/wrong-password'
          ? 'Email ou mot de passe incorrect.'
          : 'Impossible de vous connecter pour le moment.';
      setError(message);
    } finally {
      setLoading(false);
    }
  };

  const handleGoogleLogin = async (mode: 'login' | 'signup' = 'login') => {
    setLoading(true);
    setError(null);
    setInfo(null);
    try {
      await startGoogleAuth(mode);
      onLogin();
    } catch (err: any) {
      if (ios) { setError(safeProviderMessage(err, 'google')); return; }
      console.warn('Erreur connexion Google:', err?.code || 'inconnue');
      
      let errorMessage = 'Impossible de vous connecter avec Google.';
      if (isFirebaseNetworkError(err)) {
        errorMessage = FIREBASE_NETWORK_ERROR_MESSAGE;
      } else if (err.code === 'auth/unauthorized-domain') {
        errorMessage = 'Domaine non autorisé. Contactez l\'administrateur.';
      } else if (err.code === 'auth/operation-not-allowed') {
        errorMessage = 'Google Auth n’est pas activé dans Firebase.';
      } else if (err.code === 'auth/popup-blocked') {
        errorMessage = 'La fenêtre Google a été bloquée. Autorisez les popups pour ce site.';
      } else if (err.code === 'auth/popup-closed-by-user') {
        errorMessage = 'Connexion Google annulée.';
      } else if (err.code === 'auth/cancelled-popup-request') {
        errorMessage = 'Une fenêtre Google est déjà ouverte.';
      }
      
      setError(errorMessage);
    } finally {
      setLoading(false);
    }
  };

  const handleAppleLogin = async () => {
    setLoading(true); setError(null); setInfo(null);
    try { await startAppleAuth('login'); onLogin(); }
    catch (err) { setError(safeProviderMessage(err, 'apple')); }
    finally { setLoading(false); }
  };

  const handlePasswordReset = async () => {
    const trimmedEmail = email.trim();
    setError(null);
    setInfo(null);

    if (!trimmedEmail) {
      setError('Saisissez votre email avant de demander la réinitialisation.');
      return;
    }

    setLoading(true);
    try {
      const auth = getFirebaseAuth();
      await sendPasswordResetEmail(auth, trimmedEmail);
      setInfo('Email de réinitialisation envoyé. Vérifiez votre boîte mail.');
    } catch (err: any) {
      const message =
        isFirebaseNetworkError(err)
          ? FIREBASE_NETWORK_ERROR_MESSAGE
          : err?.code === 'auth/invalid-email'
          ? 'Email invalide.'
          : 'Impossible d’envoyer l’email de réinitialisation pour le moment.';
      setError(message);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-full bg-[#050505] flex flex-col items-center justify-center px-6 py-12 relative overflow-x-clip">
      {/* Decorative Blur */}
      <div className="absolute top-[-100px] left-[-100px] w-64 h-64 bg-[#208050] opacity-20 blur-[120px]" />
      <div className="absolute bottom-[-100px] right-[-100px] w-64 h-64 bg-[#FF8A3C] opacity-10 blur-[120px]" />

      <button onClick={() => navigate(-1)} className="absolute top-12 left-6 text-white/50 hover:text-white">
        <ChevronLeft size={32} />
      </button>

      <div className="w-full max-w-md">
        <div className="text-center mb-12">
          <div className="inline-block p-4 rounded-3xl bg-gradient-to-tr from-[#208050] to-[#19DB8A] mb-6 shadow-xl shadow-green-900/20">
            <img 
              src="/assets/images/app_launcher_icon.png" 
              alt="Choose Me Logo" 
              className="w-16 h-16 object-contain"
            />
          </div>
          <h1 className="text-3xl font-readex font-bold text-white">Ravi de vous revoir</h1>
          <p className="text-white/40 mt-2">Connectez-vous pour continuer l'aventure</p>
        </div>

        <form onSubmit={handleLogin} className="space-y-6">
          <div className="space-y-2">
            <label className="text-sm font-medium text-white/60 ml-1">Email</label>
            <div className="relative">
              <Mail className="absolute left-4 top-1/2 -translate-y-1/2 text-white/30" size={20} />
              <input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="nom@exemple.com"
                className="w-full bg-[#0A0A0A] border border-white/10 rounded-2xl py-4 pl-12 pr-4 text-white focus:outline-none focus:border-[#19DB8A] transition-colors"
              />
            </div>
          </div>

          <div className="space-y-2">
            <label className="text-sm font-medium text-white/60 ml-1 flex justify-between">
              Mot de passe
              <button type="button" onClick={handlePasswordReset} disabled={loading} className="text-[#19DB8A] text-xs hover:underline disabled:opacity-50">Oublié ?</button>
            </label>
            <div className="relative">
              <Lock className="absolute left-4 top-1/2 -translate-y-1/2 text-white/30" size={20} />
              <input
                type={showPassword ? 'text' : 'password'}
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="••••••••"
                className="w-full bg-[#0A0A0A] border border-white/10 rounded-2xl py-4 pl-12 pr-12 text-white focus:outline-none focus:border-[#19DB8A] transition-colors"
              />
              <button
                type="button"
                onClick={() => setShowPassword((value) => !value)}
                className="absolute right-4 top-1/2 -translate-y-1/2 text-white/35 transition hover:text-white"
                aria-label={showPassword ? 'Masquer le mot de passe' : 'Afficher le mot de passe'}
              >
                {showPassword ? <EyeOff size={20} /> : <Eye size={20} />}
              </button>
            </div>
          </div>

          {error && (
            <p className="text-sm text-red-400 text-center -mt-2">{error}</p>
          )}
          {info && (
            <p className="text-sm text-[#19DB8A] text-center -mt-2">{info}</p>
          )}

          <Button type="submit" disabled={loading} className="w-full py-4 text-lg">
            <LogIn size={20} />
            {loading ? 'Connexion...' : 'Se connecter'}
          </Button>

          <div className="relative my-6">
            <div className="absolute inset-0 flex items-center">
              <div className="w-full border-t border-white/10" />
            </div>
            <div className="relative flex justify-center text-sm">
              <span className="px-2 bg-[#050505] text-white/40">ou</span>
            </div>
          </div>

          <Button 
            type="button" 
            variant="ghost" 
            disabled={loading || (ios && !nativeStatus.google)} 
            onClick={() => handleGoogleLogin('login')}
            className={`w-full py-4 text-lg border border-white/10 ${ios ? IOS_SOCIAL_AUTH_DIMENSIONS : ''}`}
          >
            <svg className="w-5 h-5" viewBox="0 0 24 24" fill="currentColor">
              <path d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z" fill="#4285F4"/>
              <path d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z" fill="#34A853"/>
              <path d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z" fill="#FBBC05"/>
              <path d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z" fill="#EA4335"/>
            </svg>
            Continuer avec Google
          </Button>
          {ios && (
            <>
              <AppleAuthButton disabled={loading || !nativeStatus.apple} onClick={handleAppleLogin} />
              {(!nativeStatus.google || !nativeStatus.apple) && <p className="text-xs text-white/50 text-center">Certaines connexions iOS ne sont pas encore configurées. Vous pouvez utiliser votre adresse e-mail.</p>}
            </>
          )}
        </form>

        <div className="mt-8 text-center text-white/40 text-sm">
          Pas encore membre ?{' '}
          <button onClick={() => navigate('/onboarding/type')} disabled={loading} className="text-[#19DB8A] font-bold hover:underline disabled:opacity-50">
            S'inscrire gratuitement
          </button>
        </div>
      </div>
    </div>
  );
};

export default LoginPage;
