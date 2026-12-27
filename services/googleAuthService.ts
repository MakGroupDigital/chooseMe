import { browserLocalPersistence, GoogleAuthProvider, setPersistence, signInWithCredential, signInWithPopup, type UserCredential } from 'firebase/auth';
import { Capacitor, registerPlugin } from '@capacitor/core';
import { getFirebaseAuth } from './firebase';

export type GoogleAuthMode = 'login' | 'signup';

interface NativeGoogleAuth {
  getIdToken(): Promise<{ idToken: string }>;
}
const nativeGoogle = registerPlugin<NativeGoogleAuth>('ChooseMeGoogleAuth');

function authError(code: string, message: string) {
  return Object.assign(new Error(message), { code });
}


export function createGoogleProvider() {
  const provider = new GoogleAuthProvider();
  provider.addScope('email');
  provider.addScope('profile');
  provider.setCustomParameters({
    prompt: 'select_account'
  });
  return provider;
}

export async function startGoogleAuth(mode: GoogleAuthMode = 'login'): Promise<UserCredential> {
  sessionStorage.setItem('chooseMe.googleAuthMode', mode);
  const auth = getFirebaseAuth();
  await setPersistence(auth, browserLocalPersistence);
  if (Capacitor.getPlatform() === 'android' && Capacitor.isNativePlatform()) {
    if (!Capacitor.isPluginAvailable('ChooseMeGoogleAuth')) {
      throw authError('auth/operation-not-supported-in-this-environment', 'Connexion Google Android non configurée.');
    }
    let idToken: string;
    try {
      const native = await nativeGoogle.getIdToken();
      idToken = native.idToken;
      if (typeof idToken !== 'string' || !idToken.trim()) {
        throw authError('auth/invalid-credential', 'Réponse Google incomplète.');
      }
    } catch (error) {
      const code = (error as { code?: string })?.code;
      if (code === 'CANCELED') throw authError('auth/popup-closed-by-user', 'Connexion Google annulée.');
      if (code === 'NOT_CONFIGURED') throw authError('auth/operation-not-supported-in-this-environment', 'Connexion Google Android non configurée.');
      if (code === 'NO_CREDENTIAL') throw authError('auth/no-such-provider', 'Aucun compte Google disponible sur cet appareil.');
      if (code === 'IN_PROGRESS') throw authError('auth/cancelled-popup-request', 'Une connexion Google est déjà en cours.');
      throw authError('auth/invalid-credential', 'La connexion Google Android a échoué.');
    }
    try {
      // Exchange the native Google ID token in the existing Firebase JS session.
      return await signInWithCredential(auth, GoogleAuthProvider.credential(idToken));
    } catch (error) {
      // Do not expose Firebase customData (which may include token information).
      const code = (error as { code?: string })?.code;
      throw authError(typeof code === 'string' && code.startsWith('auth/') ? code : 'auth/invalid-credential',
        'Impossible de connecter ce compte Google.');
    }
  }
  return signInWithPopup(auth, createGoogleProvider());
}

export function getGoogleAuthMode(): GoogleAuthMode {
  const mode = sessionStorage.getItem('chooseMe.googleAuthMode');
  return mode === 'signup' ? 'signup' : 'login';
}
