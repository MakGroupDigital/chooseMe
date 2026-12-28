import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { App as CapacitorApp } from '@capacitor/app';
import { Capacitor } from '@capacitor/core';
import { ACCOUNT_DELETION_URL } from '../../services/moderationService';
import { ChevronLeft, Settings, Bell, Shield, User, Camera, Mic, HardDrive, LogOut, Moon, Globe, Smartphone, Trophy, Info, Mail, FileText, Trash2 } from 'lucide-react';
import { permissionService, PermissionType, PermissionStatus, PERMISSIONS_CHANGED } from '../../services/permissionService';
import { getFirebaseAuth, getFirestoreDb, useAuth } from '../../services/firebase';
import { signOut, sendPasswordResetEmail } from 'firebase/auth';
import { doc, serverTimestamp, setDoc } from 'firebase/firestore';
import { PRIVACY_URL, SUPPORT_EMAIL, TERMS_URL } from '../../services/moderationService';
import { AppSettings, loadAppSettings, saveAppSettings, AppTheme, SETTINGS_EVENT } from '../../services/appSettingsService';
import { createFeedInterestState } from '../../services/feedAlgorithm';
import { FEED_SPORT_CHOICES, loadFeedPreferences, saveFeedPreferences, type FeedPreferences } from '../../services/feedPreferences';

