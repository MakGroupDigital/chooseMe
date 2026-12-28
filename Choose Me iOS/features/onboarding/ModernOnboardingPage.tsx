import React, { useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import Button from '../../components/Button';
import { ChevronLeft, ChevronRight, Sparkles, Radio, ShieldCheck } from 'lucide-react';

type Step = {
  title: string;
  description: string;
  image: string;
  tag: string;
  sports: string[];
  highlights: string[];
};

const STEPS: Step[] = [
  {
    title: 'Découvre les talents',
    description: "Une plateforme sportive moderne pour exposer les performances et accélérer les opportunités.",
    image: '/assets/images/people-playing-basketball.jpg',
    tag: 'TALENT',
    sports: ['⚽ Football', '🏀 Basketball', '🏃 Athlétisme', '🎾 Tennis'],
    highlights: ['Profil sportif visible', 'Vidéos courtes impactantes', 'Audience qualifiée']
  },
  {
    title: 'Connecte-toi aux recruteurs',
    description: 'Clubs, scouts et médias suivent les profils, statistiques et vidéos en temps réel.',
    image: '/assets/images/childrens-playing-football.jpg',
    tag: 'RECRUTEUR',
    sports: ['🏐 Volleyball', '🤾 Handball', '🥊 Boxe', '🚴 Cyclisme'],
    highlights: ['Recherche par sport/poste', 'Découverte rapide des talents', 'Contact direct']
  },
  {
    title: 'Vibre avec le live',
    description: 'Matchs en direct, pronostics, portefeuille et contenu vidéo dans une seule expérience.',
    image: '/assets/images/Capture_decran_2025-03-07_a_20.04.39.png',
    tag: 'LIVE',
    sports: ['⚽ Football', '🏀 Basketball', '🎾 Tennis', '🥊 Boxe'],
    highlights: ['Pronostics en direct', 'Portefeuille intégré', 'Fonctions sécurisées']
  }
];

const ModernOnboardingPage: React.FC = () => {
  const [currentStep, setCurrentStep] = useState(0);
  const navigate = useNavigate();
  const touchStart = useRef<{x:number;y:number} | null>(null);

  const goNext = () => {
    if (currentStep < STEPS.length - 1) {
      setCurrentStep((prev) => prev + 1);
      return;
    }
    navigate('/onboarding/type');
  };

  const skipOnboarding = (event?: React.MouseEvent<HTMLButtonElement>) => {
    event?.stopPropagation();
    navigate('/onboarding/type');
  };

  const goPrev = () => {
    setCurrentStep((prev) => Math.max(0, prev - 1));
  };

  const onTouchStart = (e: React.TouchEvent<HTMLDivElement>) => {
    const touch = e.changedTouches[0];
    touchStart.current = touch ? {x:touch.clientX,y:touch.clientY} : null;
  };

  const onTouchEnd = (e: React.TouchEvent<HTMLDivElement>) => {
    const start = touchStart.current, end = e.changedTouches[0];
    touchStart.current = null;
    if (!start || !end) return;
    // Do not treat vertical scrolling or horizontal sport-chip scrolling as navigation.
    if ((e.target as HTMLElement).closest('[data-onboarding-horizontal-scroll]')) return;
    const delta = end.clientX - start.x, vertical = end.clientY - start.y;
    if (Math.abs(delta) < 45 || Math.abs(vertical) > Math.abs(delta) * .65) return;
    if (delta < 0) goNext();
    if (delta > 0) goPrev();
  };

  const step = STEPS[currentStep];

  return (
    <div
      data-theme-surface="media" className="relative h-full min-h-0 w-full overflow-hidden bg-black"
      onTouchStart={onTouchStart}
      onTouchEnd={onTouchEnd}
    >
      <div
        className="absolute inset-0 transition-all duration-700 ease-in-out"
        style={{
          backgroundImage: `url(${step.image})`,
          backgroundSize: 'cover',
          backgroundPosition: 'center'
        }}
      >
        <div className="absolute inset-0 bg-gradient-to-t from-[#050505] via-[#050505]/62 to-transparent" />
      </div>

      <div className="absolute left-0 right-0 px-5 z-40 flex items-center justify-between" style={{ top: "max(58px, calc(env(safe-area-inset-top) + 12px))" }}>
        <div className="bg-black/45 border border-white/10 rounded-full px-3 py-1.5">
          <p className="text-white text-xs font-bold tracking-wider">
            CHOOSE<span className="text-[#19DB8A]">-ME</span>
          </p>
        </div>
        <button
          type="button"
          onClick={skipOnboarding}
          className="text-white/80 text-sm font-semibold h-9 px-3 rounded-full bg-black/45 border border-white/10"
        >
          Passer
        </button>
      </div>

      <div className="relative h-full flex flex-col justify-start p-4 sm:p-6 z-10 overflow-y-auto" style={{ paddingTop: "max(110px, calc(env(safe-area-inset-top) + 64px))", paddingBottom: "max(12px, env(safe-area-inset-bottom))" }}>
        <div className="bg-black/42 border border-white/10 backdrop-blur-xl rounded-3xl p-4 sm:p-6 animate-slide-up shrink-0 w-full max-w-[760px] mx-auto mt-auto">
          <div className="flex items-center justify-between mb-3">
            <span className="bg-[#208050] text-[10px] font-bold px-3 py-1 rounded-full text-white tracking-[0.15em]">
              {step.tag}
            </span>
            <p className="text-white/60 text-xs font-semibold">
              {currentStep + 1}/{STEPS.length}
            </p>
          </div>

          <h2 className="text-3xl sm:text-4xl font-readex font-bold text-white mb-3 leading-tight">
            {step.title}
          </h2>

          <p className="text-white/75 text-sm sm:text-base mb-4 leading-relaxed">
            {step.description}
          </p>

          <div className="flex gap-2 overflow-x-auto custom-scrollbar pb-1 mb-4" data-onboarding-horizontal-scroll>
            {step.sports.map((sport) => (
              <span
                key={sport}
                className="shrink-0 bg-white/10 border border-white/15 rounded-full px-3 py-1.5 text-[11px] font-semibold text-white/90"
              >
                {sport.replace(/^\S+\s+/, "")}
              </span>
            ))}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 mb-4">
            <div className="bg-white/[0.06] rounded-xl px-2.5 py-2 border border-white/10 flex items-center gap-2">
              <Sparkles size={14} className="text-[#19DB8A]" />
              <span className="text-white/85 text-[11px]">{step.highlights[0]}</span>
            </div>
            <div className="bg-white/[0.06] rounded-xl px-2.5 py-2 border border-white/10 flex items-center gap-2">
              <Radio size={14} className="text-[#FF8A3C]" />
              <span className="text-white/85 text-[11px]">{step.highlights[1]}</span>
            </div>
            <div className="bg-white/[0.06] rounded-xl px-2.5 py-2 border border-white/10 flex items-center gap-2">
              <ShieldCheck size={14} className="text-[#19DB8A]" />
              <span className="text-white/85 text-[11px]">{step.highlights[2]}</span>
            </div>
          </div>

          <div className="flex items-center gap-2 mb-3">
            <Button
              variant="secondary"
              onClick={goPrev}
              disabled={currentStep === 0}
              className="h-12 w-12 p-0 rounded-2xl shrink-0"
            >
              <ChevronLeft size={18} />
            </Button>
            <Button onClick={goNext} className="h-12 flex-1 text-base">
              {currentStep === STEPS.length - 1 ? 'Commencer' : 'Suivant'}
              <ChevronRight size={18} />
            </Button>
          </div>

          <Button variant="ghost" onClick={() => navigate('/login')} className="w-full h-10">
            Déjà un compte ? Connexion
          </Button>

          <div className="flex gap-2 mt-4 justify-center">
            {STEPS.map((_, idx) => (
              <button
                key={idx}
                onClick={() => setCurrentStep(idx)}
                className={`h-1.5 rounded-full transition-all duration-300 ${
                  currentStep === idx ? 'w-8 bg-[#19DB8A]' : 'w-2 bg-white/20'
                }`}
              />
            ))}
          </div>
        </div>
      </div>
    </div>
  );
};

export default ModernOnboardingPage;
