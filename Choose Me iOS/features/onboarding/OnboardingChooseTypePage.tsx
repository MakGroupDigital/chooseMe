
import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { User, Shield, Briefcase, Camera, Globe } from 'lucide-react';
import Button from '../../components/Button';
import { UserType } from '../../types';
import { getFirebaseAuth, getFirestoreDb } from '../../services/firebase';
import { doc, serverTimestamp, setDoc } from 'firebase/firestore';

const TYPES = [
  { id: UserType.ATHLETE, label: 'Athlète / Talent', icon: <User size={28} />, desc: 'Je veux me faire recruter' },
  { id: UserType.RECRUITER, label: 'Recruteur / Agent', icon: <Briefcase size={28} />, desc: 'Je recherche des talents' },
  { id: UserType.CLUB, label: 'Club Sportif', icon: <Shield size={28} />, desc: 'Je gère mon équipe' },
  { id: UserType.PRESS, label: 'Presse / Média', icon: <Camera size={28} />, desc: 'Je partage du contenu' },
  { id: UserType.VISITOR, label: 'Visiteur / Fan', icon: <Globe size={28} />, desc: 'Je veux juste suivre et jouer' },
];

const OnboardingChooseTypePage: React.FC<{ onSelect: (type: UserType) => void }> = ({ onSelect }) => {
  const [selected, setSelected] = useState<UserType | null>(null);
  const navigate = useNavigate();
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const handleConfirm = async () => {
    if (!selected || saving) return;
    setSaving(true);
    setError('');

    try {
      // Mettre à jour le type d'utilisateur dans Firestore
      const auth = getFirebaseAuth();
      const db = getFirestoreDb();
      const user = auth.currentUser;

      if (user) {
        await setDoc(doc(db, 'users', user.uid), {
          type: selected,
          needsProfileType: false,
          statut: selected === UserType.VISITOR ? 'ok' : 'no',
          etat: selected === UserType.VISITOR ? 'ac' : 'nv',
          updatedAt: serverTimestamp()
        }, { merge: true });

        onSelect(selected);
        navigate('/home');
        return;
      }

      onSelect(selected);
      navigate('/onboarding/register');
    } catch (err) {
      setError('Impossible de confirmer le profil. Réessayez.');
    } finally { setSaving(false); }
  };

  return (
    <div className="min-h-full bg-[#050505] px-4 sm:px-6 pt-4 flex flex-col" style={{ paddingBottom: "calc(1.5rem + var(--choose-ios-bottom))" }}>
      <div className="shrink-0 mt-2 sm:mt-4 mb-5 text-center">
        <h1 className="text-3xl font-readex font-bold text-white">Quel est votre profil ?</h1>
        <p className="text-white/50 mt-2 italic">Choisissez votre rôle dans l'écosystème Choose-Me</p>
      </div>

      <div className="flex-1 space-y-3">
        {TYPES.map((type) => (
          <button
            key={type.id}
            type="button"
            aria-pressed={selected === type.id}
            onClick={() => setSelected(type.id)}
            className={`w-full text-left p-3 sm:p-4 rounded-2xl border-2 transition-all cursor-pointer flex items-center gap-4 focus-visible:ring-2 focus-visible:ring-[#19DB8A] ${
              selected === type.id 
                ? 'bg-[#208050]/10 border-[#19DB8A]' 
                : 'bg-[#0A0A0A] border-white/5 grayscale hover:grayscale-0'
            }`}
          >
            <span className={`shrink-0 p-3 rounded-xl ${selected === type.id ? 'bg-[#19DB8A] text-white' : 'bg-white/5 text-white/40'}`}>
              {type.icon}
            </span>
            <span className="min-w-0">
              <span className="block font-bold text-white text-lg leading-tight">{type.label}</span>
              <span className="block text-white/40 text-sm">{type.desc}</span>
            </span>
          </button>
        ))}
      </div>

      {error && <p role="alert" className="text-red-400 text-sm">{error}</p>}
      <div className="shrink-0 mt-5">
        <Button 
          disabled={!selected || saving}
          onClick={handleConfirm}
          className="w-full py-4"
        >
          {saving ? 'Enregistrement…' : 'Confirmer mon choix'}
        </Button>
      </div>
    </div>
  );
};

export default OnboardingChooseTypePage;
