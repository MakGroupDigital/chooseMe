
import React, { useState, useEffect, useRef, lazy, Suspense } from 'react';
import { HashRouter as Router, Routes, Route, Navigate, useLocation } from 'react-router-dom';
import SplashPage from './features/onboarding/SplashPage';
import LoginPage from './features/auth/LoginPage';
import DashboardRouter from './features/home/DashboardRouter';
import BottomNav from './components/BottomNav';
import PermissionModal from './components/PermissionModal';
import PwaInstallBanner from './components/PwaInstallBanner';
import { UserType, UserProfile } from './types';
import { getFirebaseAuth, getFirestoreDb, observeRestoredAuth } from './services/firebase';
import { type Unsubscribe, type User as FirebaseUser } from 'firebase/auth';
import { doc, getDocFromServer, onSnapshot, serverTimestamp, runTransaction } from 'firebase/firestore';
import { savePrivateContact, withoutPrivateContact } from './services/privateContactService';
import { publicAuthDisplayName } from './utils/authPublicProfile';
import { usePermissions } from './hooks/usePermissions';
import { applyLanguage, applyTheme, loadAppSettings, SETTINGS_EVENT, setSettingsOwner, notificationEnabled } from './services/appSettingsService';
import { listenUserNotifications, notifyBrowser } from './services/notificationService';
import { hasExplicitUserType, resolveUserTypeFromData, resolveUserTypeValue } from './utils/userType';

const ModernOnboardingPage = lazy(() => import('./features/onboarding/ModernOnboardingPage'));
const OnboardingChooseTypePage = lazy(() => import('./features/onboarding/OnboardingChooseTypePage'));
const OnboardingCreateAccountPage = lazy(() => import('./features/onboarding/OnboardingCreateAccountPage'));
const AthleteDashboard = lazy(() => import('./features/home/dashboards/AthleteDashboard'));
const RecruiterDashboard = lazy(() => import('./features/home/dashboards/RecruiterDashboard'));
const ClubDashboard = lazy(() => import('./features/home/dashboards/ClubDashboard'));
const PressDashboard = lazy(() => import('./features/home/dashboards/PressDashboard'));
const LiveMatchesPage = lazy(() => import('./features/live_match/LiveMatchesPage'));
const MatchDetailPage = lazy(() => import('./features/live_match/MatchDetailPage'));
const SportsFixtureDetailPage = lazy(() => import('./features/live_match/SportsFixtureDetailPage'));
const MyPredictionsPage = lazy(() => import('./features/live_match/MyPredictionsPage'));
const WalletPage = lazy(() => import('./features/wallet/WalletPage'));
const MessagesPage = lazy(() => import('./features/messages/MessagesPage'));
const NotificationsPage = lazy(() => import('./features/notifications/NotificationsPage'));
const ProfileViewPage = lazy(() => import('./features/profile/ProfileViewPage'));
const ProfileEditPage = lazy(() => import('./features/profile/ProfileEditPage'));
const AthletePublicProfilePage = lazy(() => import('./features/profile/AthletePublicProfilePage'));
const SettingsPage = lazy(() => import('./features/profile/SettingsPage'));
const BecomeAthletePage = lazy(() => import('./features/profile/BecomeAthletePage'));
const ExplorerPage = lazy(() => import('./features/explorer/ExplorerPage'));
const ReportageDetailPage = lazy(() => import('./features/explorer/ReportageDetailPage'));
const CreateContentPage = lazy(() => import('./features/content/CreateContentPage'));
const VideoDescriptionPage = lazy(() => import('./features/content/VideoDescriptionPage'));
const PerformanceRecordingPage = lazy(() => import('./features/content/PerformanceRecordingPage'));
const SharedVideoPage = lazy(() => import('./features/content/SharedVideoPage'));
const AdminDashboardPage = lazy(() => import('./features/admin/AdminDashboardPage'));