const SettingsPage: React.FC = () => {
  const navigate = useNavigate();
  const { currentUser } = useAuth();
  const [savingPermission, setSavingPermission] = useState<PermissionType | null>(null);
  const [settings, setSettings] = useState<AppSettings>(() => loadAppSettings(currentUser?.uid || ''));
  const [settingsError, setSettingsError] = useState('');
  useEffect(() => {
    const refresh = () => setSettings(loadAppSettings(currentUser?.uid || ''));
    refresh(); setSettingsError('');
    window.addEventListener(SETTINGS_EVENT, refresh);
    window.addEventListener('storage', refresh);
    return () => { window.removeEventListener(SETTINGS_EVENT, refresh); window.removeEventListener('storage', refresh); };
  }, [currentUser?.uid]);
  const [appVersion, setAppVersion] = useState(Capacitor.isNativePlatform() ? 'Version native indisponible' : 'Application web');
  useEffect(() => {
    let active = true;
    if (Capacitor.isNativePlatform()) void CapacitorApp.getInfo().then(info => {
      if (active && info.version && info.build) setAppVersion(`${info.version} (build ${info.build})`);
    }).catch(() => {});
    return () => { active = false; };
  }, []);
  const recommendationUid = currentUser?.uid || '';
  const [feedPrefs, setFeedPrefs] = useState<FeedPreferences>(() => loadFeedPreferences(recommendationUid));
  useEffect(() => { setFeedPrefs(loadFeedPreferences(recommendationUid)); }, [recommendationUid]);
  const saveRecommendations = (next: FeedPreferences) => {
    if (!recommendationUid || getFirebaseAuth().currentUser?.uid !== recommendationUid) return;
    if (saveFeedPreferences(recommendationUid, next)) { setFeedPrefs(next); setSettingsError(''); }
    else setSettingsError("Impossible d’enregistrer les préférences sur cet appareil.");
  };
  const selectSport = (sport: string) => {
    const selected = feedPrefs.interests.includes(sport);
    if (!selected && feedPrefs.interests.length >= 8) return;
    saveRecommendations({ ...feedPrefs, interests: selected ? feedPrefs.interests.filter(x => x !== sport) : [...feedPrefs.interests, sport] });
  };


  const [permissionStates, setPermissionStates] = useState(() => permissionService.getAllPermissions());
  useEffect(() => {
    const update = () => setPermissionStates(permissionService.getAllPermissions());
    window.addEventListener(PERMISSIONS_CHANGED, update);
    void permissionService.refreshPermissions();
    return () => window.removeEventListener(PERMISSIONS_CHANGED, update);
  }, []);

  const persistSettings = (next: AppSettings) => {
    const uid = currentUser?.uid;
    if (!uid || getFirebaseAuth().currentUser?.uid !== uid) {
      setSettingsError('Session indisponible. Reconnectez-vous.');
      return;
    }
    if (!saveAppSettings(next, uid)) {
      setSettingsError('Enregistrement impossible sur cet appareil. Réessayez.');
      return;
    }
    setSettings(loadAppSettings(uid)); setSettingsError('');
  };

  const toggleSetting = (key: keyof AppSettings) => {
    if (typeof settings[key] !== 'boolean') return;
    const next = { ...settings, [key]: !settings[key] } as AppSettings;
    void persistSettings(next);
  };

  const requestPermission = async (type: PermissionType) => {
    setSavingPermission(type);
    try {
      await permissionService.requestFromSettings(type);
    } finally {
      setPermissionStates(await permissionService.refreshPermissions());
      setSavingPermission(null);
    }
  };

  const resetPermissions = () => {
    void permissionService.refreshPermissions().then(setPermissionStates);
  };

  const [deleting, setDeleting] = useState(false);

  const openExternal = (url: string) => {
    if (url.startsWith('mailto:')) window.location.href = url;
    else window.open(url, '_blank', 'noopener,noreferrer');
  };

  const handleDeleteAccount = async () => {
    const auth = getFirebaseAuth();
    const user = auth.currentUser;
    if (!user) {
      navigate('/login');
      return;
    }

    // Ne jamais supprimer les médias avant une authentification récente ; aucun
    // nettoyage serveur des données n'est actuellement déployé. Demande idempotente,
    // traçable par l'administration, sans annoncer une suppression accomplie.
    if (!window.confirm('Demander la suppression de votre compte et de ses données ? Votre demande sera traitée par le support.')) return;
    setDeleting(true);
    try {
      await setDoc(doc(getFirestoreDb(), 'supportTickets', 'account-deletion-' + user.uid), {
        userId: user.uid,
        title: 'Demande de suppression de compte',
        subject: 'Demande de suppression de compte',
        message: 'Suppression du compte et des données associées demandée par le titulaire.',
        priority: 'normal',
        source: 'account-deletion',
        status: 'ouvert',
        createdAt: serverTimestamp()
      });
      alert('Votre demande a été enregistrée. La suppression n’est pas encore effectuée.');
    } catch {
      alert('Impossible d’enregistrer la demande. Contactez ' + SUPPORT_EMAIL + ' depuis l’adresse de votre compte.');
    } finally {
      setDeleting(false);
    }
  };

  const [securityOpen, setSecurityOpen] = useState(false);
  const [securityMessage, setSecurityMessage] = useState('');
  const [resetBusy, setResetBusy] = useState(false);
  const [logoutBusy, setLogoutBusy] = useState(false);
  useEffect(() => { setSecurityOpen(false); setSecurityMessage(''); }, [currentUser?.uid]);
  const providers = currentUser?.providerData.map(p => p.providerId) || [];
  const hasPassword = providers.includes('password');
  const securityProviders = providers.map(id => id === 'password' ? 'E-mail / mot de passe' : id === 'google.com' ? 'Google' : id === 'apple.com' ? 'Apple' : id).join(', ');
  const requestPasswordReset = async () => {
    const user = getFirebaseAuth().currentUser;
    if (!user?.email || user.uid !== currentUser?.uid || !user.providerData.some(p => p.providerId === 'password') || resetBusy) return;
    if (!window.confirm('Envoyer un lien de réinitialisation à l’adresse e-mail de votre compte ?')) return;
    setResetBusy(true); setSecurityMessage('');
    try {
      await sendPasswordResetEmail(getFirebaseAuth(), user.email);
      if (getFirebaseAuth().currentUser?.uid === user.uid) setSecurityMessage('Demande acceptée. Vérifiez votre messagerie pour le lien de réinitialisation.');
    } catch {
      if (getFirebaseAuth().currentUser?.uid === user.uid) setSecurityMessage('Envoi non confirmé. Réessayez ou contactez le support.');
    } finally { setResetBusy(false); }
  };
  const handleLogout = async () => {
    const user = getFirebaseAuth().currentUser;
    if (logoutBusy || !user || user.uid !== currentUser?.uid || !window.confirm('Se déconnecter de ce compte ?')) return;
    setLogoutBusy(true); setSettingsError('');
    try {
      await signOut(getFirebaseAuth());
      navigate('/login', { replace: true });
    } catch { setSettingsError('Déconnexion non confirmée. Réessayez.'); }
    finally { setLogoutBusy(false); }
  };

  return (
    <div className="min-h-screen bg-[#050505] pb-28">
      <header className="p-6 pt-10 bg-gradient-to-b from-[#208050]/20 to-transparent">
        <div className="flex items-center gap-3 mb-5">
          <button onClick={() => navigate(-1)} className="p-2 rounded-full bg-white/10 text-white">
            <ChevronLeft size={20} />
          </button>
          <h1 className="text-2xl font-bold text-white flex items-center gap-2">
            <Settings size={22} className="text-[#19DB8A]" />
            Réglages
          </h1>
        </div>
      </header>

      <div className="px-6 space-y-5">
        {settingsError && <p role="alert" className="text-red-400 text-sm">{settingsError}</p>}
        <Section title="Compte">
          <ActionRow icon={<User size={18} />} label="Modifier le profil" onClick={() => navigate('/profile/edit')} />
          <ActionRow icon={<Shield size={18} />} label="Sécurité du compte" subtitle="Connexion et récupération d’accès" onClick={() => { setSecurityMessage(''); setSecurityOpen(v => !v); }} />
          {securityOpen && <div className="p-3 rounded-2xl border border-white/10 space-y-2">
            <p className="text-sm text-white">Connexion : {securityProviders || 'Méthode non disponible'}</p>
            <p className="text-xs text-white/60">Adresse e-mail : {currentUser?.emailVerified ? 'vérifiée' : currentUser?.email ? 'non vérifiée' : 'non renseignée'}</p>
            {hasPassword && currentUser?.email ? <ActionRow icon={<Mail size={18} />} label={resetBusy ? 'Envoi…' : 'Réinitialiser mon mot de passe'} onClick={() => void requestPasswordReset()} /> : <p className="text-xs text-white/60">Pour Google ou Apple, gérez vos identifiants auprès du fournisseur.</p>}
            <ActionRow icon={<Mail size={18} />} label="Assistance sécurité" onClick={() => void openExternal(`mailto:${SUPPORT_EMAIL}?subject=${encodeURIComponent('Sécurité du compte')}`)} />
            {securityMessage && <p role="status" className="text-xs text-white/70">{securityMessage}</p>}
          </div>}
          <button
            onClick={handleDeleteAccount}
            disabled={deleting}
            className="w-full py-3 px-3 bg-red-500/10 rounded-2xl border border-red-500/30 flex items-start gap-3 text-left disabled:opacity-50"
          >
            <span className="text-red-400 mt-0.5"><Trash2 size={18} /></span>
            <span className="flex-1">
              <span className="block text-red-400 text-sm font-medium">{deleting ? 'Suppression en cours...' : 'Supprimer mon compte'}</span>
              <span className="block text-white/40 text-xs">Demander la suppression de votre compte et de vos données</span>
            </span>
          </button>
        </Section>

        <Section title="Notifications">
          <p className="text-white/65 text-xs">Préférences de présentation des alertes sur cet appareil. Les messages restent affichés ; les notifications système dépendent des autorisations et du service disponible.</p>
          <ToggleRow icon={<Bell size={18} />} label="Likes" value={settings.notificationsLikes} onToggle={() => toggleSetting('notificationsLikes')} />
          <ToggleRow icon={<Bell size={18} />} label="Commentaires" value={settings.notificationsComments} onToggle={() => toggleSetting('notificationsComments')} />
          <ToggleRow icon={<Bell size={18} />} label="Nouveaux abonnés" value={settings.notificationsFollows} onToggle={() => toggleSetting('notificationsFollows')} />
        </Section>

        <Section title="Confidentialité">
          <p className="text-white/65 text-sm">Les profils sportifs publiés restent visibles. Les coordonnées sont destinées au propriétaire et à l'administration. Contactez le support pour une demande de confidentialité.</p>
        </Section>

        <Section title="Permissions">
          <PermissionRow icon={<Camera size={18} />} label="Caméra" status={permissionStates.camera} onGrant={() => requestPermission('camera')} busy={savingPermission === 'camera'} />
          <PermissionRow icon={<Mic size={18} />} label="Microphone" status={permissionStates.microphone} onGrant={() => requestPermission('microphone')} busy={savingPermission === 'microphone'} />
          <PermissionRow icon={<Bell size={18} />} label="Notifications système" status={permissionStates.notifications} onGrant={() => requestPermission('notifications')} busy={savingPermission === 'notifications'} />
          <PermissionRow icon={<HardDrive size={18} />} label="Photos et vidéos" status={permissionStates.storage} onGrant={() => requestPermission('storage')} busy={savingPermission === 'storage'} />
          <p className="text-xs text-white/60 py-2">Autorisations de cet appareil, contrôlées par le système. Le sélecteur de fichiers n’accorde pas un accès global. Vos autorisations ne sont pas effacées à la déconnexion.</p>
          <button onClick={resetPermissions} className="w-full mt-2 py-2 text-xs text-[#FF8A3C] border border-[#FF8A3C]/30 rounded-xl">
            Actualiser les autorisations
          </button>
        </Section>

        {recommendationUid && feedPrefs.ownerId === recommendationUid && (
          <Section title="Préférences du feed">
            <ToggleRow icon={<Trophy size={18} />} label="Recommandations personnalisées" value={feedPrefs.enabled}
              onToggle={() => saveRecommendations({ ...feedPrefs, enabled: !feedPrefs.enabled, state: createFeedInterestState(recommendationUid) })} />
            <div className="p-3 rounded-2xl bg-[#111111] border border-white/5">
              <p className="text-sm font-semibold text-white mb-1">Sports qui vous intéressent</p>
              <p className="text-xs text-white/60 mb-3 leading-relaxed">Choisissez jusqu'à 8 sports. Le feed tient aussi compte de vos abonnements et interactions. Ces préférences restent sur cet appareil.</p>
              <div className="flex flex-wrap gap-2">
                {FEED_SPORT_CHOICES.map(sport => <button type="button" key={sport.key} disabled={!feedPrefs.enabled}
                  aria-pressed={feedPrefs.interests.includes(sport.key)} onClick={() => selectSport(sport.key)}
                  className={`rounded-full px-3 py-2 text-xs font-semibold border transition-colors disabled:opacity-40 ${feedPrefs.interests.includes(sport.key) ? 'text-[#19DB8A] bg-[#19DB8A]/10 border-[#19DB8A]' : 'text-white/70 border-white/15'}`}>{sport.label}</button>)}
              </div>
              <button type="button" className="text-[#19DB8A] text-xs font-semibold mt-4" onClick={() => {
                if (getFirebaseAuth().currentUser?.uid === recommendationUid) saveRecommendations({ ownerId: recommendationUid, enabled: true, interests: [], state: createFeedInterestState(recommendationUid) });
              }}>Réinitialiser mes recommandations</button>
            </div>
          </Section>
        )}

        <Section title="Application">
          <p className="text-white/65 text-xs">Réglages enregistrés pour votre compte sur cet appareil.</p>
          <ToggleRow icon={<Smartphone size={18} />} label="Lecture auto du feed" value={settings.autoplayVideos} onToggle={() => toggleSetting('autoplayVideos')} />
          <ToggleRow icon={<HardDrive size={18} />} label="Économie de données du feed" value={settings.dataSaver} onToggle={() => toggleSetting('dataSaver')} />
          <ActionRow icon={<Globe size={18} />} label="Langue : Français" subtitle="L’interface est actuellement en français. La traduction intégrale en anglais reste à préparer." />
          <SelectRow icon={<Moon size={18} />} label="Thème" value={settings.theme} options={[{ label: 'Sombre', value: 'dark' }, { label: 'Clair', value: 'light' }, { label: 'Système', value: 'system' }]} onChange={(value) => void persistSettings({ ...settings, theme: value as AppTheme })} />
        </Section>

        <Section title="Modules">
          <ActionRow icon={<Bell size={18} />} label="Mes alertes" onClick={() => navigate('/notifications')} />
          <ActionRow icon={<Trophy size={18} />} label="Résultats sportifs" onClick={() => navigate('/live-match')} />
          <ActionRow icon={<Trophy size={18} />} label="Mes pronostics" subtitle="Consulter l’historique" onClick={() => navigate('/my-predictions')} />
          <ActionRow icon={<Smartphone size={18} />} label="Portefeuille" subtitle="Consulter solde et historique" onClick={() => navigate('/wallet')} />
        </Section>

        <Section title="Devenir Athlète">
          <ActionRow
            icon={<Trophy size={18} />}
            label="Activer un profil athlète"
            subtitle="Formulaire dédié pour changer de type de compte et débloquer la publication de performances."
            onClick={() => navigate('/settings/become-athlete')}
          />
        </Section>

        <Section title="À propos de l'app">
          <ActionRow icon={<Info size={18} />} label="Choose-Me" subtitle="Plateforme de découverte et recrutement de talents sportifs." />
          <ActionRow icon={<FileText size={18} />} label="Version" subtitle={appVersion} />
          <ActionRow icon={<Shield size={18} />} label="Politique de confidentialité" subtitle="choosemesport.com/confidentialite" onClick={() => openExternal(PRIVACY_URL)} />
          <ActionRow icon={<Trash2 size={18} />} label="Modalités de suppression du compte" subtitle="Consulter le processus et les délais" onClick={() => openExternal(ACCOUNT_DELETION_URL)} />
          <ActionRow icon={<FileText size={18} />} label="Conditions d'utilisation" subtitle="choosemesport.com/conditions" onClick={() => openExternal(TERMS_URL)} />
          <ActionRow icon={<Mail size={18} />} label="Support" subtitle={SUPPORT_EMAIL} onClick={() => { window.location.href = `mailto:${SUPPORT_EMAIL}`; }} />
        </Section>

        <Section title="Session">
          <button onClick={handleLogout} disabled={logoutBusy} className="w-full py-3 bg-red-500/10 border border-red-500/30 text-red-400 rounded-2xl font-semibold flex items-center justify-center gap-2">
            <LogOut size={18} />
            {logoutBusy ? 'Déconnexion…' : 'Se déconnecter'}
          </button>
        </Section>
      </div>
    </div>
  );
};

