
import React, { useEffect, useState } from 'react';
import { NavLink, useLocation } from 'react-router-dom';
import { FilePlus2, House, Newspaper, Plus, MessageCircle, UserRound, X } from 'lucide-react';
import { UserType } from '../types';
import { IconPerf } from './Icons';

interface BottomNavProps {
  userType: UserType;
}

const BottomNav: React.FC<BottomNavProps> = ({ userType }) => {
  const location = useLocation();
  const [feedMenuOpen, setFeedMenuOpen] = useState(false);
  useEffect(() => { setFeedMenuOpen(false); }, [location.pathname]);
  useEffect(() => {
    if (!feedMenuOpen) return;
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setFeedMenuOpen(false);
    };
    window.addEventListener('keydown', closeOnEscape);
    return () => window.removeEventListener('keydown', closeOnEscape);
  }, [feedMenuOpen]);
  const explorerLabel = userType === UserType.RECRUITER || userType === UserType.CLUB
    ? 'Talents' : userType === UserType.PRESS ? 'Presse' : 'Actu';
  const publishItems = [
    ...([UserType.ATHLETE, UserType.ADMIN].includes(userType) ? [{ icon: <IconPerf size={22} />, label: 'Publier une performance', path: '/create-content' }] : []),
    ...([UserType.PRESS, UserType.ADMIN].includes(userType) ? [{ icon: <FilePlus2 size={22} />, label: 'Créer un reportage', path: '/dashboard/press' }] : [])
  ];
  const extraActive = publishItems.some(item => location.pathname === item.path || location.pathname.startsWith(item.path + '/'));
  const profileModuleActive = ['/wallet', '/live-match', '/my-predictions', '/admin'].some(path =>
    location.pathname === path || location.pathname.startsWith(path + '/'));
  return (
    <nav className="choose-home-nav" aria-label="Navigation principale">
      {feedMenuOpen && <>
        <button type="button" className="choose-home-menu-dismiss" aria-label="Fermer le menu" onClick={() => setFeedMenuOpen(false)} />
        <div className="choose-home-menu" id="choose-main-menu">
          <div className="choose-home-menu-title">Créer une publication</div>
          {publishItems.map(item => <NavLink key={item.path} to={item.path} onClick={() => setFeedMenuOpen(false)}>
            {item.icon}<span>{item.label}</span>
          </NavLink>)}
          {!publishItems.length && <p className="choose-home-menu-note">La publication est réservée aux talents et aux comptes presse.</p>}
        </div>
      </>}
      <div className="choose-home-nav-inner">
        <NavLink to="/home" end onClick={() => setFeedMenuOpen(false)}><House /><span>Feed</span></NavLink>
        <NavLink to="/explorer" onClick={() => setFeedMenuOpen(false)}><Newspaper /><span>{explorerLabel}</span></NavLink>
        <button type="button" className={`choose-home-nav-plus ${extraActive ? 'choose-home-nav-plus-active' : ''}`}
          aria-expanded={feedMenuOpen} aria-controls={feedMenuOpen ? 'choose-main-menu' : undefined}
          aria-label={feedMenuOpen ? 'Fermer les actions' : 'Plus d’actions'} onClick={() => setFeedMenuOpen(value => !value)}>
          {feedMenuOpen ? <X /> : <Plus />}
        </button>
        <NavLink to="/messages" onClick={() => setFeedMenuOpen(false)}><MessageCircle /><span>Messages</span></NavLink>
        <NavLink to="/profile" className={({isActive}) => isActive || profileModuleActive ? 'active' : ''} onClick={() => setFeedMenuOpen(false)}><UserRound /><span>Profil</span></NavLink>
      </div>
    </nav>
  );
};

export default BottomNav;