const DeviceMockup: React.FC<{ children: React.ReactNode, showNav: boolean, userType?: UserType }> = ({ children, showNav, userType }) => {
  const route = useLocation().pathname;
  const isHome = route === '/home';
  const creationRoute = ['/create-content', '/record-performance', '/video-description'].includes(route);
  const fullBleed = isHome || ['/', '/onboarding', '/create-content', '/record-performance', '/video-description', '/splash'].includes(route);
  return (
    <div className={`relative h-full min-h-0 bg-[#050505] flex flex-col font-sans overflow-hidden ios-device-shell ${isHome ? 'choose-home-shell' : ''} ${creationRoute ? 'cm-creation-shell' : ''}`}>
      <div className={`flex-1 min-h-0 overflow-y-auto relative custom-scrollbar bg-[#050505] ${showNav && !isHome ? 'pb-32' : ''}  ${isHome ? 'choose-home-viewport' : fullBleed ? '' : 'ios-page-safe-top'} ${creationRoute ? 'cm-creation-host' : ''}`}>
        {children}
      </div>
      {showNav && <BottomNav userType={userType || UserType.ATHLETE} />}
    </div>
  );
};

const isAdminProfile = (profile: UserProfile | null): boolean =>
  profile?.type === UserType.ADMIN || profile?.role === 'admin' || profile?.isAdmin === true;

// Stable component identities: a profile or notification snapshot must not remount the feed.
const RequireAuth: React.FC<{ user: UserProfile | null; children: React.ReactNode; allowIncompleteProfile?: boolean }> = ({ user, children, allowIncompleteProfile = false }) => {
  const location = useLocation();
  if (!user) return <Navigate to="/login" replace state={{ returnTo: location.pathname + location.search }} />;
  if (user.needsProfileType && !allowIncompleteProfile) return <Navigate to="/onboarding/type" replace />;
  return <>{children}</>;
};

const RequireAdmin: React.FC<{ user: UserProfile | null; children: React.ReactNode }> = ({ user, children }) => {
  const location = useLocation();
  if (!user) return <Navigate to="/login" replace state={{ returnTo: location.pathname + location.search }} />;
  if (!isAdminProfile(user)) return <Navigate to="/home" replace />;
  return <>{children}</>;
};

const ONBOARDING_TYPE_KEY = 'chooseMe.selectedUserType';

const readStoredOnboardingType = (): UserType | undefined => {
  try {
    const value = sessionStorage.getItem(ONBOARDING_TYPE_KEY);
    const resolved = resolveUserTypeValue(value);
    if (resolved && resolved !== UserType.ADMIN) return resolved;
  } catch {
    return undefined;
  }
  return undefined;
};

