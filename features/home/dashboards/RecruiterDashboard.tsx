import React from 'react';
import { useNavigate } from 'react-router-dom';
import { Search, MessageCircle, Bell, UserRound } from 'lucide-react';

const RecruiterDashboard: React.FC = () => {
  const navigate = useNavigate();
  const actions = [
    {label:'Rechercher des talents', detail:'Découvrir et filtrer les profils sportifs', icon:Search, path:'/explorer'},
    {label:'Mes conversations', detail:'Échanger avec les talents', icon:MessageCircle, path:'/messages'},
    {label:'Notifications', detail:'Retrouver vos activités', icon:Bell, path:'/notifications'},
    {label:'Mon profil', detail:'Voir et modifier votre profil', icon:UserRound, path:'/profile'}
  ];
  return <div className="min-h-screen bg-[#050505] p-6">
    <header className="mt-12 mb-8">
      <h1 className="text-3xl font-readex font-bold text-white">Espace recruteur</h1>
      <p className="text-white/60 mt-2">SUBEspace recruteur</p>
    </header>
    <div className="space-y-3">
      {actions.map(({label,detail,icon:Icon,path}) => <button type="button" key={path} onClick={() => navigate(path)}
        className="w-full flex items-center gap-4 rounded-2xl border border-white/10 bg-[#0A0A0A] p-4 text-left text-white hover:border-[#19DB8A]">
        <Icon size={24} className="text-[#19DB8A]" />
        <span><strong className="block">{label}</strong><span className="text-xs text-white/55">{detail}</span></span>
      </button>)}
    </div>
  </div>;
};
export default RecruiterDashboard;
