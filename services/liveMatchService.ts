import { 
  collection, 
  doc, 
  addDoc, 
  updateDoc, 
  increment,
  query, 
  where, 
  getDocs, 
  getDoc,
  serverTimestamp,
  Timestamp,
  orderBy,
  limit,
  DocumentReference
} from 'firebase/firestore';
import { getFirestoreDb } from './firebase';

const db = getFirestoreDb();

// Types
export interface Match {
  id: string;
  externalId: string;
  teamAName: string;
  teamALogo: string;
  teamBName: string;
  teamBLogo: string;
  competition: string;
  startTime: Date;
  status: 'scheduled' | 'live' | 'finished' | 'postponed';
  scoreA: number;
  scoreB: number;
  matchMinute?: number;
  predictionsEnabled: boolean;
  rewardAmount: number;
  createdAt: Date;
  updatedAt: Date;
}

export interface Pronostic {
  id: string;
  userId: string;
  matchId: string;
  prediction: 'team_a' | 'draw' | 'team_b';
  submittedAt: Date;
  status: 'pending' | 'won' | 'lost';
  userName: string;
}

export interface PredictionStats {
  totalPredictions: number;
  teamACount: number;
  drawCount: number;
  teamBCount: number;
  teamAPercentage: number;
  drawPercentage: number;
  teamBPercentage: number;
}

// Historical records only. Public sports fixtures use publicFixturesService.
export async function syncMatchesToFirestore(): Promise<{ created: number; updated: number }> {
  return { created: 0, updated: 0 };
}

const mapMatchDocToMatch = (docSnapshot: any): Match => {
  const data = docSnapshot.data();
  return {
    id: docSnapshot.id,
    externalId: data.externalId || data.external_id,
    teamAName: data.team_a_name,
    teamALogo: '',
    teamBName: data.team_b_name,
    teamBLogo: '',
    competition: data.competition,
    startTime: data.start_time?.toDate ? data.start_time.toDate() : new Date(NaN),
    status: data.status,
    scoreA: data.score_a,
    scoreB: data.score_b,
    matchMinute: data.match_minute,
    predictionsEnabled: data.predictions_enabled,
    rewardAmount: Number(data.reward_amount || 100),
    createdAt: data.created_at?.toDate() || new Date(),
    updatedAt: data.updated_at?.toDate() || new Date(),
  };
};

/**
 * Récupère les matchs depuis Firestore
 */
export async function getMatchesFromFirestore(): Promise<Match[]> {
  try {
    const matchesRef = collection(db, 'matches');
    const windowStart = new Date();
    windowStart.setDate(windowStart.getDate() - 1);
    windowStart.setHours(0, 0, 0, 0);
    const windowEnd = new Date();
    windowEnd.setDate(windowEnd.getDate() + 10);
    windowEnd.setHours(23, 59, 59, 999);
    
    const q = query(
      matchesRef,
      where('start_time', '>=', Timestamp.fromDate(windowStart)),
      where('start_time', '<=', Timestamp.fromDate(windowEnd)),
      orderBy('start_time', 'asc')
    );
    
    const snapshot = await getDocs(q);
    
    return snapshot.docs.map(mapMatchDocToMatch).filter(match => Number.isFinite(match.startTime.getTime()));
  } catch (error) {
    console.error('Erreur récupération matchs Firestore:', error);
    try {
      const matchesRef = collection(db, 'matches');
      const snapshot = await getDocs(matchesRef);
      const windowStart = new Date();
      windowStart.setDate(windowStart.getDate() - 1);
      windowStart.setHours(0, 0, 0, 0);
      const windowEnd = new Date();
      windowEnd.setDate(windowEnd.getDate() + 10);
      windowEnd.setHours(23, 59, 59, 999);

      return snapshot.docs
        .map(mapMatchDocToMatch)
        .filter((match) => match.startTime >= windowStart && match.startTime <= windowEnd)
        .sort((a, b) => a.startTime.getTime() - b.startTime.getTime());
    } catch (fallbackError) {
      console.error('Erreur fallback matchs Firestore:', fallbackError);
      throw new Error('Impossible de récupérer les matchs pour le moment.');
    }
  }
}

export async function getMatchFromFirestore(matchId: string): Promise<Match | null> {
  try {
    const matchSnap = await getDoc(doc(db, 'matches', matchId));
    if (matchSnap.exists()) {
      return mapMatchDocToMatch(matchSnap);
    }

    const byExternalId = query(
      collection(db, 'matches'),
      where('externalId', '==', matchId),
      limit(1)
    );
    const snapshot = await getDocs(byExternalId);
    if (!snapshot.empty) {
      return mapMatchDocToMatch(snapshot.docs[0]);
    }

    return null;
  } catch (error) {
    console.error('Erreur récupération match Firestore:', error);
    return null;
  }
}

