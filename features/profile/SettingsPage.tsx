import React, { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ChevronLeft, Settings, Bell, Shield, User, Camera, Mic, HardDrive, LogOut, Moon, Globe, Smartphone, Trophy, Info, Mail, FileText, Trash2 } from 'lucide-react';
import { permissionService, PermissionType } from '../../services/permissionService';
import { getFirebaseAuth, getFirestoreDb, useAuth } from '../../services/firebase';
import { signOut } from 'firebase/auth';
import { doc, serverTimestamp, setDoc } from 'firebase/firestore';
import { PRIVACY_URL, SUPPORT_EMAIL, TERMS_URL } from '../../services/moderationService';
import { AppSettings, loadAppSettings, saveAppSettings, AppTheme } from '../../services/appSettingsService';
import { createFeedInterestState } from '../../services/feedAlgorithm';
import { FEED_SPORT_CHOICES, loadFeedPreferences, saveFeedPreferences, resetFeedPreferences, type FeedPreferences } from '../../services/feedPreferences';

const SettingsPage: React.FC = () => {
  const navigate = useNavigate();
  const { currentUser } = useAuth();
  const [savingPermission, setSavingPermission] = useState<PermissionType | null>(null);
  const [settings, setSettings] = useState<AppSettings>(() => loadAppSettings());
  const recommendationUid = currentUser?.uid || '';
  const [feedPrefs, setFeedPrefs] = useState<FeedPreferences>(() => loadFeedPreferences(recommendationUid));
  useEffect(() => { setFeedPrefs(loadFeedPreferences(recommendationUid)); }, [recommendationUid]);
  const saveRecommendations = (next: FeedPreferences) => {
    if (!recommendationUid || getFirebaseAuth().currentUser?.uid !== recommendationUid) return;
    setFeedPrefs(next);
    if (!saveFeedPreferences(recommendationUid, next)) alert("Impossible d'enregistrer les préférences sur cet appareil.");
  };
  const selectSport = (sport: string) => {
    const selected = feedPrefs.interests.includes(sport);
    if (!selected && feedPrefs.interests.length >= 8) return;
    saveRecommendations({ ...feedPrefs, interests: selected ? feedPrefs.interests.filter(x => x !== sport) : [...feedPrefs.interests, sport] });
  };


  const permissionStates = useMemo(() => permissionService.getAllPermissions(), [savingPermission]);

  const persistSettings = async (next: AppSettings) => {
    setSettings(next);
    saveAppSettings(next);
    if (!currentUser?.uid) return;

    try {
      const db = getFirestoreDb();
      await setDoc(
        doc(db, 'users', currentUser.uid),
        {
          settings: {
            notificationsLikes: next.notificationsLikes,
            notificationsComments: next.notificationsComments,
            notificationsFollows: next.notificationsFollows,
            profilePublic: next.profilePublic,
            showOnlineStatus: next.showOnlineStatus,
            autoplayVideos: next.autoplayVideos,
            dataSaver: next.dataSaver,
            language: next.language,
            theme: next.theme,
          }
        },
        { merge: true }
      );
    } catch (e) {
      console.error('Erreur sauvegarde réglages utilisateur:', e);
    }
  };

  const toggleSetting = (key: keyof AppSettings) => {
    if (typeof settings[key] !== 'boolean') return;
    const next = { ...settings, [key]: !settings[key] } as AppSettings;
    void persistSettings(next);
  };

  const requestPermission = async (type: PermissionType) => {
    setSavingPermission(type);
    try {
      switch (type) {
        case 'camera':
          await permissionService.requestCamera();
          break;
        case 'microphone':
          await permissionService.requestMicrophone();
          break;
        case 'notifications':
          await permissionService.requestNotifications();
          break;
        case 'location':
          await permissionService.requestLocation();
          break;
        case 'storage':
          await permissionService.requestStorage();
          break;
      }
    } finally {
      setSavingPermission(null);
    }
  };

  const resetPermissions = () => {
    permissionService.resetPermissions();
    setSavingPermission(null);
  };

  const [deleting, setDeleting] = useState(false);

  const openExternal = (url: string) => {
    window.open(url, '_blank', 'noopener,noreferrer');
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

  const handleLogout = async () => {
    try {
      await signOut(getFirebaseAuth());
      navigate('/login');
    } catch (e) {
      console.error('Erreur déconnexion:', e);
    }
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
        <Section title="Compte">
          <ActionRow icon={<User size={18} />} label="Modifier le profil" onClick={() => navigate('/profile/edit')} />
          <ActionRow icon={<Shield size={18} />} label="Sécurité du compte" subtitle="Email, accès, session — assistance" onClick={() => { window.location.href = `mailto:${SUPPORT_EMAIL}?subject=Sécurité%20du%20compte`; }} />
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
          <PermissionRow icon={<HardDrive size={18} />} label="Stockage" status={permissionStates.storage} onGrant={() => requestPermission('storage')} busy={savingPermission === 'storage'} />
          <button onClick={resetPermissions} className="w-full mt-2 py-2 text-xs text-[#FF8A3C] border border-[#FF8A3C]/30 rounded-xl">
            Réinitialiser les permissions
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
                if (getFirebaseAuth().currentUser?.uid === recommendationUid) setFeedPrefs(resetFeedPreferences(recommendationUid));
              }}>Réinitialiser mes recommandations</button>
            </div>
          </Section>
        )}

        <Section title="Application">
          <ToggleRow icon={<Smartphone size={18} />} label="Lecture auto des vidéos" value={settings.autoplayVideos} onToggle={() => toggleSetting('autoplayVideos')} />
          <ToggleRow icon={<HardDrive size={18} />} label="Économie de données" value={settings.dataSaver} onToggle={() => toggleSetting('dataSaver')} />
          <SelectRow icon={<Globe size={18} />} label="Langue" value={settings.language} options={[{ label: 'Français', value: 'fr' }, { label: 'English', value: 'en' }]} onChange={(value) => void persistSettings({ ...settings, language: value as 'fr' | 'en' })} />
          <SelectRow icon={<Moon size={18} />} label="Thème" value={settings.theme} options={[{ label: 'Sombre', value: 'dark' }, { label: 'Clair', value: 'light' }, { label: 'Système', value: 'system' }]} onChange={(value) => void persistSettings({ ...settings, theme: value as AppTheme })} />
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
          <ActionRow icon={<FileText size={18} />} label="Version" subtitle="1.0.0" />
          <ActionRow icon={<Shield size={18} />} label="Politique de confidentialité" subtitle="choosemesport.com/confidentialite" onClick={() => openExternal(PRIVACY_URL)} />
          <ActionRow icon={<FileText size={18} />} label="Conditions d'utilisation" subtitle="choosemesport.com/conditions" onClick={() => openExternal(TERMS_URL)} />
          <ActionRow icon={<Mail size={18} />} label="Support" subtitle={SUPPORT_EMAIL} onClick={() => { window.location.href = `mailto:${SUPPORT_EMAIL}`; }} />
        </Section>

        <Section title="Session">
          <button onClick={handleLogout} className="w-full py-3 bg-red-500/10 border border-red-500/30 text-red-400 rounded-2xl font-semibold flex items-center justify-center gap-2">
            <LogOut size={18} />
            Se déconnecter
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
  <button onClick={onClick} className="w-full py-3 px-3 bg-[#111111] rounded-2xl border border-white/5 flex items-start gap-3 text-left">
    <span className="text-[#19DB8A] mt-0.5">{icon}</span>
    <span className="flex-1">
      <span className="block text-white text-sm font-medium">{label}</span>
      {subtitle && <span className="block text-white/40 text-xs">{subtitle}</span>}
    </span>
  </button>
);

const ToggleRow: React.FC<{ icon: React.ReactNode; label: string; value: boolean; onToggle: () => void }> = ({ icon, label, value, onToggle }) => (
  <button onClick={onToggle} className="w-full py-3 px-3 bg-[#111111] rounded-2xl border border-white/5 flex items-center justify-between">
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
    <select value={value} onChange={(e) => onChange(e.target.value)} className="bg-transparent text-white text-sm outline-none">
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
  status: 'granted' | 'denied' | 'prompt' | 'unknown';
  onGrant: () => void;
  busy?: boolean;
}> = ({ icon, label, status, onGrant, busy }) => {
  const statusLabel =
    status === 'granted' ? 'Autorisée' :
    status === 'denied' ? 'Refusée' :
    status === 'prompt' ? 'À demander' : 'Inconnue';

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
          disabled={busy}
          className="px-3 py-1 rounded-lg bg-[#208050] text-white text-xs disabled:opacity-50"
        >
          {busy ? '...' : 'Gérer'}
        </button>
      </div>
    </div>
  );
};

export default SettingsPage;