const Section: React.FC<{ title: string; children: React.ReactNode }> = ({ title, children }) => (
  <section className="bg-[#0A0A0A] border border-white/5 rounded-3xl p-4">
    <h2 className="text-xs uppercase tracking-widest text-white/40 mb-3">{title}</h2>
    <div className="space-y-2">{children}</div>
  </section>
);

const ActionRow: React.FC<{ icon: React.ReactNode; label: string; subtitle?: string; onClick?: () => void }> = ({ icon, label, subtitle, onClick }) => (
  React.createElement(onClick ? 'button' : 'div', { ...(onClick ? { onClick, type: 'button' } : {}), className: "w-full py-3 px-3 bg-[#111111] rounded-2xl border border-white/5 flex items-start gap-3 text-left" }, <>
    <span className="text-[#19DB8A] mt-0.5">{icon}</span>
    <span className="flex-1">
      <span className="block text-white text-sm font-medium">{label}</span>
      {subtitle && <span className="block text-white/40 text-xs">{subtitle}</span>}
    </span>
  </>)
);

const ToggleRow: React.FC<{ icon: React.ReactNode; label: string; value: boolean; onToggle: () => void }> = ({ icon, label, value, onToggle }) => (
  <button type="button" role="switch" aria-checked={value} aria-label={label} onClick={onToggle} className="w-full py-3 px-3 bg-[#111111] rounded-2xl border border-white/5 flex items-center justify-between">
    <span className="flex items-center gap-3 text-white text-sm">
      <span className="text-[#19DB8A]">{icon}</span>
      {label}
    </span>
    <span className={`w-11 h-6 rounded-full p-1 transition-all ${value ? 'bg-[#19DB8A]' : 'bg-white/15'}`}>
      <span className={`block w-4 h-4 rounded-full bg-white transition-all ${value ? 'translate-x-5' : ''}`} />
    </span>
  </button>
);