/**
 * Soumet un pronostic
 */
export async function submitPrediction(
  userId: string,
  userName: string,
  matchId: string,
  prediction: 'team_a' | 'draw' | 'team_b'
): Promise<{ success: boolean; error?: string }> {
  // Les points sont convertibles en argent ; soumission désactivée tant que
  // le serveur ne contrôle pas l'identité, la date et l'unicité.
  return { success: false, error: 'Nouveaux pronostics temporairement indisponibles.' };
}

async function hasSubmittedPredictionToday(userId: string): Promise<boolean> {
  const pronosticsRef = collection(db, 'pronostics');
  const today = new Date();
  const y = today.getFullYear();
  const m = today.getMonth();
  const d = today.getDate();
  const dayStart = new Date(y, m, d, 0, 0, 0, 0).getTime();
  const dayEnd = new Date(y, m, d, 23, 59, 59, 999).getTime();

  const strictQ = query(pronosticsRef, where('user_id', '==', userId));
  const strictSnap = await getDocs(strictQ);
  for (const docSnap of strictSnap.docs) {
    const submittedAt = docSnap.data()?.submitted_at;
    const submittedMs = submittedAt?.toDate ? submittedAt.toDate().getTime() : null;
    if (submittedMs && submittedMs >= dayStart && submittedMs <= dayEnd) {
      return true;
    }
  }

  // Fallback legacy docs
  const legacyUsersQ = query(pronosticsRef, where('user_ref', '==', doc(db, 'users', userId)));
  const legacyUsersSnap = await getDocs(legacyUsersQ);
  for (const docSnap of legacyUsersSnap.docs) {
    const submittedAt = docSnap.data()?.submitted_at;
    const submittedMs = submittedAt?.toDate ? submittedAt.toDate().getTime() : null;
    if (submittedMs && submittedMs >= dayStart && submittedMs <= dayEnd) {
      return true;
    }
  }

  const legacyUserQ = query(pronosticsRef, where('user_ref', '==', doc(db, 'user', userId)));
  const legacyUserSnap = await getDocs(legacyUserQ);
  for (const docSnap of legacyUserSnap.docs) {
    const submittedAt = docSnap.data()?.submitted_at;
    const submittedMs = submittedAt?.toDate ? submittedAt.toDate().getTime() : null;
    if (submittedMs && submittedMs >= dayStart && submittedMs <= dayEnd) {
      return true;
    }
  }

  return false;
}

/**
 * Récupère le pronostic d'un utilisateur pour un match
 */
export async function getUserPrediction(userId: string, matchId: string): Promise<Pronostic | null> {
  try {
    const pronosticsRef = collection(db, 'pronostics');
    const strictQ = query(
      pronosticsRef,
      where('user_id', '==', userId),
      where('match_id', '==', matchId),
      limit(1)
    );

    let snapshot = await getDocs(strictQ);

    if (snapshot.empty) {
      const legacyQ = query(
        pronosticsRef,
        where('user_ref', '==', doc(db, 'users', userId)),
        where('match_ref', '==', doc(db, 'matches', matchId)),
        limit(1)
      );
      snapshot = await getDocs(legacyQ);
    }

    if (snapshot.empty) {
      const legacyUserCollectionQ = query(
        pronosticsRef,
        where('user_ref', '==', doc(db, 'user', userId)),
        where('match_ref', '==', doc(db, 'matches', matchId)),
        limit(1)
      );
      snapshot = await getDocs(legacyUserCollectionQ);
    }

    if (snapshot.empty) {
      return null;
    }
    
    const docData = snapshot.docs[0];
    const data = docData.data();
    
    return {
      id: docData.id,
      userId,
      matchId,
      prediction: data.prediction,
      submittedAt: data.submitted_at?.toDate() || new Date(),
      status: data.status,
      userName: data.user_name,
    };
  } catch (error) {
    console.error('Erreur récupération pronostic:', error);
    return null;
  }
}

/**
 * Récupère tous les pronostics d'un utilisateur
 */
