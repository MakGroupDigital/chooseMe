import { doc, getDocFromServer, runTransaction, serverTimestamp } from 'firebase/firestore';
import { getFirebaseAuth, getFirestoreDb } from './firebase';
import { complianceCall, isIOSCompliance } from './complianceService';
import { reauthenticateAppleDeletion } from './appleDeletionCandidate';

import { isRecentDeletionAuth, parseDeletionTicket, type DeletionRequestStatus } from './accountDeletionContract';
export { DELETION_MAX_DELAY_DAYS, type DeletionRequestStatus } from './accountDeletionContract';

function requireUser(expectedUid: string) {
  const user = getFirebaseAuth().currentUser;
  if (!user || user.uid !== expectedUid || !/^[A-Za-z0-9_-]{1,128}$/.test(expectedUid)) throw new Error('Session invalide.');
  return user;
}
export async function readAccountDeletionStatus(uid: string): Promise<DeletionRequestStatus | null> {
  const user = requireUser(uid);
  if (isIOSCompliance()) {
    const r=await complianceCall<{requestId:string;status:string;verifiedConsent:boolean;appleRevocationAcknowledged:boolean}>(uid,{action:'deletion-status'});
    if(r.requestId!=='account-deletion-'+uid)throw Error('Demande invalide.');
    if(r.status==='none')return null;
    if(!r.verifiedConsent)return 'attention';
    if(user.providerData.some(p=>p.providerId==='apple.com')&&!r.appleRevocationAcknowledged)return 'attention';
    return r.status==='ouvert'?'submitted':r.status==='processing'||r.status==='en cours'?'processing':r.status==='deleted'||r.status==='supprimé'?'completed':'attention';
  }
  const snap = await getDocFromServer(doc(getFirestoreDb(), 'supportTickets', 'account-deletion-' + uid));
  if (getFirebaseAuth().currentUser !== user) throw new Error('Session modifiée.');
  return snap.exists() ? parseDeletionTicket(snap.data(), uid) : null;
}
export async function requestAccountDeletion(uid: string): Promise<DeletionRequestStatus> {
  const user = requireUser(uid);
  if (isIOSCompliance()) {
    if(user.providerData.some(p=>p.providerId==='apple.com')){
      const appleReceipt=await reauthenticateAppleDeletion(uid,async(bearer,code,consent)=>{
        const r=await complianceCall<{requestId:string;status:'ouvert'|'processing'}>(uid,{action:'deletion-submit',consent},bearer);
        if(r.requestId!=='account-deletion-'+uid)throw Error('Demande invalide.');
        return complianceCall(uid,{action:'apple-revoke',code},bearer);
      });
      return appleReceipt.status==='processing'?'processing':'submitted';
    }
    const result=await complianceCall<{requestId:string;status:string}>(uid,{action:'deletion-submit',consent:'account-deletion-consent-v1'});
    if(result.requestId!=='account-deletion-'+uid)throw Error('Demande invalide.');
    return result.status==='ouvert'?'submitted':result.status==='processing'||result.status==='en cours'?'processing':'attention';
  }
  // Existing record always wins; do not overwrite a worker's status or create a duplicate.
  const previous = await readAccountDeletionStatus(uid);
  if (previous !== null) return previous;
  const token = await user.getIdTokenResult();
  if (getFirebaseAuth().currentUser !== user) throw new Error('Session modifiée.');
  if (!isRecentDeletionAuth(token.authTime)) throw Object.assign(new Error('Reconnectez-vous pour confirmer votre identité, puis revenez aux réglages.'), { code: 'deletion/recent-login-required' });
  const db = getFirestoreDb();
  const ref = doc(db, 'supportTickets', 'account-deletion-' + uid);
  const result = await runTransaction(db, async (tx) => {
    if (getFirebaseAuth().currentUser !== user) throw new Error('Session modifiée.');
    const existing = await tx.get(ref);
    if (getFirebaseAuth().currentUser !== user) throw new Error('Session modifiée.');
    if (existing.exists()) return parseDeletionTicket(existing.data(), uid);
    tx.set(ref, {
      userId: uid, title: 'Demande de suppression de compte',
      subject: 'Demande de suppression de compte',
      message: 'Suppression du compte et des données associées demandée par le titulaire.',
      priority: 'normal', source: 'account-deletion',
      status: 'ouvert', createdAt: serverTimestamp()
    });
    return 'submitted' as const;
  });
  if (getFirebaseAuth().currentUser !== user) throw new Error('Session modifiée après l’enregistrement. Vérifiez le statut après reconnexion.');
  return result;
}
