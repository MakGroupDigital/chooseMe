import React from 'react';
import { UserType } from '../../types';
import HomeChoosePage from './HomeChoosePage';

interface Props {
  userType: UserType;
  profileSport?: string;
}

const DashboardRouter: React.FC<Props> = ({ userType, profileSport }) => {
  // Tous les utilisateurs voient le feed vidéo par défaut
  return <HomeChoosePage userType={userType} profileSport={profileSport} />;
};

export default DashboardRouter;