export async function getUserPredictions(userId: string): Promise<Pronostic[]> {
  try {
    console.log('🔍 getUserPredictions - userId:', userId);
    
    const pronosticsRef = collection(db, 'pronostics');
    const userRef = doc(db, 'users', userId);
    
    console.log('📋 Requête Firestore - collection: pronostics, user_ref:', userRef.path);
    
    const q = query(
      pronosticsRef,
      where('user_ref', '==', userRef),
      orderBy('submitted_at', 'desc')
    );
    
    const snapshot = await getDocs(q);
    console.log('📊 Résultats Firestore:', snapshot.size, 'documents');
    
    if (snapshot.empty) {
      console.log('⚠️ Aucun pronostic trouvé pour cet utilisateur');
      // Essayons une requête sans orderBy pour voir si c'est un problème d'index
      const qSimple = query(
        pronosticsRef,
        where('user_ref', '==', userRef)
      );
      const snapshotSimple = await getDocs(qSimple);
      console.log('📊 Résultats sans orderBy:', snapshotSimple.size, 'documents');
      
      if (snapshotSimple.size > 0) {
        console.log('⚠️ L\'index Firestore est manquant! Créez l\'index pour user_ref + submitted_at');
        // Retourner les résultats sans tri
        return snapshotSimple.docs.map(docData => {
          const data = docData.data();
          console.log('📄 Document:', docData.id, data);
          return {
            id: docData.id,
            userId,
            matchId: data.match_ref.id,
            prediction: data.prediction,
            submittedAt: data.submitted_at?.toDate() || new Date(),
            status: data.status,
            userName: data.user_name,
          };
        }).sort((a, b) => b.submittedAt.getTime() - a.submittedAt.getTime());
      }
    }
    
    return snapshot.docs.map(docData => {
      const data = docData.data();
      console.log('📄 Document:', docData.id, data);
      return {
        id: docData.id,
        userId,
        matchId: data.match_ref.id,
        prediction: data.prediction,
        submittedAt: data.submitted_at?.toDate() || new Date(),
        status: data.status,
        userName: data.user_name,
      };
    });
  } catch (error) {
    console.error('❌ Erreur récupération pronostics utilisateur:', error);
    
    // Si c'est une erreur d'index, essayons sans orderBy
    if (error instanceof Error && error.message.includes('index')) {
      console.log('⚠️ Erreur d\'index détectée, tentative sans orderBy...');
      try {
        const pronosticsRef = collection(db, 'pronostics');
        const userRef = doc(db, 'users', userId);
        const qSimple = query(
          pronosticsRef,
          where('user_ref', '==', userRef)
        );
        const snapshotSimple = await getDocs(qSimple);
        console.log('✅ Récupération réussie sans orderBy:', snapshotSimple.size, 'documents');
        
        return snapshotSimple.docs.map(docData => {
          const data = docData.data();
          return {
            id: docData.id,
            userId,
            matchId: data.match_ref.id,
            prediction: data.prediction,
            submittedAt: data.submitted_at?.toDate() || new Date(),
            status: data.status,
            userName: data.user_name,
          };
        }).sort((a, b) => b.submittedAt.getTime() - a.submittedAt.getTime());
      } catch (retryError) {
        console.error('❌ Erreur même sans orderBy:', retryError);
        return [];
      }
    }
    
    return [];
  }
}

/**
 * Récupère les statistiques des pronostics pour un match
 */
export async function getMatchPredictionStats(matchId: string): Promise<PredictionStats> {
  try {
    const pronosticsRef = collection(db, 'pronostics');
    const strictQ = query(pronosticsRef, where('match_id', '==', matchId));
    const legacyQ = query(pronosticsRef, where('match_ref', '==', doc(db, 'matches', matchId)));
    const [strictSnapshot, legacySnapshot] = await Promise.all([
      getDocs(strictQ),
      getDocs(legacyQ).catch(() => null)
    ]);
    
    let teamACount = 0;
    let drawCount = 0;
    let teamBCount = 0;
    const seen = new Set<string>();
    
    const countPrediction = (docSnapshot: any) => {
      if (seen.has(docSnapshot.id)) return;
      seen.add(docSnapshot.id);
      const data = docSnapshot.data();
      switch (data.prediction) {
        case 'team_a':
          teamACount++;
          break;
        case 'draw':
          drawCount++;
          break;
        case 'team_b':
          teamBCount++;
          break;
      }
    };
    
    strictSnapshot.docs.forEach(countPrediction);
    legacySnapshot?.docs.forEach(countPrediction);
    
    const total = seen.size;
    
    return {
      totalPredictions: total,
      teamACount,
      drawCount,
      teamBCount,
      teamAPercentage: total > 0 ? (teamACount / total) * 100 : 0,
      drawPercentage: total > 0 ? (drawCount / total) * 100 : 0,
      teamBPercentage: total > 0 ? (teamBCount / total) * 100 : 0,
    };
  } catch (error) {
    console.error('Erreur statistiques pronostics:', error);
    return {
      totalPredictions: 0,
      teamACount: 0,
      drawCount: 0,
      teamBCount: 0,
      teamAPercentage: 0,
      drawPercentage: 0,
      teamBPercentage: 0,
    };
  }
}

// Le règlement des pronostics et le crédit des points sont faits par la Cloud Function
// « processMatchResults » (functions/matches.js), jamais par l'appli.
