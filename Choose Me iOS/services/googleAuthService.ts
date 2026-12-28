import { GoogleAuthProvider, OAuthProvider, updateProfile, signInWithCredential, signInWithPopup, type UserCredential } from 'firebase/auth';
import { invoke } from '@tauri-apps/api/core';
import { Capacitor, registerPlugin } from '@capacitor/core';
import { getFirebaseAuth } from './firebase';

export type GoogleAuthMode = 'login' | 'signup';

interface NativeGoogleAuth {
  getIdToken(): Promise<{ idToken: string }>;
}
const nativeGoogle = registerPlugin<NativeGoogleAuth>('ChooseMeGoogleAuth');

export function authError(code: string, message: string) {
  return Object.assign(new Error(message), { code });
}


export type NativeAuthStatus = { google: boolean; apple: boolean };
type NativeAuthResult = { ok: boolean; error?: string; idToken?: string; rawNonce?: string; displayName?: string };

export function isTauriIOS(): boolean {
  return typeof window !== 'undefined' && Boolean((window as any).__TAURI_INTERNALS__);
}
export async function getNativeAuthStatus(): Promise<NativeAuthStatus> {
  if (!isTauriIOS()) return {google: false, apple: false};
  try {
    const status = await invoke<NativeAuthStatus>('plugin:chooseme-auth|status');
    return {google: status.google === true, apple: status.apple === true};
  } catch { return {google: false, apple: false}; }
}
async function nativeCredential(provider: 'google' | 'apple'): Promise<NativeAuthResult> {
  let result: NativeAuthResult;
  try { result = await invoke<NativeAuthResult>('plugin:chooseme-auth|' + provider); }
  catch { throw authError('auth/operation-not-supported-in-this-environment', 'Connexion native non disponible dans cette version iOS.'); }
  if (!result.ok) {
    const messages: Record<string, [string, string]> = {
      CANCELED: ['auth/popup-closed-by-user', 'Connexion annulée.'],
      IN_PROGRESS: ['auth/cancelled-popup-request', 'Une connexion est déjà en cours.'],
      GOOGLE_NOT_CONFIGURED: ['auth/operation-not-supported-in-this-environment', 'Connexion Google iOS non configurée.'],
      APPLE_NOT_CONFIGURED: ['auth/operation-not-supported-in-this-environment', 'Connexion Apple non configurée.'],
      NETWORK: ['auth/network-request-failed', 'Connexion réseau indisponible.']
    };
    const [code, message] = messages[result.error ?? ''] ?? ['auth/invalid-credential', 'Identité non confirmée par le fournisseur.'];
    throw authError(code, message);
  }
  if (typeof result.idToken !== 'string' || result.idToken.length > 65536 || !/^[-_A-Za-z0-9]+\.[-_A-Za-z0-9]+\.[-_A-Za-z0-9]+$/.test(result.idToken))
    throw authError('auth/invalid-credential', 'Réponse du fournisseur invalide.');
  return result;
}
export async function startAppleAuth(mode: GoogleAuthMode = 'login'): Promise<UserCredential> {
  if (!isTauriIOS()) throw authError('auth/operation-not-supported-in-this-environment', 'Connexion Apple disponible sur iOS uniquement.');
  sessionStorage.setItem('chooseMe.googleAuthMode', mode);
  const auth = getFirebaseAuth();
  await auth.authStateReady();
  const result = await nativeCredential('apple');
  if (typeof result.rawNonce !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(result.rawNonce))
    throw authError('auth/invalid-credential', 'Session Apple invalide.');
  try {
    const cred = await signInWithCredential(auth, new OAuthProvider('apple.com').credential({idToken: result.idToken, rawNonce: result.rawNonce}));
    // Apple only supplies full name on the first authorization. Never overwrite an existing profile.
    const name = result.displayName?.trim().slice(0, 120);
    if (!cred.user.displayName && name) {
      try { await updateProfile(cred.user, {displayName: name}); } catch { /* User remains signed in */ }
    }
    return cred;
  } catch (error) {
    const code = (error as { code?: string })?.code;
    throw authError(typeof code === 'string' && code.startsWith('auth/') ? code : 'auth/invalid-credential', 'Impossible de connecter ce compte Apple.');
  }
}
export function safeProviderMessage(error: unknown, provider: 'google'|'apple'): string {
  const code = (error as {code?:string})?.code;
  const label = provider === 'google' ? 'Google' : 'Apple';
  if (code === 'auth/popup-closed-by-user') return 'Connexion ' + label + ' annulée.';
  if (code === 'auth/cancelled-popup-request') return 'Une connexion est déjà en cours.';
  if (code === 'auth/operation-not-supported-in-this-environment' || code === 'auth/operation-not-allowed') return 'Connexion ' + label + ' non configurée sur cette version iOS.';
  if (code === 'auth/account-exists-with-different-credential') return 'Un compte existe déjà avec cette adresse. Utilisez votre méthode de connexion habituelle.';
  if (code === 'auth/network-request-failed') return 'Vérifiez votre connexion Internet, puis réessayez.';
  return 'Impossible de vous connecter avec ' + label + '.';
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
  await auth.authStateReady();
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
  if (isTauriIOS()) {
    const result = await nativeCredential('google');
    try { return await signInWithCredential(auth, GoogleAuthProvider.credential(result.idToken)); }
    catch (error) {
      const code = (error as { code?: string })?.code;
      throw authError(typeof code === 'string' && code.startsWith('auth/') ? code : 'auth/invalid-credential', 'Impossible de connecter ce compte Google.');
    }
  }
  return signInWithPopup(auth, createGoogleProvider());
}

export function getGoogleAuthMode(): GoogleAuthMode {
  const mode = sessionStorage.getItem('chooseMe.googleAuthMode');
  return mode === 'signup' ? 'signup' : 'login';
}