const SelectRow: React.FC<{ icon: React.ReactNode; label: string; value: string; onChange: (v: string) => void; options: Array<{ label: string; value: string }> }> = ({ icon, label, value, onChange, options }) => (
  <div className="py-3 px-3 bg-[#111111] rounded-2xl border border-white/5 flex items-center justify-between">
    <span className="flex items-center gap-3 text-white text-sm">
      <span className="text-[#19DB8A]">{icon}</span>
      {label}
    </span>
    <select aria-label={label} value={value} onChange={(e) => onChange(e.target.value)} className="bg-transparent text-white text-sm outline-none">
      {options.map((option) => (
        <option key={option.value} value={option.value} className="bg-[#111111]">
          {option.label}
        </option>
      ))}
    </select>
  </div>
);

const PermissionRow: React.FC<{
  icon: React.ReactNode;
  label: string;
  status: PermissionStatus;
  onGrant: () => void;
  busy?: boolean;
}> = ({ icon, label, status, onGrant, busy }) => {
  const statusLabel: string = ({granted:'Autorisée',denied:'Refusée',restricted:'Restreinte',prompt:'À demander',unknown:'À vérifier',limited:'Accès limité',unsupported:'Non disponible',picker:'Sélecteur protégé'} as Record<PermissionStatus,string>)[status];
  const disabled = busy || ['granted','limited','picker','unsupported'].includes(status);

  return (
    <div className="py-3 px-3 bg-[#111111] rounded-2xl border border-white/5 flex items-center justify-between gap-3">
      <span className="flex items-center gap-3 text-white text-sm">
        <span className="text-[#19DB8A]">{icon}</span>
        {label}
      </span>
      <div className="flex items-center gap-2">
        <span className="text-xs text-white/50">{statusLabel}</span>
        <button
          onClick={onGrant}
          disabled={disabled}
          className="px-3 py-1 rounded-lg bg-[#208050] text-white text-xs disabled:opacity-50"
        >
          {busy ? '…' : status==='denied'||status==='restricted'?'Réglages':disabled?'OK':'Autoriser'}
        </button>
      </div>
    </div>
  );
};

export default SettingsPage;
