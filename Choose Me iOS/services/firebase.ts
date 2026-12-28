import { initializeApp, getApp, getApps, type FirebaseApp } from 'firebase/app';
import { browserLocalPersistence, indexedDBLocalPersistence, browserPopupRedirectResolver, getAuth, initializeAuth, connectAuthEmulator, type Auth, onAuthStateChanged, type User } from 'firebase/auth';
import { Capacitor } from '@capacitor/core';
import { getFirestore, type Firestore, connectFirestoreEmulator } from 'firebase/firestore';
import { useState, useEffect } from 'react';

// Configuration Firebase depuis les variables d'environnement Vite
const iosLocalDemo = import.meta.env.DEV && import.meta.env.CHOOSEME_PUBLIC_AUTH_TEST === '1';
const firebaseConfig = iosLocalDemo ? { apiKey: 'demo-only-not-a-secret', authDomain: 'localhost', projectId: 'demo-chooseme-session', storageBucket: 'demo-chooseme-session.appspot.com', messagingSenderId: '0', appId: '1:0:web:000000000000000000000' } : {
  apiKey: import.meta.env.VITE_FIREBASE_API_KEY || 'AIzaSyCtL0WmFOvrcG0V_0ZSwq4TCnOHRVfGnJM',
  authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN || 'choose-me-l1izsi.firebaseapp.com',
  projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID || 'choose-me-l1izsi',
  storageBucket: import.meta.env.VITE_FIREBASE_STORAGE_BUCKET || 'choose-me-l1izsi.firebasestorage.app',
  messagingSenderId: import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID || '5765431920',
  appId: import.meta.env.VITE_FIREBASE_APP_ID || '1:5765431920:web:7e8f5ae884de10f7ef2ab5'
};

const emulatorRequested = iosLocalDemo;
const emulatorEnabled = emulatorRequested && firebaseConfig.projectId === 'demo-chooseme-session'
  && firebaseConfig.apiKey === 'demo-only-not-a-secret' && firebaseConfig.authDomain === 'localhost'
  && typeof window !== 'undefined' && ['localhost','127.0.0.1'].includes(window.location.hostname);
if (emulatorRequested && !emulatorEnabled) throw new Error('Configuration de test isolé invalide.');

let app: FirebaseApp | null = null;
let authInstance: Auth | null = null;
let dbInstance: Firestore | null = null;

export function getFirebaseApp(): FirebaseApp {
  if (!app) {
    app = getApps().length ? getApp() : initializeApp(firebaseConfig);
    if (app.options.projectId !== firebaseConfig.projectId || app.options.apiKey !== firebaseConfig.apiKey) throw new Error('Configuration Firebase modifiée : actualisez cette origine.');
  }
  return app;
}

export function getFirebaseAuth(): Auth {
  if (!authInstance) {
    const tauri = typeof window !== 'undefined' && Boolean((window as any).__TAURI_INTERNALS__);
    const native = tauri || Capacitor.isNativePlatform();
    // Initialize persistence once, before any Auth operation. The SDK restores and
    // migrates its own sessions; never handle credentials or tokens ourselves.
    try {
      authInstance = initializeAuth(getFirebaseApp(), {
        persistence: native ? [browserLocalPersistence, indexedDBLocalPersistence] : [indexedDBLocalPersistence, browserLocalPersistence],
        ...(native ? {} : { popupRedirectResolver: browserPopupRedirectResolver })
      });
    } catch (error: any) {
      // HMR reuses the existing Firebase service; no reinitialization or sign-out.
      if (error?.code !== 'auth/already-initialized') throw error;
      authInstance = getAuth(getFirebaseApp());
    }
    if (emulatorEnabled && !authInstance.emulatorConfig) connectAuthEmulator(authInstance, 'http://127.0.0.1:19299', { disableWarnings: true });

  }
  return authInstance;
}

export function getFirestoreDb(): Firestore {
  if (!dbInstance) {
    dbInstance = getFirestore(getFirebaseApp());
    if (emulatorEnabled) {
      try { connectFirestoreEmulator(dbInstance, '127.0.0.1', 19280); }
      catch (error: any) { if (error?.code !== 'failed-precondition') throw error; }
    }
    // La persistance est activée par défaut dans Firestore v9+
    // Pas besoin d'appeler enableMultiTabIndexedDbPersistence()
  }
  return dbInstance;
}

export function observeRestoredAuth(onUser: (user: User | null) => void, onError: (error: unknown) => void = () => {}): () => void {
  let active = true;
  let unsubscribe: (() => void) | undefined;
  const instance = getFirebaseAuth();
  void instance.authStateReady().then(() => {
    if (active) unsubscribe = onAuthStateChanged(instance, user => { if (active) onUser(user); }, error => { if (active) onError(error); });
  }).catch(error => { if (active) onError(error); });
  return () => { active = false; unsubscribe?.(); };
}

// Hook pour l'authentification
export function useAuth() {
  const [currentUser, setCurrentUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const unsubscribe = observeRestoredAuth((user) => {
      setCurrentUser(user);
      setLoading(false);
    }, () => { setLoading(false); });

    return unsubscribe;
  }, []);

  return { currentUser, loading };
}

// Exports pour compatibilité
export const auth = getFirebaseAuth();
export const db = getFirestoreDb();