const App: React.FC = () => {
  const [user, setUser] = useState<UserProfile | null>(null);
  const [selectedOnboardingType, setSelectedOnboardingType] = useState<UserType | undefined>(() => readStoredOnboardingType());
  const [loading, setLoading] = useState(true);
  const [sessionError, setSessionError] = useState('');
  const [sessionRetry, setSessionRetry] = useState(0);
  const [feedClearView, setFeedClearView] = useState(false);
  const seenNotificationIdsRef = useRef<Set<string>>(new Set());
  const location = useLocation();
  const { isModalOpen, currentPermission, handleAllow, handleDeny, dismissPermissionRequest } = usePermissions();
  useEffect(() => { dismissPermissionRequest(); }, [user?.uid, dismissPermissionRequest]);

  useEffect(() => {
    const currentSettings = loadAppSettings();
    applyTheme(currentSettings.theme);
    applyLanguage(currentSettings.language);

    const handleSettingsChanged = () => {
      const next = loadAppSettings();
      applyTheme(next.theme);
      applyLanguage(next.language);
    };

    const handleStorage = (event: StorageEvent) => {
      if (event.key) {
        const next = loadAppSettings();
        applyTheme(next.theme);
        applyLanguage(next.language);
      }
    };

    window.addEventListener(SETTINGS_EVENT, handleSettingsChanged as EventListener);
    window.addEventListener('storage', handleStorage);
    const systemTheme = window.matchMedia('(prefers-color-scheme: light)');
    const handleSystemTheme = () => { if (loadAppSettings().theme === 'system') applyTheme('system'); };
    systemTheme.addEventListener?.('change', handleSystemTheme);

    const auth = getFirebaseAuth();
    const db = getFirestoreDb();

    let profileUnsub: Unsubscribe | null = null;
    let generation = 0;
    let profileTimer: ReturnType<typeof setTimeout> | undefined;
    let observedUid: string | null | undefined;
    setLoading(true); setSessionError('');
    profileTimer = setTimeout(() => { if (observedUid === undefined) { setSessionError('Vérification de session en attente. Vérifiez la connexion et réessayez.'); setLoading(false); } }, 15000);

    const handleFirebaseUser = (fbUser: FirebaseUser | null) => {
      if (observedUid === (fbUser?.uid || null)) return;
      observedUid = fbUser?.uid || null;
      clearTimeout(profileTimer);
      profileUnsub?.();
      profileUnsub = null;
      const session = ++generation;
      setSettingsOwner(fbUser?.uid || '');
      let snapshotRevision = 0;
      const isCurrent = () => generation === session && auth.currentUser?.uid === fbUser?.uid;
      setUser(null);
      setSessionError('');
      setFeedClearView(false);

      if (!fbUser) {
        setUser(null);
        setLoading(false);
        return;
      }
      setLoading(true);
      profileTimer = setTimeout(() => { if (isCurrent()) { setSessionError('Votre session est reconnue, mais le profil ne répond pas. Vérifiez la connexion et réessayez.'); setLoading(false); } }, 15000);
      try {
        // Utiliser onSnapshot pour écouter les changements en temps réel
        const usersDocRef = doc(db, 'users', fbUser.uid);
        const userDocRef = doc(db, 'user', fbUser.uid);

        const hasChosenType = (data: any | undefined) => {
          const resolvedType = resolveUserTypeFromData(data);
          if (resolvedType === UserType.ADMIN) return true;
          const validType = hasExplicitUserType(data);
          if (!validType || data?.needsProfileType === true) return false;
          const legacyTemporaryVisitor = resolvedType === UserType.VISITOR && (data?.statut === 'no' || data?.etat === 'nv');
          return !legacyTemporaryVisitor;
        };

        const canonicalAdmin = (data: any) => data?.isAdmin === true || data?.role === 'admin' || data?.type === 'admin';
        const mapProfile = (data: any | undefined): UserProfile => ({
          uid: fbUser.uid,
          email: fbUser.email || data?.email || '',
          displayName: data?.displayName || data?.display_name || publicAuthDisplayName(fbUser),
          type: canonicalAdmin(data) ? UserType.ADMIN : (resolveUserTypeFromData(data) === UserType.ADMIN ? UserType.VISITOR : resolveUserTypeFromData(data)),
          role: canonicalAdmin(data) ? 'admin' : undefined,
          isAdmin: canonicalAdmin(data),
          needsProfileType: !hasChosenType(data),
          country: data?.country || data?.pays || '',
          city: data?.city || data?.ville || '',
          avatarUrl: data?.avatarUrl || data?.photoUrl || data?.photo_url || data?.avatar_url || fbUser.photoURL || undefined,
          sport: data?.sport || data?.sporttype || data?.sport_type || undefined,
          position: data?.position || data?.poste || undefined,
          height: data?.height || data?.taille || undefined,
          weight: data?.weight || data?.poids || undefined,
          stats: {
            matchesPlayed: data?.stats?.matchesPlayed || data?.matchesPlayed || data?.matches_played || 0,
            goals: data?.stats?.goals || data?.goals || data?.buts || 0,
            assists: data?.stats?.assists || data?.assists || data?.passes || 0
          }
        });


        profileUnsub = onSnapshot(
          usersDocRef,
          { includeMetadataChanges: true },
          async (snap) => {
            const revision = ++snapshotRevision;
            const isLatest = () => isCurrent() && revision === snapshotRevision;
            try {
              let data = snap.data() as any | undefined;
              if (snap.metadata.fromCache && (!data || !hasChosenType(data) || canonicalAdmin(data))) return; // Cache incomplet/admin ne doit pas provoquer de redirection ni conférer de rôle.
              if (!data) {
                const legacySnap = await getDocFromServer(userDocRef);
                if (!isLatest()) return;
                const legacy = legacySnap.data() as any | undefined;
                const displayName = legacy?.displayName || legacy?.display_name || publicAuthDisplayName(fbUser);
                const normalType = resolveUserTypeFromData(legacy);
                // Un document historique ne peut pas conférer des privilèges au nouveau profil.
                const safeType = normalType === UserType.ADMIN ? UserType.VISITOR : normalType;
                data = {
                  displayName,
                  avatarUrl: legacy?.avatarUrl || legacy?.photoUrl || legacy?.photo_url || fbUser.photoURL || '',
                  authProvider: fbUser.providerData[0]?.providerId || 'firebase',
                  needsProfileType: !legacy || normalType === UserType.ADMIN || !hasChosenType(legacy),
                  ...(legacy ? {
                    type: safeType,
                    country: legacy.country || legacy.pays || '',
                    city: legacy.city || legacy.ville || '',
                    sport: legacy.sport || legacy.sporttype || legacy.sport_type || '',
                    position: legacy.position || legacy.poste || '',
                    migratedFrom: 'user'
                  } : { statut: 'no', etat: 'nv' })
                };
                if (isLatest()) {
                  try {
                    await runTransaction(db, async (transaction) => {
                      const existing = await transaction.get(usersDocRef);
                      if (!isLatest() || existing.exists()) return;
                      transaction.set(usersDocRef, { ...withoutPrivateContact(data), createdAt: serverTimestamp(), updatedAt: serverTimestamp() });
                    });
                    if (isCurrent()) void savePrivateContact(fbUser.uid, { email: fbUser.email || legacy?.email || legacy?.mail || '', phoneNumber: legacy?.phoneNumber || legacy?.phone_number || legacy?.phone || '' });
                  } catch {
                    // Le profil peut être indisponible temporairement; ne jamais revendiquer une écriture réussie.
                    throw new Error('Initialisation du profil différée.');
                  }
                }
              }

              if (!isLatest()) return;
              clearTimeout(profileTimer);
              setSessionError('');
              setUser(mapProfile(data));
              setLoading(false);
            } catch {
              if (!isLatest()) return;
              clearTimeout(profileTimer);
              setSessionError('Session reconnue, profil indisponible. Réessayez sans vous reconnecter.');
              setLoading(false);
            }
          },
          () => {
            if (!isCurrent()) return;
            ++snapshotRevision;
            clearTimeout(profileTimer);
            setSessionError('Session reconnue, profil indisponible. Réessayez sans vous reconnecter.');
            setLoading(false);
          }
        );

      } catch (e) {
        if (isCurrent()) {
          clearTimeout(profileTimer);
          setSessionError('Session reconnue, profil indisponible. Réessayez sans vous reconnecter.');
          setLoading(false);
        }
      }
    };

    const authUnsub = observeRestoredAuth(handleFirebaseUser, () => {
      clearTimeout(profileTimer);
      setSessionError('Impossible de vérifier votre session. Vérifiez la connexion et réessayez.'); setLoading(false);
    });

    return () => {
      window.removeEventListener(SETTINGS_EVENT, handleSettingsChanged as EventListener);
      window.removeEventListener('storage', handleStorage);
      systemTheme.removeEventListener?.('change', handleSystemTheme);
      generation += 1;
      clearTimeout(profileTimer);
      authUnsub();
      profileUnsub?.();
    };
  }, [sessionRetry]);

  useEffect(() => {
    if (!user?.uid) return;
    seenNotificationIdsRef.current = new Set();
    let active = true;
    const owner = user.uid;

    const unsub = listenUserNotifications(user.uid, (items) => {
      if (!active || getFirebaseAuth().currentUser?.uid !== owner) return;
      items.forEach((item) => {
        if (seenNotificationIdsRef.current.has(item.id)) return;
        seenNotificationIdsRef.current.add(item.id);
        if (!item.read && notificationEnabled(item.type, loadAppSettings(owner))) {
          notifyBrowser(item.title, item.body);
        }
      });
    });

    return () => { active = false; unsub(); };
  }, [user?.uid]);

  useEffect(() => {
    const handleFeedClearView = (event: Event) => {
      const customEvent = event as CustomEvent<{ hidden?: boolean }>;
      setFeedClearView(Boolean(customEvent.detail?.hidden));
    };

    window.addEventListener('chooseme:feed-clear-view', handleFeedClearView as EventListener);
    return () => {
      window.removeEventListener('chooseme:feed-clear-view', handleFeedClearView as EventListener);
    };
  }, []);

  useEffect(() => {
    if (location.pathname !== '/home') {
      setFeedClearView(false);
    }
  }, [location.pathname]);

  const handleSelectType = (type: UserType) => {
    // utilisé temporairement pendant l'onboarding avant création du compte Firebase
    try {
      sessionStorage.setItem(ONBOARDING_TYPE_KEY, type);
    } catch {
      // Le state React suffit si le stockage session n'est pas disponible.
    }
    setSelectedOnboardingType(type);
  };

  const handleLogin = () => {
    // l'état utilisateur est maintenant géré par Firebase (onAuthStateChanged)
  };

  if (loading) return <SplashPage />;
  if (sessionError) return <div role="alert" className="min-h-screen bg-[#050505] flex flex-col items-center justify-center p-6 text-white text-center gap-4">
      <p>{sessionError}</p>
      <button type="button" className="rounded-xl py-3 px-5 bg-[#19DB8A] text-black font-semibold" onClick={() => setSessionRetry(value => value + 1)}>Réessayer</button>
    </div>;
  const returnTo = (location.state as { returnTo?: unknown } | null)?.returnTo;
  const afterLogin = typeof returnTo === 'string' && /^\/(?!\/)/.test(returnTo) && !returnTo.includes('\\') &&
    !/^\/(login|onboarding|splash)(?:[/?#]|$)/.test(returnTo) ? returnTo : '/home';

  const hideNavOn = ['/onboarding', '/login', '/onboarding/type', '/onboarding/register', '/splash', '/create-content', '/video-description', '/record-performance', '/settings', '/settings/become-athlete'];
  const hideNavByPrefix: string[] = [];
  const isOnboardingPath = location.pathname === '/onboarding' || location.pathname.startsWith('/onboarding/');
  const showNav =
    Boolean(user) &&
    !hideNavOn.includes(location.pathname) &&
    !hideNavByPrefix.some((prefix) => location.pathname.startsWith(prefix)) &&
    location.pathname !== '/' &&
    !feedClearView;
  const navigationUserType = user && isAdminProfile(user) ? UserType.ADMIN : user?.type;


  return (
    <DeviceMockup showNav={showNav} userType={navigationUserType}>
      {currentPermission && (
        <PermissionModal
          isOpen={isModalOpen}
          title={currentPermission.title}
          description={currentPermission.description}
          icon={currentPermission.icon}
          allowLabel={currentPermission.allowLabel}
          denyLabel={currentPermission.denyLabel}
          onAllow={handleAllow}
          onDeny={handleDeny}
        />
      )}
      <Suspense fallback={<div className="flex h-full min-h-[240px] items-center justify-center text-sm text-white/70" role="status">Chargement…</div>}>
      <Routes>
        <Route path="/" element={user ? <Navigate to="/home" replace /> : <Navigate to="/onboarding" replace />} />
        <Route path="/onboarding" element={user ? <Navigate to={user.needsProfileType ? '/onboarding/type' : '/home'} replace /> : <ModernOnboardingPage />} />
        <Route path="/onboarding/register" element={user ? <Navigate to={user.needsProfileType ? '/onboarding/type' : '/home'} replace /> : <OnboardingCreateAccountPage selectedType={selectedOnboardingType} />} />
        <Route path="/onboarding/type" element={user && !user.needsProfileType ? <Navigate to="/home" replace /> : <OnboardingChooseTypePage onSelect={handleSelectType} />} />
        <Route path="/login" element={user ? <Navigate to={user.needsProfileType ? '/onboarding/type' : afterLogin} replace /> : <LoginPage onLogin={handleLogin} />} />
        
        <Route path="/home" element={<RequireAuth user={user}><DashboardRouter userType={user?.type || UserType.VISITOR} profileSport={user?.sport} /></RequireAuth>} />
        <Route path="/dashboard/athlete" element={<RequireAuth user={user}><AthleteDashboard /></RequireAuth>} />
        <Route path="/dashboard/recruiter" element={<RequireAuth user={user}><RecruiterDashboard /></RequireAuth>} />
        <Route path="/dashboard/club" element={<RequireAuth user={user}><ClubDashboard /></RequireAuth>} />
        <Route path="/dashboard/press" element={<RequireAuth user={user}>{user ? <PressDashboard user={user} /> : null}</RequireAuth>} />
        <Route path="/explorer" element={<RequireAuth user={user}><ExplorerPage userType={user?.type || UserType.VISITOR} /></RequireAuth>} />
        <Route path="/explorer/reportage/:id" element={<ReportageDetailPage />} />
        <Route path="/create-content" element={<RequireAuth user={user}>{!isAdminProfile(user) && user?.type === UserType.PRESS ? <Navigate to="/dashboard/press" replace /> : <CreateContentPage userType={navigationUserType || UserType.VISITOR} />}</RequireAuth>} />
        <Route path="/video-description" element={<RequireAuth user={user}><VideoDescriptionPage /></RequireAuth>} />
        <Route path="/record-performance" element={<RequireAuth user={user}><PerformanceRecordingPage userType={user?.type || UserType.VISITOR} /></RequireAuth>} />
        <Route path="/live-match" element={<LiveMatchesPage />} />
        <Route path="/live-match/:id" element={<MatchDetailPage />} />
        <Route path="/sports-fixture/:id" element={<SportsFixtureDetailPage />} />
        <Route path="/my-predictions" element={<RequireAuth user={user}><MyPredictionsPage /></RequireAuth>} />
        <Route path="/messages" element={<RequireAuth user={user}><MessagesPage /></RequireAuth>} />
        <Route path="/messages/:conversationId" element={<RequireAuth user={user}><MessagesPage /></RequireAuth>} />
        <Route path="/notifications" element={<RequireAuth user={user}><NotificationsPage /></RequireAuth>} />
        <Route path="/wallet" element={<RequireAuth user={user}><WalletPage /></RequireAuth>} />
        <Route path="/profile" element={<RequireAuth user={user}>{user ? <ProfileViewPage user={user} /> : null}</RequireAuth>} />
        <Route path="/profile/edit" element={<RequireAuth user={user}>{user ? <ProfileEditPage user={user} /> : null}</RequireAuth>} />
        <Route path="/settings" element={<RequireAuth user={user}><SettingsPage /></RequireAuth>} />
        <Route path="/settings/become-athlete" element={<RequireAuth user={user}><BecomeAthletePage /></RequireAuth>} />
        <Route path="/athlete/:athleteId" element={<AthletePublicProfilePage viewerType={user?.type} />} />
        <Route path="/video/:videoId" element={<SharedVideoPage />} />
        <Route path="/admin" element={<RequireAdmin user={user}><AdminDashboardPage /></RequireAdmin>} />
        
        <Route path="*" element={<Navigate to={user ? '/home' : '/onboarding'} replace />} />
      </Routes>
      </Suspense>
      <PwaInstallBanner hasBottomNav={showNav} isOnboarding={isOnboardingPath} />
    </DeviceMockup>
  );
};

const Root: React.FC = () => (
  <Router>
    <App />
  </Router>
);

export default Root;
