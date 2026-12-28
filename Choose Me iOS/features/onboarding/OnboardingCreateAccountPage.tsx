
import React, { useState, useMemo, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { Mail, Lock, User, Phone, Globe, ChevronLeft, Eye, EyeOff } from 'lucide-react';
import Button from '../../components/Button';
import AppleAuthButton, { IOS_SOCIAL_AUTH_DIMENSIONS } from '../../components/AppleAuthButton';
import { UserType } from '../../types';
import { getFirebaseAuth, getFirestoreDb } from '../../services/firebase';
import { createUserWithEmailAndPassword } from 'firebase/auth';
import { doc, getDoc, serverTimestamp, setDoc } from 'firebase/firestore';
import { savePrivateContact } from '../../services/privateContactService';
import { parsePhoneNumberFromString, type CountryCode } from 'libphonenumber-js';
import { getPhoneCountries } from '../../utils/phoneCountries';
import { startGoogleAuth, startAppleAuth, isTauriIOS, getNativeAuthStatus, safeProviderMessage } from '../../services/googleAuthService';
import { FIREBASE_NETWORK_ERROR_MESSAGE, isFirebaseNetworkError } from '../../utils/authErrors';
import { hasExplicitUserType, resolveUserTypeFromData } from '../../utils/userType';
import { publicAuthDisplayName } from '../../utils/authPublicProfile';

const ONBOARDING_TYPE_KEY = 'chooseMe.selectedUserType';

interface Props {
  selectedType?: UserType | null;
}

const OnboardingCreateAccountPage: React.FC<Props> = ({ selectedType }) => {
  const navigate = useNavigate();
  const [formData, setFormData] = useState({
    name: '',
    email: '',
    phone: '',
    country: 'SN', // Sénégal par défaut
    password: '',
    confirmPassword: '',
    terms: false
  });
  const ios = isTauriIOS();
  const [nativeStatus, setNativeStatus] = useState({google: false, apple: false});
  useEffect(() => {
    let active = true;
    if (ios) void getNativeAuthStatus().then(status => { if (active) setNativeStatus(status); });
    return () => { active = false; };
  }, [ios]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showCountryDropdown, setShowCountryDropdown] = useState(false);
  const [countrySearch, setCountrySearch] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);

  const countries = useMemo(() => getPhoneCountries(), []);
  const selectedCountry = useMemo(() => 
    countries.find(c => c.code === formData.country),
    [formData.country, countries]
  );

  const filteredCountries = useMemo(() => {
    if (!countrySearch) return countries;
    return countries.filter(c => 
      c.name.toLowerCase().includes(countrySearch.toLowerCase()) ||
      c.dialCode.includes(countrySearch)
    );
  }, [countrySearch, countries]);

  const createUserProfile = async (uid: string, email: string, displayName: string, photoUrl?: string, provider: 'email' | 'google' | 'apple' = 'email') => {
    const db = getFirestoreDb();
    // Apple signup limits the identity data to the provider's name/email.
    // Do not silently associate a hidden Apple address with a number typed for email signup.
    const parsed = provider !== 'apple' && formData.phone.trim()
      ? parsePhoneNumberFromString(formData.phone.trim(), formData.country as CountryCode) : undefined;
    await savePrivateContact(uid, { email, phoneNumber: parsed?.number });
    await setDoc(doc(db, 'users', uid), {
      displayName: displayName.trim(),
      ...(provider === 'apple' ? {} : { pays: formData.country }),
      ...(selectedType ? { type: selectedType } : {}),
      needsProfileType: !selectedType,
      statut: selectedType === UserType.VISITOR ? 'ok' : 'no',
      etat: selectedType === UserType.VISITOR ? 'ac' : 'nv',
      avatarUrl: photoUrl || '',
      photoUrl: photoUrl || '',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp()
    }, { merge: true });
  };

  const createOrPreserveFederatedProfile = async (uid: string, email: string, displayName: string, photoUrl: string | undefined, provider: 'google' | 'apple') => {
    const db = getFirestoreDb();
    const userRef = doc(db, 'users', uid);
    const existingSnap = await getDoc(userRef);
    const existing = existingSnap.data() as any | undefined;
    const existingType = resolveUserTypeFromData(existing);
    const hasExistingType = hasExplicitUserType(existing);

    if (!existingSnap.exists()) {
      await createUserProfile(uid, email, displayName, photoUrl, provider);
      return selectedType ? '/home' : '/onboarding/type';
    }

    await savePrivateContact(uid, { email });
    const updateData: any = {
      displayName: existing?.displayName || displayName.trim(),
      avatarUrl: existing?.avatarUrl || photoUrl || '',
      photoUrl: existing?.photoUrl || photoUrl || '',
      updatedAt: serverTimestamp()
    };

    if (selectedType && (!hasExistingType || existing?.needsProfileType === true)) {
      updateData.type = selectedType;
      updateData.needsProfileType = false;
      updateData.statut = selectedType === UserType.VISITOR ? 'ok' : 'no';
      updateData.etat = selectedType === UserType.VISITOR ? 'ac' : 'nv';
    } else if (!hasExistingType && existing?.needsProfileType !== false) {
      updateData.needsProfileType = true;
    }

    await setDoc(userRef, updateData, { merge: true });
    return hasExistingType || existingType === UserType.ADMIN || selectedType ? '/home' : '/onboarding/type';
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (!formData.name.trim()) { setError('Le nom est obligatoire.'); return; }
    if (formData.phone.trim() && !parsePhoneNumberFromString(formData.phone.trim(), formData.country as CountryCode)?.isValid()) { setError('Numéro de téléphone invalide pour le pays sélectionné.'); return; }
    if (formData.password !== formData.confirmPassword) {
      setError('Les mots de passe ne correspondent pas.');
      return;
    }
    if (formData.password.length < 6) {
      setError('Le mot de passe doit contenir au moins 6 caractères.');
      return;
    }
    if (!formData.terms) {
      setError('Vous devez accepter les conditions générales.');
      return;
    }

    setLoading(true);
    try {
      const auth = getFirebaseAuth();
      const cred = await createUserWithEmailAndPassword(
        auth,
        formData.email.trim(),
        formData.password
      );

      const uid = cred.user.uid;
      await createUserProfile(uid, formData.email, formData.name);
      try {
        sessionStorage.removeItem(ONBOARDING_TYPE_KEY);
      } catch {
        // Pas bloquant: le compte est déjà créé.
      }
      
      navigate(selectedType ? '/home' : '/onboarding/type');
    } catch (err: any) {
      const message =
        isFirebaseNetworkError(err)
          ? FIREBASE_NETWORK_ERROR_MESSAGE
          : err?.code === 'auth/email-already-in-use'
          ? 'Un compte existe déjà avec cet email.'
          : err?.code === 'auth/invalid-email'
            ? 'Email invalide.'
            : err?.code === 'auth/weak-password'
              ? 'Le mot de passe est trop faible.'
              : 'Impossible de créer votre compte pour le moment.';
      setError(message);
    } finally {
      setLoading(false);
    }
  };

  const handleGoogleSignUp = async (provider: 'google' | 'apple' = 'google') => {
    setError(null);
    if (!formData.terms) { setError('Vous devez accepter les conditions générales.'); return; }
    if (provider !== 'apple' && formData.phone.trim() && !parsePhoneNumberFromString(formData.phone.trim(), formData.country as CountryCode)?.isValid()) { setError('Numéro de téléphone invalide pour le pays sélectionné.'); return; }
    setLoading(true);
    try {
      const cred = await (provider === 'apple' ? startAppleAuth('signup') : startGoogleAuth('signup'));
      const displayName = publicAuthDisplayName(cred.user);
      const nextRoute = await createOrPreserveFederatedProfile(cred.user.uid, cred.user.email || '', displayName, cred.user.photoURL || undefined, provider);
      try {
        sessionStorage.removeItem(ONBOARDING_TYPE_KEY);
      } catch {
        // Pas bloquant: le compte Google est déjà connecté.
      }
      navigate(nextRoute);
    } catch (err: any) {
      if (ios || provider === 'apple') { setError(safeProviderMessage(err, provider)); return; }
      console.error('Erreur inscription Google:', err?.code || 'inconnue');
      const message =
        isFirebaseNetworkError(err)
          ? FIREBASE_NETWORK_ERROR_MESSAGE
          : err?.code === 'auth/unauthorized-domain'
          ? 'Domaine non autorisé. Contactez l’administrateur.'
          : err?.code === 'auth/operation-not-allowed'
            ? 'Google Auth n’est pas activé dans Firebase.'
            : err?.code === 'auth/popup-blocked'
              ? 'La fenêtre Google a été bloquée. Autorisez les popups pour ce site.'
              : err?.code === 'auth/popup-closed-by-user'
                ? 'Inscription Google annulée.'
                : 'Impossible de créer un compte avec Google.';
      setError(message);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-full bg-[#050505] p-6 pb-10 flex flex-col">
      <button onClick={() => navigate(-1)} className="mt-8 mb-6 text-white/50 hover:text-white">
        <ChevronLeft size={32} />
      </button>

      <div className="mb-8">
        <h1 className="text-3xl font-readex font-bold text-white">Créer un compte</h1>
        <p className="text-white/40 mt-1">Rejoignez la communauté Choose-Me</p>
      </div>

      <form onSubmit={handleSubmit} className="space-y-5">
        <div className="space-y-2">
          <label className="text-sm font-medium text-white/50 ml-1 uppercase text-[10px] tracking-widest">Nom Complet</label>
          <div className="relative">
            <User className="absolute left-4 top-1/2 -translate-y-1/2 text-white/30" size={18} />
            <input
              type="text"
              required
              placeholder="Ex: Ismael Diallo"
              className="w-full bg-[#0A0A0A] border border-white/5 rounded-2xl py-4 pl-12 pr-4 text-white focus:outline-none focus:border-[#19DB8A]"
              value={formData.name}
              onChange={(e) => setFormData({ ...formData, name: e.target.value })}
            />
          </div>
        </div>

        <div className="grid grid-cols-2 gap-4">
          <div className="space-y-2 relative">
            <label className="text-sm font-medium text-white/50 ml-1 uppercase text-[10px] tracking-widest">Pays</label>
            <button
              type="button"
              onClick={() => setShowCountryDropdown(!showCountryDropdown)}
              className="w-full bg-[#0A0A0A] border border-white/5 rounded-2xl py-4 pl-12 pr-4 text-white focus:outline-none focus:border-[#19DB8A] flex items-center justify-between"
            >
              <div className="flex items-center gap-2">
                <Globe className="absolute left-4 text-white/30" size={18} />
                <span>{selectedCountry?.flag} {selectedCountry?.name}</span>
              </div>
            </button>
            
            {showCountryDropdown && (
              <div className="absolute top-full left-0 right-0 mt-2 bg-[#0A0A0A] border border-white/10 rounded-2xl z-50 max-h-64 overflow-hidden flex flex-col">
                <div className="p-2 border-b border-white/10">
                  <input
                    type="text"
                    placeholder="Rechercher..."
                    value={countrySearch}
                    onChange={(e) => setCountrySearch(e.target.value)}
                    className="w-full bg-black/40 border border-white/10 rounded-lg px-3 py-2 text-sm text-white outline-none"
                  />
                </div>
                <div className="overflow-y-auto custom-scrollbar">
                  {filteredCountries.map((country) => (
                    <button
                      key={country.code}
                      type="button"
                      onClick={() => {
                        setFormData({ ...formData, country: country.code });
                        setShowCountryDropdown(false);
                        setCountrySearch('');
                      }}
                      className="w-full px-4 py-2 text-left text-sm text-white hover:bg-white/5 flex items-center gap-2"
                    >
                      <span>{country.flag}</span>
                      <span>{country.name}</span>
                      <span className="text-white/40 ml-auto">{country.dialCode}</span>
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
          <div className="space-y-2">
            <label className="text-sm font-medium text-white/50 ml-1 uppercase text-[10px] tracking-widest">Téléphone</label>
            <div className="relative flex">
              <div className="absolute left-4 top-1/2 -translate-y-1/2 text-white/60 text-sm font-medium">
                {selectedCountry?.dialCode}
              </div>
              <input
                type="tel"
                placeholder="77 000 00 00"
                className="w-full bg-[#0A0A0A] border border-white/5 rounded-2xl py-4 pl-24 pr-4 text-white focus:outline-none focus:border-[#19DB8A]"
                value={formData.phone}
                onChange={(e) => setFormData({ ...formData, phone: e.target.value })}
              />
            </div>
          </div>
        </div>

        <div className="space-y-2">
          <label className="text-sm font-medium text-white/50 ml-1 uppercase text-[10px] tracking-widest">Email</label>
          <div className="relative">
            <Mail className="absolute left-4 top-1/2 -translate-y-1/2 text-white/30" size={18} />
            <input
              type="email"
              required
              placeholder="nom@email.com"
              className="w-full bg-[#0A0A0A] border border-white/5 rounded-2xl py-4 pl-12 pr-4 text-white focus:outline-none focus:border-[#19DB8A]"
              value={formData.email}
              onChange={(e) => setFormData({ ...formData, email: e.target.value })}
            />
          </div>
        </div>

        <div className="space-y-2">
          <label className="text-sm font-medium text-white/50 ml-1 uppercase text-[10px] tracking-widest">Mot de Passe</label>
          <div className="relative">
            <Lock className="absolute left-4 top-1/2 -translate-y-1/2 text-white/30" size={18} />
            <input
              type={showPassword ? 'text' : 'password'}
              required
              placeholder="••••••••"
              className="w-full bg-[#0A0A0A] border border-white/5 rounded-2xl py-4 pl-12 pr-12 text-white focus:outline-none focus:border-[#19DB8A]"
              value={formData.password}
              onChange={(e) => setFormData({ ...formData, password: e.target.value })}
            />
            <button
              type="button"
              onClick={() => setShowPassword((value) => !value)}
              className="absolute right-4 top-1/2 -translate-y-1/2 text-white/35 transition hover:text-white"
              aria-label={showPassword ? 'Masquer le mot de passe' : 'Afficher le mot de passe'}
            >
              {showPassword ? <EyeOff size={18} /> : <Eye size={18} />}
            </button>
          </div>
        </div>

        <div className="space-y-2">
          <label className="text-sm font-medium text-white/50 ml-1 uppercase text-[10px] tracking-widest">Confirmer le mot de passe</label>
          <div className="relative">
            <Lock className="absolute left-4 top-1/2 -translate-y-1/2 text-white/30" size={18} />
            <input
              type={showConfirmPassword ? 'text' : 'password'}
              required
              placeholder="••••••••"
              className="w-full bg-[#0A0A0A] border border-white/5 rounded-2xl py-4 pl-12 pr-12 text-white focus:outline-none focus:border-[#19DB8A]"
              value={formData.confirmPassword}
              onChange={(e) => setFormData({ ...formData, confirmPassword: e.target.value })}
            />
            <button
              type="button"
              onClick={() => setShowConfirmPassword((value) => !value)}
              className="absolute right-4 top-1/2 -translate-y-1/2 text-white/35 transition hover:text-white"
              aria-label={showConfirmPassword ? 'Masquer la confirmation du mot de passe' : 'Afficher la confirmation du mot de passe'}
            >
              {showConfirmPassword ? <EyeOff size={18} /> : <Eye size={18} />}
            </button>
          </div>
        </div>

        <div className="flex items-center gap-3 py-2">
           <input 
              type="checkbox" 
              className="w-5 h-5 rounded-lg border-white/10 bg-[#0A0A0A] text-[#19DB8A] focus:ring-[#19DB8A]" 
              checked={formData.terms}
              onChange={(e) => setFormData({ ...formData, terms: e.target.checked })}
           />
           <span className="text-xs text-white/40">
             J'accepte les{' '}
             <a href="https://www.choosemesport.com/conditions" target="_blank" rel="noopener noreferrer" className="text-[#19DB8A] underline">conditions générales d'utilisation</a>
             {' '}et la{' '}
             <a href="https://www.choosemesport.com/confidentialite" target="_blank" rel="noopener noreferrer" className="text-[#19DB8A] underline">politique de confidentialité</a>.
           </span>
        </div>

        {error && <p className="text-sm text-red-400">{error}</p>}

        <Button type="submit" disabled={!formData.terms || loading} className="w-full py-4 mt-4">
          {loading ? 'Création du compte...' : 'Créer mon compte'}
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
          disabled={loading || (ios && (!nativeStatus.google || !formData.terms))} 
          onClick={() => handleGoogleSignUp('google')}
          className={`w-full py-4 text-lg border border-white/10 ${ios ? IOS_SOCIAL_AUTH_DIMENSIONS : ''}`}
        >
          <svg className="w-5 h-5" viewBox="0 0 24 24" fill="currentColor">
            <path d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z" fill="#4285F4"/>
            <path d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z" fill="#34A853"/>
            <path d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z" fill="#FBBC05"/>
            <path d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z" fill="#EA4335"/>
          </svg>
          S'inscrire avec Google
        </Button>
        {ios && (
          <>
            <AppleAuthButton disabled={loading || !nativeStatus.apple || !formData.terms}
              onClick={() => handleGoogleSignUp('apple')} />
            {nativeStatus.apple && <p className="text-xs text-white/50 text-center">Apple vous permet de masquer votre e-mail. Le numéro de téléphone saisi dans le formulaire n’est pas importé lors de cette inscription.</p>}
            {(!nativeStatus.google || !nativeStatus.apple) && <p className="text-xs text-white/50 text-center">Certaines connexions iOS ne sont pas encore configurées.</p>}
          </>
        )}
      </form>
    </div>
  );
};

export default OnboardingCreateAccountPage;
